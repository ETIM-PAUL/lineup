use crate::constants::*;
use crate::error::LineupError;
use crate::events::CaseRevealed;
use crate::state::{Case, CaseStatus, Config, RevealOutcome, Round};
use anchor_lang::prelude::*;

/// Anyone may call this with the right preimage. It only works on a Closed round, so the answer
/// cannot be published while trading is still open.
#[derive(Accounts)]
pub struct Reveal<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [CASE_SEED, case.case_id.as_ref()], bump = case.bump)]
    pub case: Account<'info, Case>,
    #[account(
        mut,
        seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()],
        bump = round.bump,
        constraint = round.case == case.key() @ LineupError::WrongRound
    )]
    pub round: Account<'info, Round>,
}

pub fn reveal_handler(ctx: Context<Reveal>, culprit: u8, salt: [u8; 32]) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let case = &mut ctx.accounts.case;
    let round = &mut ctx.accounts.round;

    // 1. The preimage must match the hash sealed before the round opened.
    case.check_reveal(culprit, &salt)?;
    // 2. The round must be Closed. Records the winner (or sends the round to refund if solvency fails).
    let outcome = round.apply_reveal(culprit, now, ctx.accounts.config.claim_window_secs)?;

    case.revealed_culprit = culprit;
    case.status = CaseStatus::Revealed;
    emit!(CaseRevealed {
        round: round.key(),
        case: case.key(),
        culprit,
        outcome: match outcome {
            RevealOutcome::Paid => 0,
            RevealOutcome::SolvencyRefund => 1,
        },
    });
    Ok(())
}
