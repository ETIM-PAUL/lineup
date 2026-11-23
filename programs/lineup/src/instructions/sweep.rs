use crate::constants::*;
use crate::error::LineupError;
use crate::events::Swept;
use crate::state::{Bond, Config, Round, RoundBond};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, CloseAccount, Token, TokenAccount, Transfer};

/// Anyone, once the claim window is over: everything still in the vault (the house surplus, any fees not yet
/// collected, and winnings nobody claimed in time) goes to the treasury, the vault is closed and its rent goes
/// to the admin, and the round is Settled. After this, unclaimed winnings are forfeited.
#[derive(Accounts)]
pub struct Sweep<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, address = config.treasury @ LineupError::BadConfig, token::mint = vault.mint)]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// CHECK: receives the vault's rent. Pinned to the admin so a caller cannot redirect it.
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub rent_destination: UncheckedAccount<'info>,
    #[account(mut, seeds = [BOND_SEED], bump = bond.bump)]
    pub bond: Account<'info, Bond>,
    #[account(mut, seeds = [ROUND_BOND_SEED, round.key().as_ref()], bump = round_bond.bump)]
    pub round_bond: Account<'info, RoundBond>,
    pub token_program: Program<'info, Token>,
}

pub fn sweep_handler(ctx: Context<Sweep>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &mut ctx.accounts.round;
    round.settle(now)?;
    // Whatever players did not collect from the pledge goes back to the bond.
    let rb = &mut ctx.accounts.round_bond;
    ctx.accounts.bond.release(rb.left);
    rb.left = 0;

    let id = round.round_id.to_le_bytes();
    let bump = [round.bump];
    let seeds: &[&[u8]] = &[ROUND_SEED, &id, &bump];
    let amount = ctx.accounts.vault.amount;
    if amount > 0 {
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
    token::close_account(CpiContext::new_with_signer(
        ctx.accounts.token_program.key(),
        CloseAccount {
            account: ctx.accounts.vault.to_account_info(),
            destination: ctx.accounts.rent_destination.to_account_info(),
            authority: round.to_account_info(),
        },
        &[seeds],
    ))?;
    emit!(Swept {
        round: round.key(),
        amount
    });
    Ok(())
}
