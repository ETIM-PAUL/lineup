//! Runs the compiled program (target/deploy/lineup.so) in LiteSVM and attacks the commit-reveal flow.
//!
//! Needs `anchor build` first. A missing .so is a failure, not a skip, so a green run always means
//! the real program was exercised. CI (which has no Solana toolchain yet) sets LINEUP_SKIP_SBF_TESTS=1.

use anchor_lang::{
    prelude::Pubkey, AccountDeserialize, AccountSerialize, InstructionData, ToAccountMetas,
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

const SO: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/deploy/lineup.so");

fn addr(p: &Pubkey) -> Address {
    Address::new_from_array(p.to_bytes())
}
fn pk(a: &Address) -> Pubkey {
    Pubkey::new_from_array(a.to_bytes())
}
fn code(e: LineupError) -> u32 {
    6000 + e as u32
}

const CASE_ID_STR: &str = "lineup-001";
const CULPRIT: u8 = 2;
const CULPRIT_SALT: [u8; 32] = [0xC1; 32];
const TEXTS: [&str; CLUE_COUNT] = [
    "At 10:52 p.m. the lights flickered.",
    "Dominic was in the cellar.",
    "Whoever took it wore gloves.",
    "Vera was on stage on camera.",
    "The cut was left-handed.",
    "Three suspects carry debts.",
    "Julian left at 10:31 p.m.",
    "A facing transfer needs training.",
];
fn clue_salt(i: usize) -> [u8; 32] {
    [0xA0 + i as u8; 32]
}

struct Env {
    svm: LiteSVM,
    admin: Keypair,
    config: Pubkey,
    case_id: [u8; 16],
    last_cu: u64,
}

impl Env {
    fn new() -> Option<Env> {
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
        svm.airdrop(&admin.pubkey(), 10_000_000_000).unwrap();
        let (config, _) = Pubkey::find_program_address(&[CONFIG_SEED], &lineup::ID);
        Some(Env {
            svm,
            admin,
            config,
            case_id: case_id_from_str(CASE_ID_STR),
            last_cu: 0,
        })
    }

    fn send(&mut self, ix: Instruction, signers: &[&Keypair]) -> Result<(), u32> {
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
                // e.g. InstructionError(0, Custom(6013))
                let c = s
                    .split("Custom(")
                    .nth(1)
                    .and_then(|r| r.split(')').next())
                    .and_then(|n| n.parse().ok());
                Err(c.unwrap_or_else(|| panic!("unexpected failure: {s}\nlogs: {:?}", f.meta.logs)))
            }
        }
    }

    fn ix(data: Vec<u8>, metas: Vec<anchor_lang::prelude::AccountMeta>) -> Instruction {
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

    fn args() -> ConfigArgs {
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

    fn init_config(&mut self, args: ConfigArgs) -> Result<(), u32> {
        let metas = lineup::accounts::InitializeConfig {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::InitializeConfig { args }.data(), metas);
        let admin = self.admin.insecure_clone();
        self.send(ix, &[&admin])
    }

    fn sealed() -> (lineup::commit::Hash32, [lineup::commit::Hash32; CLUE_COUNT]) {
        let id = case_id_from_str(CASE_ID_STR);
        let clues =
            std::array::from_fn(|i| clue_commit(&id, i as u8, &clue_salt(i), TEXTS[i].as_bytes()));
        (culprit_commit(&id, CULPRIT, &CULPRIT_SALT), clues)
    }

    fn case_pda(&self) -> Pubkey {
        Pubkey::find_program_address(&[CASE_SEED, &self.case_id], &lineup::ID).0
    }

    fn create_case_with(
        &mut self,
        signer: &Keypair,
        culprit: [u8; 32],
        clues: [[u8; 32]; CLUE_COUNT],
    ) -> Result<(), u32> {
        let metas = lineup::accounts::CreateCase {
            admin: pk(&signer.pubkey()),
            config: self.config,
            case: self.case_pda(),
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

    fn read<T: AccountDeserialize>(&self, key: &Pubkey) -> T {
        let a = self.svm.get_account(&addr(key)).expect("account exists");
        T::try_deserialize(&mut &a.data[..]).unwrap()
    }

    fn write<T: AccountSerialize>(&mut self, key: &Pubkey, value: &T) {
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

    fn set_time(&mut self, unix_timestamp: i64) {
        let mut c: Clock = self.svm.get_sysvar();
        c.unix_timestamp = unix_timestamp;
        self.svm.set_sysvar(&c);
    }

    /// A sealed case that is assigned to a Closed round, ready to reveal.
    fn closed_round(&mut self, case_assigned: bool) -> (Pubkey, Pubkey) {
        let (cc, clues) = Self::sealed();
        let admin = self.admin.insecure_clone();
        self.create_case_with(&admin, cc, clues).unwrap();
        let case_key = self.case_pda();
        let round_id = 7u64;
        let (round_key, bump) =
            Pubkey::find_program_address(&[ROUND_SEED, &round_id.to_le_bytes()], &lineup::ID);
        let mut case: Case = self.read(&case_key);
        if case_assigned {
            case.status = CaseStatus::Assigned;
        }
        case.round = round_key;
        self.write(&case_key, &case);
        let round = Round {
            round_id,
            case: case_key,
            state: RoundState::Closed,
            er_validator: Pubkey::default(),
            seed_amount: 138_629_437,
            start_ts: 1_000,
            end_ts: 1_240,
            claim_deadline: 0,
            total_deposited: 500_000_000,
            players: 5,
            final_q: [0, 100_000_000, 40_000_000, 0],
            final_collected: 43_988_368,
            final_fees: 2_000_000,
            winner: NO_WINNER,
            payout_budget: 0,
            paid_out: 0,
            fees_collected: false,
            bump,
            vault_bump: 0,
        };
        self.write(&round_key, &round);
        (case_key, round_key)
    }

    fn reveal(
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
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::Reveal { culprit, salt }.data(), metas);
        let admin = self.admin.insecure_clone(); // anyone can call; the admin key is only the fee payer here
        self.send(ix, &[&admin])
    }
}

// ---------------------------------------------------------------- config

#[test]
fn config_is_created_once_with_valid_values() {
    let Some(mut e) = Env::new() else { return };
    let mut bad = Env::args();
    bad.fee_bps = 5_000;
    assert_eq!(e.init_config(bad), Err(code(LineupError::BadConfig)));
    assert_eq!(e.init_config(Env::args()), Ok(()));
    let c: Config = e.read(&e.config);
    assert_eq!(c.admin, pk(&e.admin.pubkey()));
    assert_eq!(
        (c.b_usdc, c.fee_bps, c.clue_pause_secs),
        (100_000_000, 100, 5)
    );
    assert!(
        e.init_config(Env::args()).is_err(),
        "second initialisation must fail"
    );
}

// ---------------------------------------------------------------- create_case

#[test]
fn create_case_stores_only_hashes_and_is_admin_only() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (cc, clues) = Env::sealed();

    let outsider = Keypair::new();
    e.svm.airdrop(&outsider.pubkey(), 1_000_000_000).unwrap();
    assert_eq!(
        e.create_case_with(&outsider, cc, clues),
        Err(code(LineupError::Unauthorized))
    );

    let admin = e.admin.insecure_clone();
    assert_eq!(e.create_case_with(&admin, cc, clues), Ok(()));
    eprintln!("create_case used {} compute units", e.last_cu);
    let c: Case = e.read(&e.case_pda());
    assert_eq!(c.case_id, e.case_id);
    assert_eq!(c.status, CaseStatus::Available);
    assert_eq!(c.culprit_commit, cc);
    assert_eq!(c.clue_commits, clues);
    assert_eq!(c.revealed_culprit, NO_WINNER);

    // The stored account holds no plaintext: neither clue text nor the culprit id nor any salt.
    let raw = e.svm.get_account(&addr(&e.case_pda())).unwrap().data;
    let hay = String::from_utf8_lossy(&raw).into_owned();
    assert!(TEXTS.iter().all(|t| !hay.contains(t)));
    assert!(!raw.windows(32).any(|w| w == CULPRIT_SALT));

    assert!(
        e.create_case_with(&admin, cc, clues).is_err(),
        "a case id can only be sealed once"
    );
}

#[test]
fn zero_or_duplicate_commitments_are_rejected() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (cc, clues) = Env::sealed();
    let admin = e.admin.insecure_clone();
    assert_eq!(
        e.create_case_with(&admin, [0; 32], clues),
        Err(code(LineupError::CommitsInvalid))
    );
    let mut z = clues;
    z[4] = [0; 32];
    assert_eq!(
        e.create_case_with(&admin, cc, z),
        Err(code(LineupError::CommitsInvalid))
    );
    let mut d = clues;
    d[6] = d[1];
    assert_eq!(
        e.create_case_with(&admin, cc, d),
        Err(code(LineupError::CommitsInvalid))
    );
    let mut same_as_culprit = clues;
    same_as_culprit[0] = cc;
    assert_eq!(
        e.create_case_with(&admin, cc, same_as_culprit),
        Err(code(LineupError::CommitsInvalid))
    );
}

// ---------------------------------------------------------------- reveal

#[test]
fn a_wrong_culprit_is_rejected_and_nothing_changes() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (case, round) = e.closed_round(true);
    for wrong in [0u8, 1, 3] {
        assert_eq!(
            e.reveal(case, round, wrong, CULPRIT_SALT),
            Err(code(LineupError::HashMismatch)),
            "culprit {wrong}"
        );
    }
    assert_eq!(
        e.reveal(case, round, 4, CULPRIT_SALT),
        Err(code(LineupError::BadCulprit))
    );
    assert_eq!(e.read::<Round>(&round).state, RoundState::Closed);
    assert_eq!(e.read::<Case>(&case).status, CaseStatus::Assigned);
    assert_eq!(e.read::<Case>(&case).revealed_culprit, NO_WINNER);
}

#[test]
fn a_wrong_salt_is_rejected() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (case, round) = e.closed_round(true);
    let mut flipped = CULPRIT_SALT;
    flipped[31] ^= 1;
    assert_eq!(
        e.reveal(case, round, CULPRIT, flipped),
        Err(code(LineupError::HashMismatch))
    );
    assert_eq!(
        e.reveal(case, round, CULPRIT, [0; 32]),
        Err(code(LineupError::HashMismatch))
    );
    assert_eq!(e.read::<Round>(&round).state, RoundState::Closed);
}

#[test]
fn the_right_preimage_reveals_once_and_records_the_winner() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (case, round) = e.closed_round(true);
    e.set_time(5_000);
    assert_eq!(e.reveal(case, round, CULPRIT, CULPRIT_SALT), Ok(()));
    eprintln!("reveal used {} compute units", e.last_cu);
    assert!(
        e.last_cu < 40_000,
        "reveal should stay cheap, used {}",
        e.last_cu
    );
    let r: Round = e.read(&round);
    assert_eq!(r.state, RoundState::Revealed);
    assert_eq!(r.winner, CULPRIT);
    assert_eq!(r.payout_budget, 138_629_437 + 500_000_000 - 2_000_000);
    assert_eq!(r.claim_deadline, 5_000 + 604_800);
    let c: Case = e.read(&case);
    assert_eq!(
        (c.status, c.revealed_culprit),
        (CaseStatus::Revealed, CULPRIT)
    );
    assert_eq!(
        e.reveal(case, round, CULPRIT, CULPRIT_SALT),
        Err(code(LineupError::CaseAlreadyRevealed))
    );
}

#[test]
fn the_answer_cannot_be_revealed_while_trading_is_open() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    for state in [
        RoundState::Scheduled,
        RoundState::Open,
        RoundState::Revealed,
        RoundState::Refund,
        RoundState::Settled,
    ] {
        let (case, round_key) = e.closed_round(true);
        let mut r: Round = e.read(&round_key);
        r.state = state;
        e.write(&round_key, &r);
        assert_eq!(
            e.reveal(case, round_key, CULPRIT, CULPRIT_SALT),
            Err(code(LineupError::InvalidState)),
            "{state:?}"
        );
        assert_eq!(
            e.read::<Case>(&case).status,
            CaseStatus::Assigned,
            "case untouched in {state:?}"
        );
        // reset the case address for the next loop pass
        e.svm.set_account(addr(&case), Account::default()).unwrap();
    }
}

#[test]
fn an_unassigned_case_or_another_rounds_case_cannot_be_revealed() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (case, round) = e.closed_round(false); // case still Available
    assert_eq!(
        e.reveal(case, round, CULPRIT, CULPRIT_SALT),
        Err(code(LineupError::InvalidState))
    );

    let mut r: Round = e.read(&round);
    r.case = Pubkey::new_unique();
    e.write(&round, &r);
    assert_eq!(
        e.reveal(case, round, CULPRIT, CULPRIT_SALT),
        Err(code(LineupError::WrongRound))
    );
}

#[test]
fn a_broken_solvency_bound_sends_the_round_to_refund_instead_of_paying() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let (case, round_key) = e.closed_round(true);
    let mut r: Round = e.read(&round_key);
    r.final_q = [0, 0, 300_000_000, 0]; // winner shares exceed seed + collected
    e.write(&round_key, &r);
    assert_eq!(e.reveal(case, round_key, CULPRIT, CULPRIT_SALT), Ok(()));
    let r: Round = e.read(&round_key);
    assert_eq!(r.state, RoundState::Refund);
    assert_eq!(r.winner, NO_WINNER);
}

// ---------------------------------------------------------------- release_clue

fn market(round: Pubkey, case_id: [u8; 16]) -> (Pubkey, Market) {
    let (key, bump) = Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID);
    let (_, clues) = Env::sealed();
    (
        key,
        Market {
            round,
            case_id,
            state: MarketState::Trading,
            b_usdc: 100_000_000,
            fee_bps: 100,
            min_trade: 1_000_000,
            max_trade: 100_000_000,
            clue_pause_secs: 5,
            clue_interval_secs: 30,
            start_ts: 1_000,
            end_ts: 1_240,
            pause_until: 0,
            q: [0; NUM_SUSPECTS],
            collected: 0,
            fees: 0,
            next_clue: 0,
            clue_commits: clues,
            clue_len: [0; CLUE_COUNT],
            clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
            trades: 0,
            bump,
        },
    )
}

fn release(e: &mut Env, market: Pubkey, index: u8, text: &str, salt: [u8; 32]) -> Result<(), u32> {
    let metas = lineup::accounts::ReleaseClue { market }.to_account_metas(None);
    let ix = Env::ix(
        lineup::instruction::ReleaseClue {
            index,
            text: text.to_string(),
            salt,
        }
        .data(),
        metas,
    );
    let admin = e.admin.insecure_clone();
    e.send(ix, &[&admin])
}

#[test]
fn an_edited_clue_is_rejected_and_the_real_one_is_published() {
    let Some(mut e) = Env::new() else { return };
    let (key, m) = market(Pubkey::new_unique(), e.case_id);
    e.write(&key, &m);
    e.set_time(1_000);

    for edited in [
        "At 10:52 p.m. the lights flickered",
        "At 10:52 p.m. the lights flickered. ",
        "AT 10:52 P.M. THE LIGHTS FLICKERED.",
    ] {
        assert_eq!(
            release(&mut e, key, 0, edited, clue_salt(0)),
            Err(code(LineupError::HashMismatch)),
            "{edited:?}"
        );
    }
    assert_eq!(
        release(&mut e, key, 0, TEXTS[0], clue_salt(1)),
        Err(code(LineupError::HashMismatch)),
        "wrong salt"
    );
    let m: Market = e.read(&key);
    assert_eq!(
        (m.next_clue, m.pause_until),
        (0, 0),
        "failed releases publish nothing and pause nothing"
    );

    assert_eq!(release(&mut e, key, 0, TEXTS[0], clue_salt(0)), Ok(()));
    eprintln!("release_clue used {} compute units", e.last_cu);
    assert!(
        e.last_cu < 40_000,
        "release_clue should stay cheap, used {}",
        e.last_cu
    );
    let m: Market = e.read(&key);
    assert_eq!(m.clue(0), Some(TEXTS[0].as_bytes()));
    assert_eq!(
        (m.next_clue, m.pause_until),
        (1, 1_005),
        "publishing a clue pauses trading for 5 s in the same transaction"
    );
}

#[test]
fn clues_only_release_on_schedule_and_in_order() {
    let Some(mut e) = Env::new() else { return };
    let (key, m) = market(Pubkey::new_unique(), e.case_id);
    e.write(&key, &m);

    e.set_time(1_030);
    assert_eq!(
        release(&mut e, key, 1, TEXTS[1], clue_salt(1)),
        Err(code(LineupError::ClueNotDue)),
        "clue 1 before clue 0"
    );
    e.set_time(1_000);
    release(&mut e, key, 0, TEXTS[0], clue_salt(0)).unwrap();
    e.set_time(1_029);
    assert_eq!(
        release(&mut e, key, 1, TEXTS[1], clue_salt(1)),
        Err(code(LineupError::ClueNotDue)),
        "one second early"
    );
    assert_eq!(
        release(&mut e, key, 0, TEXTS[0], clue_salt(0)),
        Err(code(LineupError::ClueNotDue)),
        "twice"
    );
    e.set_time(1_030);
    assert_eq!(release(&mut e, key, 1, TEXTS[1], clue_salt(1)), Ok(()));
}
