//! Phase 10 on Solana: the case pool, the VRF request and the VRF callback.
//!
//! The request runs against the real VRF program and queue dumped from devnet:
//!   solana program dump Vrf1RNUjXmQGjmQrQLvJHs9SNkvDJEsRVFPkfSQUwGz target/dumps/vrf.so -u d
//!   solana account Cuj97ggrhhidhbu39TijNVqE74xvKJ69gDervRUXAxGh -u d --output json-compact -o target/dumps/vrf_queue.json
//! LiteSVM cannot produce the oracle's signed fulfilment, so the callback tests send the instruction
//! with the VRF identity PDA marked as a signer (sigverify is off in LiteSVM). That checks everything
//! our program does with the randomness, and that only the scoped identity address is accepted.
//! Whether the live oracle calls back with that identity is checked by `pnpm devnet:draw`.

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use ephemeral_rollups_sdk::vrf::consts::{
    scoped_vrf_identity_const, DEFAULT_QUEUE, VRF_PROGRAM_ID,
};
use lineup::{constants::*, error::LineupError, state::*};
use solana_account::Account;
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const DUMPS: &str = concat!(env!("CARGO_MANIFEST_DIR"), "/../../target/dumps");

fn vrf_identity() -> Pubkey {
    Pubkey::new_from_array(scoped_vrf_identity_const(&lineup::ID).0)
}

fn slot_hashes() -> Pubkey {
    anchor_lang::pubkey!("SysvarS1otHashes111111111111111111111111111")
}

impl Env {
    /// Loads the VRF program and its default queue. `false` only if LINEUP_SKIP_SBF_TESTS is set and they are missing.
    fn with_vrf(&mut self) -> bool {
        let so = format!("{DUMPS}/vrf.so");
        let q = format!("{DUMPS}/vrf_queue.json");
        if !std::path::Path::new(&so).exists() || !std::path::Path::new(&q).exists() {
            if std::env::var("LINEUP_SKIP_SBF_TESTS").is_ok() {
                eprintln!("skipping: VRF dumps missing");
                return false;
            }
            panic!("{so} or {q} missing; dump them from devnet (see the file header)");
        }
        self.svm
            .add_program_from_file(
                addr(&Pubkey::new_from_array(VRF_PROGRAM_ID.to_bytes())),
                &so,
            )
            .unwrap();
        let j: serde_json::Value =
            serde_json::from_str(&std::fs::read_to_string(q).unwrap()).unwrap();
        let acc = &j["account"];
        use base64::Engine;
        let data = base64::engine::general_purpose::STANDARD
            .decode(acc["data"][0].as_str().unwrap())
            .unwrap();
        self.svm
            .set_account(
                addr(&Pubkey::new_from_array(DEFAULT_QUEUE.to_bytes())),
                Account {
                    lamports: acc["lamports"].as_u64().unwrap(),
                    data,
                    owner: addr(&Pubkey::new_from_array(VRF_PROGRAM_ID.to_bytes())),
                    executable: false,
                    rent_epoch: 0,
                },
            )
            .unwrap();
        true
    }

    fn seal_with_id(&mut self, name: &str) -> Pubkey {
        self.case_id = lineup::commit::case_id_from_str(name);
        let (cc, clues) = Env::sealed_for(self.case_id);
        let admin = self.admin_key();
        self.create_case_with(&admin, cc, clues).unwrap();
        self.case_pda()
    }

    fn request_draw(&mut self, payer: &Keypair, round: Pubkey) -> Result<(), u32> {
        let metas = lineup::accounts::RequestCaseDraw {
            payer: pk(&payer.pubkey()),
            round,
            pool: Env::pool_pda(),
            draw: Env::draw_pda(&round),
            oracle_queue: Pubkey::new_from_array(DEFAULT_QUEUE.to_bytes()),
            slot_hashes: slot_hashes(),
            program_identity: Pubkey::find_program_address(&[b"identity"], &lineup::ID).0,
            vrf_program: Pubkey::new_from_array(VRF_PROGRAM_ID.to_bytes()),
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(
            lineup::instruction::RequestCaseDraw { client_seed: 1 }.data(),
            metas,
        );
        self.send(ix, &[payer])
    }

    /// Sends the callback as the VRF program would: the identity PDA is a signer but nobody signs for it.
    fn callback(
        &mut self,
        identity: Pubkey,
        round: Pubkey,
        randomness: [u8; 32],
    ) -> Result<(), u32> {
        let metas = lineup::accounts::CallbackDrawCase {
            vrf_program_identity: identity,
            pool: Env::pool_pda(),
            draw: Env::draw_pda(&round),
        }
        .to_account_metas(None);
        let ix = Env::ix(
            lineup::instruction::CallbackDrawCase { randomness }.data(),
            metas,
        );
        let payer = self.admin_key();
        self.svm.expire_blockhash();
        let msg = Message::new(&[ix], Some(&payer.pubkey()));
        let mut tx = Transaction::new_unsigned(msg);
        tx.message.recent_blockhash = self.svm.latest_blockhash();
        // The identity PDA cannot sign, so this one transaction runs without signature checks.
        let svm = std::mem::replace(&mut self.svm, litesvm::LiteSVM::new());
        self.svm = svm.with_sigverify(false);
        let result = self.svm.send_transaction(tx);
        let svm = std::mem::replace(&mut self.svm, litesvm::LiteSVM::new());
        self.svm = svm.with_sigverify(true);
        match result {
            Ok(meta) => {
                self.last_cu = meta.compute_units_consumed;
                Ok(())
            }
            Err(f) => {
                let s = format!("{:?}", f.err);
                let c = s
                    .split("Custom(")
                    .nth(1)
                    .and_then(|r| r.split(')').next())
                    .and_then(|n| n.parse().ok());
                Err(c.unwrap_or_else(|| panic!("unexpected failure: {s}\nlogs: {:?}", f.meta.logs)))
            }
        }
    }
}

fn setup(e: &mut Env) -> (World, Pubkey) {
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    (w, round)
}

#[test]
fn create_case_adds_to_the_pool_and_a_repeat_is_refused() {
    let Some(mut e) = Env::new() else { return };
    e.init_config(Env::args()).unwrap();
    let case = e.seal_with_id("pool-a");
    let _ = case;
    e.seal_with_id("pool-b");
    let pool: CasePool = e.read(&Env::pool_pda());
    assert_eq!(pool.ids.len(), 2);
    assert!(pool
        .ids
        .contains(&lineup::commit::case_id_from_str("pool-a")));
    assert!(pool
        .ids
        .contains(&lineup::commit::case_id_from_str("pool-b")));
    assert_eq!(
        pool.bump,
        Pubkey::find_program_address(&[POOL_SEED], &lineup::ID).1
    );
    // The same id again hits the Case PDA that already exists.
    let (cc, clues) = Env::sealed_for(e.case_id);
    let admin = e.admin_key();
    assert!(e.create_case_with(&admin, cc, clues).is_err());
    assert_eq!(e.read::<CasePool>(&Env::pool_pda()).ids.len(), 2);
}

#[test]
fn a_request_creates_a_pending_draw_once_per_round_and_only_while_scheduled() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_vrf() {
        return;
    }
    let (_w, round) = setup(&mut e);
    let payer = e.admin_key();
    // No case was ever sealed, so there is no pool: refused before anything is created.
    assert_eq!(e.request_draw(&payer, round), Err(3012));
    assert!(e.svm.get_account(&addr(&Env::draw_pda(&round))).is_none());

    e.seal_with_id("req-a");
    e.set_time(600);
    e.request_draw(&payer, round).unwrap();
    let d: Draw = e.read(&Env::draw_pda(&round));
    assert_eq!(
        (d.state, d.round, d.case_id),
        (DrawState::Requested, round, [0; 16])
    );
    // The pool is untouched until the callback.
    assert_eq!(e.read::<CasePool>(&Env::pool_pda()).ids.len(), 1);

    // A second request for the same round cannot overwrite the first.
    e.svm.expire_blockhash();
    assert!(e.request_draw(&payer, round).is_err());
}

#[test]
fn a_request_after_the_round_ended_is_refused() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_vrf() {
        return;
    }
    let (_w, round) = setup(&mut e);
    e.seal_with_id("late");
    e.set_time(START + 10_000);
    let payer = e.admin_key();
    assert_eq!(
        e.request_draw(&payer, round),
        Err(code(LineupError::InvalidState))
    );
}

#[test]
fn the_callback_draws_a_case_shuffles_and_the_round_opens_on_it() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_vrf() {
        return;
    }
    let (_w, round) = setup(&mut e);
    for n in ["c1", "c2", "c3", "c4", "c5"] {
        e.seal_with_id(n);
    }
    e.set_time(600);
    let payer = e.admin_key();
    e.request_draw(&payer, round).unwrap();
    assert!(e.last_cu < 60_000, "request used {} CU", e.last_cu);

    let randomness = [42u8; 32];
    e.callback(vrf_identity(), round, randomness).unwrap();
    // The oracle pays for the callback; keep it far below the 200k default so it can never run out again.
    assert!(e.last_cu < 30_000, "callback used {} CU", e.last_cu);
    eprintln!("CU: callback {}", e.last_cu);

    let d: Draw = e.read(&Env::draw_pda(&round));
    let pool: CasePool = e.read(&Env::pool_pda());
    assert_eq!(d.state, DrawState::Drawn);
    assert_eq!(pool.ids.len(), 4, "the drawn case left the pool");
    assert!(!pool.ids.contains(&d.case_id));
    assert!(["c1", "c2", "c3", "c4", "c5"]
        .iter()
        .any(|n| lineup::commit::case_id_from_str(n) == d.case_id));
    assert_eq!(d.order, shuffle_order(&randomness));
    let mut sorted = d.order;
    sorted.sort();
    assert_eq!(sorted, [0, 1, 2, 3]);

    // The round opens on exactly that case, called by a stranger.
    let case_key = Pubkey::find_program_address(&[CASE_SEED, &d.case_id], &lineup::ID).0;
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 5_000_000_000).unwrap();
    let metas = lineup::accounts::OpenRound {
        payer: pk(&stranger.pubkey()),
        config: e.config,
        round,
        draw: Env::draw_pda(&round),
        case: case_key,
        market: Env::market_pda(&round),
        system_program: anchor_lang::system_program::ID,
    }
    .to_account_metas(None);
    let ix = Env::ix(lineup::instruction::OpenRound {}.data(), metas);
    e.send(ix, &[&stranger]).unwrap();
    let r: Round = e.read(&round);
    assert_eq!((r.state, r.case), (RoundState::Open, case_key));
    assert_eq!(
        e.read::<Market>(&Env::market_pda(&round)).case_id,
        d.case_id
    );
}

#[test]
fn only_the_vrf_identity_can_call_back_and_only_once() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_vrf() {
        return;
    }
    let (_w, round) = setup(&mut e);
    e.seal_with_id("g1");
    e.seal_with_id("g2");
    e.set_time(600);
    let payer = e.admin_key();
    e.request_draw(&payer, round).unwrap();

    // Anyone else posing as the identity: wrong address, refused .
    let imposter = Pubkey::new_unique();
    assert_eq!(
        e.callback(imposter, round, [1; 32]),
        Err(code(LineupError::Unauthorized))
    );
    let admin = e.admin_key().pubkey();
    assert_eq!(
        e.callback(pk(&admin), round, [1; 32]),
        Err(code(LineupError::Unauthorized))
    );
    assert_eq!(
        e.read::<Draw>(&Env::draw_pda(&round)).state,
        DrawState::Requested
    );
    assert_eq!(e.read::<CasePool>(&Env::pool_pda()).ids.len(), 2);

    e.callback(vrf_identity(), round, [1; 32]).unwrap();
    let first: Draw = e.read(&Env::draw_pda(&round));
    // A replay with other randomness changes nothing and does not drain the pool.
    assert_eq!(
        e.callback(vrf_identity(), round, [200; 32]),
        Err(code(LineupError::InvalidState))
    );
    let again: Draw = e.read(&Env::draw_pda(&round));
    assert_eq!((again.case_id, again.order), (first.case_id, first.order));
    assert_eq!(e.read::<CasePool>(&Env::pool_pda()).ids.len(), 1);
}
