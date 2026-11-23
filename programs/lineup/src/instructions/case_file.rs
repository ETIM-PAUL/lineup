use crate::constants::*;
use crate::error::LineupError;
use crate::events::CaseFileMinted;
use crate::mpl::{create_collection_instruction, CreateAsset, MPL_CORE_ID};
use crate::state::*;
use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::{invoke, invoke_signed};

/// Admin, once: creates the game's Metaplex Core collection. Its update authority is a PDA of this program, so
/// nothing but `mint_case_file` can add to it.
#[derive(Accounts)]
pub struct InitCollection<'info> {
    #[account(mut, address = config.admin @ LineupError::Unauthorized)]
    pub admin: Signer<'info>,
    #[account(seeds = [CONFIG_SEED], bump = config.bump)]
    pub config: Account<'info, Config>,
    #[account(init, payer = admin, space = 8 + CollectionInfo::INIT_SPACE, seeds = [COLLECTION_SEED], bump)]
    pub info: Account<'info, CollectionInfo>,
    /// The new collection account. A fresh keypair that signs this transaction.
    #[account(mut)]
    pub collection: Signer<'info>,
    /// CHECK: PDA that becomes the collection's update authority; it only ever signs through this program.
    #[account(seeds = [COLLECTION_AUTH_SEED], bump)]
    pub collection_authority: UncheckedAccount<'info>,
    /// CHECK: the Metaplex Core program.
    #[account(address = MPL_CORE_ID)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn init_collection_handler(
    ctx: Context<InitCollection>,
    uri_base: String,
    collection_uri: String,
) -> Result<()> {
    require!(
        uri_base.len() <= MAX_URI_BASE && collection_uri.len() <= 200,
        LineupError::UriTooLong
    );
    invoke(
        &create_collection_instruction(
            ctx.accounts.collection.key(),
            ctx.accounts.collection_authority.key(),
            ctx.accounts.admin.key(),
            "Lineup case files",
            &collection_uri,
        ),
        &[
            ctx.accounts.collection.to_account_info(),
            ctx.accounts.collection_authority.to_account_info(),
            ctx.accounts.admin.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
            ctx.accounts.core_program.to_account_info(),
        ],
    )?;
    let info = &mut ctx.accounts.info;
    info.collection = ctx.accounts.collection.key();
    info.uri_base = uri_base;
    info.bump = ctx.bumps.info;
    Ok(())
}

/// A winner mints their case file. It must come BEFORE `claim` in the same transaction, because claiming closes the
/// Position this reads. Needs: the round is Revealed, the player holds the culprit, the claim window is open and nothing
/// has been claimed yet. Once per player per round (the marker account).
#[derive(Accounts)]
pub struct MintCaseFile<'info> {
    #[account(mut)]
    pub player: Signer<'info>,
    #[account(seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(
        seeds = [POSITION_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = position.bump,
        constraint = position.owner == player.key() @ LineupError::Unauthorized
    )]
    pub position: Box<Account<'info, Position>>,
    #[account(
        seeds = [RECEIPT_SEED, round.key().as_ref(), player.key().as_ref()],
        bump = receipt.bump,
        constraint = !receipt.settled @ LineupError::AlreadySettled
    )]
    pub receipt: Box<Account<'info, Receipt>>,
    #[account(
        init,
        payer = player,
        space = 8 + CaseFile::INIT_SPACE,
        seeds = [CASE_FILE_SEED, round.key().as_ref(), player.key().as_ref()],
        bump
    )]
    pub case_file: Box<Account<'info, CaseFile>>,
    #[account(seeds = [COLLECTION_SEED], bump = info.bump)]
    pub info: Box<Account<'info, CollectionInfo>>,
    /// The new asset. A fresh keypair that signs this transaction.
    #[account(mut)]
    pub asset: Signer<'info>,
    /// CHECK: must be the game's collection.
    #[account(mut, address = info.collection @ LineupError::WrongCollection)]
    pub collection: UncheckedAccount<'info>,
    /// CHECK: PDA that is the collection's update authority.
    #[account(seeds = [COLLECTION_AUTH_SEED], bump)]
    pub collection_authority: UncheckedAccount<'info>,
    /// CHECK: the Metaplex Core program.
    #[account(address = MPL_CORE_ID)]
    pub core_program: UncheckedAccount<'info>,
    pub system_program: Program<'info, System>,
}

pub fn mint_case_file_handler(ctx: Context<MintCaseFile>) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &ctx.accounts.round;
    require!(
        round.state == RoundState::Revealed,
        LineupError::InvalidState
    );
    require!(now <= round.claim_deadline, LineupError::ClaimWindowClosed);
    let winner = round.winner;
    require!((winner as usize) < NUM_SUSPECTS, LineupError::InvalidState);

    let pos = &ctx.accounts.position;
    let w = winner as usize;
    let (shares, cost, first) = (pos.shares[w], pos.cost[w], pos.first_buy_t[w]);
    require!(shares > 0, LineupError::NotAWinner);
    let entry_micro = entry_price_micro(cost, shares).ok_or(LineupError::NotAWinner)?;
    let round_len = round.end_ts - round.start_ts;
    let variant = classify(first, entry_micro, round_len);
    let payout = pos.claim_payout(winner).ok_or(LineupError::InvalidState)?;
    let profit_micro = i64::try_from(payout).map_err(|_| LineupError::Overflow)?
        - i64::try_from(ctx.accounts.receipt.deposited).map_err(|_| LineupError::Overflow)?;

    let attributes: Vec<(String, String)> = vec![
        ("case".into(), round.case.to_string()),
        ("round".into(), round.round_id.to_string()),
        ("culprit".into(), winner.to_string()),
        ("variant".into(), variant.label().into()),
        ("entry_price_cents".into(), cents(entry_micro).to_string()),
        ("first_buy_second".into(), first.to_string()),
        ("shares".into(), (shares / SHARE_UNIT).to_string()),
        ("profit_usdc".into(), fmt_usdc(profit_micro)),
    ];
    let uri = format!(
        "{}?r={}&v={}&p={}&t={}&n={}&c={}",
        ctx.accounts.info.uri_base,
        round.round_id,
        variant.code(),
        cents(entry_micro),
        first,
        shares / SHARE_UNIT,
        fmt_usdc(profit_micro)
    );
    let name = format!("Case file {}: {}", round.round_id, variant.label());

    let ix = CreateAsset {
        asset: ctx.accounts.asset.key(),
        collection: ctx.accounts.collection.key(),
        authority: ctx.accounts.collection_authority.key(),
        payer: ctx.accounts.player.key(),
        owner: ctx.accounts.player.key(),
        name: &name,
        uri: &uri,
        attributes: &attributes,
    }
    .instruction();
    let auth_bump = [ctx.bumps.collection_authority];
    invoke_signed(
        &ix,
        &[
            ctx.accounts.asset.to_account_info(),
            ctx.accounts.collection.to_account_info(),
            ctx.accounts.collection_authority.to_account_info(),
            ctx.accounts.player.to_account_info(),
            ctx.accounts.core_program.to_account_info(),
            ctx.accounts.system_program.to_account_info(),
        ],
        &[&[COLLECTION_AUTH_SEED, &auth_bump]],
    )?;

    let cf = &mut ctx.accounts.case_file;
    cf.round = round.key();
    cf.owner = ctx.accounts.player.key();
    cf.asset = ctx.accounts.asset.key();
    cf.variant = variant;
    cf.culprit = winner;
    cf.first_buy_t = first;
    cf.shares = shares;
    cf.entry_micro = entry_micro;
    cf.profit_micro = profit_micro;
    cf.bump = ctx.bumps.case_file;
    emit!(CaseFileMinted {
        round: round.key(),
        owner: ctx.accounts.player.key(),
        asset: ctx.accounts.asset.key(),
        variant: variant as u8,
        entry_micro,
        profit_micro
    });
    Ok(())
}
