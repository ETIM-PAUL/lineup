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
use lineup::{constants::*, error::LineupError, instructions::ConfigArgs};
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
