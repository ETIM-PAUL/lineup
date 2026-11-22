use crate::commit::Hash32;
use crate::constants::*;
use crate::error::LineupError;
use crate::events::CaseCreated;
use crate::state::{Case, CasePool, CaseStatus, Config};
use anchor_lang::prelude::*;

#[derive(Accounts)]
#[instruction(case_id: [u8; 16])]
pub struct CreateCase<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = admin,
        space = 8 + Case::INIT_SPACE,
        seeds = [CASE_SEED, case_id.as_ref()],
        bump
    )]
    pub case: Account<'info, Case>,
    #[account(
        init_if_needed,
        payer = admin,
        space = 8 + CasePool::INIT_SPACE,
        seeds = [POOL_SEED],
        bump
    )]
    pub pool: Account<'info, CasePool>,
    pub system_program: Program<'info, System>,
}

/// Seals a case: stores the culprit hash and one hash per clue. Nothing readable is stored,
/// so seeing this account tells nobody the answer.
pub fn create_case_handler(
    ctx: Context<CreateCase>,
    case_id: [u8; 16],
    culprit_commit: Hash32,
    clue_commits: [Hash32; CLUE_COUNT],
) -> Result<()> {
    require!(
        Case::commits_valid(&culprit_commit, &clue_commits),
        LineupError::CommitsInvalid
    );
    let pool = &mut ctx.accounts.pool;
    if pool.ids.is_empty() && pool.bump == 0 {
        pool.bump = ctx.bumps.pool;
    }
    pool.add(case_id)?;
    let c = &mut ctx.accounts.case;
    c.case_id = case_id;
    c.status = CaseStatus::Available;
    c.culprit_commit = culprit_commit;
    c.clue_commits = clue_commits;
    c.revealed_culprit = NO_WINNER;
    c.round = Pubkey::default();
    c.created_at = Clock::get()?.unix_timestamp;
    c.bump = ctx.bumps.case;
    emit!(CaseCreated {
        case: c.key(),
        case_id
    });
    Ok(())
}
