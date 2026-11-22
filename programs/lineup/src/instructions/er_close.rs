use crate::constants::*;
use crate::error::LineupError;
use crate::events::MarketClosed;
use crate::state::{Market, Position};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::commit;
use ephemeral_rollups_sdk::ephem::{FoldableIntentBuilder, MagicIntentBundleBuilder};
use session_keys::{session_auth_or, Session, SessionError, SessionTokenV2};

/// Runs on the ER. Anyone, once the round has ended: stops trading and sends the Market back to Solana.
/// After the commit lands, `finalize_close` copies its numbers onto the Round.
#[commit]
#[derive(Accounts)]
pub struct CloseMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [MARKET_SEED, market.round.as_ref()], bump = market.bump)]
    pub market: Box<Account<'info, Market>>,
}

pub fn close_market_handler(ctx: Context<CloseMarket>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let market = &mut ctx.accounts.market;
    market.stop_trading(now)?;
    emit!(MarketClosed {
        round: market.round,
        q: market.q,
        collected: market.collected,
        fees: market.fees,
        trades: market.trades,
    });
    // Write the new state into the account data before the CPI reads it.
    market.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        ctx.accounts.payer.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[ctx.accounts.market.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}

/// Runs on the ER. Sends a Position back to Solana so it can be claimed or refunded.
/// The owner may do it any time. After the round ends anyone may, so a player who disappears
/// cannot trap their own claim, and a crank can sweep every Position.
#[commit]
#[derive(Accounts, Session)]
pub struct UndelegatePosition<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(
        mut,
        seeds = [POSITION_SEED, position.round.as_ref(), position.owner.as_ref()],
        bump = position.bump
    )]
    pub position: Box<Account<'info, Position>>,
    #[session(signer = payer, authority = position.owner.key())]
    pub session_token: Option<Account<'info, SessionTokenV2>>,
}

#[session_auth_or(
    ctx.accounts.payer.key() == ctx.accounts.position.owner || ctx.accounts.position.anyone_may_undelegate(Clock::get()?.unix_timestamp),
    LineupError::Unauthorized
)]
pub fn undelegate_position_handler(ctx: Context<UndelegatePosition>) -> Result<()> {
    ctx.accounts.position.exit(&crate::ID)?;
    MagicIntentBundleBuilder::new(
        ctx.accounts.payer.to_account_info(),
        ctx.accounts.magic_context.to_account_info(),
        ctx.accounts.magic_program.to_account_info(),
    )
    .commit_and_undelegate(&[ctx.accounts.position.to_account_info()])
    .build_and_invoke()?;
    Ok(())
}
