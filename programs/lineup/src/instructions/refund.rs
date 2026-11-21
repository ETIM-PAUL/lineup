use crate::constants::*;
use crate::error::LineupError;
use crate::events::{RefundOpened, Refunded};
use crate::state::{Config, Receipt, Round};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

/// Anyone, once the reveal deadline has passed without a reveal (the operator went offline, or the rollup
/// never returned the market). Fees stay in the vault, so every player gets their full deposit back.
#[derive(Accounts)]
pub struct OpenRefund<'info> {
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
}

pub fn open_refund_handler(ctx: Context<OpenRefund>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let cfg = &ctx.accounts.config;
    let round = &mut ctx.accounts.round;
    round.open_refund(now, cfg.reveal_timeout_secs, cfg.claim_window_secs)?;
    emit!(RefundOpened {
        round: round.key(),
        claim_deadline: round.claim_deadline
    });
    Ok(())
}

/// A player withdraws their whole deposit. This uses only Solana accounts (Round, Receipt, Vault), so it works
/// even if the rollup never comes back. It does not depend on the player's Position at all.
#[derive(Accounts)]
pub struct Refund<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = vault.mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        close = player,
        seeds = [RECEIPT_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = receipt.bump,
        constraint = receipt.owner == player.key() @ LineupError::Unauthorized,
        constraint = !receipt.settled @ LineupError::AlreadySettled
    )]
    pub receipt: Box<Account<'info, Receipt>>,
    pub token_program: Program<'info, Token>,
}

pub fn refund_handler(ctx: Context<Refund>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &mut ctx.accounts.round;
    let amount = ctx.accounts.receipt.deposited;
    round.settle_refund(amount, now)?;
    ctx.accounts.receipt.settled = true;

    let id = round.round_id.to_le_bytes();
    let bump = [round.bump];
    let seeds: &[&[u8]] = &[ROUND_SEED, &id, &bump];
    token::transfer(
        CpiContext::new_with_signer(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.vault.to_account_info(),
                to: ctx.accounts.player_usdc.to_account_info(),
                authority: round.to_account_info(),
            },
            &[seeds],
        ),
        amount,
    )?;
    emit!(Refunded {
        round: round.key(),
        owner: ctx.accounts.player.key(),
        amount
    });
    Ok(())
}
