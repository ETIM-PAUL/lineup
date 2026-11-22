use crate::commit::verify_clue;
use crate::constants::*;
use crate::error::LineupError;
use crate::lmsr;
use crate::math::{fee_round_up, spread_ok};
use crate::state::Position;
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
    /// Fills a freshly created Market in place (a 2 KB value built on the stack would overflow the
    /// 4 KB BPF frame). Everything an ER trade needs is copied from Config, Round and Case here.
    #[allow(clippy::too_many_arguments)]
    pub fn init_from(
        &mut self,
        round: Pubkey,
        case_id: [u8; 16],
        clue_commits: &[[u8; 32]; CLUE_COUNT],
        cfg: &crate::state::Config,
        start_ts: i64,
        end_ts: i64,
        bump: u8,
    ) {
        self.round = round;
        self.case_id = case_id;
        self.state = MarketState::Trading;
        self.b_usdc = cfg.b_usdc;
        self.fee_bps = cfg.fee_bps;
        self.min_trade = cfg.min_trade;
        self.max_trade = cfg.max_trade;
        self.clue_pause_secs = cfg.clue_pause_secs;
        self.clue_interval_secs = cfg.clue_interval_secs;
        self.start_ts = start_ts;
        self.end_ts = end_ts;
        self.pause_until = 0;
        self.q = [0; NUM_SUSPECTS];
        self.collected = 0;
        self.fees = 0;
        self.next_clue = 0;
        self.clue_commits = *clue_commits;
        self.clue_len = [0; CLUE_COUNT];
        self.clue_text = [[0; MAX_CLUE_BYTES]; CLUE_COUNT];
        self.trades = 0;
        self.bump = bump;
    }

    /// Stops trading for good. Only once the round has ended, and only once.
    pub fn stop_trading(&mut self, now: i64) -> std::result::Result<(), crate::error::LineupError> {
        if self.state != MarketState::Trading || now < self.end_ts {
            return Err(crate::error::LineupError::InvalidState);
        }
        self.state = MarketState::Closed;
        Ok(())
    }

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

/// What a trade cost or paid, in USDC base units.
#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub struct Fill {
    /// LMSR cost (buy) or return (sell), before the fee.
    pub amount: u64,
    /// Fee, rounded up.
    pub fee: u64,
    /// Buy: `amount + fee` paid. Sell: `amount - fee` received.
    pub total: u64,
}

impl Market {
    // `%` rather than `is_multiple_of`: the SBF toolchain's Rust can be older than the host's.
    #[allow(clippy::manual_is_multiple_of)]
    fn check_trade(
        &self,
        pos: &Position,
        suspect: u8,
        shares: u64,
        now: i64,
    ) -> std::result::Result<(), LineupError> {
        self.can_trade(now)?;
        if pos.round != self.round {
            return Err(LineupError::WrongRound);
        }
        if now >= pos.end_ts {
            return Err(LineupError::TradingClosed);
        }
        if (suspect as usize) >= NUM_SUSPECTS {
            return Err(LineupError::BadCulprit);
        }
        if shares < self.min_trade || shares > self.max_trade || shares % SHARE_UNIT != 0 {
            return Err(LineupError::BadTradeSize);
        }
        Ok(())
    }

    /// Buys `shares` of `suspect` for the position. Fails if the all-in price exceeds `max_cost`.
    /// Moves value between the position's cash and the market's `collected` and `fees` (invariant I1).
    pub fn buy(
        &mut self,
        pos: &mut Position,
        suspect: u8,
        shares: u64,
        max_cost: u64,
        now: i64,
    ) -> std::result::Result<Fill, LineupError> {
        self.check_trade(pos, suspect, shares, now)?;
        let i = suspect as usize;
        let mut q2 = self.q;
        q2[i] = q2[i].checked_add(shares).ok_or(LineupError::Overflow)?;
        if !spread_ok(&q2, self.b_usdc) {
            return Err(LineupError::SpreadTooWide);
        }
        let amount = lmsr::buy_cost(&self.q, self.b_usdc, i, shares)?;
        let fee = fee_round_up(amount, self.fee_bps).ok_or(LineupError::Overflow)?;
        let total = amount.checked_add(fee).ok_or(LineupError::Overflow)?;
        if total > max_cost {
            return Err(LineupError::Slippage);
        }
        if total > pos.cash {
            return Err(LineupError::InsufficientFunds);
        }

        pos.cash -= total;
        pos.shares[i] += shares;
        pos.cost[i] = pos.cost[i]
            .checked_add(total)
            .ok_or(LineupError::Overflow)?;
        if pos.first_buy_t[i] == NEVER {
            pos.first_buy_t[i] = u32::try_from(now - self.start_ts).unwrap_or(NEVER - 1);
        }
        pos.trades = pos.trades.saturating_add(1);
        self.q = q2;
        self.collected = self
            .collected
            .checked_add(amount)
            .ok_or(LineupError::Overflow)?;
        self.fees = self.fees.checked_add(fee).ok_or(LineupError::Overflow)?;
        self.trades = self.trades.saturating_add(1);
        Ok(Fill { amount, fee, total })
    }

    /// Sells `shares` of `suspect` from the position. Fails if the player would receive less than `min_return`.
    pub fn sell(
        &mut self,
        pos: &mut Position,
        suspect: u8,
        shares: u64,
        min_return: u64,
        now: i64,
    ) -> std::result::Result<Fill, LineupError> {
        self.check_trade(pos, suspect, shares, now)?;
        let i = suspect as usize;
        if pos.shares[i] < shares {
            return Err(LineupError::InsufficientFunds);
        }
        let amount = lmsr::sell_return(&self.q, self.b_usdc, i, shares)?;
        let fee = fee_round_up(amount, self.fee_bps)
            .ok_or(LineupError::Overflow)?
            .min(amount);
        let total = amount - fee;
        if total < min_return {
            return Err(LineupError::Slippage);
        }

        // Average-cost basis: remove the proportional part, rounding down.
        let removed =
            (u128::from(pos.cost[i]) * u128::from(shares) / u128::from(pos.shares[i])) as u64;
        pos.cash = pos.cash.checked_add(total).ok_or(LineupError::Overflow)?;
        pos.cost[i] -= removed;
        pos.shares[i] -= shares;
        pos.trades = pos.trades.saturating_add(1);
        self.q[i] -= shares;
        // collected >= exact pool at all times (buys round up, sells round down), so this cannot underflow.
        self.collected = self
            .collected
            .checked_sub(amount)
            .ok_or(LineupError::SolvencyViolation)?;
        self.fees = self.fees.checked_add(fee).ok_or(LineupError::Overflow)?;
        self.trades = self.trades.saturating_add(1);
        Ok(Fill { amount, fee, total })
    }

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

    // ---- buy / sell

    use crate::math::seed_amount;

    const U: u64 = SHARE_UNIT;

    fn funded(deposit: u64) -> (Market, Position) {
        let m = market();
        let p = Position::new(m.round, Pubkey::new_unique(), m.end_ts, deposit, 0);
        (m, p)
    }

    #[test]
    fn a_buy_charges_the_quote_plus_fee_and_conserves_value() {
        let (mut m, mut p) = funded(100 * U);
        let f = m.buy(&mut p, 1, 50 * U, u64::MAX, 1_100).unwrap();
        assert_eq!(f.amount, 15_029_783); // phase 1 example 1
        assert_eq!(f.fee, 150_298); // 1%, rounded up
        assert_eq!(f.total, f.amount + f.fee);
        assert_eq!(p.cash, 100 * U - f.total);
        assert_eq!((p.shares[1], p.cost[1], m.q[1]), (50 * U, f.total, 50 * U));
        assert_eq!(
            (m.collected, m.fees, m.trades, p.trades),
            (f.amount, f.fee, 1, 1)
        );
        assert_eq!(p.first_buy_t[1], 100, "100 s after open");
        assert_eq!(
            p.cash + m.collected + m.fees,
            100 * U,
            "I1: deposit = cash + collected + fees"
        );
    }

    #[test]
    fn slippage_limits_hold_exactly_and_failed_trades_change_nothing() {
        let (mut m, mut p) = funded(100 * U);
        let (m0, p0) = (m.q, p.cash);
        assert_eq!(
            m.buy(&mut p, 1, 50 * U, 15_180_080, 1_100),
            Err(LineupError::Slippage),
            "one unit under the all-in price"
        );
        assert_eq!((m.q, p.cash, m.collected, m.fees), (m0, p0, 0, 0));
        assert!(
            m.buy(&mut p, 1, 50 * U, 15_180_081, 1_100).is_ok(),
            "exactly the all-in price passes"
        );
        // sell: demanding more than the player would receive fails
        let (q_before, cash_before) = (m.q, p.cash);
        assert_eq!(
            m.sell(&mut p, 1, 50 * U, u64::MAX, 1_100),
            Err(LineupError::Slippage)
        );
        assert_eq!((m.q, p.cash), (q_before, cash_before));
        assert!(m.sell(&mut p, 1, 50 * U, 0, 1_100).is_ok());
    }

    #[test]
    fn a_player_cannot_spend_more_than_their_cash_or_sell_what_they_do_not_hold() {
        let (mut m, mut p) = funded(10 * U);
        assert_eq!(
            m.buy(&mut p, 0, 100 * U, u64::MAX, 1_100),
            Err(LineupError::InsufficientFunds)
        );
        assert_eq!(p.cash, 10 * U);
        assert_eq!(
            m.sell(&mut p, 0, U, 0, 1_100),
            Err(LineupError::InsufficientFunds)
        );
        m.buy(&mut p, 0, 10 * U, u64::MAX, 1_100).unwrap();
        assert_eq!(
            m.sell(&mut p, 0, 11 * U, 0, 1_100),
            Err(LineupError::InsufficientFunds)
        );
        assert_eq!(
            m.sell(&mut p, 1, U, 0, 1_100),
            Err(LineupError::InsufficientFunds),
            "holds none of suspect 1"
        );
    }

    #[test]
    fn trade_sizes_are_whole_shares_within_the_limits() {
        let (mut m, mut p) = funded(1_000 * U);
        for bad in [0, 1, U - 1, U + 1, 500_000, 101 * U, 100 * U + 1, u64::MAX] {
            assert_eq!(
                m.buy(&mut p, 0, bad, u64::MAX, 1_100),
                Err(LineupError::BadTradeSize),
                "{bad}"
            );
        }
        assert!(m.buy(&mut p, 0, U, u64::MAX, 1_100).is_ok(), "minimum");
        assert!(
            m.buy(&mut p, 0, 100 * U, u64::MAX, 1_100).is_ok(),
            "maximum"
        );
        assert_eq!(
            m.buy(&mut p, 4, U, u64::MAX, 1_100),
            Err(LineupError::BadCulprit),
            "no such suspect"
        );
    }

    #[test]
    fn trading_respects_the_pause_the_window_and_the_position() {
        let (mut m, mut p) = funded(100 * U);
        m.pause_until = 1_035;
        assert_eq!(
            m.buy(&mut p, 0, U, u64::MAX, 1_034),
            Err(LineupError::TradingPaused)
        );
        assert_eq!(
            m.sell(&mut p, 0, U, 0, 1_034),
            Err(LineupError::TradingPaused)
        );
        assert!(m.buy(&mut p, 0, U, u64::MAX, 1_035).is_ok());
        assert_eq!(
            m.buy(&mut p, 0, U, u64::MAX, 999),
            Err(LineupError::TradingClosed),
            "before open"
        );
        assert_eq!(
            m.buy(&mut p, 0, U, u64::MAX, 1_240),
            Err(LineupError::TradingClosed),
            "at close"
        );
        let mut other = Position::new(
            Pubkey::new_unique(),
            Pubkey::new_unique(),
            m.end_ts,
            100 * U,
            0,
        );
        assert_eq!(
            m.buy(&mut other, 0, U, u64::MAX, 1_100),
            Err(LineupError::WrongRound),
            "position of another round"
        );
        let mut short = Position::new(m.round, Pubkey::new_unique(), 1_100, 100 * U, 0);
        assert_eq!(
            m.buy(&mut short, 0, U, u64::MAX, 1_100),
            Err(LineupError::TradingClosed),
            "position window over"
        );
        m.state = MarketState::Closed;
        assert_eq!(
            m.buy(&mut p, 0, U, u64::MAX, 1_100),
            Err(LineupError::TradingClosed)
        );
    }

    #[test]
    fn buying_then_selling_the_same_shares_costs_fees_and_returns_the_basis() {
        let (mut m, mut p) = funded(100 * U);
        let buy = m.buy(&mut p, 2, 20 * U, u64::MAX, 1_100).unwrap();
        let sell = m.sell(&mut p, 2, 20 * U, 0, 1_100).unwrap();
        assert!(
            sell.total < buy.total,
            "fees and rounding only ever cost the trader"
        );
        assert_eq!((p.shares[2], p.cost[2], m.q[2]), (0, 0, 0));
        assert_eq!(p.cash + m.collected + m.fees, 100 * U);
        assert!(
            m.collected <= 1,
            "pool is back to (almost) zero: {}",
            m.collected
        );
    }

    #[test]
    fn a_partial_sell_removes_a_proportional_part_of_the_cost_basis() {
        let (mut m, mut p) = funded(100 * U);
        let buy = m.buy(&mut p, 0, 40 * U, u64::MAX, 1_100).unwrap();
        m.sell(&mut p, 0, 10 * U, 0, 1_100).unwrap();
        assert_eq!(p.shares[0], 30 * U);
        assert_eq!(
            p.cost[0],
            buy.total - buy.total / 4,
            "a quarter of the basis left with a quarter of the shares"
        );
    }

    #[test]
    fn buys_stop_at_the_spread_limit() {
        let mut m = market();
        let mut p = Position::new(m.round, Pubkey::new_unique(), m.end_ts, u64::MAX / 4, 0);
        let mut last = Ok(Fill {
            amount: 0,
            fee: 0,
            total: 0,
        });
        for _ in 0..200 {
            last = m.buy(&mut p, 3, 100 * U, u64::MAX, 1_100);
            if last.is_err() {
                break;
            }
        }
        assert_eq!(last, Err(LineupError::SpreadTooWide));
        assert!(m.q[3] <= 20 * m.b_usdc, "stopped within 20 b: {}", m.q[3]);
        assert!(m.q[3] >= 19 * m.b_usdc, "but only just: {}", m.q[3]);
    }

    /// Done criterion: random trades by many players never leave the vault short.
    /// For every possible winner w, the vault must cover every player's cash plus the winning shares:
    ///     sum(cash) + q[w] <= seed + total_deposited - fees        (invariants I1, I3, I4)
    #[test]
    fn ten_thousand_random_trades_per_liquidity_level_never_make_the_vault_insolvent() {
        const PLAYERS: usize = 50;
        const DEPOSIT: u64 = 500 * U;
        let mut s = 0x9e37_79b9_7f4a_7c15u64;
        let mut next = move || {
            s ^= s << 13;
            s ^= s >> 7;
            s ^= s << 17;
            s
        };
        for b_usdc in [50 * U, 100 * U, 200 * U, 1_000 * U] {
            let mut m = market();
            m.b_usdc = b_usdc;
            let seed = seed_amount(b_usdc).unwrap();
            let total_deposited = DEPOSIT * PLAYERS as u64;
            let mut players: Vec<Position> = (0..PLAYERS)
                .map(|_| Position::new(m.round, Pubkey::new_unique(), m.end_ts, DEPOSIT, 0))
                .collect();
            let mut favourite = 0usize;
            let (mut ok, mut rejected, mut max_spread) = (0u32, 0u32, 0u64);

            while ok < 10_000 {
                assert!(
                    ok + rejected < 400_000,
                    "simulation is not making progress (b={b_usdc})"
                );
                if next() % 500 == 0 {
                    favourite = (next() % 4) as usize;
                }
                let p = &mut players[(next() % PLAYERS as u64) as usize];
                let i = if next() % 100 < 55 {
                    favourite
                } else {
                    (next() % 4) as usize
                };
                let shares = if next() % 100 < 15 {
                    80 + next() % 21
                } else {
                    1 + next() % 30
                } * U;
                let res = if next() % 100 < 66 {
                    m.buy(p, i as u8, shares, u64::MAX, 1_100)
                } else {
                    m.sell(p, i as u8, shares, 0, 1_100)
                };
                if res.is_err() {
                    rejected += 1;
                    continue;
                }
                ok += 1;

                let cash: u64 = players.iter().map(|p| p.cash).sum();
                let vault_after_fees = seed + total_deposited - m.fees;
                // I1: value is conserved.
                assert_eq!(
                    cash + m.collected + m.fees,
                    total_deposited,
                    "conservation after trade {ok} (b={b_usdc})"
                );
                for w in 0..NUM_SUSPECTS {
                    // I3: the LMSR solvency bound.
                    assert!(
                        m.q[w] <= seed + m.collected,
                        "I3 broken for winner {w} after trade {ok} (b={b_usdc})"
                    );
                    // I4: the vault covers every player's cash plus the winning shares.
                    assert!(
                        cash + m.q[w] <= vault_after_fees,
                        "insolvent for winner {w} after trade {ok} (b={b_usdc})"
                    );
                }
                let held: Vec<u64> = (0..NUM_SUSPECTS)
                    .map(|w| players.iter().map(|p| p.shares[w]).sum())
                    .collect();
                assert_eq!(
                    held,
                    m.q.to_vec(),
                    "players hold exactly the outstanding shares"
                );
                max_spread = max_spread.max(m.q.iter().max().unwrap() - m.q.iter().min().unwrap());
            }
            eprintln!(
                "b={} USDC: 10000 trades ok, {rejected} rejected, widest spread {:.1} b",
                b_usdc / U,
                max_spread as f64 / b_usdc as f64
            );
            assert!(
                rejected > 0,
                "the run should have hit some limits (b={b_usdc})"
            );
            assert!(
                max_spread > 5 * b_usdc,
                "the run should stress wide spreads (b={b_usdc})"
            );
        }
    }

    // ---- Phase 9: init and stop_trading

    #[test]
    fn stop_trading_only_after_the_end_and_only_once() {
        let mut m = market();
        assert_eq!(m.stop_trading(1_239), Err(LineupError::InvalidState));
        assert_eq!(m.state, MarketState::Trading);
        assert_eq!(m.stop_trading(1_240), Ok(()));
        assert_eq!(m.state, MarketState::Closed);
        assert_eq!(m.stop_trading(2_000), Err(LineupError::InvalidState));
        assert_eq!(m.can_trade(1_100), Err(LineupError::TradingClosed));
    }

    #[test]
    fn init_from_copies_the_config_and_the_sealed_clues() {
        let cfg = crate::state::Config {
            admin: Pubkey::default(),
            treasury: Pubkey::default(),
            usdc_mint: Pubkey::default(),
            er_validator: Pubkey::default(),
            b_usdc: 123_000_000,
            fee_bps: 77,
            min_trade: 1_000_000,
            max_trade: 50_000_000,
            min_deposit: 0,
            max_deposit: 0,
            round_len_secs: 240,
            clue_interval_secs: 30,
            clue_pause_secs: 5,
            reveal_timeout_secs: 600,
            claim_window_secs: 0,
            paused: false,
            next_round_id: 0,
            bump: 0,
        };
        let mut m = market();
        m.q = [9; NUM_SUSPECTS];
        m.collected = 5;
        m.trades = 3;
        m.state = MarketState::Closed;
        let round = Pubkey::new_unique();
        let clues = [[7u8; 32]; CLUE_COUNT];
        m.init_from(round, [4; 16], &clues, &cfg, 10, 250, 254);
        assert_eq!((m.round, m.case_id, m.bump), (round, [4; 16], 254));
        assert_eq!(
            (m.b_usdc, m.fee_bps, m.max_trade),
            (123_000_000, 77, 50_000_000)
        );
        assert_eq!((m.start_ts, m.end_ts), (10, 250));
        assert_eq!(m.state, MarketState::Trading);
        assert_eq!((m.q, m.collected, m.fees, m.trades), ([0; 4], 0, 0, 0));
        assert_eq!(m.clue_commits, clues);
        assert_eq!(m.next_clue, 0);
    }
}
