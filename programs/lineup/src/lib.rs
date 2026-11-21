//! Phase 3 hello-world: proves the delegate -> ER -> commit -> undelegate loop.
//! The phase 4 account layouts live in `state`; their instructions arrive in phases 6-10.
//! The Ping account and its instructions stay until the real round loop replaces them.

use anchor_lang::prelude::*;

pub mod constants;
pub mod error;
pub mod math;
pub mod state;

use ephemeral_rollups_sdk::anchor::{commit, delegate, ephemeral};
use ephemeral_rollups_sdk::cpi::DelegateConfig;
use ephemeral_rollups_sdk::ephem::MagicIntentBundleBuilder;

declare_id!("5iZ9ZUE9LaizSBPuEZxDm3xzYy9myBoG7azPFBuiEXY9");

use crate::error::LineupError;

pub const PING_SEED: &[u8] = b"ping";

#[ephemeral]
#[program]
pub mod lineup {
    use super::*;

    /// Create the caller's ping account (count = 0).
    pub fn initialize(ctx: Context<Initialize>) -> Result<()> {
        let ping = &mut ctx.accounts.ping;
        ping.owner = ctx.accounts.user.key();
        ping.count = 0;
        Ok(())
    }

    /// Increment. Works on Solana and, once delegated, on the Ephemeral Rollup.
    pub fn increment(ctx: Context<Increment>) -> Result<()> {
        let ping = &mut ctx.accounts.ping;
        ping.count = ping.count.checked_add(1).ok_or(LineupError::Overflow)?;
        Ok(())
    }

    /// Hand the ping account to the delegation program so an ER validator can run it.
    /// The first remaining account (optional) pins a specific ER validator.
    pub fn delegate(ctx: Context<DelegateInput>) -> Result<()> {
        let payer = ctx.accounts.payer.key();
        ctx.accounts.delegate_pda(
            &ctx.accounts.payer,
            &[PING_SEED, payer.as_ref()],
            DelegateConfig {
                validator: ctx.remaining_accounts.first().map(|acc| acc.key()),
                ..Default::default()
            },
        )?;
        Ok(())
    }

    /// Increment inside the ER, then commit the new state to Solana (account stays delegated).
    pub fn increment_and_commit(ctx: Context<IncrementAndCommit>) -> Result<()> {
        let ping = &mut ctx.accounts.ping;
        ping.count = ping.count.checked_add(1).ok_or(LineupError::Overflow)?;
        // Serialise the Anchor account before the CPI reads it.
        ping.exit(&crate::ID)?;
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit(&[ctx.accounts.ping.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }

    /// Commit the final state and return ownership of the account to this program.
    pub fn undelegate(ctx: Context<IncrementAndCommit>) -> Result<()> {
        MagicIntentBundleBuilder::new(
            ctx.accounts.payer.to_account_info(),
            ctx.accounts.magic_context.to_account_info(),
            ctx.accounts.magic_program.to_account_info(),
        )
        .commit_and_undelegate(&[ctx.accounts.ping.to_account_info()])
        .build_and_invoke()?;
        Ok(())
    }
}

#[derive(Accounts)]
pub struct Initialize<'info> {
    #[account(
        init,
        payer = user,
        space = 8 + Ping::INIT_SPACE,
        seeds = [PING_SEED, user.key().as_ref()],
        bump
    )]
    pub ping: Account<'info, Ping>,
    #[account(mut)]
    pub user: Signer<'info>,
    pub system_program: Program<'info, System>,
}

#[derive(Accounts)]
pub struct Increment<'info> {
    #[account(mut, seeds = [PING_SEED, ping.owner.as_ref()], bump)]
    pub ping: Account<'info, Ping>,
}

#[delegate]
#[derive(Accounts)]
pub struct DelegateInput<'info> {
    pub payer: Signer<'info>,
    /// CHECK: the ping PDA being delegated; seeds are enforced by `delegate_pda`.
    #[account(mut, del)]
    pub pda: UncheckedAccount<'info>,
}

#[commit]
#[derive(Accounts)]
pub struct IncrementAndCommit<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(mut, seeds = [PING_SEED, payer.key().as_ref()], bump)]
    pub ping: Account<'info, Ping>,
}

#[account]
#[derive(InitSpace)]
pub struct Ping {
    pub owner: Pubkey,
    pub count: u64,
}
