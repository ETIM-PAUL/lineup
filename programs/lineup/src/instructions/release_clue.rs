use crate::constants::*;
use crate::events::ClueReleased;
use crate::state::Market;
use anchor_lang::prelude::*;

/// Runs on the Ephemeral Rollup against the delegated Market. Permissionless: only someone holding
/// the exact text and salt can pass the hash check, and the backend keeps those until a clue is due.
#[derive(Accounts)]
pub struct ReleaseClue<'info> {
    #[account(mut, seeds = [MARKET_SEED, market.round.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

pub fn release_clue_handler(
    ctx: Context<ReleaseClue>,
    index: u8,
    text: String,
    salt: [u8; 32],
) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    market.release_clue(index, text.as_bytes(), &salt, now)?;
    emit!(ClueReleased {
        round: market.round,
        index,
        text
    });
    Ok(())
}
