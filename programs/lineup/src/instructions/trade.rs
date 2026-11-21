use crate::constants::*;
use crate::error::LineupError;
use crate::events::Traded;
use crate::state::{Market, Position};
use anchor_lang::prelude::*;

/// Runs on the Ephemeral Rollup against the delegated Market and Position. Only the position's owner may
/// trade. (Session-key signing is added once the session-keys compatibility spike is done.)
#[derive(Accounts)]
pub struct Trade<'info> {
    pub owner: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.round.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.round.as_ref(), owner.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == owner.key() @ LineupError::Unauthorized
    )]
    pub position: Box<Account<'info, Position>>,
}

pub fn buy_handler(ctx: Context<Trade>, suspect: u8, shares: u64, max_cost: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    let fill = market.buy(&mut ctx.accounts.position, suspect, shares, max_cost, now)?;
    emit!(Traded {
        round: market.round,
        owner: ctx.accounts.owner.key(),
        suspect,
        side: 0,
        shares,
        amount: fill.amount,
        fee: fill.fee,
    });
    Ok(())
}

pub fn sell_handler(ctx: Context<Trade>, suspect: u8, shares: u64, min_return: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    let fill = market.sell(&mut ctx.accounts.position, suspect, shares, min_return, now)?;
    emit!(Traded {
        round: market.round,
        owner: ctx.accounts.owner.key(),
        suspect,
        side: 1,
        shares,
        amount: fill.amount,
        fee: fill.fee,
    });
    Ok(())
}
