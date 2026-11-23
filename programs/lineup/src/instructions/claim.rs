use crate::constants::*;
use crate::error::LineupError;
use crate::events::Claimed;
use crate::state::{Position, Receipt, Round};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Token, TokenAccount, Transfer};

/// A player collects what they are owed after the reveal: leftover cash plus $1 USDC per winning share.
/// The Position and Receipt are closed (rent returns to the player), so a claim can happen only once.
/// The Position must be back on Solana: while it is still delegated its owner is the delegation program
/// and Anchor refuses it.
#[derive(Accounts)]
pub struct Claim<'info> {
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
        seeds = [POSITION_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == player.key() @ LineupError::Unauthorized
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(
        mut,
        close = player,
        seeds = [RECEIPT_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = receipt.bump,
        constraint = !receipt.settled @ LineupError::AlreadySettled
    )]
    pub receipt: Box<Account<'info, Receipt>>,
    pub token_program: Program<'info, Token>,
}

pub fn claim_handler(ctx: Context<Claim>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &mut ctx.accounts.round;
    let payout = ctx
        .accounts
        .position
        .claim_payout(round.winner)
        .ok_or(LineupError::InvalidState)?;
    // Books the payout against the budget (invariant I4); fails on a closed window or the wrong state.
    round.settle_claim(payout, now)?;
    ctx.accounts.receipt.settled = true;
    let culprit_shares = ctx
        .accounts
        .position
        .shares
        .get(round.winner as usize)
        .copied()
        .unwrap_or(0);

    if payout > 0 {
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
            payout,
        )?;
    }
    emit!(Claimed {
        round: round.key(),
        owner: ctx.accounts.player.key(),
        payout,
        deposit: ctx.accounts.receipt.deposited,
        culprit_shares
    });
    Ok(())
}
