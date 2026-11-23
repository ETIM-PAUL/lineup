//! Phase 8 on the compiled program: finalize, reveal, claims, fees, refunds and the sweep, with real SPL
//! token accounts. Token balances are checked to the base unit, and total USDC is conserved.
//! See tests/common/mod.rs for how the harness works and what happens when the .so is missing.

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use lineup::{constants::*, error::LineupError, state::*};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_signer::Signer;

const DEPOSIT: u64 = 100 * U;
const START_USDC: u64 = 500 * U;
const TREASURY_USDC: u64 = 10_000 * U;
const END: i64 = START + 240;
/// Anchor framework codes.
const OWNED_BY_WRONG_PROGRAM: u32 = 3007;
const NOT_INITIALISED: u32 = 3012;
const SEEDS_MISMATCH: u32 = 2006;

struct Game {
    w: World,
    round: Pubkey,
    /// (keypair, usdc account): A holds the culprit, B backs a loser, C sells part, D never trades.
    players: Vec<(Keypair, Pubkey)>,
}

impl Env {
    fn game(&mut self) -> Game {
        self.game_bonded(0)
    }

    /// A game whose round pledges `bond` USDC of the operator's bond (and the bond holds twice that).
    fn game_bonded(&mut self, bond: u64) -> Game {
        let w = self.world(TREASURY_USDC);
        if bond > 0 {
            self.set_bond_per_round(bond).unwrap();
            self.fund_bond(&w, 2 * bond).unwrap();
        }
        let round = self.create_round(&w);
        self.set_time(600);
        let mut players = vec![];
        for _ in 0..4 {
            let (kp, ata) = self.player(&w, START_USDC);
            self.join(&w, round, &kp, ata, DEPOSIT).unwrap();
            players.push((kp, ata));
        }
        self.open_market(round);
        let mut r: Round = self.read(&round);
        r.state = RoundState::Open; // what `open_round` will do in phase 9
        self.write(&round, &r);
        self.set_time(1_100);
        Game { w, round, players }
    }

    /// A: 60 culprit shares + 20 of suspect 1. B: 40 of suspect 0. C: buys 50 culprit shares, sells 20. D: idle.
    fn trade_script(&mut self, g: &Game) {
        let r = g.round;
        let k = |i: usize| &g.players[i].0;
        self.trade(r, k(0), true, 2, 60 * U, u64::MAX).unwrap();
        self.trade(r, k(0), true, 1, 20 * U, u64::MAX).unwrap();
        self.trade(r, k(1), true, 0, 40 * U, u64::MAX).unwrap();
        self.trade(r, k(2), true, 2, 50 * U, u64::MAX).unwrap();
        self.trade(r, k(2), false, 2, 20 * U, 0).unwrap();
    }

    /// Stands in for `close_market` (phase 9): the Market is Closed and back on Solana.
    fn close_market(&mut self, round: Pubkey) {
        let key = Env::market_pda(&round);
        let mut m: Market = self.read(&key);
        m.state = MarketState::Closed;
        self.write(&key, &m);
        self.set_time(END + 1);
    }

    fn finalize_close(&mut self, round: Pubkey) -> Result<(), u32> {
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

    /// Seals the case, assigns it to the round (phase 10 will do this with the VRF).
    fn seal_and_assign(&mut self, round: Pubkey) -> Pubkey {
        let (cc, clues) = Env::sealed();
        let admin = self.admin_key();
        self.create_case_with(&admin, cc, clues).unwrap();
        let case_key = self.case_pda();
        let mut case: Case = self.read(&case_key);
        case.status = CaseStatus::Assigned;
        case.round = round;
        self.write(&case_key, &case);
        let mut r: Round = self.read(&round);
        r.case = case_key;
        self.write(&round, &r);
        case_key
    }

    fn claim(&mut self, round: Pubkey, kp: &Keypair, usdc: Pubkey) -> Result<(), u32> {
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::Claim {
            player,
            round,
            vault: Env::vault_pda(&round),
            player_usdc: usdc,
            position: Env::position_pda(&round, &player),
            receipt: Env::receipt_pda(&round, &player),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::Claim {}.data(), metas);
        self.send(ix, &[kp])
    }

    fn collect_fees(&mut self, round: Pubkey, w: &World) -> Result<(), u32> {
        let metas = lineup::accounts::CollectFees {
            config: self.config,
            round,
            vault: Env::vault_pda(&round),
            treasury: w.treasury,
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::CollectFees {}.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn set_bond_per_round(&mut self, per_round: u64) -> Result<(), u32> {
        let metas = lineup::accounts::SetBondPerRound {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            bond: Env::bond_pda(),
        }
        .to_account_metas(None);
        let ix = Env::ix(
            lineup::instruction::SetBondPerRound { per_round }.data(),
            metas,
        );
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn withdraw_bond(&mut self, w: &World, amount: u64) -> Result<(), u32> {
        let metas = lineup::accounts::WithdrawBond {
            admin: pk(&self.admin.pubkey()),
            config: self.config,
            bond: Env::bond_pda(),
            bond_vault: Env::bond_vault_pda(),
            treasury: w.treasury,
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::WithdrawBond { amount }.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn bond(&self) -> Bond {
        self.read(&Env::bond_pda())
    }

    fn open_refund(&mut self, round: Pubkey) -> Result<(), u32> {
        let metas = lineup::accounts::OpenRefund {
            config: self.config,
            round,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::OpenRefund {}.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn refund(&mut self, round: Pubkey, kp: &Keypair, usdc: Pubkey) -> Result<(), u32> {
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::Refund {
            player,
            round,
            vault: Env::vault_pda(&round),
            player_usdc: usdc,
            receipt: Env::receipt_pda(&round, &player),
            bond: Env::bond_pda(),
            bond_vault: Env::bond_vault_pda(),
            round_bond: Env::round_bond_pda(&round),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::Refund {}.data(), metas);
        self.send(ix, &[kp])
    }

    fn close_position(&mut self, round: Pubkey, kp: &Keypair) -> Result<(), u32> {
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::ClosePosition {
            player,
            round,
            position: Env::position_pda(&round, &player),
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::ClosePosition {}.data(), metas);
        self.send(ix, &[kp])
    }

    fn sweep_with(
        &mut self,
        round: Pubkey,
        treasury: Pubkey,
        rent_destination: Pubkey,
    ) -> Result<(), u32> {
        let metas = lineup::accounts::Sweep {
            config: self.config,
            round,
            vault: Env::vault_pda(&round),
            treasury,
            rent_destination,
            bond: Env::bond_pda(),
            round_bond: Env::round_bond_pda(&round),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(lineup::instruction::Sweep {}.data(), metas);
        let admin = self.admin_key();
        self.send(ix, &[&admin])
    }

    fn sweep(&mut self, round: Pubkey, w: &World) -> Result<(), u32> {
        let admin = pk(&self.admin.pubkey());
        self.sweep_with(round, w.treasury, admin)
    }

    fn exists(&self, key: &Pubkey) -> bool {
        self.svm
            .get_account(&addr(key))
            .is_some_and(|a| a.lamports > 0)
    }

    fn total_usdc(&self, g: &Game) -> u64 {
        let vault = Env::vault_pda(&g.round);
        let v = if self.exists(&vault) {
            self.token_balance(&vault)
        } else {
            0
        };
        self.token_balance(&g.w.treasury)
            + v
            + g.players
                .iter()
                .map(|(_, a)| self.token_balance(a))
                .sum::<u64>()
    }
}

fn positions(e: &Env, g: &Game) -> Vec<Position> {
    g.players
        .iter()
        .map(|(kp, _)| e.read(&Env::position_pda(&g.round, &pk(&kp.pubkey()))))
        .collect()
}

// ---------------------------------------------------------------- the happy path: winners, losers, partial sellers

#[test]
fn a_full_round_pays_winners_losers_and_partial_sellers_exactly_and_the_house_leftover_is_exact() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    let total_before = e.total_usdc(&g);
    e.trade_script(&g);
    e.close_market(g.round);
    assert_eq!(e.finalize_close(g.round), Ok(()));
    let r: Round = e.read(&g.round);
    let m: Market = e.read(&Env::market_pda(&g.round));
    assert_eq!(r.state, RoundState::Closed);
    assert_eq!(
        (r.final_q, r.final_collected, r.final_fees),
        (m.q, m.collected, m.fees)
    );

    let case = e.seal_and_assign(g.round);
    e.set_time(END + 60);
    assert_eq!(e.reveal(case, g.round, CULPRIT, CULPRIT_SALT), Ok(()));
    let r: Round = e.read(&g.round);
    assert_eq!((r.state, r.winner), (RoundState::Revealed, CULPRIT));
    assert_eq!(r.payout_budget, SEED + 4 * DEPOSIT - m.fees);

    // Fees go to the treasury once.
    let treasury_before = e.token_balance(&g.w.treasury);
    assert_eq!(e.collect_fees(g.round, &g.w), Ok(()));
    assert_eq!(e.token_balance(&g.w.treasury), treasury_before + m.fees);
    assert_eq!(
        e.collect_fees(g.round, &g.w),
        Err(code(LineupError::AlreadySettled))
    );

    // Claims: A holds 60 culprit shares, B backed a loser, C kept 30 culprit shares, D never traded.
    let pos = positions(&e, &g);
    let expected: Vec<u64> = pos
        .iter()
        .map(|p| p.cash + p.shares[CULPRIT as usize])
        .collect();
    assert_eq!(pos[0].shares[CULPRIT as usize], 60 * U);
    assert_eq!(pos[1].shares[CULPRIT as usize], 0);
    assert_eq!(pos[2].shares[CULPRIT as usize], 30 * U);
    assert_eq!((pos[3].cash, pos[3].shares), (DEPOSIT, [0; 4]));

    for (i, (kp, ata)) in g.players.iter().enumerate() {
        let sol_before = e.svm.get_balance(&kp.pubkey()).unwrap();
        let usdc_before = e.token_balance(ata);
        assert_eq!(e.claim(g.round, kp, *ata), Ok(()), "player {i}");
        assert_eq!(
            e.token_balance(ata),
            usdc_before + expected[i],
            "player {i} paid exactly cash + $1 per winning share"
        );
        let me = pk(&kp.pubkey());
        assert!(
            !e.exists(&Env::position_pda(&g.round, &me)),
            "position closed"
        );
        assert!(
            !e.exists(&Env::receipt_pda(&g.round, &me)),
            "receipt closed"
        );
        assert!(
            e.svm.get_balance(&kp.pubkey()).unwrap() > sol_before,
            "rent came back to the player"
        );
        assert_eq!(
            e.claim(g.round, kp, *ata),
            Err(NOT_INITIALISED),
            "a second claim finds nothing"
        );
    }
    eprintln!("claim used {} compute units", e.last_cu);
    assert!(e.last_cu < 100_000);

    // The winner profits, the loser loses, the idle player is whole, the partial seller is in between.
    let net = |i: usize| e.token_balance(&g.players[i].1) as i128 - START_USDC as i128;
    assert!(
        net(0) > 0 || net(2) > 0,
        "someone holding the culprit made money"
    );
    assert!(
        net(1) < 0,
        "the loser lost money (cash left after losing buys)"
    );
    assert_eq!(net(3), 0, "an idle player gets exactly their deposit back");

    let r: Round = e.read(&g.round);
    assert_eq!(r.paid_out, expected.iter().sum::<u64>());
    assert!(r.paid_out <= r.payout_budget);

    // The sweep waits for the claim window, then takes exactly the house leftover.
    assert_eq!(
        e.sweep(g.round, &g.w),
        Err(code(LineupError::ClaimWindowOpen))
    );
    e.set_time(r.claim_deadline);
    let vault = Env::vault_pda(&g.round);
    let leftover = e.token_balance(&vault);
    assert_eq!(
        leftover,
        SEED + m.collected - m.q[CULPRIT as usize],
        "leftover = seed + collected - q[winner]"
    );
    let admin_sol = e.svm.get_balance(&e.admin.pubkey()).unwrap();
    assert_eq!(e.sweep(g.round, &g.w), Ok(()));
    assert_eq!(
        e.token_balance(&g.w.treasury),
        treasury_before + m.fees + leftover
    );
    assert!(!e.exists(&vault), "the vault is closed");
    assert!(
        e.svm.get_balance(&e.admin.pubkey()).unwrap() > admin_sol - 10_000,
        "its rent went to the admin"
    );
    assert_eq!(e.read::<Round>(&g.round).state, RoundState::Settled);
    assert_eq!(
        e.total_usdc(&g),
        total_before,
        "not one base unit of USDC was created or lost"
    );
    assert_eq!(
        e.sweep(g.round, &g.w),
        Err(NOT_INITIALISED),
        "only once: the vault is gone"
    );
}

#[test]
fn unclaimed_winnings_are_forfeited_to_the_treasury_after_the_window() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();
    let r: Round = e.read(&g.round);

    // Only D claims, inside the window. A, B and C do not.
    let (kp_d, ata_d) = (&g.players[3].0, g.players[3].1);
    assert_eq!(e.claim(g.round, kp_d, ata_d), Ok(()));
    e.set_time(r.claim_deadline);
    let (kp_a, ata_a) = (&g.players[0].0, g.players[0].1);
    assert_eq!(
        e.claim(g.round, kp_a, ata_a),
        Err(code(LineupError::ClaimWindowClosed)),
        "too late"
    );
    let total_before = e.total_usdc(&g);
    assert_eq!(e.sweep(g.round, &g.w), Ok(()));
    assert_eq!(
        e.total_usdc(&g),
        total_before,
        "the forfeited funds moved to the treasury, nothing vanished"
    );
    assert!(!e.exists(&Env::vault_pda(&g.round)));

    // After the sweep the positions can be closed for their rent.
    assert_eq!(e.close_position(g.round, kp_a), Ok(()));
    assert!(!e.exists(&Env::position_pda(&g.round, &pk(&kp_a.pubkey()))));
}

// ---------------------------------------------------------------- the refund path

#[test]
fn if_nobody_reveals_every_player_gets_their_full_deposit_back_and_the_house_only_its_seed() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    let total_before = e.total_usdc(&g);
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    e.seal_and_assign(g.round);

    // Refunds are not open until the reveal deadline has passed.
    let key = Env::round_pda(0);
    let (kp_a, ata_a) = (&g.players[0].0, g.players[0].1);
    assert_eq!(
        e.refund(key, kp_a, ata_a),
        Err(code(LineupError::InvalidState)),
        "round is Closed, not Refund"
    );
    e.set_time(END + 600);
    assert_eq!(
        e.open_refund(key),
        Err(code(LineupError::RefundTooEarly)),
        "not strictly after the timeout"
    );
    e.set_time(END + 601);
    assert_eq!(e.open_refund(key), Ok(()));
    let r: Round = e.read(&key);
    assert_eq!(r.state, RoundState::Refund);
    assert_eq!(
        e.open_refund(key),
        Err(code(LineupError::InvalidState)),
        "only once"
    );

    // Too late to reveal now.
    let case = e.case_pda();
    assert_eq!(
        e.reveal(case, key, CULPRIT, CULPRIT_SALT),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(
        e.collect_fees(key, &g.w),
        Err(code(LineupError::InvalidState)),
        "no fees are taken from a refunded round"
    );

    // Everyone, whatever they traded, gets back exactly what they deposited.
    for (i, (kp, ata)) in g.players.iter().enumerate() {
        assert_eq!(e.refund(key, kp, *ata), Ok(()), "player {i}");
        assert_eq!(
            e.token_balance(ata),
            START_USDC,
            "player {i} is back to where they started"
        );
        assert!(!e.exists(&Env::receipt_pda(&key, &pk(&kp.pubkey()))));
        assert_eq!(
            e.refund(key, kp, *ata),
            Err(NOT_INITIALISED),
            "no double refund"
        );
        assert_eq!(
            e.close_position(key, kp),
            Ok(()),
            "and the position rent can be reclaimed"
        );
    }
    assert_eq!(e.read::<Round>(&key).paid_out, 4 * DEPOSIT);
    assert_eq!(
        e.token_balance(&Env::vault_pda(&key)),
        SEED,
        "only the house seed is left"
    );

    e.set_time(e.read::<Round>(&key).claim_deadline);
    assert_eq!(e.sweep(key, &g.w), Ok(()));
    assert_eq!(
        e.token_balance(&g.w.treasury),
        TREASURY_USDC,
        "the house is exactly whole: the seed came back, nothing else moved"
    );
    assert_eq!(e.total_usdc(&g), total_before);
}

#[test]
fn a_reveal_that_would_break_the_solvency_bound_sends_the_round_to_refund_and_players_are_made_whole(
) {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    // Corrupt the finalised state so q[winner] exceeds seed + collected.
    let mut r: Round = e.read(&g.round);
    r.final_q[CULPRIT as usize] = SEED + r.final_collected + 1;
    e.write(&g.round, &r);

    assert_eq!(e.reveal(case, g.round, CULPRIT, CULPRIT_SALT), Ok(()));
    let r: Round = e.read(&g.round);
    assert_eq!((r.state, r.winner), (RoundState::Refund, NO_WINNER));
    for (kp, ata) in &g.players {
        assert_eq!(e.refund(g.round, kp, *ata), Ok(()));
        assert_eq!(e.token_balance(ata), START_USDC);
    }
}

// ---------------------------------------------------------------- failure paths

#[test]
fn nothing_can_be_claimed_before_the_reveal_or_by_the_wrong_person() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    let (kp_a, ata_a) = (&g.players[0].0, g.players[0].1);
    for st in [RoundState::Open, RoundState::Closed] {
        let mut r: Round = e.read(&g.round);
        r.state = st;
        e.write(&g.round, &r);
        assert_eq!(
            e.claim(g.round, kp_a, ata_a),
            Err(code(LineupError::InvalidState)),
            "{st:?}"
        );
    }
    let mut r: Round = e.read(&g.round);
    r.state = RoundState::Open; // back to Open, then close it for real
    e.write(&g.round, &r);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();

    // B tries to claim with A's position address.
    let (kp_b, ata_b) = (&g.players[1].0, g.players[1].1);
    let metas = lineup::accounts::Claim {
        player: pk(&kp_b.pubkey()),
        round: g.round,
        vault: Env::vault_pda(&g.round),
        player_usdc: ata_b,
        position: Env::position_pda(&g.round, &pk(&kp_a.pubkey())),
        receipt: Env::receipt_pda(&g.round, &pk(&kp_b.pubkey())),
        token_program: anchor_spl::token::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::Claim {}.data(), metas);
    assert_eq!(e.send(ix, &[kp_b]), Err(SEEDS_MISMATCH));

    // A stranger with no position cannot claim.
    let (stranger, s_ata) = e.player(&g.w, 0);
    assert_eq!(e.claim(g.round, &stranger, s_ata), Err(NOT_INITIALISED));

    // Paying into someone else's USDC account is impossible: the token account must belong to the claimer.
    let metas = lineup::accounts::Claim {
        player: pk(&kp_a.pubkey()),
        round: g.round,
        vault: Env::vault_pda(&g.round),
        player_usdc: ata_b,
        position: Env::position_pda(&g.round, &pk(&kp_a.pubkey())),
        receipt: Env::receipt_pda(&g.round, &pk(&kp_a.pubkey())),
        token_program: anchor_spl::token::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::Claim {}.data(), metas);
    assert!(
        e.send(ix, &[kp_a]).is_err(),
        "payout account must be owned by the claimer"
    );
    assert_eq!(
        e.token_balance(&ata_b),
        START_USDC - DEPOSIT,
        "nothing moved"
    );
}

#[test]
fn a_position_that_is_still_delegated_cannot_claim() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();

    let (kp, ata) = (&g.players[0].0, g.players[0].1);
    let key = Env::position_pda(&g.round, &pk(&kp.pubkey()));
    let delegation = ephemeral_rollups_sdk::consts::DELEGATION_PROGRAM_ID;
    let mut acct: Account = e.svm.get_account(&addr(&key)).unwrap();
    acct.owner = addr(&delegation); // while delegated, the delegation program owns it
    e.svm.set_account(addr(&key), acct.clone()).unwrap();
    let before = e.token_balance(&ata);
    assert_eq!(e.claim(g.round, kp, ata), Err(OWNED_BY_WRONG_PROGRAM));
    assert_eq!(e.token_balance(&ata), before);

    // Once it is back on Solana, the claim works.
    acct.owner = addr(&lineup::ID);
    e.svm.set_account(addr(&key), acct).unwrap();
    assert_eq!(e.claim(g.round, kp, ata), Ok(()));
}

#[test]
fn the_payout_budget_stops_a_corrupted_position_from_draining_the_vault() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();

    // Simulate a bug that minted cash: a position claiming far more than the whole vault holds.
    let (kp, ata) = (&g.players[3].0, g.players[3].1);
    let key = Env::position_pda(&g.round, &pk(&kp.pubkey()));
    let mut p: Position = e.read(&key);
    p.cash = 1_000_000 * U;
    e.write(&key, &p);
    let vault_before = e.token_balance(&Env::vault_pda(&g.round));
    assert_eq!(
        e.claim(g.round, kp, ata),
        Err(code(LineupError::SolvencyViolation))
    );
    assert_eq!(
        e.token_balance(&Env::vault_pda(&g.round)),
        vault_before,
        "the vault is untouched"
    );
    assert_eq!(e.read::<Round>(&g.round).paid_out, 0);
}

#[test]
fn finalize_close_needs_a_closed_market_after_the_end_for_the_right_round() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);

    // Market still trading.
    e.set_time(END + 1);
    assert_eq!(
        e.finalize_close(g.round),
        Err(code(LineupError::InvalidState))
    );
    // Market closed, but the clock says the round is not over.
    let key = Env::market_pda(&g.round);
    let mut m: Market = e.read(&key);
    m.state = MarketState::Closed;
    e.write(&key, &m);
    e.set_time(END - 1);
    assert_eq!(
        e.finalize_close(g.round),
        Err(code(LineupError::InvalidState))
    );
    // Market of another round.
    let other = Env::round_pda(5);
    let metas = lineup::accounts::FinalizeClose {
        round: g.round,
        market: Env::market_pda(&other),
        config: e.config,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::FinalizeClose {}.data(), metas);
    let admin = e.admin_key();
    e.set_time(END + 1);
    assert!(e.send(ix, &[&admin]).is_err());
    // A Market with inflated numbers cannot be finalised.
    let mut bad: Market = e.read(&key);
    bad.collected = 10_000 * U;
    e.write(&key, &bad);
    assert_eq!(
        e.finalize_close(g.round),
        Err(code(LineupError::SolvencyViolation))
    );
    assert_eq!(
        e.read::<Round>(&g.round).state,
        RoundState::Open,
        "failed finalisation changes nothing"
    );
    // The honest Market finalises, once.
    e.write(&key, &m);
    assert_eq!(e.finalize_close(g.round), Ok(()));
    assert_eq!(
        e.finalize_close(g.round),
        Err(code(LineupError::InvalidState))
    );
}

#[test]
fn the_sweep_and_the_fee_collection_are_locked_to_the_right_accounts_and_times() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    let admin = pk(&e.admin.pubkey());

    // Nothing to collect or sweep before a reveal or refund.
    assert_eq!(
        e.collect_fees(g.round, &g.w),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(e.sweep(g.round, &g.w), Err(code(LineupError::InvalidState)));

    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();
    let r: Round = e.read(&g.round);
    e.set_time(r.claim_deadline);

    // Wrong treasury account (same mint, different owner) and a redirected rent destination are refused.
    let thief = Pubkey::new_unique();
    let thief_ata = e.create_token_account(&g.w.mint, &thief, 0);
    assert_eq!(
        e.sweep_with(g.round, thief_ata, admin),
        Err(code(LineupError::BadConfig))
    );
    assert_eq!(
        e.sweep_with(g.round, g.w.treasury, thief),
        Err(code(LineupError::Unauthorized))
    );
    let metas = lineup::accounts::CollectFees {
        config: e.config,
        round: g.round,
        vault: Env::vault_pda(&g.round),
        treasury: thief_ata,
        token_program: anchor_spl::token::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::CollectFees {}.data(), metas);
    let a = e.admin_key();
    assert_eq!(e.send(ix, &[&a]), Err(code(LineupError::BadConfig)));
    assert_eq!(e.token_balance(&thief_ata), 0);
    assert_eq!(e.sweep(g.round, &g.w), Ok(()));
}

#[test]
fn positions_can_only_be_closed_after_a_refund_or_settlement() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game();
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();
    let (kp, ata) = (&g.players[0].0, g.players[0].1);
    // While Revealed the position is the claim ticket: closing it would forfeit the winnings.
    assert_eq!(
        e.close_position(g.round, kp),
        Err(code(LineupError::InvalidState))
    );
    assert_eq!(
        e.claim(g.round, kp, ata),
        Ok(()),
        "and the claim still works"
    );
    // Someone else's position cannot be closed.
    let (other, _) = &g.players[1];
    let metas = lineup::accounts::ClosePosition {
        player: pk(&other.pubkey()),
        round: g.round,
        position: Env::position_pda(&g.round, &pk(&g.players[2].0.pubkey())),
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::ClosePosition {}.data(), metas);
    assert_eq!(e.send(ix, &[other]), Err(SEEDS_MISMATCH));
}

// ---- operator bond

const BOND: u64 = 40 * U;

#[test]
fn a_round_pledges_part_of_the_bond_and_the_pledge_cannot_be_withdrawn() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game_bonded(BOND);
    let rb: RoundBond = e.read(&Env::round_bond_pda(&g.round));
    assert_eq!((rb.pledge, rb.left), (BOND, BOND));
    assert_eq!(e.bond().reserved, BOND);
    let vault = Env::bond_vault_pda();
    assert_eq!(e.token_balance(&vault), 2 * BOND);

    // Only the unpledged half can leave.
    assert_eq!(
        e.withdraw_bond(&g.w, BOND + 1),
        Err(code(LineupError::BondLocked))
    );
    assert_eq!(e.withdraw_bond(&g.w, BOND), Ok(()));
    assert_eq!(e.token_balance(&vault), BOND);
    assert_eq!(e.withdraw_bond(&g.w, 1), Err(code(LineupError::BondLocked)));

    // With nothing free, a second round cannot be created.
    let admin = e.admin_key();
    assert_eq!(
        e.create_round_as(&g.w, &admin, START + 1_000),
        Err(code(LineupError::BondTooLow))
    );
    // A stranger cannot touch the bond at all.
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    let metas = lineup::accounts::WithdrawBond {
        admin: pk(&stranger.pubkey()),
        config: e.config,
        bond: Env::bond_pda(),
        bond_vault: vault,
        treasury: g.w.treasury,
        token_program: anchor_spl::token::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(
        lineup::instruction::WithdrawBond { amount: 1 }.data(),
        metas,
    );
    assert_eq!(
        e.send(ix, &[&stranger]),
        Err(code(LineupError::Unauthorized))
    );
}

#[test]
fn a_reveal_releases_the_pledge_and_the_refund_pays_no_bonus_afterwards() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game_bonded(BOND);
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();
    assert_eq!(e.bond().reserved, 0);
    assert_eq!(e.read::<RoundBond>(&Env::round_bond_pda(&g.round)).left, 0);
    // Everything is free again, so the admin can take it all back.
    assert_eq!(e.withdraw_bond(&g.w, 2 * BOND), Ok(()));
}

#[test]
fn a_round_that_is_never_revealed_pays_its_players_from_the_bond_by_deposit() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game_bonded(BOND);
    // Uneven deposits are covered by the equal-deposit game; here all four put in DEPOSIT, so each share is a quarter.
    e.set_time(END + 600 + 10); // past the reveal timeout with no reveal
    assert_eq!(e.open_refund(g.round), Ok(()));

    let vault = Env::bond_vault_pda();
    for (i, (kp, ata)) in g.players.iter().enumerate() {
        let before = e.token_balance(ata);
        assert_eq!(e.refund(g.round, kp, *ata), Ok(()));
        // The deposit back, plus a quarter of the bond.
        assert_eq!(
            e.token_balance(ata),
            before + DEPOSIT + BOND / 4,
            "player {i}"
        );
        assert!(
            e.token_balance(&vault) >= e.bond().reserved,
            "the vault always covers what is pledged"
        );
    }
    assert_eq!(
        e.token_balance(&vault),
        BOND,
        "the half that was never pledged is still there"
    );
    assert_eq!(e.bond().reserved, 0);
    assert_eq!(e.read::<RoundBond>(&Env::round_bond_pda(&g.round)).left, 0);
    // Same player cannot collect twice.
    assert_eq!(
        e.refund(g.round, &g.players[0].0, g.players[0].1),
        Err(NOT_INITIALISED)
    );
}

#[test]
fn bond_nobody_collects_goes_back_to_the_bond_when_the_round_is_swept() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game_bonded(BOND);
    e.set_time(END + 600 + 10);
    e.open_refund(g.round).unwrap();
    // Two of four players refund; the other two never show up.
    for i in 0..2 {
        let (kp, ata) = &g.players[i];
        e.refund(g.round, kp, *ata).unwrap();
    }
    let vault = Env::bond_vault_pda();
    assert_eq!(e.token_balance(&vault), 2 * BOND - BOND / 2);
    assert_eq!(
        e.bond().reserved,
        BOND / 2,
        "half of the pledge is still owed"
    );

    e.set_time(e.read::<Round>(&g.round).claim_deadline + 1);
    assert_eq!(e.sweep(g.round, &g.w), Ok(()));
    assert_eq!(e.bond().reserved, 0);
    assert_eq!(e.read::<RoundBond>(&Env::round_bond_pda(&g.round)).left, 0);
    // The unclaimed half is free for the admin again.
    assert_eq!(e.withdraw_bond(&g.w, e.token_balance(&vault)), Ok(()));
    assert_eq!(e.token_balance(&vault), 0);
}

#[test]
fn a_solvency_refund_after_a_reveal_pays_no_bonus() {
    let Some(mut e) = Env::new() else { return };
    let g = e.game_bonded(BOND);
    e.trade_script(&g);
    e.close_market(g.round);
    e.finalize_close(g.round).unwrap();
    // Corrupt the final numbers so the solvency bound fails at reveal.
    let mut r: Round = e.read(&g.round);
    r.final_q[CULPRIT as usize] = u64::MAX / 2;
    e.write(&g.round, &r);
    let case = e.seal_and_assign(g.round);
    e.reveal(case, g.round, CULPRIT, CULPRIT_SALT).unwrap();
    assert_eq!(e.read::<Round>(&g.round).state, RoundState::Refund);
    let (kp, ata) = &g.players[0];
    let before = e.token_balance(ata);
    e.refund(g.round, kp, *ata).unwrap();
    assert_eq!(
        e.token_balance(ata),
        before + DEPOSIT,
        "the operator revealed, so its bond is not touched"
    );
    assert_eq!(e.token_balance(&Env::bond_vault_pda()), 2 * BOND);
}
