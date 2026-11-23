use crate::constants::*;
use anchor_lang::prelude::*;

/// Where the game's Metaplex Core collection lives. PDA `["collection"]`. The collection's update authority is the
/// `["collection_authority"]` PDA, so only this program can add assets to it: every asset in it is genuine.
#[account]
#[derive(InitSpace)]
pub struct CollectionInfo {
    pub collection: Pubkey,
    /// Base of each asset's metadata URL. The program appends the facts of the case file as a query string.
    #[max_len(MAX_URI_BASE)]
    pub uri_base: String,
    pub bump: u8,
}

/// Rarity of a case file. Decided on chain from what the position actually did.
#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum Variant {
    Plain,
    EarlyRead,
    CloseCall,
}

impl Variant {
    pub const fn label(self) -> &'static str {
        match self {
            Variant::Plain => "Plain file",
            Variant::EarlyRead => "Early read",
            Variant::CloseCall => "Close call",
        }
    }
    pub const fn code(self) -> &'static str {
        match self {
            Variant::Plain => "plain",
            Variant::EarlyRead => "early",
            Variant::CloseCall => "close",
        }
    }
}

/// Marks that this player minted for this round, so it happens once. PDA `["casefile", round, owner]`.
#[account]
#[derive(InitSpace)]
pub struct CaseFile {
    pub round: Pubkey,
    pub owner: Pubkey,
    pub asset: Pubkey,
    pub variant: Variant,
    /// The culprit's suspect id.
    pub culprit: u8,
    /// Seconds into the round of the first buy of the culprit.
    pub first_buy_t: u32,
    pub shares: u64,
    /// Average price paid per culprit share, in micro-USDC.
    pub entry_micro: u64,
    /// Payout minus deposit, in micro-USDC.
    pub profit_micro: i64,
    pub bump: u8,
}

/// `Early read`: the culprit was first bought before the third clue (under 2 clue intervals) at under 35 cents a share.
/// `Close call`: the culprit was first bought in the last minute. Early wins when both could apply (it cannot, but the order is fixed).
pub fn classify(first_buy_t: u32, entry_micro: u64, round_len: i64) -> Variant {
    if first_buy_t < EARLY_READ_SECS && entry_micro < EARLY_READ_PRICE_MICRO {
        Variant::EarlyRead
    } else if i64::from(first_buy_t) >= round_len - CLOSE_CALL_LAST_SECS {
        Variant::CloseCall
    } else {
        Variant::Plain
    }
}

/// Average price paid per share in micro-USDC, rounded up so the label never flatters a player.
pub fn entry_price_micro(cost: u64, shares: u64) -> Option<u64> {
    if shares == 0 {
        return None;
    }
    let n = u128::from(cost) * u128::from(SHARE_UNIT);
    Some(n.div_ceil(u128::from(shares)) as u64)
}

/// Whole cents for display, rounded to nearest.
pub fn cents(micro: u64) -> u64 {
    (micro + 5_000) / 10_000
}

/// Signed micro-USDC as "12.34" or "-0.50" with no floats.
pub fn fmt_usdc(micro: i64) -> String {
    let neg = micro < 0;
    let c = cents(micro.unsigned_abs());
    format!("{}{}.{:02}", if neg { "-" } else { "" }, c / 100, c % 100)
}

#[cfg(test)]
mod tests {
    use super::*;

    const LEN: i64 = 240;

    #[test]
    fn early_read_needs_both_an_early_buy_and_a_cheap_price() {
        assert_eq!(classify(0, 349_999, LEN), Variant::EarlyRead);
        assert_eq!(classify(59, 100_000, LEN), Variant::EarlyRead);
        assert_eq!(
            classify(60, 100_000, LEN),
            Variant::Plain,
            "the third clue is out at 60 s"
        );
        assert_eq!(
            classify(30, 350_000, LEN),
            Variant::Plain,
            "35 cents is not under 35 cents"
        );
    }

    #[test]
    fn close_call_is_the_last_minute() {
        assert_eq!(classify(180, 900_000, LEN), Variant::CloseCall);
        assert_eq!(classify(239, 900_000, LEN), Variant::CloseCall);
        assert_eq!(classify(179, 900_000, LEN), Variant::Plain);
    }

    #[test]
    fn everything_else_is_plain_and_the_order_is_fixed() {
        assert_eq!(classify(100, 500_000, LEN), Variant::Plain);
        // A very short round where both windows overlap: early still wins.
        assert_eq!(classify(10, 100_000, 60), Variant::EarlyRead);
    }

    #[test]
    fn entry_price_rounds_up_and_refuses_zero_shares() {
        assert_eq!(entry_price_micro(18_600_000, 60_000_000), Some(310_000));
        assert_eq!(
            entry_price_micro(1, 3 * SHARE_UNIT),
            Some(1),
            "a third of a micro rounds up"
        );
        assert_eq!(entry_price_micro(5, 0), None);
    }

    #[test]
    fn money_formats_without_floats() {
        assert_eq!(fmt_usdc(28_600_000), "28.60");
        assert_eq!(fmt_usdc(-500_000), "-0.50");
        assert_eq!(fmt_usdc(0), "0.00");
        assert_eq!(fmt_usdc(1_994_999), "1.99");
        assert_eq!(fmt_usdc(1_995_000), "2.00");
        assert_eq!(cents(310_000), 31);
    }
}
