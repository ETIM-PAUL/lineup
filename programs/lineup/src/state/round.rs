use crate::constants::*;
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
}
