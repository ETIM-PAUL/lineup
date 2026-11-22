use crate::constants::*;
use crate::error::LineupError;
use crate::events::{CaseDrawRequested, CaseDrawn};
use crate::state::{CasePool, Draw, Round, RoundState};
use anchor_lang::prelude::*;
use ephemeral_rollups_sdk::vrf::anchor::{vrf, vrf_callback};
use ephemeral_rollups_sdk::vrf::consts::DEFAULT_QUEUE;
use ephemeral_rollups_sdk::vrf::instructions::{
    create_request_randomness_ix_const, RequestRandomnessParams,
};
use ephemeral_rollups_sdk::vrf::types::SerializableAccountMeta;

/// Anyone asks the VRF to pick the case and the suspect display order for a Scheduled round.
/// The caller pays the oracle fee. One request per round: the Draw account can only be created once.
#[vrf]
#[derive(Accounts)]
pub struct RequestCaseDraw<'info> {
    #[account(mut)]
    pub payer: Signer<'info>,
    #[account(seeds = [ROUND_SEED, round.round_id.to_le_bytes().as_ref()], bump = round.bump)]
    pub round: Account<'info, Round>,
    #[account(seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, CasePool>,
    #[account(
        init,
        payer = payer,
        space = 8 + Draw::INIT_SPACE,
        seeds = [DRAW_SEED, round.key().as_ref()],
        bump
    )]
    pub draw: Account<'info, Draw>,
    /// CHECK: the VRF oracle queue; only the default queue is accepted.
    #[account(mut, address = DEFAULT_QUEUE)]
    pub oracle_queue: UncheckedAccount<'info>,
    /// CHECK: the SlotHashes sysvar (declared here because the macro's default path does not resolve in Anchor 1.x).
    #[account(address = SLOT_HASHES_ID)]
    pub slot_hashes: UncheckedAccount<'info>,
}

const VRF_IDENTITY: Pubkey = Pubkey::new_from_array(
    ephemeral_rollups_sdk::vrf::consts::scoped_vrf_identity_const(&crate::ID).0,
);

const SLOT_HASHES_ID: Pubkey = pubkey!("SysvarS1otHashes111111111111111111111111111");

pub fn request_case_draw_handler(ctx: Context<RequestCaseDraw>, client_seed: u8) -> Result<()> {
    let now = Clock::get()?.unix_timestamp;
    let round = &ctx.accounts.round;
    require!(
        round.state == RoundState::Scheduled && now < round.end_ts,
        LineupError::InvalidState
    );
    require!(!ctx.accounts.pool.ids.is_empty(), LineupError::PoolEmpty);
    let round_key = round.key();
    let bump = ctx.bumps.draw;
    ctx.accounts.draw.request(round_key, now, bump);

    const IDENTITY: Pubkey =
        ephemeral_rollups_sdk::vrf::consts::program_identity_pubkey(&crate::ID);
    let ix = create_request_randomness_ix_const(
        RequestRandomnessParams {
            payer: ctx.accounts.payer.key(),
            oracle_queue: ctx.accounts.oracle_queue.key(),
            callback_program_id: crate::ID,
            callback_discriminator: crate::instruction::CallbackDrawCase::DISCRIMINATOR.to_vec(),
            caller_seed: caller_seed(client_seed, &round_key),
            accounts_metas: Some(vec![
                SerializableAccountMeta {
                    pubkey: ctx.accounts.pool.key(),
                    is_signer: false,
                    is_writable: true,
                },
                SerializableAccountMeta {
                    pubkey: ctx.accounts.draw.key(),
                    is_signer: false,
                    is_writable: true,
                },
            ]),
            ..Default::default()
        },
        IDENTITY,
    );
    ctx.accounts
        .invoke_signed_vrf(&ctx.accounts.payer.to_account_info(), &ix)?;
    emit!(CaseDrawRequested { round: round_key });
    Ok(())
}

/// The seed the oracle mixes in. It binds the request to one round, so two rounds never share randomness.
fn caller_seed(client_seed: u8, round: &Pubkey) -> [u8; 32] {
    let mut s = round.to_bytes();
    s[0] ^= client_seed;
    s
}

/// Called by the VRF program with the randomness. Only the program's own VRF identity can sign it,
/// so nobody can choose their own seed. It runs on Solana, so it writes the Draw before `open_round`.
#[vrf_callback]
#[derive(Accounts)]
pub struct CallbackDrawCase<'info> {
    /// The scoped VRF identity for this program. Declared here, with the address folded at compile time:
    /// the macro's default derives it at run time, which burns more than the 200k default compute budget.
    #[account(address = VRF_IDENTITY @ LineupError::Unauthorized)]
    pub vrf_program_identity: Signer<'info>,
    #[account(mut, seeds = [POOL_SEED], bump = pool.bump)]
    pub pool: Account<'info, CasePool>,
    #[account(mut, seeds = [DRAW_SEED, draw.round.as_ref()], bump = draw.bump)]
    pub draw: Account<'info, Draw>,
}

pub fn callback_draw_case_handler(
    ctx: Context<CallbackDrawCase>,
    randomness: [u8; 32],
) -> Result<()> {
    // Fail before touching the pool if this draw was already applied.
    require!(
        ctx.accounts.draw.state == crate::state::DrawState::Requested,
        LineupError::InvalidState
    );
    let case_id = ctx.accounts.pool.take(&randomness)?;
    let order = crate::state::shuffle_order(&randomness);
    ctx.accounts.draw.apply(case_id, order)?;
    emit!(CaseDrawn {
        round: ctx.accounts.draw.round,
        case_id,
        order
    });
    Ok(())
}
