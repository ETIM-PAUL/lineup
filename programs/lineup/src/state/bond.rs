use anchor_lang::prelude::*;

/// The operator's bond. A USDC vault (`["bond_vault"]`, owned by this PDA) holds it. Each round pledges
/// `per_round` of it when the round is created. If the operator reveals, the pledge is released. If the round
/// reaches Refund because nobody revealed in time, the pledge goes to that round's players. Singleton PDA `["bond"]`.
#[account]
#[derive(InitSpace)]
pub struct Bond {
    /// Pledged to every new round. 0 turns the bond off for new rounds.
    pub per_round: u64,
    /// Sum of pledges still owed to open rounds. The vault always holds at least this much.
    pub reserved: u64,
    pub bump: u8,
    pub vault_bump: u8,
}

impl Bond {
    /// What the admin may take out: everything not pledged to a round.
    pub fn free(&self, vault_amount: u64) -> u64 {
        vault_amount.saturating_sub(self.reserved)
    }

    /// Pledges `amount` to a new round if the vault can cover it on top of what is already pledged.
    pub fn pledge(&mut self, vault_amount: u64, amount: u64) -> bool {
        if self.free(vault_amount) < amount {
            return false;
        }
        self.reserved += amount; // cannot overflow: reserved <= vault_amount <= u64::MAX - amount
        true
    }

    /// Gives back what a round no longer owes.
    pub fn release(&mut self, amount: u64) {
        self.reserved = self.reserved.saturating_sub(amount);
    }
}

/// What one round has pledged. PDA `["round_bond", round]`.
#[account]
#[derive(InitSpace)]
pub struct RoundBond {
    pub round: Pubkey,
    /// The pledge at creation. Players' shares are computed from this, so they do not depend on claim order.
    pub pledge: u64,
    /// Still owed. Drops as players are paid, and to 0 on reveal or sweep.
    pub left: u64,
    pub bump: u8,
}

impl RoundBond {
    /// A player's part of the pledge, in proportion to their deposit. Rounds down, so the parts never exceed the pledge.
    pub fn share(&self, deposit: u64, total_deposited: u64) -> u64 {
        if total_deposited == 0 {
            return 0;
        }
        let s = (self.pledge as u128 * deposit as u128 / total_deposited as u128) as u64;
        s.min(self.left)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_pledge_needs_free_bond() {
        let mut b = Bond {
            per_round: 50,
            reserved: 0,
            bump: 0,
            vault_bump: 0,
        };
        assert!(b.pledge(100, 50));
        assert!(b.pledge(100, 50));
        assert!(!b.pledge(100, 1), "all 100 is pledged");
        assert_eq!(b.free(100), 0);
        b.release(50);
        assert_eq!(b.free(100), 50);
        b.release(1_000);
        assert_eq!(b.reserved, 0, "release never goes below zero");
    }

    #[test]
    fn shares_follow_deposits_and_never_exceed_the_pledge() {
        let rb = RoundBond {
            round: Pubkey::default(),
            pledge: 100,
            left: 100,
            bump: 0,
        };
        let deposits = [30u64, 30, 40];
        let total: u64 = deposits.iter().sum();
        let shares: Vec<u64> = deposits.iter().map(|d| rb.share(*d, total)).collect();
        assert_eq!(shares, vec![30, 30, 40]);
        let odd = RoundBond { pledge: 100, ..rb };
        let parts: u64 = [1u64, 1, 1].iter().map(|d| odd.share(*d, 3)).sum();
        assert!(parts <= 100);
        assert_eq!(odd.share(5, 0), 0);
        assert_eq!(
            RoundBond { left: 10, ..odd }.share(100, 100),
            10,
            "capped by what is left"
        );
    }
}
