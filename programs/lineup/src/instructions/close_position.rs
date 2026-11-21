use crate::constants::*;
use crate::error::LineupError;
use crate::state::{Position, Round, RoundState};
use anchor_lang::prelude::*;

/// Reclaims a Position's rent after a refund or after the round is Settled. Not allowed while the round is
/// Revealed, because the Position is still needed to claim.
#[derive(Accounts)]
pub struct ClosePosition<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(
        mut,
        close = player,
        seeds = [POSITION_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == player.key() @ LineupError::Unauthorized
    )]
    pub position: Box<Account<'info, Position>>,
}

pub fn close_position_handler(ctx: Context<ClosePosition>) -> Result<()> {
    require!(
        matches!(
            ctx.accounts.round.state,
            RoundState::Refund | RoundState::Settled
        ),
        LineupError::InvalidState
    );
    Ok(())
}
