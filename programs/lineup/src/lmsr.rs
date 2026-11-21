//! Fixed-point LMSR (docs/phase-01 and docs/phase-07). No floats, no allocation, u128 only.
//!
//! ```text
//! C(q)  = b * ln( sum_i exp(q_i / b) )                      cost function
//!       = m + b * ln( sum_i exp(-(m - q_i) / b) ),  m = max q   (stable form: every exponent <= 0)
//! buy   = C(q + shares*e_i) - C(q)                          rounded UP   (vault favour)
//! sell  = C(q) - C(q - shares*e_i)                          rounded DOWN (vault favour)
//! ```
//!
//! Values inside the math are Q64.64 (an integer scaled by 2^64). Shares and USDC are both 6-decimal
//! base units, so `q` and the returned amounts are plain integers.
//!
//! Rounding is the solvency argument. Buys are charged at least the exact cost and sells are paid at most
//! the exact return, so `collected >= C(q) - C(0)` always holds, and with the house seed
//! `b * ln(4)` (rounded up) the vault can always pay `q[winner]`. Each result is therefore nudged by
//! `MARGIN` (2^-16 of a base unit) before rounding, which is far larger than the measured arithmetic error
//! (see the tests against the 60-digit Python reference) and far smaller than anything a player can see.

use crate::constants::*;
use crate::error::LineupError;

/// 1.0 in Q64.64.
pub const ONE: u128 = 1u128 << 64;
/// ln 2 in Q64.64, rounded to nearest.
pub const LN2: u128 = 12_786_308_645_202_655_660;
/// Nudge applied before rounding: 2^-16 of a base unit, in Q64.64.
pub const MARGIN: u128 = 1u128 << 48;
/// Largest allowed `b` (1,000,000 USDC). Keeps `(spread << 64) / b` inside u128.
pub const MAX_B: u64 = 1_000_000_000_000;
/// Hard limit of the math: spreads beyond 40 b would need exp(-40) < 2^-57. Trading policy is tighter (20 b).
pub const MAX_MATH_SPREAD_IN_B: u128 = 40;
/// No `q` may reach this, so `m << 64` stays inside i128.
pub const Q_MAX: u64 = 1u64 << 62;

type Res<T> = std::result::Result<T, LineupError>;

/// (a * b) >> 64 for Q64.64 values below 2^96, without a 256-bit intermediate.
#[inline]
fn mul(a: u128, b: u128) -> u128 {
    const MASK: u128 = (1u128 << 64) - 1;
    let (ah, al) = (a >> 64, a & MASK);
    let (bh, bl) = (b >> 64, b & MASK);
    ((ah * bh) << 64) + ah * bl + al * bh + ((al * bl) >> 64)
}

/// exp(-x) for x >= 0 (Q64.64 in, Q64.64 out). Range reduction x = k ln2 + r, then Taylor on r < ln 2.
pub fn exp_neg(x: u128) -> u128 {
    let k = x / LN2;
    if k >= 64 {
        return 0; // below 2^-64
    }
    let r = x - k * LN2;
    let mut term = ONE;
    let mut pos = ONE;
    let mut neg = 0u128;
    for n in 1..=26u128 {
        term = mul(term, r) / n;
        if term == 0 {
            break;
        }
        if n % 2 == 1 {
            neg += term;
        } else {
            pos += term;
        }
    }
    (pos - neg) >> k
}

/// ln(s) for s >= 1 (Q64.64 in, Q64.64 out). Range reduction s = 2^k y, then 2 atanh((y-1)/(y+1)).
pub fn ln(s: u128) -> Res<u128> {
    if s < ONE {
        return Err(LineupError::Overflow);
    }
    let k = 127 - s.leading_zeros() - 64; // floor(log2(s / ONE))
    let y = s >> k; // in [ONE, 2 ONE)
    let z = ((y - ONE) << 64) / (y + ONE); // in [0, 1/3)
    let z2 = mul(z, z);
    let mut p = z;
    let mut sum = z;
    for j in 1..=40u128 {
        p = mul(p, z2);
        let t = p / (2 * j + 1);
        if t == 0 {
            break;
        }
        sum += t;
    }
    Ok(u128::from(k) * LN2 + 2 * sum)
}

/// (max, ln(sum exp(-(max - q_i)/b))) with the math-level spread limit.
fn lse(q: &[u64; NUM_SUSPECTS], b: u64) -> Res<(u64, u128)> {
    if b == 0 || b > MAX_B {
        return Err(LineupError::BadConfig);
    }
    let m = *q.iter().max().unwrap_or(&0);
    if m > Q_MAX {
        return Err(LineupError::Overflow);
    }
    let mut s = 0u128;
    for &x in q {
        let d = u128::from(m - x);
        if d > MAX_MATH_SPREAD_IN_B * u128::from(b) {
            return Err(LineupError::SpreadTooWide);
        }
        s += exp_neg((d << 64) / u128::from(b));
    }
    Ok((m, ln(s)?))
}

/// C(q1) - C(q0) in Q64.64 base units (signed).
fn cost_diff(q0: &[u64; NUM_SUSPECTS], q1: &[u64; NUM_SUSPECTS], b: u64) -> Res<i128> {
    let (m0, l0) = lse(q0, b)?;
    let (m1, l1) = lse(q1, b)?;
    let dm = (i128::from(m1) - i128::from(m0)) << 64;
    let dl = (l1 as i128 - l0 as i128) * i128::from(b);
    Ok(dm + dl)
}

fn with_delta(
    q: &[u64; NUM_SUSPECTS],
    i: usize,
    up: bool,
    shares: u64,
) -> Res<[u64; NUM_SUSPECTS]> {
    let mut out = *q;
    out[i] = if up {
        q[i].checked_add(shares).ok_or(LineupError::Overflow)?
    } else {
        q[i].checked_sub(shares)
            .ok_or(LineupError::InsufficientFunds)?
    };
    Ok(out)
}

/// Cost in USDC base units of buying `shares` of suspect `i`. Rounded up, never below the exact cost.
pub fn buy_cost(q: &[u64; NUM_SUSPECTS], b: u64, i: usize, shares: u64) -> Res<u64> {
    let q1 = with_delta(q, i, true, shares)?;
    let v = cost_diff(q, &q1, b)? + MARGIN as i128;
    if v <= 0 {
        return Err(LineupError::BadTradeSize);
    }
    u64::try_from((v + ONE as i128 - 1) >> 64).map_err(|_| LineupError::Overflow)
}

/// Return in USDC base units for selling `shares` of suspect `i`. Rounded down, never above the exact return.
pub fn sell_return(q: &[u64; NUM_SUSPECTS], b: u64, i: usize, shares: u64) -> Res<u64> {
    let q1 = with_delta(q, i, false, shares)?;
    let v = cost_diff(&q1, q, b)? - MARGIN as i128;
    if v <= 0 {
        return Ok(0);
    }
    u64::try_from(v >> 64).map_err(|_| LineupError::Overflow)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::math::seed_amount;
    use serde_json::Value;

    const VECTORS: &str = include_str!("../../../packages/shared/test-vectors/lmsr.json");
    const U: u64 = SHARE_UNIT;

    fn vectors() -> Value {
        serde_json::from_str(VECTORS).unwrap()
    }
    fn u(v: &Value) -> u128 {
        v.as_str().unwrap().parse().unwrap()
    }

    #[test]
    fn constants_match_the_reference() {
        assert_eq!(LN2, u(&vectors()["ln2_q64"]));
    }

    #[test]
    fn exp_matches_the_60_digit_reference() {
        let v = vectors();
        let mut worst = 0u128;
        for s in v["exp"].as_array().unwrap() {
            let (x, want) = (u(&s["x_q64"]), u(&s["exp_q64"]));
            let got = exp_neg(x);
            worst = worst.max(got.abs_diff(want));
        }
        eprintln!("exp: worst error {worst} ulp (1 ulp = 2^-64)");
        assert!(worst <= 64, "exp error {worst} ulp");
    }

    #[test]
    fn ln_matches_the_60_digit_reference() {
        let v = vectors();
        let mut worst = 0u128;
        for s in v["ln"].as_array().unwrap() {
            let (x, want) = (u(&s["s_q64"]), u(&s["ln_q64"]));
            worst = worst.max(ln(x).unwrap().abs_diff(want));
        }
        eprintln!("ln: worst error {worst} ulp (1 ulp = 2^-64)");
        assert!(worst <= 64, "ln error {worst} ulp");
    }

    #[test]
    fn exp_and_ln_are_well_behaved_at_the_edges() {
        assert_eq!(exp_neg(0), ONE);
        assert_eq!(exp_neg(64 * LN2), 0);
        assert_eq!(exp_neg(u128::from(u64::MAX) * ONE), 0);
        assert_eq!(ln(ONE).unwrap(), 0);
        assert_eq!(ln(2 * ONE).unwrap().abs_diff(LN2), 0);
        assert!(ln(ONE - 1).is_err());
        // exp is monotone decreasing
        let mut prev = ONE + 1;
        for i in 0..2_000u128 {
            let e = exp_neg(i * ONE / 50);
            assert!(e <= prev);
            prev = e;
        }
    }

    #[test]
    fn the_phase_1_worked_examples() {
        let b = 100 * U;
        let zero = [0u64; 4];
        // Ex 1: buy 50 B at the start. Exact 15.0297825..., rounds up to 15.029783.
        assert_eq!(buy_cost(&zero, b, 1, 50 * U), Ok(15_029_783));
        // Ex 2: then 100 more. Exact 47.5866391...
        assert_eq!(buy_cost(&[0, 50 * U, 0, 0], b, 1, 100 * U), Ok(47_586_640));
        // Ex 4: sell 50 back from [0,150,40,0]. Exact 24.9947220..., rounds down.
        assert_eq!(
            sell_return(&[0, 150 * U, 40 * U, 0], b, 1, 50 * U),
            Ok(24_994_722)
        );
        // The seed covers the worst case: C(0) - 0 = b ln 4.
        assert_eq!(seed_amount(b), Some(138_629_437));
    }

    /// 10,000 random trades (4 liquidity levels) against the Python reference at 60 digits.
    /// Buys must charge at least the exact cost and at most 1 unit more. Sells must pay at most the exact
    /// return and at most 1 unit less.
    #[test]
    fn ten_thousand_random_trades_match_the_reference_and_round_in_the_vaults_favour() {
        let v = vectors();
        let (mut total, mut worst_over, mut worst_under) = (0usize, 0i128, 0i128);
        for seq in v["sequences"].as_array().unwrap() {
            let b = seq["b"].as_u64().unwrap();
            let mut q = [0u64; 4];
            for t in seq["trades"].as_array().unwrap() {
                let (i, side, n, exact_e6) = (
                    t[0].as_u64().unwrap() as usize,
                    t[1].as_u64().unwrap(),
                    t[2].as_u64().unwrap() * U,
                    t[3].as_i64().unwrap() as i128,
                );
                let got_e6 = if side == 0 {
                    let c = buy_cost(&q, b, i, n).unwrap();
                    q[i] += n;
                    i128::from(c) * 1_000_000
                } else {
                    let r = sell_return(&q, b, i, n).unwrap();
                    q[i] -= n;
                    i128::from(r) * 1_000_000
                };
                let diff = got_e6 - exact_e6; // micro-units
                if side == 0 {
                    assert!(
                        diff >= 0,
                        "buy undercharged by {diff} e-6 units: seq b={b} trade #{total}"
                    );
                    assert!(diff < 1_000_100, "buy overcharged by {diff} e-6 units");
                    worst_over = worst_over.max(diff);
                } else {
                    assert!(
                        diff <= 0,
                        "sell overpaid by {diff} e-6 units: seq b={b} trade #{total}"
                    );
                    assert!(-diff < 1_000_100, "sell underpaid by {} e-6 units", -diff);
                    worst_under = worst_under.min(diff);
                }
                total += 1;
            }
        }
        eprintln!("{total} trades; max buy overcharge {worst_over} e-6 units; max sell underpay {} e-6 units", -worst_under);
        assert_eq!(total, 10_000);
    }

    #[test]
    fn buying_then_selling_the_same_shares_never_profits() {
        // Pseudo-random states and trades, deterministic.
        let mut s = 0x1234_5678_9abc_def0u64;
        let mut next = || {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            s
        };
        for _ in 0..3_000 {
            let b = (50 + next() % 400) * U;
            let q: [u64; 4] = std::array::from_fn(|_| (next() % 600) * U);
            if q.iter().max().unwrap() - q.iter().min().unwrap() > 20 * b {
                continue;
            }
            let i = (next() % 4) as usize;
            let n = (1 + next() % 100) * U;
            let paid = buy_cost(&q, b, i, n).unwrap();
            let mut q2 = q;
            q2[i] += n;
            let back = sell_return(&q2, b, i, n).unwrap();
            assert!(
                back <= paid,
                "round trip made money: paid {paid}, got {back}"
            );
            assert!(
                paid - back <= 2,
                "round trip lost more than 2 units to rounding: {}",
                paid - back
            );
        }
    }

    #[test]
    fn rejects_bad_inputs() {
        let q = [0u64; 4];
        assert_eq!(buy_cost(&q, 0, 0, U), Err(LineupError::BadConfig));
        assert_eq!(buy_cost(&q, MAX_B + 1, 0, U), Err(LineupError::BadConfig));
        assert_eq!(
            sell_return(&q, 100 * U, 0, U),
            Err(LineupError::InsufficientFunds)
        );
        assert_eq!(
            buy_cost(&[Q_MAX, 0, 0, 0], 100 * U, 0, 1),
            Err(LineupError::SpreadTooWide)
        );
        assert_eq!(
            buy_cost(&[Q_MAX - 1, Q_MAX - 1, Q_MAX - 1, Q_MAX - 1], 100 * U, 0, 5),
            Err(LineupError::Overflow)
        );
        // a one-share buy always costs at least 1 base unit
        assert!(buy_cost(&q, 1_000_000 * U, 0, 1).unwrap() >= 1);
    }
}
