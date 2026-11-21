use crate::commit::verify_clue;
use crate::constants::*;
use crate::error::LineupError;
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
    /// Onchain case id (16 bytes), copied from the Case at open. Needed to verify clue hashes on the ER.
    pub case_id: [u8; 16],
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

impl Market {
    /// Publishes clue `index` if it is due, in order, and its text matches the sealed hash.
    /// Sets the post-clue trading pause in the same step, so a bot cannot trade on the clue first.
    pub fn release_clue(
        &mut self,
        index: u8,
        text: &[u8],
        salt: &[u8; 32],
        now: i64,
    ) -> std::result::Result<(), LineupError> {
        if self.state != MarketState::Trading || now >= self.end_ts {
            return Err(LineupError::TradingClosed);
        }
        if !self.clue_due(index, now) {
            return Err(LineupError::ClueNotDue);
        }
        if text.is_empty() || text.len() > MAX_CLUE_BYTES {
            return Err(LineupError::ClueTextInvalid);
        }
        let i = index as usize;
        if !verify_clue(&self.clue_commits[i], &self.case_id, index, salt, text) {
            return Err(LineupError::HashMismatch);
        }
        let pause = self.pause_after_clue(now).ok_or(LineupError::Overflow)?;
        self.clue_text[i] = [0; MAX_CLUE_BYTES];
        self.clue_text[i][..text.len()].copy_from_slice(text);
        self.clue_len[i] = text.len() as u8;
        self.next_clue = self.next_clue.checked_add(1).ok_or(LineupError::Overflow)?;
        self.pause_until = pause;
        Ok(())
    }

    /// The published text of clue `index`, if released.
    pub fn clue(&self, index: usize) -> Option<&[u8]> {
        if index >= CLUE_COUNT || index >= self.next_clue as usize {
            return None;
        }
        Some(&self.clue_text[index][..self.clue_len[index] as usize])
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::error::LineupError;

    fn market() -> Market {
        Market {
            round: Pubkey::default(),
            case_id: [0; 16],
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

    // ---- release_clue

    use crate::commit::clue_commit;

    const CASE_ID: [u8; 16] = [3; 16];
    const TEXTS: [&str; CLUE_COUNT] = [
        "At 10:52 p.m. the lights flickered.",
        "Dominic was in the cellar.",
        "Whoever took it wore gloves.",
        "Vera was on stage on camera.",
        "The cut was left-handed.",
        "Three suspects carry debts.",
        "Julian left at 10:31 p.m.",
        "A facing transfer needs training.",
    ];

    fn salt(i: usize) -> [u8; 32] {
        [i as u8 + 10; 32]
    }

    fn sealed() -> Market {
        let mut m = market();
        m.case_id = CASE_ID;
        for (i, text) in TEXTS.iter().enumerate() {
            m.clue_commits[i] = clue_commit(&CASE_ID, i as u8, &salt(i), text.as_bytes());
        }
        m
    }

    #[test]
    fn a_due_clue_with_the_right_text_is_published_and_pauses_trading() {
        let mut m = sealed();
        assert_eq!(
            m.release_clue(0, TEXTS[0].as_bytes(), &salt(0), 1_000),
            Ok(())
        );
        assert_eq!(m.clue(0), Some(TEXTS[0].as_bytes()));
        assert_eq!(m.next_clue, 1);
        assert_eq!(m.pause_until, 1_005);
        assert_eq!(m.can_trade(1_004), Err(LineupError::TradingPaused));
        assert_eq!(m.can_trade(1_005), Ok(()));
        assert_eq!(m.clue(1), None, "unreleased clues stay hidden");
    }

    #[test]
    fn an_edited_clue_is_rejected_and_nothing_is_published() {
        let mut m = sealed();
        for edited in [
            "At 10:52 p.m. the lights flickered",
            "At 10:52 p.m. the lights flickered. ",
            "at 10:52 p.m. the lights flickered.",
        ] {
            assert_eq!(
                m.release_clue(0, edited.as_bytes(), &salt(0), 1_000),
                Err(LineupError::HashMismatch)
            );
        }
        assert_eq!(m.next_clue, 0);
        assert_eq!(m.clue(0), None);
        assert_eq!(m.pause_until, 0, "a failed release must not pause trading");
    }

    #[test]
    fn a_wrong_salt_or_another_clues_text_is_rejected() {
        let mut m = sealed();
        assert_eq!(
            m.release_clue(0, TEXTS[0].as_bytes(), &salt(1), 1_000),
            Err(LineupError::HashMismatch)
        );
        assert_eq!(
            m.release_clue(0, TEXTS[1].as_bytes(), &salt(0), 1_000),
            Err(LineupError::HashMismatch)
        );
    }

    #[test]
    fn clues_cannot_come_early_out_of_order_or_after_close() {
        let mut m = sealed();
        assert_eq!(
            m.release_clue(1, TEXTS[1].as_bytes(), &salt(1), 1_030),
            Err(LineupError::ClueNotDue),
            "out of order"
        );
        m.release_clue(0, TEXTS[0].as_bytes(), &salt(0), 1_000)
            .unwrap();
        assert_eq!(
            m.release_clue(1, TEXTS[1].as_bytes(), &salt(1), 1_029),
            Err(LineupError::ClueNotDue),
            "one second early"
        );
        assert_eq!(
            m.release_clue(0, TEXTS[0].as_bytes(), &salt(0), 1_031),
            Err(LineupError::ClueNotDue),
            "twice"
        );
        assert_eq!(
            m.release_clue(1, TEXTS[1].as_bytes(), &salt(1), 1_030),
            Ok(())
        );
        m.next_clue = 7;
        assert_eq!(
            m.release_clue(7, TEXTS[7].as_bytes(), &salt(7), 1_240),
            Err(LineupError::TradingClosed),
            "at or after end"
        );
        m.state = MarketState::Closed;
        assert_eq!(
            m.release_clue(7, TEXTS[7].as_bytes(), &salt(7), 1_220),
            Err(LineupError::TradingClosed)
        );
    }

    #[test]
    fn the_whole_case_releases_in_order_and_text_lengths_are_bounded() {
        let mut m = sealed();
        for (i, text) in TEXTS.iter().enumerate() {
            let now = 1_000 + (i as i64) * 30;
            assert_eq!(
                m.release_clue(i as u8, text.as_bytes(), &salt(i), now),
                Ok(()),
                "clue {i}"
            );
        }
        assert_eq!(m.next_clue as usize, CLUE_COUNT);
        assert_eq!(m.clue(7), Some(TEXTS[7].as_bytes()));

        let mut m = sealed();
        assert_eq!(
            m.release_clue(0, b"", &salt(0), 1_000),
            Err(LineupError::ClueTextInvalid)
        );
        let long = vec![b'x'; MAX_CLUE_BYTES + 1];
        m.clue_commits[0] = clue_commit(&CASE_ID, 0, &salt(0), &long);
        assert_eq!(
            m.release_clue(0, &long, &salt(0), 1_000),
            Err(LineupError::ClueTextInvalid),
            "201 bytes, even if hash matches"
        );
        let max = vec![b'y'; MAX_CLUE_BYTES];
        m.clue_commits[0] = clue_commit(&CASE_ID, 0, &salt(0), &max);
        assert_eq!(
            m.release_clue(0, &max, &salt(0), 1_000),
            Ok(()),
            "200 bytes is the limit"
        );
        assert_eq!(m.clue(0).unwrap().len(), MAX_CLUE_BYTES);
    }
}
