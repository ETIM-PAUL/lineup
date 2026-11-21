//! Pure rules shared by the instructions (phases 6-10). No account access, fully unit-tested.

use crate::constants::*;

pub const BPS_DENOM: u128 = 10_000;

/// Fee on a trade, rounded UP (invariant I2: rounding favours the vault).
pub fn fee_round_up(amount: u64, fee_bps: u16) -> Option<u64> {
    let n = (amount as u128).checked_mul(fee_bps as u128)?;
    let fee = n.checked_add(BPS_DENOM - 1)? / BPS_DENOM;
    u64::try_from(fee).ok()
}

/// House seed = b * ln(4), rounded up. `b_usdc` is in USDC base units (6 decimals).
pub fn seed_amount(b_usdc: u64) -> Option<u64> {
    let n = (b_usdc as u128).checked_mul(LN4_E15_CEIL)?;
    let seed = n.checked_add(999_999_999_999_999)? / 1_000_000_000_000_000;
    u64::try_from(seed).ok()
}

/// Invariant I3: LMSR solvency bound. The winning shares must be covered by seed + collected.
pub fn lmsr_bound_ok(q_winner: u64, seed: u64, collected: u64) -> bool {
    (q_winner as u128) <= (seed as u128) + (collected as u128)
}

/// Invariant I4: what the vault may pay out in total, excluding fees.
pub fn payout_budget(seed: u64, total_deposited: u64, fees: u64) -> Option<u64> {
    seed.checked_add(total_deposited)?.checked_sub(fees)
}

/// Invariant I7: keep `max(q) - min(q) <= 20 * b` so fixed-point `exp` stays in range.
pub fn spread_ok(q: &[u64; NUM_SUSPECTS], b_units: u64) -> bool {
    let max = q.iter().copied().max().unwrap_or(0);
    let min = q.iter().copied().min().unwrap_or(0);
    (max - min) as u128 <= (b_units as u128) * (MAX_SPREAD_IN_B as u128)
}

/// Payout of a claim: leftover cash plus 1 USDC per winning share (share units == USDC units).
pub fn claim_amount(cash: u64, shares_of_winner: u64) -> Option<u64> {
    cash.checked_add(shares_of_winner)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn fee_rounds_up() {
        assert_eq!(fee_round_up(0, 100), Some(0));
        assert_eq!(fee_round_up(1, 100), Some(1)); // 0.01 rounds up to 1 unit
        assert_eq!(fee_round_up(10_000, 100), Some(100));
        assert_eq!(fee_round_up(15_029_783, 100), Some(150_298)); // phase 1 example: 0.1503 USDC
        assert_eq!(fee_round_up(u64::MAX, 10_000), Some(u64::MAX));
        assert_eq!(fee_round_up(u64::MAX, 10_001), None);
    }

    #[test]
    fn seed_covers_worst_case_loss() {
        // b = 100 USDC -> 138.629436... USDC, rounded up.
        assert_eq!(seed_amount(100 * USDC_UNIT), Some(138_629_437));
        assert!(seed_amount(1).is_some());
        let exact = (100.0 * USDC_UNIT as f64) * 4f64.ln();
        assert!(seed_amount(100 * USDC_UNIT).unwrap() as f64 >= exact);
    }

    #[test]
    fn solvency_bound() {
        let seed = 138_629_437;
        assert!(lmsr_bound_ok(100 * USDC_UNIT, seed, 43_988_368)); // phase 1 settlement example
        assert!(lmsr_bound_ok(seed, seed, 0));
        assert!(!lmsr_bound_ok(seed + 1, seed, 0));
        assert!(lmsr_bound_ok(u64::MAX, u64::MAX, u64::MAX));
    }

    #[test]
    fn budget_and_claim() {
        assert_eq!(payout_budget(10, 90, 5), Some(95));
        assert_eq!(payout_budget(10, 0, 11), None);
        assert_eq!(payout_budget(u64::MAX, 1, 0), None);
        assert_eq!(claim_amount(5, 7), Some(12));
        assert_eq!(claim_amount(u64::MAX, 1), None);
    }

    #[test]
    fn spread_limit() {
        let b = 100 * USDC_UNIT;
        assert!(spread_ok(&[0, 0, 0, 0], b));
        assert!(spread_ok(&[0, 20 * b, 0, 0], b));
        assert!(!spread_ok(&[0, 20 * b + 1, 0, 0], b));
        assert!(spread_ok(&[5 * b, 25 * b, 7 * b, 5 * b], b));
    }
}
