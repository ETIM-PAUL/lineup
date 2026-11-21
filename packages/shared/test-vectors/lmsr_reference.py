#!/usr/bin/env python3
"""Reference model for the onchain fixed-point LMSR (docs/phase-01, docs/phase-07).

Uses Python's `decimal` at 60 digits, an implementation independent of the Rust program. Emits:
  - exp(-x) and ln(s) samples in Q64.64 (for the math primitives),
  - 10,000 random trades over four liquidity values with the exact (infinitely precise) cost or return.

    python3 -I lmsr_reference.py > lmsr.json
"""
import json
import random
from decimal import Decimal, getcontext

getcontext().prec = 60
ONE = 2**64
UNIT = 1_000_000  # one whole share / one USDC, in base units
MAX_SPREAD_IN_B = 20


def q64(d: Decimal) -> int:
    return int((d * ONE).to_integral_value())


def cost(q, b):
    """C(q) = m + b ln(sum exp((q_i - m)/b)), in base units, exact to 60 digits."""
    m = max(q)
    s = sum(((Decimal(x) - Decimal(m)) / Decimal(b)).exp() for x in q)
    return Decimal(m) + Decimal(b) * s.ln()


def spread_ok(q, b):
    return max(q) - min(q) <= MAX_SPREAD_IN_B * b


rng = random.Random(20261121)

# --- exp(-x), x in [0, 20] and a bit beyond, as Q64.64
exp_samples = []
grid = [0, 1, 7, 2**20, 2**40, ONE // 1000, ONE // 3, q64(Decimal(2).ln()), ONE, 3 * ONE, 10 * ONE, 20 * ONE, 39 * ONE]
grid += [rng.randrange(0, 21 * ONE) for _ in range(300)]
for xq in grid:
    x = Decimal(xq) / Decimal(ONE)
    exp_samples.append({"x_q64": str(xq), "exp_q64": str(q64((-x).exp()))})

# --- ln(s), s in [1, 4] as Q64.64
ln_samples = []
sgrid = [ONE, ONE + 1, ONE + 2**30, 2 * ONE - 1, 2 * ONE, 2 * ONE + 1, 3 * ONE, 4 * ONE, 4 * ONE - 1]
sgrid += [rng.randrange(ONE, 4 * ONE + 1) for _ in range(300)]
for sq in sgrid:
    s = Decimal(sq) / Decimal(ONE)
    ln_samples.append({"s_q64": str(sq), "ln_q64": str(q64(s.ln()))})

# --- random trades: [suspect, side (0 buy, 1 sell), whole shares, exact amount x 1e6]
sequences = []
for b_usdc, count in [(50, 2500), (100, 2500), (200, 2500), (1000, 2500)]:
    b = b_usdc * UNIT
    q = [0, 0, 0, 0]
    favourite = rng.randrange(4)  # a drifting favourite makes the spread grow, like a real round
    trades = []
    while len(trades) < count:
        if rng.random() < 0.002:
            favourite = rng.randrange(4)
        side = 0 if rng.random() < 0.68 else 1
        i = favourite if rng.random() < 0.55 else rng.randrange(4)
        if rng.random() < 0.15:
            n = rng.randint(80, 100)
        else:
            n = rng.randint(1, 30)
        delta = n * UNIT
        q2 = list(q)
        if side == 0:
            q2[i] += delta
        else:
            if q2[i] < delta:
                continue
            q2[i] -= delta
        if not spread_ok(q2, b):
            continue
        exact = (cost(q2, b) - cost(q, b)) if side == 0 else (cost(q, b) - cost(q2, b))
        trades.append([i, side, n, int((exact * UNIT).to_integral_value())])
        q = q2
    sequences.append({"b": b, "trades": trades})

print(json.dumps({
    "spec": "docs/phase-07",
    "ln2_q64": str(q64(Decimal(2).ln())),
    "exp": exp_samples,
    "ln": ln_samples,
    "sequences": sequences,
}, separators=(",", ":")))
