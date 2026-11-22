use crate::constants::*;
use crate::error::LineupError;
use crate::events::RoundOpened;
use crate::state::{Case, Config, Draw, DrawState, Market, Round};
use anchor_lang::prelude::*;

/// Opens a Scheduled round: binds the case the VRF drew and creates the Market that will trade on the ER.
/// Permissionless: nobody chooses the case, the draw did, so a crank can do this.
#[derive(Accounts)]
pub struct OpenRound<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(seeds = [DRAW_SEED, round.key().as_ref()], bump = draw.bump)]
    pub draw: Account<'info, Draw>,
    #[account(mut, seeds = [CASE_SEED, case.case_id.as_ref()], bump = case.bump)]
    pub case: Box<Account<'info, Case>>,
    #[account(
        init,
        payer = payer,
        space = 8 + Market::INIT_SPACE,
        seeds = [MARKET_SEED, round.key().as_ref()],
        bump
    )]
    pub market: Box<Account<'info, Market>>,
    pub system_program: Program<'info, System>,
}

pub fn open_round_handler(ctx: Context<OpenRound>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    require!(!ctx.accounts.config.paused, LineupError::Paused);
    require!(
        ctx.accounts.draw.state == DrawState::Drawn,
        LineupError::InvalidState
    );
    require!(
        ctx.accounts.draw.case_id == ctx.accounts.case.case_id,
        LineupError::WrongCase
    );
    let round_key = ctx.accounts.round.key();
    let case_key = ctx.accounts.case.key();
    ctx.accounts.round.open(case_key, now)?;
    ctx.accounts.case.assign(round_key)?;
    let round = &ctx.accounts.round;
    let case = &ctx.accounts.case;
    ctx.accounts.market.init_from(
        round_key,
        case.case_id,
        &case.clue_commits,
        &ctx.accounts.config,
        round.start_ts,
        round.end_ts,
        ctx.bumps.market,
    );
    emit!(RoundOpened {
        round: round_key,
        case: case_key,
        market: ctx.accounts.market.key(),
    });
    Ok(())
}
