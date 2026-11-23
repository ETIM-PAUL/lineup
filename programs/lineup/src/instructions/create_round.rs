use crate::constants::*;
use crate::error::LineupError;
use crate::math::seed_amount;
use crate::state::{Bond, Config, Round, RoundBond, RoundState};
use anchor_lang::prelude::*;
use anchor_spl::token::{self, Mint, Token, TokenAccount, Transfer};

/// Admin opens a round: creates the Round and its Vault, and seeds the Vault with the house liquidity
/// (b * ln 4, rounded up), which is exactly the house's worst-case loss (docs/phase-01).
#[derive(Accounts)]
pub struct CreateRound<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(mut, seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(
        init,
        payer = admin,
        space = 8 + Round::INIT_SPACE,
        seeds = [ROUND_SEED, config.next_round_id.to_le_bytes().as_ref()],
        bump
    )]
    pub round: Box<Account<'info, Round>>,
    #[account(address = config.usdc_mint @ LineupError::BadConfig)]
    pub usdc_mint: Box<Account<'info, Mint>>,
    /// One USDC vault per round, owned by the Round PDA, so rounds can never share or leak funds.
    #[account(
        init,
        payer = admin,
        seeds = [VAULT_SEED, round.key().as_ref()],
        bump,
        token::mint = usdc_mint,
        token::authority = round
    )]
    pub vault: Box<Account<'info, TokenAccount>>,
    #[account(
        mut,
        address = config.treasury @ LineupError::BadConfig,
        token::mint = usdc_mint,
        token::authority = admin
    )]
    pub treasury: Box<Account<'info, TokenAccount>>,
    /// The operator's bond. Each round pledges part of it, and players get it if the round is never revealed.
    #[account(mut, seeds = [BOND_SEED], bump = bond.bump)]
    pub bond: Box<Account<'info, Bond>>,
    #[account(seeds = [BOND_VAULT_SEED], bump = bond.vault_bump)]
    pub bond_vault: Box<Account<'info, TokenAccount>>,
    #[account(
        init,
        payer = admin,
        space = 8 + RoundBond::INIT_SPACE,
        seeds = [ROUND_BOND_SEED, round.key().as_ref()],
        bump
    )]
    pub round_bond: Box<Account<'info, RoundBond>>,
    pub token_program: Program<'info, Token>,
    pub system_program: Program<'info, System>,
}

pub fn create_round_handler(ctx: Context<CreateRound>, start_ts: i64) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let config = &mut ctx.accounts.config;
    require!(!config.paused, LineupError::Paused);
    require!(start_ts >= now, LineupError::StartInPast);

    let pledge = ctx.accounts.bond.per_round;
    require!(
        ctx.accounts
            .bond
            .pledge(ctx.accounts.bond_vault.amount, pledge),
        LineupError::BondTooLow
    );
    let rb = &mut ctx.accounts.round_bond;
    rb.round = ctx.accounts.round.key();
    rb.pledge = pledge;
    rb.left = pledge;
    rb.bump = ctx.bumps.round_bond;

    let seed = seed_amount(config.b_usdc).ok_or(LineupError::Overflow)?;
    token::transfer(
        CpiContext::new(
            ctx.accounts.token_program.key(),
            Transfer {
                from: ctx.accounts.treasury.to_account_info(),
                to: ctx.accounts.vault.to_account_info(),
                authority: ctx.accounts.admin.to_account_info(),
            },
        ),
        seed,
    )?;

    let r = &mut ctx.accounts.round;
    r.round_id = config.next_round_id;
    r.case = Pubkey::default();
    r.state = RoundState::Scheduled;
    r.er_validator = config.er_validator;
    r.seed_amount = seed;
    r.start_ts = start_ts;
    r.end_ts = start_ts
        .checked_add(config.round_len_secs as i64)
        .ok_or(LineupError::Overflow)?;
    r.claim_deadline = 0;
    r.total_deposited = 0;
    r.players = 0;
    r.final_q = [0; NUM_SUSPECTS];
    r.final_collected = 0;
    r.final_fees = 0;
    r.winner = NO_WINNER;
    r.payout_budget = 0;
    r.paid_out = 0;
    r.fees_collected = false;
    r.bump = ctx.bumps.round;
    r.vault_bump = ctx.bumps.vault;
    config.next_round_id = config
        .next_round_id
        .checked_add(1)
        .ok_or(LineupError::Overflow)?;
    Ok(())
}
