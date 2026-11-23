//! Seeds and fixed sizes. Mirrors docs/phase-04 and `packages/shared`.

use anchor_lang::prelude::*;

pub const CONFIG_SEED: &[u8] = b"config";
pub const CASE_SEED: &[u8] = b"case";
pub const ROUND_SEED: &[u8] = b"round";
pub const VAULT_SEED: &[u8] = b"vault";
pub const MARKET_SEED: &[u8] = b"market";
pub const POSITION_SEED: &[u8] = b"position";
pub const RECEIPT_SEED: &[u8] = b"receipt";
pub const DENY_SEED: &[u8] = b"deny";
pub const POOL_SEED: &[u8] = b"pool";
pub const COLLECTION_SEED: &[u8] = b"collection";
pub const COLLECTION_AUTH_SEED: &[u8] = b"collection_authority";
pub const CASE_FILE_SEED: &[u8] = b"casefile";
/// Longest metadata base URL.
pub const MAX_URI_BASE: usize = 96;
/// Early read: first buy of the culprit before this many seconds (the third clue lands at 60 s)...
pub const EARLY_READ_SECS: u32 = 60;
/// ...at an average price under 35 cents (micro-USDC).
pub const EARLY_READ_PRICE_MICRO: u64 = 350_000;
/// Close call: first buy of the culprit in the last this-many seconds of the round.
pub const CLOSE_CALL_LAST_SECS: i64 = 60;
pub const BOND_SEED: &[u8] = b"bond";
pub const BOND_VAULT_SEED: &[u8] = b"bond_vault";
pub const ROUND_BOND_SEED: &[u8] = b"round_bond";
pub const DRAW_SEED: &[u8] = b"draw";
/// Most sealed cases the pool holds at once.
pub const POOL_MAX: usize = 64;

pub const NUM_SUSPECTS: usize = 4;
pub const CLUE_COUNT: usize = 8;
/// Clue text limit in UTF-8 bytes (phase 2).
pub const MAX_CLUE_BYTES: usize = 200;
/// `Round.winner` / `Case.revealed_culprit` value while nothing is revealed.
pub const NO_WINNER: u8 = 255;
/// `Position.first_buy_t` value for "never bought this suspect".
pub const NEVER: u32 = u32::MAX;

/// Max allowed spread between the largest and smallest `q`, in multiples of `b` (invariant I7).
pub const MAX_SPREAD_IN_B: u64 = 20;
/// ln(4) scaled by 1e15, rounded up, so the seed never under-covers the worst-case loss.
pub const LN4_E15_CEIL: u128 = 1_386_294_361_119_891;

#[constant]
pub const USDC_UNIT: u64 = 1_000_000;
/// One whole share in base units. Trades are whole shares (phase 1: the minimum trade is also the increment).
pub const SHARE_UNIT: u64 = 1_000_000;
