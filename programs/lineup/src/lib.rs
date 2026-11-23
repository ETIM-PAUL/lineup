//! Phase 3 hello-world: proves the delegate -> ER -> commit -> undelegate loop.
//! The phase 4 account layouts live in `state`; their instructions arrive in phases 6-10.
//! The Ping account and its instructions stay until the real round loop replaces them.

use anchor_lang::prelude::*;

pub mod commit;
pub mod constants;
pub mod error;
pub mod events;
pub mod instructions;
pub mod lmsr;
pub mod math;
/// Hand-written Metaplex Core client. Named `mpl` because a module called `core` shadows the `core` crate.
pub mod mpl;
pub mod state;

pub use instructions::*;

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

    // ---- Phase 6: sealed case, clue release, reveal

    /// Admin sets the game parameters once.
    pub fn initialize_config(ctx: Context<InitializeConfig>, args: ConfigArgs) -> Result<()> {
        initialize_config_handler(ctx, args)
    }

    /// Admin seals a case: culprit hash plus one hash per clue.
    pub fn create_case(
        ctx: Context<CreateCase>,
        case_id: [u8; 16],
        culprit_commit: [u8; 32],
        clue_commits: [[u8; 32]; 8],
    ) -> Result<()> {
        create_case_handler(ctx, case_id, culprit_commit, clue_commits)
    }

    /// ER: publish the next clue if its text matches the sealed hash.
    pub fn release_clue(
        ctx: Context<ReleaseClue>,
        index: u8,
        text: String,
        salt: [u8; 32],
    ) -> Result<()> {
        release_clue_handler(ctx, index, text, salt)
    }

    // ---- Phase 7: seeded rounds, deposits, LMSR trading

    /// Admin opens a round and seeds its vault with the house liquidity (b * ln 4).
    pub fn create_round(ctx: Context<CreateRound>, start_ts: i64) -> Result<()> {
        create_round_handler(ctx, start_ts)
    }

    /// A player deposits USDC once and receives a Position and a Receipt.
    pub fn join_round(ctx: Context<JoinRound>, deposit: u64) -> Result<()> {
        join_round_handler(ctx, deposit)
    }

    /// ER: buy whole shares of a suspect. Fails if the all-in cost exceeds `max_cost`.
    pub fn buy(ctx: Context<Trade>, suspect: u8, shares: u64, max_cost: u64) -> Result<()> {
        buy_handler(ctx, suspect, shares, max_cost)
    }

    /// ER: sell whole shares of a suspect. Fails if the proceeds are below `min_return`.
    pub fn sell(ctx: Context<Trade>, suspect: u8, shares: u64, min_return: u64) -> Result<()> {
        sell_handler(ctx, suspect, shares, min_return)
    }

    // ---- Phase 8: settlement, claims and refunds

    /// Anyone: copy the Market's final state onto the Round once it is back on Solana and Closed.
    pub fn finalize_close(ctx: Context<FinalizeClose>) -> Result<()> {
        finalize_close_handler(ctx)
    }

    /// Player: collect leftover cash plus $1 per winning share after the reveal.
    pub fn claim(ctx: Context<Claim>) -> Result<()> {
        claim_handler(ctx)
    }

    /// Anyone: move the round's fees to the treasury after a reveal (once).
    pub fn collect_fees(ctx: Context<CollectFees>) -> Result<()> {
        collect_fees_handler(ctx)
    }

    /// Anyone: open refunds when no reveal arrived by the deadline.
    pub fn open_refund(ctx: Context<OpenRefund>) -> Result<()> {
        open_refund_handler(ctx)
    }

    /// Player: withdraw the whole deposit in a refunded round.
    pub fn refund(ctx: Context<Refund>) -> Result<()> {
        refund_handler(ctx)
    }

    /// Player: reclaim the Position's rent after a refund or settlement.
    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        close_position_handler(ctx)
    }

    /// Anyone: after the claim window, send what is left to the treasury and settle the round.
    pub fn sweep(ctx: Context<Sweep>) -> Result<()> {
        sweep_handler(ctx)
    }

    /// Anyone: reveal the culprit on a Closed round, checked against the sealed hash.
    pub fn reveal(ctx: Context<Reveal>, culprit: u8, salt: [u8; 32]) -> Result<()> {
        reveal_handler(ctx, culprit, salt)
    }

    // ---- Phase 14: case-file collectibles (Metaplex Core)

    /// Admin, once: create the game's Core collection (update authority is a program PDA).
    pub fn init_collection(
        ctx: Context<InitCollection>,
        uri_base: String,
        collection_uri: String,
    ) -> Result<()> {
        init_collection_handler(ctx, uri_base, collection_uri)
    }

    /// Winner: mint a case file. Put it before `claim` in the same transaction.
    pub fn mint_case_file(ctx: Context<MintCaseFile>) -> Result<()> {
        mint_case_file_handler(ctx)
    }

    // ---- Phase 10: VRF case draw

    /// Anyone: ask the VRF to pick the case and the suspect display order for a Scheduled round.
    pub fn request_case_draw(ctx: Context<RequestCaseDraw>, client_seed: u8) -> Result<()> {
        request_case_draw_handler(ctx, client_seed)
    }

    /// VRF program only: apply the randomness to the Draw.
    pub fn callback_draw_case(ctx: Context<CallbackDrawCase>, randomness: [u8; 32]) -> Result<()> {
        callback_draw_case_handler(ctx, randomness)
    }

    // ---- Phase 9: Ephemeral Rollup lifecycle

    /// Anyone: bind the drawn case to a Scheduled round and create its Market.
    pub fn open_round(ctx: Context<OpenRound>) -> Result<()> {
        open_round_handler(ctx)
    }

    /// Anyone: delegate the round's Market to the round's ER validator.
    pub fn delegate_market(ctx: Context<DelegateMarket>) -> Result<()> {
        delegate_market_handler(ctx)
    }

    /// Player: delegate your Position to the round's ER validator.
    pub fn delegate_position(ctx: Context<DelegatePosition>) -> Result<()> {
        delegate_position_handler(ctx)
    }

    /// ER: after the round ends, close trading and commit-and-undelegate the Market.
    pub fn close_market(ctx: Context<CloseMarket>) -> Result<()> {
        close_market_handler(ctx)
    }

    /// ER: commit-and-undelegate a Position (owner any time, anyone after the round ends).
    pub fn undelegate_position(ctx: Context<UndelegatePosition>) -> Result<()> {
        undelegate_position_handler(ctx)
    }

    // ---- Phase 3 hello-world (replaced by the real round loop in phases 7-10)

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
