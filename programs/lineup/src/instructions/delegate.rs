use crate::constants::*;
use crate::error::LineupError;
use crate::state::{Position, Round};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::anchor::delegate;
use ephemeral_rollups_sdk::cpi::DelegateConfig;

/// Hands the round's Market to the delegation program, pinned to the round's ER validator.
/// Permissionless: the validator comes from the Round, so a caller cannot choose where the Market goes.
#[delegate]
#[derive(Accounts)]
pub struct DelegateMarket<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    /// CHECK: the Market PDA of this round; its seeds are enforced here and again by `delegate_market`.
    #[account(mut, del, seeds = [MARKET_SEED, round.key().as_ref()], bump)]
    pub market: UncheckedAccount<'info>,
}

pub fn delegate_market_handler(ctx: Context<DelegateMarket>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &ctx.accounts.round;
    require!(round.accepts_delegation(now), LineupError::InvalidState);
    let round_key = round.key();
    let validator = round.er_validator;
    ctx.accounts.delegate_market(
        &ctx.accounts.payer,
        &[MARKET_SEED, round_key.as_ref()],
        DelegateConfig {
            validator: Some(validator),
            ..Default::default()
        },
    )?;
    Ok(())
}

/// Hands a player's Position to the delegation program, on the same validator as the Market.
/// Only the owner may do it, and only while trading can still happen.
#[delegate]
#[derive(Accounts)]
pub struct DelegatePosition<'info> {
    #[account(mut)]
    pub owner: Signer<'info>,
    #[account(seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    /// CHECK: the owner's Position PDA for this round; its seeds are enforced here and by `delegate_position`.
    #[account(mut, del, seeds = [POSITION_SEED, round.key().as_ref(), owner.key().as_ref()], bump)]
    pub position: UncheckedAccount<'info>,
}

pub fn delegate_position_handler(ctx: Context<DelegatePosition>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &ctx.accounts.round;
    require!(round.accepts_delegation(now), LineupError::InvalidState);
    // Only a Position owned by this program can be delegated, and it must belong to this round and owner.
    {
        let info = ctx.accounts.position.to_account_info();
        require!(info.owner == &crate::ID, LineupError::InvalidState);
        let data = info.try_borrow_data()?;
        let p = Position::try_deserialize(&mut &data[..])?;
        require!(
            p.owner == ctx.accounts.owner.key(),
            LineupError::Unauthorized
        );
        require!(p.round == round.key(), LineupError::WrongRound);
    }
    let round_key = round.key();
    let owner = ctx.accounts.owner.key();
    let validator = round.er_validator;
    ctx.accounts.delegate_position(
        &ctx.accounts.owner,
        &[POSITION_SEED, round_key.as_ref(), owner.as_ref()],
        DelegateConfig {
            validator: Some(validator),
            ..Default::default()
        },
    )?;
    Ok(())
}
