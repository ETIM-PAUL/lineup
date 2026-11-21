use crate::constants::*;
use crate::error::LineupError;
use crate::math::{lmsr_bound_ok, payout_budget};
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
}
