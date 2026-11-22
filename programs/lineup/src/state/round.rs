use crate::constants::*;
use crate::error::LineupError;
use crate::math::{lmsr_bound_ok, payout_budget};
use crate::state::{Market, MarketState};
use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum RoundState {
    Scheduled,
    Open,
    Closed,
    Revealed,
    Refund,
    Settled,
}

impl RoundState {
    /// The transitions in the phase 4 state diagram. Everything else is rejected.
    pub fn can_transition_to(self, next: RoundState) -> bool {
        use RoundState::*;
        matches!(
            (self, next),
            (Scheduled, Open)
                | (Scheduled, Refund)
                | (Open, Closed)
                | (Open, Refund)
                | (Closed, Revealed)
                | (Closed, Refund)
                | (Revealed, Settled)
                | (Refund, Settled)
        )
    }
}

/// Durable lifecycle and money record. Stays on Solana, never delegated. PDA `["round", round_id]`.
/// The Vault token account lives at `["vault", round]` with this account as its authority.
#[account]
#[derive(InitSpace)]
pub struct Round {
    pub round_id: u64,
    pub case: Pubkey,
    pub state: RoundState,
    pub er_validator: Pubkey,
    /// b * ln(4), rounded up, deposited into the Vault by the house.
    pub seed_amount: u64,
    pub start_ts: i64,
    pub end_ts: i64,
    /// Set when the round becomes Revealed or Refund.
    pub claim_deadline: i64,
    pub total_deposited: u64,
    pub players: u32,
    /// Copied from the Market at `finalize_close`.
    pub final_q: [u64; NUM_SUSPECTS],
    pub final_collected: u64,
    pub final_fees: u64,
    /// `NO_WINNER` until revealed.
    pub winner: u8,
    pub payout_budget: u64,
    pub paid_out: u64,
    pub fees_collected: bool,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Round {
    /// Refunds may open once this time has passed without a reveal.
    pub fn refund_opens_after(&self, reveal_timeout_secs: u32) -> Option<i64> {
        self.end_ts.checked_add(reveal_timeout_secs as i64)
    }

    /// `join_round` is allowed while Scheduled or Open and before the round ends.
    pub fn accepts_joins(&self, now: i64) -> bool {
        matches!(self.state, RoundState::Scheduled | RoundState::Open) && now < self.end_ts
    }

    /// `open_refund` is allowed once the timeout has passed and the round never reached Revealed.
    pub fn can_open_refund(&self, now: i64, reveal_timeout_secs: u32) -> bool {
        matches!(
            self.state,
            RoundState::Scheduled | RoundState::Open | RoundState::Closed
        ) && self
            .refund_opens_after(reveal_timeout_secs)
            .is_some_and(|t| now > t)
    }
}

impl Round {
    /// Scheduled -> Open, binding the case. The round must not have ended.
    pub fn open(&mut self, case: Pubkey, now: i64) -> std::result::Result<(), LineupError> {
        if self.state != RoundState::Scheduled || now >= self.end_ts {
            return Err(LineupError::InvalidState);
        }
        self.case = case;
        self.state = RoundState::Open;
        Ok(())
    }

    /// Delegating a player's Position is allowed while the round is Open and trading can still happen.
    pub fn accepts_delegation(&self, now: i64) -> bool {
        self.state == RoundState::Open && now < self.end_ts
    }
}

impl Round {
    /// Copies the final market state onto the round once the Market is back on Solana and Closed.
    /// Refuses numbers that break conservation (collected + fees can never exceed what was deposited).
    pub fn finalize(&mut self, market: &Market) -> std::result::Result<(), LineupError> {
        if self.state != RoundState::Open || market.state != MarketState::Closed {
            return Err(LineupError::InvalidState);
        }
        if market.end_ts != self.end_ts || market.start_ts != self.start_ts {
            return Err(LineupError::WrongRound);
        }
        let used = market
            .collected
            .checked_add(market.fees)
            .ok_or(LineupError::Overflow)?;
        if used > self.total_deposited {
            return Err(LineupError::SolvencyViolation);
        }
        self.final_q = market.q;
        self.final_collected = market.collected;
        self.final_fees = market.fees;
        self.state = RoundState::Closed;
        Ok(())
    }

    /// Opens the refund path once the reveal deadline has passed without a reveal.
    pub fn open_refund(
        &mut self,
        now: i64,
        reveal_timeout_secs: u32,
        claim_window_secs: u32,
    ) -> std::result::Result<(), LineupError> {
        if !self.can_open_refund(now, reveal_timeout_secs) {
            return Err(
                if matches!(
                    self.state,
                    RoundState::Scheduled | RoundState::Open | RoundState::Closed
                ) {
                    LineupError::RefundTooEarly
                } else {
                    LineupError::InvalidState
                },
            );
        }
        self.claim_deadline = now
            .checked_add(claim_window_secs as i64)
            .ok_or(LineupError::Overflow)?;
        self.state = RoundState::Refund;
        Ok(())
    }

    /// Books a winner's payout against the budget (invariant I4). Claims stop when the window closes.
    pub fn settle_claim(&mut self, payout: u64, now: i64) -> std::result::Result<(), LineupError> {
        if self.state != RoundState::Revealed || self.winner == NO_WINNER {
            return Err(LineupError::InvalidState);
        }
        if now >= self.claim_deadline {
            return Err(LineupError::ClaimWindowClosed);
        }
        let paid = self
            .paid_out
            .checked_add(payout)
            .ok_or(LineupError::Overflow)?;
        if paid > self.payout_budget {
            return Err(LineupError::SolvencyViolation);
        }
        self.paid_out = paid;
        Ok(())
    }

    /// Books a refund of a player's full deposit. Total refunds can never exceed total deposits.
    pub fn settle_refund(
        &mut self,
        deposited: u64,
        now: i64,
    ) -> std::result::Result<(), LineupError> {
        if self.state != RoundState::Refund {
            return Err(LineupError::InvalidState);
        }
        if now >= self.claim_deadline {
            return Err(LineupError::ClaimWindowClosed);
        }
        let paid = self
            .paid_out
            .checked_add(deposited)
            .ok_or(LineupError::Overflow)?;
        if paid > self.total_deposited {
            return Err(LineupError::SolvencyViolation);
        }
        self.paid_out = paid;
        Ok(())
    }

    /// Fees owed to the treasury. Only after a reveal, and only once.
    pub fn fees_due(&self) -> std::result::Result<u64, LineupError> {
        if self.state != RoundState::Revealed {
            return Err(LineupError::InvalidState);
        }
        if self.fees_collected {
            return Err(LineupError::AlreadySettled);
        }
        Ok(self.final_fees)
    }

    /// Closes out a round whose claim window is over. Leftover funds go to the treasury.
    pub fn settle(&mut self, now: i64) -> std::result::Result<(), LineupError> {
        if !matches!(self.state, RoundState::Revealed | RoundState::Refund) {
            return Err(LineupError::InvalidState);
        }
        if now < self.claim_deadline {
            return Err(LineupError::ClaimWindowOpen);
        }
        self.state = RoundState::Settled;
        Ok(())
    }
}

/// What a verified reveal did to the round.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum RevealOutcome {
    /// Winner recorded, payouts open.
    Paid,
    /// The LMSR solvency bound failed (invariant I3), so the round goes to Refund instead of paying.
    SolvencyRefund,
}

impl Round {
    /// Applies an already-verified culprit to a Closed round (invariants I3 and I4).
    pub fn apply_reveal(
        &mut self,
        culprit: u8,
        now: i64,
        claim_window_secs: u32,
    ) -> std::result::Result<RevealOutcome, LineupError> {
        if self.state != RoundState::Closed {
            return Err(LineupError::InvalidState);
        }
        if (culprit as usize) >= NUM_SUSPECTS {
            return Err(LineupError::BadCulprit);
        }
        let deadline = now
            .checked_add(claim_window_secs as i64)
            .ok_or(LineupError::Overflow)?;
        let q_winner = self.final_q[culprit as usize];
        if !lmsr_bound_ok(q_winner, self.seed_amount, self.final_collected) {
            self.state = RoundState::Refund;
            self.claim_deadline = deadline;
            return Ok(RevealOutcome::SolvencyRefund);
        }
        self.payout_budget = payout_budget(self.seed_amount, self.total_deposited, self.final_fees)
            .ok_or(LineupError::SolvencyViolation)?;
        self.winner = culprit;
        self.claim_deadline = deadline;
        self.state = RoundState::Revealed;
        Ok(RevealOutcome::Paid)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use RoundState::*;

    #[test]
    fn open_binds_the_case_once_and_only_before_the_end() {
        let case = Pubkey::new_unique();
        let mut r = round(Scheduled);
        assert_eq!(r.open(case, 1_240), Err(LineupError::InvalidState));
        assert_eq!(r.state, Scheduled);
        assert_eq!(r.open(case, 900), Ok(()));
        assert_eq!((r.state, r.case), (Open, case));
        assert_eq!(r.open(case, 900), Err(LineupError::InvalidState));
        for s in [Closed, Revealed, Refund, Settled] {
            assert_eq!(round(s).open(case, 900), Err(LineupError::InvalidState));
        }
    }

    #[test]
    fn delegation_is_only_for_an_open_round_that_has_not_ended() {
        assert!(round(Open).accepts_delegation(1_239));
        assert!(!round(Open).accepts_delegation(1_240));
        for s in [Scheduled, Closed, Revealed, Refund, Settled] {
            assert!(!round(s).accepts_delegation(1_100));
        }
    }

    fn round(state: RoundState) -> Round {
        Round {
            round_id: 1,
            case: Pubkey::default(),
            state,
            er_validator: Pubkey::default(),
            seed_amount: 0,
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
        }
    }

    #[test]
    fn only_diagram_transitions_are_allowed() {
        let all = [Scheduled, Open, Closed, Revealed, Refund, Settled];
        let allowed = [
            (Scheduled, Open),
            (Scheduled, Refund),
            (Open, Closed),
            (Open, Refund),
            (Closed, Revealed),
            (Closed, Refund),
            (Revealed, Settled),
            (Refund, Settled),
        ];
        for a in all {
            for b in all {
                assert_eq!(
                    a.can_transition_to(b),
                    allowed.contains(&(a, b)),
                    "{a:?}->{b:?}"
                );
            }
        }
    }

    #[test]
    fn revealed_can_never_go_to_refund() {
        assert!(!Revealed.can_transition_to(Refund));
        assert!(!Refund.can_transition_to(Revealed));
        assert!(!Settled.can_transition_to(Open));
    }

    #[test]
    fn joins_stop_at_end() {
        assert!(round(Scheduled).accepts_joins(0));
        assert!(round(Open).accepts_joins(1_239));
        assert!(!round(Open).accepts_joins(1_240));
        assert!(!round(Closed).accepts_joins(0));
    }

    #[test]
    fn refund_window() {
        let r = round(Closed);
        assert!(!r.can_open_refund(1_240 + 600, 600)); // not strictly after
        assert!(r.can_open_refund(1_240 + 601, 600));
        assert!(!round(Revealed).can_open_refund(9_999_999, 600));
        assert!(round(Open).can_open_refund(9_999_999, 600)); // ER never returned the Market
    }

    #[test]
    fn reveal_records_the_winner_and_the_payout_budget() {
        let mut r = round(Closed);
        r.seed_amount = 138_629_437;
        r.total_deposited = 500_000_000;
        r.final_collected = 43_988_368;
        r.final_fees = 2_000_000;
        r.final_q = [0, 100_000_000, 40_000_000, 0];
        assert_eq!(r.apply_reveal(1, 5_000, 604_800), Ok(RevealOutcome::Paid));
        assert_eq!(r.state, Revealed);
        assert_eq!(r.winner, 1);
        assert_eq!(r.payout_budget, 138_629_437 + 500_000_000 - 2_000_000);
        assert_eq!(r.claim_deadline, 5_000 + 604_800);
    }

    #[test]
    fn reveal_needs_a_closed_round_and_a_real_suspect() {
        for st in [Scheduled, Open, Revealed, Refund, Settled] {
            assert_eq!(
                round(st).apply_reveal(0, 0, 1),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
        assert_eq!(
            round(Closed).apply_reveal(4, 0, 1),
            Err(LineupError::BadCulprit)
        );
    }

    #[test]
    fn a_broken_solvency_bound_sends_the_round_to_refund() {
        let mut r = round(Closed);
        r.seed_amount = 100;
        r.final_collected = 50;
        r.final_q = [0, 151, 0, 0]; // winner shares exceed seed + collected
        assert_eq!(r.apply_reveal(1, 10, 20), Ok(RevealOutcome::SolvencyRefund));
        assert_eq!(r.state, Refund);
        assert_eq!(r.winner, NO_WINNER);
        assert_eq!(r.claim_deadline, 30);
        r.state = Closed;
        r.final_q = [0, 150, 0, 0]; // exactly at the bound is still fine
        assert_eq!(r.apply_reveal(1, 10, 20), Ok(RevealOutcome::Paid));
    }

    #[test]
    fn a_fee_larger_than_the_pot_cannot_produce_a_negative_budget() {
        let mut r = round(Closed);
        r.final_fees = 1;
        assert_eq!(r.apply_reveal(0, 0, 1), Err(LineupError::SolvencyViolation));
    }

    // ---- settlement rules (phase 8)

    use crate::state::{Market, MarketState};

    fn closed_market(r: &Round) -> Market {
        Market {
            round: Pubkey::default(),
            case_id: [0; 16],
            state: MarketState::Closed,
            b_usdc: 100_000_000,
            fee_bps: 100,
            min_trade: 1_000_000,
            max_trade: 100_000_000,
            clue_pause_secs: 5,
            clue_interval_secs: 30,
            start_ts: r.start_ts,
            end_ts: r.end_ts,
            pause_until: 0,
            q: [0, 100_000_000, 40_000_000, 0],
            collected: 43_988_368,
            fees: 440_000,
            next_clue: 8,
            clue_commits: [[0; 32]; CLUE_COUNT],
            clue_len: [0; CLUE_COUNT],
            clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
            trades: 10,
            bump: 0,
        }
    }

    #[test]
    fn finalize_copies_the_final_market_state_and_closes_the_round() {
        let mut r = round(Open);
        r.total_deposited = 500_000_000;
        let m = closed_market(&r);
        assert_eq!(r.finalize(&m), Ok(()));
        assert_eq!(r.state, Closed);
        assert_eq!(
            (r.final_q, r.final_collected, r.final_fees),
            (m.q, m.collected, m.fees)
        );
    }

    #[test]
    fn finalize_needs_an_open_round_a_closed_market_matching_times_and_sane_numbers() {
        let mut base = round(Open);
        base.total_deposited = 500_000_000;
        for st in [Scheduled, Closed, Revealed, Refund, Settled] {
            let mut r = base.clone();
            r.state = st;
            assert_eq!(
                r.finalize(&closed_market(&r)),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
        let mut still_trading = closed_market(&base);
        still_trading.state = MarketState::Trading;
        assert_eq!(
            base.clone().finalize(&still_trading),
            Err(LineupError::InvalidState)
        );
        let mut other_times = closed_market(&base);
        other_times.end_ts += 1;
        assert_eq!(
            base.clone().finalize(&other_times),
            Err(LineupError::WrongRound)
        );
        // collected + fees larger than everything deposited cannot be true
        let mut inflated = closed_market(&base);
        inflated.collected = 499_999_999;
        inflated.fees = 2;
        assert_eq!(
            base.clone().finalize(&inflated),
            Err(LineupError::SolvencyViolation)
        );
        let mut overflow = closed_market(&base);
        overflow.collected = u64::MAX;
        overflow.fees = 1;
        assert_eq!(base.clone().finalize(&overflow), Err(LineupError::Overflow));
    }

    #[test]
    fn refunds_open_only_after_the_timeout_and_never_after_a_reveal() {
        for st in [Scheduled, Open, Closed] {
            let mut r = round(st);
            assert_eq!(
                r.open_refund(1_240 + 600, 600, 100),
                Err(LineupError::RefundTooEarly),
                "{st:?} at the boundary"
            );
            assert_eq!(r.state, st);
            assert_eq!(r.open_refund(1_240 + 601, 600, 100), Ok(()));
            assert_eq!((r.state, r.claim_deadline), (Refund, 1_240 + 601 + 100));
        }
        for st in [Revealed, Refund, Settled] {
            assert_eq!(
                round(st).open_refund(9_999_999, 600, 100),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
    }

    #[test]
    fn claims_need_a_reveal_stay_inside_the_window_and_never_exceed_the_budget() {
        let mut r = round(Revealed);
        r.winner = 1;
        r.payout_budget = 1_000;
        r.claim_deadline = 5_000;
        assert_eq!(r.settle_claim(400, 4_999), Ok(()));
        assert_eq!(r.settle_claim(600, 4_999), Ok(()), "exactly the budget");
        assert_eq!(r.paid_out, 1_000);
        assert_eq!(
            r.settle_claim(1, 4_999),
            Err(LineupError::SolvencyViolation),
            "one unit over"
        );
        assert_eq!(
            r.settle_claim(0, 5_000),
            Err(LineupError::ClaimWindowClosed),
            "window closes at the deadline"
        );
        assert_eq!(r.paid_out, 1_000, "rejected claims book nothing");
        for st in [Scheduled, Open, Closed, Refund, Settled] {
            let mut x = round(st);
            x.winner = 1;
            assert_eq!(
                x.settle_claim(0, 0),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
        let mut no_winner = round(Revealed);
        no_winner.claim_deadline = 5_000;
        assert_eq!(
            no_winner.settle_claim(0, 0),
            Err(LineupError::InvalidState),
            "revealed but no winner recorded"
        );
        let mut huge = round(Revealed);
        huge.winner = 0;
        huge.paid_out = u64::MAX;
        huge.payout_budget = u64::MAX;
        huge.claim_deadline = 5_000;
        assert_eq!(huge.settle_claim(1, 0), Err(LineupError::Overflow));
    }

    #[test]
    fn refunds_stay_inside_the_window_and_never_exceed_total_deposits() {
        let mut r = round(Refund);
        r.total_deposited = 900;
        r.claim_deadline = 5_000;
        assert_eq!(r.settle_refund(500, 100), Ok(()));
        assert_eq!(r.settle_refund(400, 100), Ok(()));
        assert_eq!(r.settle_refund(1, 100), Err(LineupError::SolvencyViolation));
        assert_eq!(
            r.settle_refund(0, 5_000),
            Err(LineupError::ClaimWindowClosed)
        );
        for st in [Scheduled, Open, Closed, Revealed, Settled] {
            assert_eq!(
                round(st).settle_refund(0, 0),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
    }

    #[test]
    fn fees_are_due_once_and_only_after_a_reveal() {
        let mut r = round(Revealed);
        r.final_fees = 440_000;
        assert_eq!(r.fees_due(), Ok(440_000));
        r.fees_collected = true;
        assert_eq!(r.fees_due(), Err(LineupError::AlreadySettled));
        for st in [Scheduled, Open, Closed, Refund, Settled] {
            assert_eq!(
                round(st).fees_due(),
                Err(LineupError::InvalidState),
                "{st:?}: fees are not paid out in a refund"
            );
        }
    }

    #[test]
    fn a_round_settles_only_after_its_claim_window() {
        for st in [Revealed, Refund] {
            let mut r = round(st);
            r.claim_deadline = 5_000;
            assert_eq!(r.settle(4_999), Err(LineupError::ClaimWindowOpen));
            assert_eq!(r.settle(5_000), Ok(()));
            assert_eq!(r.state, Settled);
            assert_eq!(r.settle(9_999), Err(LineupError::InvalidState), "only once");
        }
        for st in [Scheduled, Open, Closed] {
            assert_eq!(
                round(st).settle(u32::MAX as i64),
                Err(LineupError::InvalidState),
                "{st:?}"
            );
        }
    }
}
