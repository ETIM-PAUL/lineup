//! Phase 9 on Solana: opening a round, delegating the Market and Positions, and the guards on the
//! ER-only instructions. LiteSVM has no Ephemeral Rollup, so `close_market` and `undelegate_position`
//! are only checked up to the point where they would call the magic program; their full run is
//! `pnpm devnet:round` on devnet.
//!
//! Delegation needs the delegation program binary: `solana program dump DELeGG... target/dumps/delegation.so -u d`.

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use ephemeral_rollups_sdk::pda::{
    DELEGATE_BUFFER_TAG, DELEGATION_METADATA_TAG, DELEGATION_RECORD_TAG,
};
use lineup::{constants::*, error::LineupError, state::*};
use solana_keypair::Keypair;
use solana_signer::Signer;

const DELEGATION_SO: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/dumps/delegation.so"
);

fn delegation_id() -> Pubkey {
    ephemeral_rollups_sdk::id()
}

impl Env {
    fn with_delegation(&mut self) -> bool {
        if !std::path::Path::new(DELEGATION_SO).exists() {
            if std::env::var("LINEUP_SKIP_SBF_TESTS").is_ok() {
                eprintln!("skipping: {DELEGATION_SO} missing");
                return false;
            }
            panic!("{DELEGATION_SO} missing; dump it from devnet (see the file header)");
        }
        self.svm
            .add_program_from_file(addr(&delegation_id()), DELEGATION_SO)
            .unwrap();
        true
    }

    fn seal(&mut self) -> Pubkey {
        let (cc, clues) = Env::sealed();
        let admin = self.admin_key();
        self.create_case_with(&admin, cc, clues).unwrap();
        self.case_pda()
    }

    fn open_round_as(&mut self, signer: &Keypair, round: Pubkey, case: Pubkey) -> Result<(), u32> {
        let metas = lineup::accounts::OpenRound {
            payer: pk(&signer.pubkey()),
            config: self.config,
            round,
            draw: Env::draw_pda(&round),
            case,
            market: Env::market_pda(&round),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::OpenRound {}.data(), metas);
        self.send(ix, &[signer])
    }

    fn open_round_ix(&mut self, round: Pubkey, case: Pubkey) -> Result<(), u32> {
        let admin = self.admin_key();
        self.open_round_as(&admin, round, case)
    }

    fn delegate_market(&mut self, payer: &Keypair, round: Pubkey) -> Result<(), u32> {
        let market = Env::market_pda(&round);
        let metas = lineup::accounts::DelegateMarket {
            payer: pk(&payer.pubkey()),
            round,
            buffer_market: buffer_of(&market),
            delegation_record_market: record_of(&market),
            delegation_metadata_market: metadata_of(&market),
            market,
            owner_program: lineup::ID,
            delegation_program: delegation_id(),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::DelegateMarket {}.data(), metas);
        self.send(ix, &[payer])
    }

    /// `position_owner` is whose Position account is passed; `signer` signs as the owner.
    fn delegate_position(
        &mut self,
        signer: &Keypair,
        round: Pubkey,
        position_owner: &Pubkey,
    ) -> Result<(), u32> {
        let position = Env::position_pda(&round, position_owner);
        let metas = lineup::accounts::DelegatePosition {
            owner: pk(&signer.pubkey()),
            round,
            buffer_position: buffer_of(&position),
            delegation_record_position: record_of(&position),
            delegation_metadata_position: metadata_of(&position),
            position,
            owner_program: lineup::ID,
            delegation_program: delegation_id(),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::DelegatePosition {}.data(), metas);
        self.send(ix, &[signer])
    }

    fn finalize_close_ix(&mut self, round: Pubkey) -> Result<(), u32> {
        let metas = lineup::accounts::FinalizeClose {
            round,
            market: Env::market_pda(&round),
            config: self.config,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::FinalizeClose {}.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn owner_of(&self, key: &Pubkey) -> Pubkey {
        pk(&self.svm.get_account(&addr(key)).unwrap().owner)
    }
}

fn buffer_of(pda: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[DELEGATE_BUFFER_TAG, pda.as_ref()], &lineup::ID).0
}
fn record_of(pda: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[DELEGATION_RECORD_TAG, pda.as_ref()], &delegation_id()).0
}
fn metadata_of(pda: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[DELEGATION_METADATA_TAG, pda.as_ref()], &delegation_id()).0
}

/// A Scheduled round (start 1,000) with `n` players joined and a sealed case, at t = 600.
fn scheduled(e: &mut Env, n: usize) -> (World, Pubkey, Pubkey, Vec<Keypair>) {
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    let case = e.seal();
    let case_id = e.case_id;
    e.set_draw(round, DrawState::Drawn, case_id);
    e.set_time(600);
    let mut kps = vec![];
    for _ in 0..n {
        let (kp, ata) = e.player(&w, 100 * U);
        e.join(&w, round, &kp, ata, 50 * U).unwrap();
        kps.push(kp);
    }
    (w, round, case, kps)
}

#[test]
fn open_round_binds_the_case_and_builds_the_market_from_config() {
    let Some(mut e) = Env::new() else { return };
    let (_w, round, case, _) = scheduled(&mut e, 0);
    e.open_round_ix(round, case).unwrap();

    let r: Round = e.read(&round);
    assert_eq!(r.state, RoundState::Open);
    assert_eq!(r.case, case);
    let c: Case = e.read(&case);
    assert_eq!((c.status, c.round), (CaseStatus::Assigned, round));

    let cfg: Config = e.read(&e.config);
    let m: Market = e.read(&Env::market_pda(&round));
    assert_eq!(m.round, round);
    assert_eq!(m.case_id, c.case_id);
    assert_eq!(m.clue_commits, c.clue_commits);
    assert_eq!(m.state, MarketState::Trading);
    assert_eq!((m.start_ts, m.end_ts), (r.start_ts, r.end_ts));
    assert_eq!((m.b_usdc, m.fee_bps), (cfg.b_usdc, cfg.fee_bps));
    assert_eq!((m.min_trade, m.max_trade), (cfg.min_trade, cfg.max_trade));
    assert_eq!(
        (m.clue_interval_secs, m.clue_pause_secs),
        (cfg.clue_interval_secs, cfg.clue_pause_secs)
    );
    assert_eq!((m.q, m.collected, m.fees, m.trades), ([0; 4], 0, 0, 0));
    assert_eq!(m.clue_len, [0; CLUE_COUNT]);
    assert_eq!(
        m.bump,
        Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID).1
    );
    assert_eq!(e.owner_of(&Env::market_pda(&round)), lineup::ID);
}

#[test]
fn open_round_follows_the_draw_and_anyone_can_call_it() {
    let Some(mut e) = Env::new() else { return };
    let (w, round, case, _) = scheduled(&mut e, 0);
    let case_id = e.case_id;

    // Not drawn yet: refused.
    e.set_draw(round, DrawState::Requested, [0; 16]);
    assert_eq!(
        e.open_round_ix(round, case),
        Err(code(LineupError::InvalidState))
    );
    // Drawn, but a different case than the VRF picked: refused.
    e.set_draw(round, DrawState::Drawn, [9; 16]);
    assert_eq!(
        e.open_round_ix(round, case),
        Err(code(LineupError::WrongCase))
    );
    assert!(e.svm.get_account(&addr(&Env::market_pda(&round))).is_none());
    assert_eq!(e.read::<Round>(&round).state, RoundState::Scheduled);

    // The drawn case: a stranger can open it, because nobody chooses.
    e.set_draw(round, DrawState::Drawn, case_id);
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 5_000_000_000).unwrap();
    e.open_round_as(&stranger, round, case).unwrap();
    e.svm.expire_blockhash();
    // Same round again: the Market already exists, so creation fails and nothing changes.
    assert!(e.open_round_ix(round, case).is_err());

    // The same case cannot be played in a second round, even if a draw somehow named it.
    let admin = e.admin_key();
    let round2 = e.create_round_as(&w, &admin, 2_000).unwrap();
    e.set_draw(round2, DrawState::Drawn, case_id);
    assert_eq!(
        e.open_round_ix(round2, case),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(e.read::<Round>(&round2).state, RoundState::Scheduled);
    assert_eq!(e.read::<Case>(&case).round, round);
}

#[test]
fn open_round_is_refused_after_the_round_ended() {
    let Some(mut e) = Env::new() else { return };
    let (_w, round, case, _) = scheduled(&mut e, 0);
    e.set_time(1_240);
    assert_eq!(
        e.open_round_ix(round, case),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(e.read::<Case>(&case).status, CaseStatus::Available);
}

#[test]
fn trading_after_open_round_works_like_the_hand_written_market() {
    // The Market `open_round` creates must be directly tradable by the existing instructions.
    let Some(mut e) = Env::new() else { return };
    let (_w, round, case, kps) = scheduled(&mut e, 1);
    e.open_round_ix(round, case).unwrap();
    e.set_time(1_100);
    e.trade(round, &kps[0], true, 2, 3 * U, 50 * U).unwrap();
    let m: Market = e.read(&Env::market_pda(&round));
    assert_eq!(m.q[2], 3 * U);
    assert_eq!(m.trades, 1);
}

#[test]
fn market_and_positions_delegate_to_the_delegation_program() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_delegation() {
        return;
    }
    let (_w, round, case, kps) = scheduled(&mut e, 2);
    let payer = Keypair::new();
    e.svm.airdrop(&payer.pubkey(), 5_000_000_000).unwrap();

    // Not before the round is Open.
    assert_eq!(
        e.delegate_market(&payer, round),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(
        e.delegate_position(&kps[0], round, &pk(&kps[0].pubkey())),
        Err(code(LineupError::InvalidState))
    );

    e.open_round_ix(round, case).unwrap();
    let market = Env::market_pda(&round);
    e.delegate_market(&payer, round).unwrap();
    assert_eq!(e.owner_of(&market), delegation_id());
    // The delegation record pins the round's validator.
    let cfg: Config = e.read(&e.config);
    let rec = e.svm.get_account(&addr(&record_of(&market))).unwrap();
    assert!(
        rec.data.windows(32).any(|w| w == cfg.er_validator.as_ref()),
        "delegation record does not name the configured validator"
    );

    for kp in &kps {
        let owner = pk(&kp.pubkey());
        e.delegate_position(kp, round, &owner).unwrap();
        assert_eq!(
            e.owner_of(&Env::position_pda(&round, &owner)),
            delegation_id()
        );
    }
    // A delegated Market can no longer be finalized on Solana (it is not owned by the program).
    assert!(e.finalize_close_ix(round).is_err());
}

#[test]
fn a_position_can_only_be_delegated_by_its_owner_and_only_while_trading_is_possible() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_delegation() {
        return;
    }
    let (_w, round, case, kps) = scheduled(&mut e, 2);
    e.open_round_ix(round, case).unwrap();
    let a = pk(&kps[0].pubkey());
    let b = pk(&kps[1].pubkey());

    // B signs but names A's Position: the seeds do not match B, so it is rejected.
    assert!(e.delegate_position(&kps[1], round, &a).is_err());
    assert_eq!(e.owner_of(&Env::position_pda(&round, &a)), lineup::ID);

    // After the round ends there is nothing left to trade, so delegation is refused.
    e.set_time(1_240);
    assert_eq!(
        e.delegate_position(&kps[1], round, &b),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(e.owner_of(&Env::position_pda(&round, &b)), lineup::ID);
}

#[test]
fn close_market_is_refused_before_the_end_and_undelegate_position_guards_the_caller() {
    let Some(mut e) = Env::new() else { return };
    // LiteSVM has no magic program. Any executable at its address satisfies Anchor's account checks;
    // using this program's own binary means a real call into it fails with an unrelated error.
    e.svm
        .add_program_from_file(addr(&ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID), SO)
        .unwrap();
    let (_w, round, case, kps) = scheduled(&mut e, 1);
    e.open_round_ix(round, case).unwrap();
    e.set_time(1_100);
    let payer = Keypair::new();
    e.svm.airdrop(&payer.pubkey(), 5_000_000_000).unwrap();

    // close_market: trading is still on, so the guard fires before any magic-program call.
    let metas = lineup::accounts::CloseMarket {
        payer: pk(&payer.pubkey()),
        market: Env::market_pda(&round),
        magic_context: ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID,
        magic_program: ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::CloseMarket {}.data(), metas);
    assert_eq!(e.send(ix, &[&payer]), Err(code(LineupError::InvalidState)));
    assert_eq!(
        e.read::<Market>(&Env::market_pda(&round)).state,
        MarketState::Trading
    );

    // undelegate_position: a stranger may not do it before the end ...
    let owner = pk(&kps[0].pubkey());
    let metas = lineup::accounts::UndelegatePosition {
        payer: pk(&payer.pubkey()),
        position: Env::position_pda(&round, &owner),
        session_token: None,
        magic_context: ephemeral_rollups_sdk::consts::MAGIC_CONTEXT_ID,
        magic_program: ephemeral_rollups_sdk::consts::MAGIC_PROGRAM_ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(
        lineup::instruction::UndelegatePosition {}.data(),
        metas.clone(),
    );
    assert_eq!(e.send(ix, &[&payer]), Err(code(LineupError::Unauthorized)));

    // ... but after the end the same call passes the guard (it then fails only because LiteSVM has no
    // magic program, which is a different error).
    e.set_time(1_240);
    let ix = Env::ix(lineup::instruction::UndelegatePosition {}.data(), metas);
    let err = e.send(ix, &[&payer]).unwrap_err();
    assert_ne!(err, code(LineupError::Unauthorized));
}

// ---- session keys

const SESSION_SO: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/dumps/session_keys.so"
);

fn session_program() -> Pubkey {
    session_keys::ID
}

fn session_token_pda(signer: &Pubkey, authority: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[
            b"session_token_v2",
            lineup::ID.as_ref(),
            signer.as_ref(),
            authority.as_ref(),
        ],
        &session_program(),
    )
    .0
}

impl Env {
    fn with_session_program(&mut self) -> bool {
        if !std::path::Path::new(SESSION_SO).exists() {
            if std::env::var("LINEUP_SKIP_SBF_TESTS").is_ok() {
                eprintln!("skipping: {SESSION_SO} missing");
                return false;
            }
            panic!("{SESSION_SO} missing; dump it from devnet: solana program dump KeyspM2ssCJbqUhQ4k7sveSiY4WjnYsrXkC8oDbwde5 target/dumps/session_keys.so -u d");
        }
        self.svm
            .add_program_from_file(addr(&session_program()), SESSION_SO)
            .unwrap();
        true
    }

    /// The player approves `session` to trade for them until `valid_until`.
    fn create_session(
        &mut self,
        player: &Keypair,
        session: &Keypair,
        valid_until: i64,
    ) -> Result<(), u32> {
        let authority = pk(&player.pubkey());
        let signer = pk(&session.pubkey());
        let metas = vec![
            anchor_lang::prelude::AccountMeta::new(session_token_pda(&signer, &authority), false),
            anchor_lang::prelude::AccountMeta::new(signer, true),
            anchor_lang::prelude::AccountMeta::new(authority, true),
            anchor_lang::prelude::AccountMeta::new_readonly(authority, true),
            anchor_lang::prelude::AccountMeta::new_readonly(lineup::ID, false),
            anchor_lang::prelude::AccountMeta::new_readonly(anchor_lang::system_program::ID, false),
        ];
        let data = session_keys::instruction::CreateSessionV2 {
            top_up: Some(false),
            valid_until: Some(valid_until),
            lamports: None,
        }
        .data();
        let mut ix = Env::ix(data, metas);
        ix.program_id = addr(&session_program());
        self.send(ix, &[session, player])
    }

    /// Trades on `position_owner`'s Position signed by `signer`, with an optional session token.
    #[allow(clippy::too_many_arguments)]
    fn trade_signed(
        &mut self,
        round: Pubkey,
        signer: &Keypair,
        position_owner: &Pubkey,
        token: Option<Pubkey>,
        buy: bool,
        suspect: u8,
        shares: u64,
        limit: u64,
    ) -> Result<(), u32> {
        let metas = lineup::accounts::Trade {
            signer: pk(&signer.pubkey()),
            market: Env::market_pda(&round),
            position: Env::position_pda(&round, position_owner),
            session_token: token,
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
        let ix = Env::ix(data, metas);
        self.send(ix, &[signer])
    }
}

#[test]
fn a_session_key_can_trade_for_its_owner_and_nobody_else() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_session_program() {
        return;
    }
    let (_w, round, case, kps) = scheduled(&mut e, 2);
    e.open_round_ix(round, case).unwrap();
    e.set_time(1_100);
    let alice = pk(&kps[0].pubkey());
    let bob = pk(&kps[1].pubkey());
    let session = Keypair::new();
    e.svm.airdrop(&session.pubkey(), 1_000_000_000).unwrap();
    let sk = pk(&session.pubkey());
    e.create_session(&kps[0], &session, 1_100 + 3_600).unwrap();
    let token = session_token_pda(&sk, &alice);

    // With the token the session key buys and sells on Alice's Position.
    e.trade_signed(round, &session, &alice, Some(token), true, 1, 4 * U, 50 * U)
        .unwrap();
    let p: Position = e.read(&Env::position_pda(&round, &alice));
    assert_eq!(p.shares[1], 4 * U);
    assert_eq!(p.owner, alice);
    e.trade_signed(round, &session, &alice, Some(token), false, 1, U, 0)
        .unwrap();
    assert_eq!(
        e.read::<Position>(&Env::position_pda(&round, &alice))
            .shares[1],
        3 * U
    );

    // Without the token the same signer is a stranger.
    assert_eq!(
        e.trade_signed(round, &session, &alice, None, true, 1, U, 50 * U),
        Err(code(LineupError::Unauthorized))
    );
    // Alice's token does not unlock Bob's Position.
    let bob_before: Position = e.read(&Env::position_pda(&round, &bob));
    assert!(e
        .trade_signed(round, &session, &bob, Some(token), true, 1, U, 50 * U)
        .is_err());
    let bob_after: Position = e.read(&Env::position_pda(&round, &bob));
    assert_eq!(
        (bob_before.cash, bob_before.shares),
        (bob_after.cash, bob_after.shares)
    );
    // A different session key cannot borrow Alice's token.
    let thief = Keypair::new();
    e.svm.airdrop(&thief.pubkey(), 1_000_000_000).unwrap();
    assert!(e
        .trade_signed(round, &thief, &alice, Some(token), true, 1, U, 50 * U)
        .is_err());
    // The owner can still trade directly, without a token.
    e.trade_signed(round, &kps[0], &alice, None, true, 0, U, 50 * U)
        .unwrap();
}

#[test]
fn an_expired_session_token_stops_working() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_session_program() {
        return;
    }
    let (_w, round, case, kps) = scheduled(&mut e, 1);
    e.open_round_ix(round, case).unwrap();
    e.set_time(1_100);
    let alice = pk(&kps[0].pubkey());
    let session = Keypair::new();
    e.svm.airdrop(&session.pubkey(), 1_000_000_000).unwrap();
    e.create_session(&kps[0], &session, 1_150).unwrap();
    let token = session_token_pda(&pk(&session.pubkey()), &alice);

    e.trade_signed(round, &session, &alice, Some(token), true, 2, U, 50 * U)
        .unwrap();
    e.set_time(1_150); // valid_until is exclusive
    assert!(e
        .trade_signed(round, &session, &alice, Some(token), true, 2, U, 50 * U)
        .is_err());
    assert_eq!(
        e.read::<Position>(&Env::position_pda(&round, &alice))
            .shares[2],
        U
    );
}
