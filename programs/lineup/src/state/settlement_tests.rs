//! Whole-round simulations of settlement (phase 8): deposits, random trading, close, reveal, claims.
//! They check the exact money identity, not just "no insolvency":
//!
//!   vault          = seed + deposits
//!   winners paid   = sum(cash) + q[winner]
//!   fees           -> treasury
//!   house leftover = vault - payouts - fees = seed + collected - q[winner]   (>= 0 by invariant I3)

use super::*;
use crate::constants::*;
use crate::error::LineupError;
use crate::math::seed_amount;
use anchor_lang::prelude::Pubkey;

const U: u64 = SHARE_UNIT;

struct Rng(u64);
impl Rng {
    fn next(&mut self) -> u64 {
        self.0 ^= self.0 << 13;
        self.0 ^= self.0 >> 7;
        self.0 ^= self.0 << 17;
        self.0
    }
    fn below(&mut self, n: u64) -> u64 {
        self.next() % n
    }
}

struct Played {
    round: Round,
    market: Market,
    positions: Vec<Position>,
    seed: u64,
    deposits: u64,
    /// What each player deposited, in the same order as `positions` (their Receipts).
    deposited: Vec<u64>,
    /// Shares each player sold per suspect over the round.
    sold: Vec<[u64; NUM_SUSPECTS]>,
}

/// Plays a random round up to the close: returns the Round (Open) and the final Market.
fn play(rng: &mut Rng, b_usdc: u64, players: usize, trades: usize) -> Played {
    let seed = seed_amount(b_usdc).unwrap();
    let round_key = Pubkey::new_unique();
    let mut round = Round {
        round_id: 1,
        case: Pubkey::new_unique(),
        state: RoundState::Open,
        er_validator: Pubkey::default(),
        seed_amount: seed,
        start_ts: 1_000,
        end_ts: 1_240,
        claim_deadline: 0,
        total_deposited: 0,
        players: 0,
        final_q: [0; NUM_SUSPECTS],
        final_collected: 0,
        final_fees: 0,
        winner: NO_WINNER,
        payout_budget: 0,
        paid_out: 0,
        fees_collected: false,
        bump: 0,
        vault_bump: 0,
    };
    let mut market = Market {
        round: round_key,
        case_id: [0; 16],
        state: MarketState::Trading,
        b_usdc,
        fee_bps: 100,
        min_trade: U,
        max_trade: 100 * U,
        clue_pause_secs: 5,
        clue_interval_secs: 30,
        start_ts: 1_000,
        end_ts: 1_240,
        pause_until: 0,
        q: [0; NUM_SUSPECTS],
        collected: 0,
        fees: 0,
        next_clue: 8,
        clue_commits: [[0; 32]; CLUE_COUNT],
        clue_len: [0; CLUE_COUNT],
        clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
        trades: 0,
        bump: 0,
    };
    let mut positions = vec![];
    let mut deposited = vec![];
    for _ in 0..players {
        let deposit = (10 + rng.below(491)) * U;
        deposited.push(deposit);
        round.total_deposited += deposit;
        round.players += 1;
        positions.push(Position::new(
            round_key,
            Pubkey::new_unique(),
            round.end_ts,
            deposit,
            0,
        ));
    }
    let mut sold = vec![[0u64; NUM_SUSPECTS]; players];
    let favourite = rng.below(4) as usize;
    for _ in 0..trades {
        let who = rng.below(players as u64) as usize;
        let p = &mut positions[who];
        let i = if rng.below(100) < 55 {
            favourite
        } else {
            rng.below(4) as usize
        } as u8;
        let shares = (1 + rng.below(40)) * U;
        if rng.below(100) < 65 {
            let _ = market.buy(p, i, shares, u64::MAX, 1_100);
        } else if market.sell(p, i, shares, 0, 1_100).is_ok() {
            sold[who][i as usize] += shares;
        }
    }
    market.state = MarketState::Closed;
    let deposits = round.total_deposited;
    Played {
        round,
        market,
        positions,
        seed,
        deposits,
        deposited,
        sold,
    }
}

#[test]
fn every_winner_loser_and_partial_seller_is_paid_exactly_and_the_house_leftover_is_exact() {
    let mut rng = Rng(0x00c0_ffee_5eed_0001);
    let (mut winners, mut losers, mut partial, mut rounds_house_won, mut rounds_house_lost) =
        (0, 0, 0, 0, 0);
    for round_no in 0..400 {
        let b = [50, 100, 200][rng.below(3) as usize] * U;
        let players = 5 + rng.below(40) as usize;
        let trades = 300 + rng.below(1_500) as usize;
        let mut g = play(&mut rng, b, players, trades);

        g.round.finalize(&g.market).unwrap();
        let culprit = rng.below(4) as u8;
        assert_eq!(
            g.round.apply_reveal(culprit, 2_000, 604_800),
            Ok(RevealOutcome::Paid),
            "round {round_no}"
        );
        assert_eq!(g.round.state, RoundState::Revealed);

        let fees = g.round.fees_due().unwrap();
        g.round.fees_collected = true;
        assert_eq!(fees, g.market.fees);

        let vault = g.seed + g.deposits;
        let mut paid_total = 0u64;
        for (idx, p) in g.positions.iter().enumerate() {
            let payout = p.claim_payout(culprit).unwrap();
            g.round.settle_claim(payout, 3_000).unwrap();
            paid_total += payout;
            let held = p.shares[culprit as usize];
            let sold_winner = g.sold[idx][culprit as usize] > 0;
            if held > 0 && sold_winner {
                partial += 1; // held the culprit but sold some of it: paid only for what is left
            } else if held > 0 {
                winners += 1;
            } else {
                losers += 1;
            }
            // A loser keeps exactly their leftover cash and nothing else; a holder is paid $1 per share on top.
            assert_eq!(payout, p.cash + held);
        }
        assert_eq!(g.round.paid_out, paid_total);
        assert!(
            paid_total <= g.round.payout_budget,
            "I4 holds: payouts stay inside the budget"
        );

        // Exact accounting identity.
        let leftover = vault - paid_total - fees;
        let q_w = g.market.q[culprit as usize];
        assert_eq!(
            leftover as i128,
            g.seed as i128 + g.market.collected as i128 - q_w as i128,
            "house leftover must equal seed + collected - q[winner] (round {round_no})"
        );
        assert!(
            g.seed + g.market.collected >= q_w,
            "I3: the house never owes more than the vault holds"
        );
        if (g.market.collected as i128) + (fees as i128) >= q_w as i128 {
            rounds_house_won += 1;
        } else {
            rounds_house_lost += 1;
        }

        // After the window, the sweep takes exactly the leftover and settles the round.
        assert_eq!(
            g.round.settle(g.round.claim_deadline - 1),
            Err(LineupError::ClaimWindowOpen)
        );
        assert_eq!(g.round.settle(g.round.claim_deadline), Ok(()));
        assert_eq!(g.round.state, RoundState::Settled);
    }
    eprintln!(
        "400 rounds: {winners} winners, {partial} partial sellers (held some culprit shares after selling others), {losers} losers; \
         house net positive in {rounds_house_won} rounds, negative in {rounds_house_lost} (never below -seed)"
    );
    assert!(
        winners > 500 && losers > 500 && partial > 500,
        "the run must cover winners, losers and partial sellers"
    );
}

#[test]
fn a_one_sided_round_can_cost_the_house_but_never_more_than_the_seed() {
    // Everyone piles into the guilty suspect: the worst case for the house.
    let mut rng = Rng(0x0bad_5eed_0000_0002);
    let b = 100 * U;
    let mut g = play(&mut rng, b, 20, 0);
    let culprit = 2usize;
    g.market.state = MarketState::Trading; // `play` closed it; reopen so the pile-in can happen
    for p in g.positions.iter_mut() {
        for _ in 0..40 {
            if g.market
                .buy(p, culprit as u8, 20 * U, u64::MAX, 1_100)
                .is_err()
            {
                break;
            }
        }
    }
    g.market.state = MarketState::Closed;
    assert!(
        g.market.q[culprit] > 100 * U,
        "the pile-in must actually happen: q = {}",
        g.market.q[culprit]
    );
    g.round.finalize(&g.market).unwrap();
    g.round.apply_reveal(culprit as u8, 2_000, 100).unwrap();
    let fees = g.round.fees_due().unwrap();
    let paid: u64 = g
        .positions
        .iter()
        .map(|p| p.claim_payout(culprit as u8).unwrap())
        .sum();
    let vault = g.seed + g.deposits;
    let leftover = vault - paid - fees;
    let house_pnl = leftover as i128 + fees as i128 - g.seed as i128; // what the treasury gains net of its seed
    assert!(
        house_pnl >= -(g.seed as i128),
        "the house loses at most the seed: {house_pnl}"
    );
    assert!(
        house_pnl <= 0,
        "when every share is on the culprit the house cannot profit from trading: {house_pnl}"
    );
    eprintln!(
        "one-sided round: house net {house_pnl} units (seed {})",
        g.seed
    );
}

#[test]
fn the_refund_path_returns_every_deposit_in_full_and_the_house_gets_only_its_seed_back() {
    let mut rng = Rng(0x0000_7e57_0000_0003);
    for round_no in 0..200 {
        let b = [50, 100, 200][rng.below(3) as usize] * U;
        let players = 5 + rng.below(40) as usize;
        let trades = 300 + rng.below(1_500) as usize;
        let mut g = play(&mut rng, b, players, trades);
        // The market closed on the rollup, but nobody ever reveals (or the rollup never returned it).
        let stage = rng.below(3);
        if stage >= 1 {
            g.round.state = RoundState::Open;
        }
        if stage == 2 {
            g.round.finalize(&g.market).unwrap();
        }
        assert_eq!(
            g.round.open_refund(1_240 + 600, 600, 604_800),
            Err(LineupError::RefundTooEarly)
        );
        g.round.open_refund(1_240 + 601, 600, 604_800).unwrap();
        assert_eq!(g.round.state, RoundState::Refund);

        // Every player gets their deposit back, whatever they traded (refunds ignore trading entirely).
        let vault = g.seed + g.deposits;
        let mut refunded = 0u64;
        for d in &g.deposited {
            g.round.settle_refund(*d, 1_240 + 700).unwrap();
            refunded += d;
        }
        assert_eq!(refunded, g.round.total_deposited);
        assert_eq!(
            g.round.settle_refund(1, 1_240 + 700),
            Err(LineupError::SolvencyViolation),
            "round {round_no}: cannot refund more than was deposited"
        );
        let leftover = vault - refunded;
        assert_eq!(
            leftover, g.seed,
            "after all refunds only the house seed is left, fees included in the refunds"
        );
        assert_eq!(
            g.round.fees_due(),
            Err(LineupError::InvalidState),
            "no fees are taken from a refunded round"
        );
        assert_eq!(g.round.settle(g.round.claim_deadline), Ok(()));
    }
}
