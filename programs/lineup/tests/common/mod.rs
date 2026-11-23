//! Shared harness: loads target/deploy/lineup.so into LiteSVM and wraps the plumbing.
//!
//! Needs `anchor build` first. A missing .so is a failure, not a skip, so a green run always means the
//! real program was exercised. CI (no Solana toolchain yet) sets LINEUP_SKIP_SBF_TESTS=1.
#![allow(dead_code)]

use anchor_lang::{
    prelude::Pubkey,
    solana_program::{program_option::COption, program_pack::Pack},
    AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
};
use anchor_spl::token::spl_token::{
    self,
    state::{Account as TokenAccountState, AccountState, Mint as MintState},
};
use lineup::{
    commit::{case_id_from_str, clue_commit, culprit_commit},
    constants::*,
    error::LineupError,
    instructions::ConfigArgs,
    state::*,
};
use litesvm::LiteSVM;
use solana_account::Account;
use solana_address::Address;
use solana_clock::Clock;
use solana_instruction::{AccountMeta, Instruction};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

pub const SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/lineup.so");
pub const U: u64 = SHARE_UNIT;

pub fn addr(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
pub fn pk(a: &Address) -> Pubkey {
    Pubkey::new_from_array(a.to_bytes())
}
pub fn code(e: LineupError) -> u32 {
    6000 + e as u32
}

pub struct Env {
    pub svm: LiteSVM,
    pub admin: Keypair,
    pub config: Pubkey,
    pub case_id: [u8; 16],
    pub last_cu: u64,
}

impl Env {
    pub fn new() -> Option<Env> {
        if !std::path::Path::new(SO).exists() {
            if std::env::var("LINEUP_SKIP_SBF_TESTS").is_ok() {
                eprintln!("skipping: {SO} not built (LINEUP_SKIP_SBF_TESTS is set)");
                return None;
            }
            panic!("{SO} not found. Run `anchor build` first (or set LINEUP_SKIP_SBF_TESTS=1).");
        }
        let mut svm = LiteSVM::new();
        svm.add_program_from_file(addr(&lineup::ID), SO).unwrap();
        let admin = Keypair::new();
        svm.airdrop(&admin.pubkey(), 100_000_000_000).unwrap();
        let (config, _) = Pubkey::find_program_address(&[CONFIG_SEED], &lineup::ID);
        Some(Env {
            svm,
            admin,
            config,
            case_id: lineup::commit::case_id_from_str("lineup-001"),
            last_cu: 0,
        })
    }

    pub fn admin_key(&self) -> Keypair {
        self.admin.insecure_clone()
    }

    /// Sends one instruction. `Err(code)` is the program's custom error code, or the Anchor framework code.
    pub fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), u32> {
        self.svm.expire_blockhash();
        let payer = signers[0];
        let msg = Message::new(&[ix], Some(&payer.pubkey()));
        let tx = Transaction::new(signers, msg, self.svm.latest_blockhash());
        match self.svm.send_transaction(tx) {
            Ok(meta) => {
                self.last_cu = meta.compute_units_consumed;
                Ok(())
            }
            Err(f) => {
                let s = format!("{:?}", f.err);
                let c = s
                    .split("Custom(")
                    .nth(1)
                    .and_then(|r| r.split(')').next())
                    .and_then(|n| n.parse().ok());
                Err(c.unwrap_or_else(|| panic!("unexpected failure: {s}\nlogs: {:?}", f.meta.logs)))
            }
        }
    }

    pub fn ix(data: Vec<u8>, metas: Vec<anchor_lang::prelude::AccountMeta>) -> Instruction {
        Instruction {
            program_id: addr(&lineup::ID),
            accounts: metas
                .into_iter()
                .map(|m| AccountMeta {
                    pubkey: addr(&m.pubkey),
                    is_signer: m.is_signer,
                    is_writable: m.is_writable,
                })
                .collect(),
            data,
        }
    }

    pub fn args() -> ConfigArgs {
        ConfigArgs {
            treasury: Pubkey::new_unique(),
            usdc_mint: Pubkey::new_unique(),
            er_validator: Pubkey::new_unique(),
            b_usdc: 100_000_000,
            fee_bps: 100,
            min_trade: 1_000_000,
            max_trade: 100_000_000,
            min_deposit: 1_000_000,
            max_deposit: 500_000_000,
            clue_pause_secs: 5,
            clue_interval_secs: 30,
            round_len_secs: 240,
            reveal_timeout_secs: 600,
            claim_window_secs: 604_800,
        }
    }

    pub fn init_config(&mut self, args: ConfigArgs) -> Result<(), u32> {
        let metas = lineup::accounts::InitializeConfig {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::InitializeConfig { args }.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    pub fn read<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let a = self.svm.get_account(&addr(key)).expect("account exists");
        T::try_deserialize(&mut &a.data[..]).unwrap()
    }

    pub fn write<T: AccountSerialize>(&mut self, key: &Pubkey, value: &T) {
        let mut data = Vec::new();
        value.try_serialize(&mut data).unwrap();
        self.svm
            .set_account(
                addr(key),
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: addr(&lineup::ID),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
    }

    pub fn set_time(&mut self, unix_timestamp: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&c);
    }

    // ---- SPL token helpers (accounts are written directly, no token transactions needed)

    pub fn create_mint(&mut self, decimals: u8) -> Pubkey {
        let key = Pubkey::new_unique();
        let mut data = vec![0u8; MintState::LEN];
        MintState {
            mint_authority: COption::Some(pk(&self.admin.pubkey())),
            supply: 0,
            decimals,
            is_initialized: true,
            freeze_authority: COption::None,
        }
        .pack_into_slice(&mut data);
        self.svm
            .set_account(
                addr(&key),
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: addr(&spl_token::ID),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        key
    }

    pub fn create_token_account(&mut self, mint: &Pubkey, owner: &Pubkey, amount: u64) -> Pubkey {
        let key = Pubkey::new_unique();
        let mut data = vec![0u8; TokenAccountState::LEN];
        TokenAccountState {
            mint: *mint,
            owner: *owner,
            amount,
            delegate: COption::None,
            state: AccountState::Initialized,
            is_native: COption::None,
            delegated_amount: 0,
            close_authority: COption::None,
        }
        .pack_into_slice(&mut data);
        self.svm
            .set_account(
                addr(&key),
                Account {
                    lamports: 10_000_000,
                    data,
                    owner: addr(&spl_token::ID),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        key
    }

    pub fn token_balance(&self, key: &Pubkey) -> u64 {
        let a = self
            .svm
            .get_account(&addr(key))
            .expect("token account exists");
        TokenAccountState::unpack(&a.data).unwrap().amount
    }

    pub fn token_owner(&self, key: &Pubkey) -> Pubkey {
        let a = self
            .svm
            .get_account(&addr(key))
            .expect("token account exists");
        TokenAccountState::unpack(&a.data).unwrap().owner
    }
}

pub const START: i64 = 1_000;
/// b = 100 USDC: 100 * ln 4, rounded up.
pub const SEED: u64 = 138_629_437;

pub const CASE_ID_STR: &str = "lineup-001";
pub const CULPRIT: u8 = 2;
pub const CULPRIT_SALT: [u8; 32] = [0xC1; 32];
pub const TEXTS: [&str; CLUE_COUNT] = [
    "At 10:52 p.m. the lights flickered.",
    "Dominic was in the cellar.",
    "Whoever took it wore gloves.",
    "Vera was on stage on camera.",
    "The cut was left-handed.",
    "Three suspects carry debts.",
    "Julian left at 10:31 p.m.",
    "A facing transfer needs training.",
];
pub fn clue_salt(i: usize) -> [u8; 32] {
    [0xA0 + i as u8; 32]
}

pub struct World {
    pub mint: Pubkey,
    pub treasury: Pubkey,
}

impl Env {
    /// Mint, a funded treasury and an initialised config that points at them.
    pub fn world(&mut self, treasury_usdc: u64) -> World {
        let mint = self.create_mint(6);
        let admin = pk(&self.admin.pubkey());
        let treasury = self.create_token_account(&mint, &admin, treasury_usdc);
        let mut args = Env::args();
        args.treasury = treasury;
        args.usdc_mint = mint;
        self.init_config(args).unwrap();
        self.init_bond(&mint, 0).unwrap();
        self.set_time(500);
        World { mint, treasury }
    }

    pub fn bond_pda() -> Pubkey {
        Pubkey::find_program_address(&[BOND_SEED], &lineup::ID).0
    }

    pub fn bond_vault_pda() -> Pubkey {
        Pubkey::find_program_address(&[BOND_VAULT_SEED], &lineup::ID).0
    }

    pub fn round_bond_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[ROUND_BOND_SEED, round.as_ref()], &lineup::ID).0
    }

    /// Creates the bond and its vault. `per_round` 0 keeps the bond switched off for the older tests.
    pub fn init_bond(&mut self, mint: &Pubkey, per_round: u64) -> Result<(), u32> {
        let metas = lineup::accounts::InitBond {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            bond: Self::bond_pda(),
            usdc_mint: *mint,
            bond_vault: Self::bond_vault_pda(),
            token_program: anchor_spl::token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::InitBond { per_round }.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    /// The admin puts `amount` of the treasury's USDC into the bond.
    pub fn fund_bond(&mut self, w: &World, amount: u64) -> Result<(), u32> {
        let metas = lineup::accounts::FundBond {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            from: w.treasury,
            bond_vault: Self::bond_vault_pda(),
            bond: Self::bond_pda(),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::FundBond { amount }.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    pub fn round_pda(id: u64) -> Pubkey {
        Pubkey::find_program_address(&[ROUND_SEED, &id.to_le_bytes()], &lineup::ID).0
    }

    pub fn vault_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[VAULT_SEED, round.as_ref()], &lineup::ID).0
    }

    pub fn position_pda(round: &Pubkey, owner: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(
            &[POSITION_SEED, round.as_ref(), owner.as_ref()],
            &lineup::ID,
        )
        .0
    }

    pub fn receipt_pda(round: &Pubkey, owner: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[RECEIPT_SEED, round.as_ref(), owner.as_ref()], &lineup::ID).0
    }

    pub fn market_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID).0
    }

    pub fn create_round_as(
        &mut self,
        w: &World,
        signer: &Keypair,
        start_ts: i64,
    ) -> Result<Pubkey, u32> {
        let id = self.read::<Config>(&self.config).next_round_id;
        let round = Self::round_pda(id);
        let metas = lineup::accounts::CreateRound {
            admin: pk(&signer.pubkey()),
            config: self.config,
            round,
            usdc_mint: w.mint,
            vault: Self::vault_pda(&round),
            treasury: w.treasury,
            bond: Self::bond_pda(),
            bond_vault: Self::bond_vault_pda(),
            round_bond: Self::round_bond_pda(&round),
            token_program: anchor_spl::token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::CreateRound { start_ts }.data(), metas);
        self.send(ix, &[signer]).map(|_| round)
    }

    pub fn create_round(&mut self, w: &World) -> Pubkey {
        let admin = self.admin_key();
        self.create_round_as(w, &admin, START).unwrap()
    }

    /// A funded player (SOL and USDC) with their own token account.
    pub fn player(&mut self, w: &World, usdc: u64) -> (Keypair, Pubkey) {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 5_000_000_000).unwrap();
        let ata = self.create_token_account(&w.mint, &pk(&kp.pubkey()), usdc);
        (kp, ata)
    }

    pub fn join(
        &mut self,
        w: &World,
        round: Pubkey,
        kp: &Keypair,
        usdc: Pubkey,
        deposit: u64,
    ) -> Result<(), u32> {
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::JoinRound {
            player,
            config: self.config,
            round,
            deny: Pubkey::find_program_address(&[DENY_SEED, player.as_ref()], &lineup::ID).0,
            vault: Self::vault_pda(&round),
            player_usdc: usdc,
            position: Self::position_pda(&round, &player),
            receipt: Self::receipt_pda(&round, &player),
            token_program: anchor_spl::token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let _ = w;
        let ix = Self::ix(lineup::instruction::JoinRound { deposit }.data(), metas);
        self.send(ix, &[kp])
    }

    /// Writes the delegated Market as it would look after `open_round` (built in phase 9/10).
    pub fn open_market(&mut self, round: Pubkey) -> Pubkey {
        let key = Self::market_pda(&round);
        let (_, bump) = Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID);
        let cfg: Config = self.read(&self.config);
        let m = Market {
            round,
            case_id: self.case_id,
            state: MarketState::Trading,
            b_usdc: cfg.b_usdc,
            fee_bps: cfg.fee_bps,
            min_trade: cfg.min_trade,
            max_trade: cfg.max_trade,
            clue_pause_secs: cfg.clue_pause_secs,
            clue_interval_secs: cfg.clue_interval_secs,
            start_ts: START,
            end_ts: START + cfg.round_len_secs as i64,
            pause_until: 0,
            q: [0; NUM_SUSPECTS],
            collected: 0,
            fees: 0,
            next_clue: 0,
            clue_commits: [[1; 32]; CLUE_COUNT],
            clue_len: [0; CLUE_COUNT],
            clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
            trades: 0,
            bump,
        };
        self.write(&key, &m);
        key
    }

    pub fn trade(
        &mut self,
        round: Pubkey,
        kp: &Keypair,
        buy: bool,
        suspect: u8,
        shares: u64,
        limit: u64,
    ) -> Result<(), u32> {
        let owner = pk(&kp.pubkey());
        let metas = lineup::accounts::Trade {
            signer: owner,
            market: Self::market_pda(&round),
            position: Self::position_pda(&round, &owner),
            session_token: None,
        }
        .to_account_metas(None);
        let data = if buy {
            lineup::instruction::Buy {
                suspect,
                shares,
                max_cost: limit,
            }
            .data()
        } else {
            lineup::instruction::Sell {
                suspect,
                shares,
                min_return: limit,
            }
            .data()
        };
        let ix = Self::ix(data, metas);
        self.send(ix, &[kp])
    }

    pub fn sealed() -> (lineup::commit::Hash32, [lineup::commit::Hash32; CLUE_COUNT]) {
        Self::sealed_for(case_id_from_str(CASE_ID_STR))
    }

    pub fn sealed_for(
        id: [u8; 16],
    ) -> (lineup::commit::Hash32, [lineup::commit::Hash32; CLUE_COUNT]) {
        let clues =
            std::array::from_fn(|i| clue_commit(&id, i as u8, &clue_salt(i), TEXTS[i].as_bytes()));
        (culprit_commit(&id, CULPRIT, &CULPRIT_SALT), clues)
    }

    pub fn pool_pda() -> Pubkey {
        Pubkey::find_program_address(&[POOL_SEED], &lineup::ID).0
    }

    pub fn draw_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[DRAW_SEED, round.as_ref()], &lineup::ID).0
    }

    /// Writes the Draw the VRF callback would have produced (the real callback is covered in tests/draw.rs).
    pub fn set_draw(&mut self, round: Pubkey, state: DrawState, case_id: [u8; 16]) {
        let (_, bump) = Pubkey::find_program_address(&[DRAW_SEED, round.as_ref()], &lineup::ID);
        let d = Draw {
            round,
            state,
            case_id,
            order: [2, 0, 3, 1],
            requested_at: 0,
            bump,
        };
        self.write(&Self::draw_pda(&round), &d);
    }

    pub fn case_pda(&self) -> Pubkey {
        Pubkey::find_program_address(&[CASE_SEED, &self.case_id], &lineup::ID).0
    }

    pub fn create_case_with(
        &mut self,
        signer: &Keypair,
        culprit: [u8; 32],
        clues: [[u8; 32]; CLUE_COUNT],
    ) -> Result<(), u32> {
        let metas = lineup::accounts::CreateCase {
            admin: pk(&signer.pubkey()),
            config: self.config,
            case: self.case_pda(),
            pool: Self::pool_pda(),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(
            lineup::instruction::CreateCase {
                case_id: self.case_id,
                culprit_commit: culprit,
                clue_commits: clues,
            }
            .data(),
            metas,
        );
        self.send(ix, &[signer])
    }

    pub fn reveal(
        &mut self,
        case: Pubkey,
        round: Pubkey,
        culprit: u8,
        salt: [u8; 32],
    ) -> Result<(), u32> {
        let metas = lineup::accounts::Reveal {
            config: self.config,
            case,
            round,
            bond: Self::bond_pda(),
            round_bond: Self::round_bond_pda(&round),
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::Reveal { culprit, salt }.data(), metas);
        let admin = self.admin_key(); // anyone can call; the admin key is only the fee payer here
        self.send(ix, &[&admin])
    }
}

pub fn started(
    e: &mut Env,
    usdc_each: u64,
    deposit: u64,
    players: usize,
) -> (World, Pubkey, Vec<Keypair>) {
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    e.set_time(600);
    let mut kps = vec![];
    for _ in 0..players {
        let (kp, ata) = e.player(&w, usdc_each);
        e.join(&w, round, &kp, ata, deposit).unwrap();
        kps.push(kp);
    }
    e.open_market(round);
    e.set_time(1_100);
    (w, round, kps)
}
