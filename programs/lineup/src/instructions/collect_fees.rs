use crate::constants::*;
use crate::error::LineupError;
use crate::events::FeesCollected;
use crate::state::{Config, Round};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

/// Anyone, after a reveal: moves the round's trading fees from the vault to the treasury, once.
/// Fees are never part of the payout budget, so players cannot be paid out of them.
#[derive(Accounts)]
pub struct CollectFees<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury @ LineupError::BadConfig, token::mint = vault.mint)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    pub token_program: Program<'info, Token>,
}

pub fn collect_fees_handler(ctx: Context<CollectFees>) -> Result<()> {
    let round = &mut ctx.accounts.round;
    let amount = round.fees_due()?;
    round.fees_collected = true;
    if amount > 0 {
        let id = round.round_id.to_le_bytes();
        let bump = [round.bump];
        let seeds: &[&[u8]] = &[ROUND_SEED, &id, &bump];
        token::transfer(
            CpiContext::new_with_signer(
                ctx.accounts.token_program.key(),
                Transfer {
                    from: ctx.accounts.vault.to_account_info(),
                    to: ctx.accounts.treasury.to_account_info(),
                    authority: round.to_account_info(),
                },
                &[seeds],
            ),
            amount,
        )?;
    }
    emit!(FeesCollected {
        round: round.key(),
        amount
    });
    Ok(())
}
