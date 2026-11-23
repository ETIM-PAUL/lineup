//! Admin controls: pause, deny list and admin hand-over. Only the admin may use them, and none of them can
//! touch money that players are owed (claims and refunds do not look at the pause or the deny list).

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use lineup::{constants::*, error::LineupError, state::*};
use solana_keypair::Keypair;
use solana_signer::Signer;

const U: u64 = 1_000_000;

fn set_paused(e: &mut Env, who: &Keypair, paused: bool) -> Result<(), u32> {
    let metas = lineup::accounts::SetPaused {
        admin: pk(&who.pubkey()),
        config: e.config,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::SetPaused { paused }.data(), metas);
    e.send(ix, &[who])
}

fn deny_pda(w: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(&[DENY_SEED, w.as_ref()], &lineup::ID).0
}

fn deny(e: &mut Env, who: &Keypair, wallet: Pubkey) -> Result<(), u32> {
    let metas = lineup::accounts::DenyWallet {
        admin: pk(&who.pubkey()),
        config: e.config,
        deny: deny_pda(&wallet),
        system_program: anchor_lang::system_program::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::DenyWallet { wallet }.data(), metas);
    e.send(ix, &[who])
}

fn allow(e: &mut Env, who: &Keypair, wallet: Pubkey) -> Result<(), u32> {
    let metas = lineup::accounts::AllowWallet {
        admin: pk(&who.pubkey()),
        config: e.config,
        deny: deny_pda(&wallet),
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::AllowWallet { wallet }.data(), metas);
    e.send(ix, &[who])
}

#[test]
fn only_the_admin_can_pause_and_a_paused_game_takes_no_new_joins() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    e.set_time(600);
    let (alice, a_usdc) = e.player(&w, 500 * U);

    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 1_000_000_000).unwrap();
    assert_eq!(
        set_paused(&mut e, &stranger, true),
        Err(code(LineupError::Unauthorized))
    );
    assert!(!e.read::<Config>(&e.config).paused);

    let admin = e.admin_key();
    set_paused(&mut e, &admin, true).unwrap();
    assert!(e.read::<Config>(&e.config).paused);
    assert_eq!(
        e.join(&w, round, &alice, a_usdc, 100 * U),
        Err(code(LineupError::Paused))
    );

    set_paused(&mut e, &admin, false).unwrap();
    e.join(&w, round, &alice, a_usdc, 100 * U).unwrap();
}

#[test]
fn a_denied_wallet_cannot_join_until_it_is_allowed_again() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    e.set_time(600);
    let (bad, b_usdc) = e.player(&w, 500 * U);
    let (good, g_usdc) = e.player(&w, 500 * U);
    let bad_key = pk(&bad.pubkey());

    // A stranger cannot bar anyone.
    assert_eq!(
        deny(&mut e, &good, bad_key),
        Err(code(LineupError::Unauthorized))
    );

    let admin = e.admin_key();
    deny(&mut e, &admin, bad_key).unwrap();
    assert_eq!(
        e.join(&w, round, &bad, b_usdc, 100 * U),
        Err(code(LineupError::Denied))
    );
    // Someone else is not affected, and the bar cannot be set twice.
    e.join(&w, round, &good, g_usdc, 100 * U).unwrap();
    assert!(deny(&mut e, &admin, bad_key).is_err());

    // Only the admin can lift it. The Deny account is closed.
    assert_eq!(
        allow(&mut e, &good, bad_key),
        Err(code(LineupError::Unauthorized))
    );
    allow(&mut e, &admin, bad_key).unwrap();
    assert!(e.svm.get_account(&addr(&deny_pda(&bad_key))).is_none());
    e.join(&w, round, &bad, b_usdc, 100 * U).unwrap();

    // Lifting a bar that does not exist is refused.
    assert!(allow(&mut e, &admin, pk(&Keypair::new().pubkey())).is_err());
}

#[test]
fn the_admin_role_and_treasury_move_only_when_both_keys_sign() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(10_000 * U);
    let next = Keypair::new();
    e.svm.airdrop(&next.pubkey(), 1_000_000_000).unwrap();
    let next_treasury = e.create_token_account(&w.mint, &pk(&next.pubkey()), 0);
    let someone_elses = e.create_token_account(&w.mint, &Pubkey::new_unique(), 0);

    let metas = |admin: Pubkey, new_admin: Pubkey, t: Pubkey, config: Pubkey| {
        lineup::accounts::TransferAdmin {
            admin,
            new_admin,
            config,
            new_treasury: t,
        }
        .to_account_metas(None)
    };
    let admin = e.admin_key();
    let (a, n) = (pk(&admin.pubkey()), pk(&next.pubkey()));
    let data = lineup::instruction::TransferAdmin {}.data();

    // The new treasury must belong to the new admin.
    let ix = Env::ix(data.clone(), metas(a, n, someone_elses, e.config));
    assert!(e.send(ix, &[&admin, &next]).is_err());
    // A stranger cannot hand the role to themselves.
    let ix = Env::ix(data.clone(), metas(n, n, next_treasury, e.config));
    assert_eq!(
        e.send(ix, &[&next, &next]),
        Err(code(LineupError::Unauthorized))
    );
    assert_eq!(e.read::<Config>(&e.config).admin, a);

    let ix = Env::ix(data, metas(a, n, next_treasury, e.config));
    e.send(ix, &[&admin, &next]).unwrap();
    let c: Config = e.read(&e.config);
    assert_eq!((c.admin, c.treasury), (n, next_treasury));

    // The old admin has lost its powers; the new one has them.
    assert_eq!(
        set_paused(&mut e, &admin, true),
        Err(code(LineupError::Unauthorized))
    );
    set_paused(&mut e, &next, true).unwrap();
}
