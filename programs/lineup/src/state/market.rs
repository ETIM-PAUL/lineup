use crate::constants::*;
use anchor_lang::prelude::*;

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, Debug, InitSpace)]
pub enum MarketState {
    Trading,
    Closed,
}

/// Hot LMSR state, delegated to the ER. PDA `["market", round]`.
/// Self-contained: everything an ER trade needs is snapshotted here at open.
///
/// NOTE: at about 2 KB this must be boxed (`Box<Account<Market>>`) in instruction contexts,
/// otherwise deserialising it can overflow the 4 KB BPF stack frame.
#[account]
#[derive(InitSpace)]
pub struct Market {
    pub round: Pubkey,
    pub state: MarketState,
    pub b_usdc: u64,
    pub fee_bps: u16,
    pub min_trade: u64,
    pub max_trade: u64,
    pub clue_pause_secs: u16,
    pub clue_interval_secs: u16,
    pub start_ts: i64,
    pub end_ts: i64,
    /// Trading is rejected until this time (set with each clue release).
    pub pause_until: i64,
    /// Outstanding shares per suspect (6 decimals).
    pub q: [u64; NUM_SUSPECTS],
    /// Net pool: C(q) - C(0).
    pub collected: u64,
    pub fees: u64,
    pub next_clue: u8,
    pub clue_commits: [[u8; 32]; CLUE_COUNT],
    pub clue_len: [u8; CLUE_COUNT],
    pub clue_text: [[u8; MAX_CLUE_BYTES]; CLUE_COUNT],
    pub trades: u32,
    pub bump: u8,
}

impl Market {
    /// Trading rules: Trading state, inside `[start, end)`, and not in a post-clue pause.
    pub fn can_trade(&self, now: i64) -> std::result::Result<(), crate::error::LineupError> {
        use crate::error::LineupError::*;
        if self.state != MarketState::Trading || now >= self.end_ts || now < self.start_ts {
            return Err(TradingClosed);
        }
        if now < self.pause_until {
            return Err(TradingPaused);
        }
        Ok(())
    }

    /// Clue `i` may be released only in order and not before `start + i * interval`.
    pub fn clue_due(&self, i: u8, now: i64) -> bool {
        if i != self.next_clue || (i as usize) >= CLUE_COUNT {
            return false;
        }
        self.start_ts
            .checked_add((i as i64) * (self.clue_interval_secs as i64))
            .is_some_and(|due| now >= due)
    }

    /// The pause that must be set in the same transaction as a clue release.
    pub fn pause_after_clue(&self, now: i64) -> Option<i64> {
        now.checked_add(self.clue_pause_secs as i64)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::LineupError;

    fn market() -> Market {
        Market {
            round: Pubkey::default(),
            state: MarketState::Trading,
            b_usdc: 100_000_000,
            fee_bps: 100,
            min_trade: 1_000_000,
            max_trade: 100_000_000,
            clue_pause_secs: 5,
            clue_interval_secs: 30,
            start_ts: 1_000,
            end_ts: 1_240,
            pause_until: 0,
            q: [0; NUM_SUSPECTS],
            collected: 0,
            fees: 0,
            next_clue: 0,
            clue_commits: [[0; 32]; CLUE_COUNT],
            clue_len: [0; CLUE_COUNT],
            clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
            trades: 0,
            bump: 0,
        }
    }

    #[test]
    fn trading_window_and_pause() {
        let mut m = market();
        assert_eq!(m.can_trade(999), Err(LineupError::TradingClosed));
        assert_eq!(m.can_trade(1_000), Ok(()));
        assert_eq!(m.can_trade(1_239), Ok(()));
        assert_eq!(m.can_trade(1_240), Err(LineupError::TradingClosed));
        m.pause_until = 1_035;
        assert_eq!(m.can_trade(1_034), Err(LineupError::TradingPaused));
        assert_eq!(m.can_trade(1_035), Ok(()));
        m.state = MarketState::Closed;
        assert_eq!(m.can_trade(1_100), Err(LineupError::TradingClosed));
    }

    #[test]
    fn clues_release_in_order_on_schedule() {
        let mut m = market();
        assert!(m.clue_due(0, 1_000));
        assert!(!m.clue_due(1, 1_030)); // out of order: clue 0 not released yet
        m.next_clue = 1;
        assert!(!m.clue_due(1, 1_029));
        assert!(m.clue_due(1, 1_030));
        m.next_clue = 7;
        assert!(m.clue_due(7, 1_210)); // last clue, 30 s before close
        m.next_clue = 8;
        assert!(!m.clue_due(8, 9_999));
    }

    #[test]
    fn pause_is_five_seconds_after_the_clue() {
        assert_eq!(market().pause_after_clue(1_030), Some(1_035));
        assert_eq!(market().pause_after_clue(i64::MAX), None);
    }
}
