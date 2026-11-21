use crate::constants::*;
use crate::math::claim_amount;
use anchor_lang::prelude::*;

/// One player's trading ledger for one round, delegated to the ER. PDA `["position", round, owner]`.
#[account]
#[derive(InitSpace)]
pub struct Position {
    pub round: Pubkey,
    pub owner: Pubkey,
    /// Copied from the Round at join. Trading and permissionless undelegation key off this.
    pub end_ts: i64,
    /// Spendable USDC credit. Starts at the deposit.
    pub cash: u64,
    pub shares: [u64; NUM_SUSPECTS],
    /// Average-cost basis per suspect (for entry price and profit).
    pub cost: [u64; NUM_SUSPECTS],
    /// Seconds after open of the first buy per suspect (`NEVER` if none). Drives collectible rarity.
    pub first_buy_t: [u32; NUM_SUSPECTS],
    pub trades: u16,
    pub bump: u8,
}

impl Position {
    pub fn new(round: Pubkey, owner: Pubkey, end_ts: i64, deposit: u64, bump: u8) -> Self {
        Self {
            round,
            owner,
            end_ts,
            cash: deposit,
            shares: [0; NUM_SUSPECTS],
            cost: [0; NUM_SUSPECTS],
            first_buy_t: [NEVER; NUM_SUSPECTS],
            trades: 0,
            bump,
        }
    }

    /// What this position is paid when `winner` is guilty: leftover cash plus 1 USDC per winning share.
    pub fn claim_payout(&self, winner: u8) -> Option<u64> {
        claim_amount(self.cash, *self.shares.get(winner as usize)?)
    }

    /// `undelegate_position` is open to anyone after the round ends, otherwise owner/session only.
    pub fn anyone_may_undelegate(&self, now: i64) -> bool {
        now >= self.end_ts
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_position_starts_with_the_deposit_and_no_shares() {
        let p = Position::new(
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            1_240,
            50_000_000,
            254,
        );
        assert_eq!(p.cash, 50_000_000);
        assert_eq!(p.shares, [0; NUM_SUSPECTS]);
        assert_eq!(p.first_buy_t, [NEVER; NUM_SUSPECTS]);
        assert!(!p.anyone_may_undelegate(1_239));
        assert!(p.anyone_may_undelegate(1_240));
    }
}
