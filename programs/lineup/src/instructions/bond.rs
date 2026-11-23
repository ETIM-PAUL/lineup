use crate::constants::*;
use crate::error::LineupError;
use crate::state::{Bond, Config};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

/// Admin, once: creates the bond account and its vault. `per_round` is what each new round pledges.
#[derive(Accounts)]
pub struct InitBond<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + Bond::INIT_SPACE, seeds = [BOND_SEED], bump)]
    pub bond: Account<'info, Bond>,
    #[account(address = config.usdc_mint @ LineupError::BadConfig)]
    pub usdc_mint: Account<'info, Mint>,
    #[account(init, payer = admin, seeds = [BOND_VAULT_SEED], bump, token::mint = usdc_mint, token::authority = bond)]
    pub bond_vault: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn init_bond_handler(ctx: Context<InitBond>, per_round: u64) -> Result<()> {
    let b = &mut ctx.accounts.bond;
    b.per_round = per_round;
    b.reserved = 0;
    b.bump = ctx.bumps.bond;
    b.vault_bump = ctx.bumps.bond_vault;
    Ok(())
}

/// Admin: put USDC into the bond.
#[derive(Accounts)]
pub struct FundBond<'info> {
    #[account(address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = admin)]
    pub from: Account<'info, TokenAccount>,
    #[account(mut, seeds = [BOND_VAULT_SEED], bump = bond.vault_bump)]
    pub bond_vault: Account<'info, TokenAccount>,
    #[account(seeds = [BOND_SEED], bump = bond.bump)]
    pub bond: Account<'info, Bond>,
    pub token_program: Program<'info, Token>,
}

pub fn fund_bond_handler(ctx: Context<FundBond>, amount: u64) -> Result<()> {
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.from.to_account_info(),
                to: ctx.accounts.bond_vault.to_account_info(),
                authority: ctx.accounts.admin.to_account_info(),
            },
        ),
        amount,
    )
}

/// Admin: change what each new round pledges. Rounds already created keep the pledge they made.
#[derive(Accounts)]
pub struct SetBondPerRound<'info> {
    #[account(address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [BOND_SEED], bump = bond.bump)]
    pub bond: Account<'info, Bond>,
}

pub fn set_bond_per_round_handler(ctx: Context<SetBondPerRound>, per_round: u64) -> Result<()> {
    ctx.accounts.bond.per_round = per_round;
    Ok(())
}

/// Admin: take back bond that no round has pledged. Pledged bond cannot be withdrawn.
#[derive(Accounts)]
pub struct WithdrawBond<'info> {
    #[account(address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(seeds = [BOND_SEED], bump = bond.bump)]
    pub bond: Account<'info, Bond>,
    #[account(mut, seeds = [BOND_VAULT_SEED], bump = bond.vault_bump)]
    pub bond_vault: Account<'info, TokenAccount>,
    #[account(mut, address = config.treasury @ LineupError::BadConfig, token::mint = config.usdc_mint)]
    pub treasury: Account<'info, TokenAccount>,
    pub token_program: Program<'info, Token>,
}

pub fn withdraw_bond_handler(ctx: Context<WithdrawBond>, amount: u64) -> Result<()> {
    require!(
        amount <= ctx.accounts.bond.free(ctx.accounts.bond_vault.amount),
        LineupError::BondLocked
    );
    let seeds: &[&[u8]] = &[BOND_SEED, &[ctx.accounts.bond.bump]];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.bond_vault.to_account_info(),
                to: ctx.accounts.treasury.to_account_info(),
                authority: ctx.accounts.bond.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )
}
