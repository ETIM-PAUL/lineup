use crate::constants::*;
use crate::error::LineupError;
use crate::state::{Config, Deny};
use anchor_lang::prelude::*;
use anchor_spl::token::TokenAccount;

/// Admin switch for incident response. Pausing blocks new rounds, joins and round openings.
/// It never blocks claims, refunds, reveals or sweeps, so nobody's money is held hostage by it.
#[derive(Accounts)]
pub struct SetPaused<'info> {
    #[account(address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
}

pub fn set_paused_handler(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
    ctx.accounts.config.paused = paused;
    Ok(())
}

/// Moves the admin role and the treasury to a new key. Both keys sign, so a typo cannot lock the game out,
/// and the treasury must already be the new admin's token account (rounds are seeded from it).
#[derive(Accounts)]
pub struct TransferAdmin<'info> {
    #[account(address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    pub new_admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(token::mint = config.usdc_mint, token::authority = new_admin)]
    pub new_treasury: Account<'info, TokenAccount>,
}

pub fn transfer_admin_handler(ctx: Context<TransferAdmin>) -> Result<()> {
    let c = &mut ctx.accounts.config;
    c.admin = ctx.accounts.new_admin.key();
    c.treasury = ctx.accounts.new_treasury.key();
    Ok(())
}

/// Bars a wallet from `join_round`. Existing positions, claims and refunds are untouched.
#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct DenyWallet<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Deny::INIT_SPACE, seeds = [DENY_SEED, wallet.as_ref()], bump)]
    pub deny: Account<'info, Deny>,
    pub system_program: Program<'info, System>,
}

pub fn deny_wallet_handler(ctx: Context<DenyWallet>, wallet: Pubkey) -> Result<()> {
    let d = &mut ctx.accounts.deny;
    d.wallet = wallet;
    d.bump = ctx.bumps.deny;
    Ok(())
}

#[derive(Accounts)]
#[instruction(wallet: Pubkey)]
pub struct AllowWallet<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, close = admin, seeds = [DENY_SEED, wallet.as_ref()], bump = deny.bump)]
    pub deny: Account<'info, Deny>,
}

pub fn allow_wallet_handler(_ctx: Context<AllowWallet>, _wallet: Pubkey) -> Result<()> {
    Ok(())
}
