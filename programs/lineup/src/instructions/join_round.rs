use crate::constants::*;
use crate::error::LineupError;
use crate::events::Joined;
use crate::state::{Config, Position, Receipt, Round};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

/// A player deposits USDC once and gets a Position (their trading ledger) and a Receipt (the refund record).
#[derive(Accounts)]
pub struct JoinRound<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(mut, seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    /// CHECK: only its owner is read. A barred wallet has a `Deny` account (owned by this program) here.
    /// Checking the owner, not the balance, stops anyone griefing a player by sending lamports to this address.
    #[account(seeds = [DENY_SEED, player.key().as_ref()], bump)]
    pub deny: UncheckedAccount<'info>,
    #[account(mut, seeds = [VAULT_SEED, round.key().as_ref()], bump = round.vault_bump)]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(mut, token::mint = config.usdc_mint, token::authority = player)]
    pub player_usdc: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = player,
        space = 8 + Position::INIT_SPACE,
        seeds = [POSITION_SEED, round.key().as_ref(), player.key().as_ref()],
        bump
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(
        init,
        payer = player,
        space = 8 + Receipt::INIT_SPACE,
        seeds = [RECEIPT_SEED, round.key().as_ref(), player.key().as_ref()],
        bump
    )]
    pub receipt: Box<Account<'info, Receipt>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn join_round_handler(ctx: Context<JoinRound>, deposit: u64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let cfg = &ctx.accounts.config;
    require!(!cfg.paused, LineupError::Paused);
    require!(ctx.accounts.deny.owner != &crate::ID, LineupError::Denied);
    require!(
        deposit >= cfg.min_deposit && deposit <= cfg.max_deposit,
        LineupError::BadDeposit
    );
    let round = &mut ctx.accounts.round;
    require!(round.accepts_joins(now), LineupError::InvalidState);

    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.player_usdc.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.player.to_account_info(),
            },
        ),
        deposit,
    )?;

    round.total_deposited = round
        .total_deposited
        .checked_add(deposit)
        .ok_or(LineupError::Overflow)?;
    round.players = round.players.checked_add(1).ok_or(LineupError::Overflow)?;

    **ctx.accounts.position = Position::new(
        round.key(),
        ctx.accounts.player.key(),
        round.end_ts,
        deposit,
        ctx.bumps.position,
    );
    let r = &mut ctx.accounts.receipt;
    r.round = round.key();
    r.owner = ctx.accounts.player.key();
    r.deposited = deposit;
    r.settled = false;
    r.bump = ctx.bumps.receipt;
    emit!(Joined {
        round: round.key(),
        owner: ctx.accounts.player.key(),
        deposit
    });
    Ok(())
}
