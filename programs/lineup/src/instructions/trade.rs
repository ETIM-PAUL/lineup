use crate::constants::*;
use crate::error::LineupError;
use crate::events::Traded;
use crate::state::{Market, Position};
use anchor_lang::prelude::*;
use session_keys::{session_auth_or, Session, SessionError, SessionTokenV2};

/// Runs on the Ephemeral Rollup against the delegated Market and Position. The position's owner may
/// trade, or a session key the owner approved for this program (it can trade and send the Position back to Solana,
/// nothing else, so a stolen session key can never withdraw: the worst case is the Position's own cash, or a Position
/// pulled off the rollup early, which the owner can delegate again while the round is open).
#[derive(Accounts, Session)]
pub struct Trade<'info> {
    pub signer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.round.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
    #[account(
        mut,
        seeds = [POSITION_SEED, market.round.as_ref(), position.owner.as_ref()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, Position>>,
    #[session(signer = signer, authority = position.owner.key())]
    pub session_token: Option<Account<'info, SessionTokenV2>>,
}

#[session_auth_or(
    ctx.accounts.position.owner == ctx.accounts.signer.key(),
    LineupError::Unauthorized
)]
pub fn buy_handler(ctx: Context<Trade>, suspect: u8, shares: u64, max_cost: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    let fill = market.buy(&mut ctx.accounts.position, suspect, shares, max_cost, now)?;
    emit!(Traded {
        round: market.round,
        owner: ctx.accounts.position.owner,
        suspect,
        side: 0,
        shares,
        amount: fill.amount,
        fee: fill.fee,
    });
    Ok(())
}

#[session_auth_or(
    ctx.accounts.position.owner == ctx.accounts.signer.key(),
    LineupError::Unauthorized
)]
pub fn sell_handler(ctx: Context<Trade>, suspect: u8, shares: u64, min_return: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    let fill = market.sell(&mut ctx.accounts.position, suspect, shares, min_return, now)?;
    emit!(Traded {
        round: market.round,
        owner: ctx.accounts.position.owner,
        suspect,
        side: 1,
        shares,
        amount: fill.amount,
        fee: fill.fee,
    });
    Ok(())
}
