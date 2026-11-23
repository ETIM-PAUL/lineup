//! Lineup: a murder mystery where every suspect is a stock. Account layouts live in `state`, instructions in `instructions`.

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

use ephemeral_rollups_sdk::anchor::ephemeral;

declare_id!("5iZ9ZUE9LaizSBPuEZxDm3xzYy9myBoG7azPFBuiEXY9");

#[ephemeral]
#[program]
pub mod lineup {
    use super::*;

    // ---- Phase 6: sealed case, clue release, reveal

    /// Admin sets the game parameters once.
    pub fn initialize_config(ctx: Context<InitializeConfig>, args: ConfigArgs) -> Result<()> {
        initialize_config_handler(ctx, args)
    }

    /// Admin: stop new rounds, joins and openings (or resume). Claims and refunds always keep working.
    pub fn set_paused(ctx: Context<SetPaused>, paused: bool) -> Result<()> {
        set_paused_handler(ctx, paused)
    }

    /// Admin: hand the admin role and the treasury to a new key. The new key must sign too.
    pub fn transfer_admin(ctx: Context<TransferAdmin>) -> Result<()> {
        transfer_admin_handler(ctx)
    }

    /// Admin: bar a wallet from joining new rounds.
    pub fn deny_wallet(ctx: Context<DenyWallet>, wallet: Pubkey) -> Result<()> {
        deny_wallet_handler(ctx, wallet)
    }

    /// Admin: lift a bar.
    pub fn allow_wallet(ctx: Context<AllowWallet>, wallet: Pubkey) -> Result<()> {
        allow_wallet_handler(ctx, wallet)
    }

    // ---- Operator bond: pays players when a round is never revealed

    /// Admin, once: create the bond vault. `per_round` is pledged by every new round.
    pub fn init_bond(ctx: Context<InitBond>, per_round: u64) -> Result<()> {
        init_bond_handler(ctx, per_round)
    }

    /// Admin: add USDC to the bond.
    pub fn fund_bond(ctx: Context<FundBond>, amount: u64) -> Result<()> {
        fund_bond_handler(ctx, amount)
    }

    /// Admin: change the pledge for new rounds.
    pub fn set_bond_per_round(ctx: Context<SetBondPerRound>, per_round: u64) -> Result<()> {
        set_bond_per_round_handler(ctx, per_round)
    }

    /// Admin: withdraw bond that no open round has pledged.
    pub fn withdraw_bond(ctx: Context<WithdrawBond>, amount: u64) -> Result<()> {
        withdraw_bond_handler(ctx, amount)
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
}
