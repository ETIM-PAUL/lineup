use crate::constants::*;
use crate::error::LineupError;
use crate::events::RoundFinalized;
use crate::state::{Config, Market, Round};
use anchor_lang::prelude::*;

/// Anyone, once the Market is back on Solana and Closed: copies its final state onto the Round.
/// The Market account is owned by this program again only after commit-and-undelegate, so a Market
/// that is still delegated cannot be passed here.
#[derive(Accounts)]
pub struct FinalizeClose<'info> {
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(
        seeds = [MARKET_SEED, round.key().as_ref()],
        bump = market.bump,
        constraint = market.round == round.key() @ LineupError::WrongRound
    )]
    pub market: Box<Account<'info, Market>>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
}

pub fn finalize_close_handler(ctx: Context<FinalizeClose>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &mut ctx.accounts.round;
    require!(now >= round.end_ts, LineupError::InvalidState);
    round.finalize(&ctx.accounts.market)?;
    emit!(RoundFinalized {
        round: round.key(),
        final_q: round.final_q,
        collected: round.final_collected,
        fees: round.final_fees,
    });
    Ok(())
}
