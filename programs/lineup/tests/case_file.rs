//! Phase 14 on the compiled program: the Core collection and minting a case file, run against the REAL Metaplex Core
//! program dumped from devnet:  solana program dump CoREENxT6tW1HoK8ypY1SxRMZTcVPm7R94rH4PZNhX7d target/dumps/mpl_core.so -u d
//! The asset bytes are read back from Core's account, which checks the hand-written CreateV2 encoding.

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use lineup::{constants::*, error::LineupError, mpl::MPL_CORE_ID, state::*};
use solana_keypair::Keypair;
use solana_message::Message;
use solana_signer::Signer;
use solana_transaction::Transaction;

const CORE_SO: &str = concat!(
    env!("CARGO_MANIFEST_DIR"),
    "/../../target/dumps/mpl_core.so"
);
const DEPOSIT: u64 = 100 * U;
const END: i64 = START + 240;

fn auth() -> Pubkey {
    Pubkey::find_program_address(&[COLLECTION_AUTH_SEED], &lineup::ID).0
}
fn info_pda() -> Pubkey {
    Pubkey::find_program_address(&[COLLECTION_SEED], &lineup::ID).0
}
fn case_file_pda(round: &Pubkey, owner: &Pubkey) -> Pubkey {
    Pubkey::find_program_address(
        &[CASE_FILE_SEED, round.as_ref(), owner.as_ref()],
        &lineup::ID,
    )
    .0
}

struct Game {
    round: Pubkey,
    collection: Keypair,
    players: Vec<(Keypair, Pubkey)>,
}

impl Env {
    fn with_core(&mut self) -> bool {
        if !std::path::Path::new(CORE_SO).exists() {
            if std::env::var("LINEUP_SKIP_SBF_TESTS").is_ok() {
                eprintln!("skipping: {CORE_SO} missing");
                return false;
            }
            panic!("{CORE_SO} missing; dump it from devnet (see the file header)");
        }
        self.svm
            .add_program_from_file(addr(&MPL_CORE_ID), CORE_SO)
            .unwrap();
        true
    }

    fn init_collection_as(&mut self, signer: &Keypair, collection: &Keypair) -> Result<(), u32> {
        let metas = lineup::accounts::InitCollection {
            admin: pk(&signer.pubkey()),
            config: self.config,
            info: info_pda(),
            collection: pk(&collection.pubkey()),
            collection_authority: auth(),
            core_program: MPL_CORE_ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Env::ix(
            lineup::instruction::InitCollection {
                uri_base: "https://lineup.test/c".into(),
                collection_uri: "https://lineup.test/collection.json".into(),
            }
            .data(),
            metas,
        );
        self.send(ix, &[signer, collection])
    }

    /// A Revealed round (suspect 2 guilty) with `n` joined players on Solana, positions untouched.
    fn revealed_game(&mut self, n: usize) -> Game {
        let w = self.world(10_000 * U);
        let round = self.create_round(&w);
        self.set_time(600);
        let mut players = vec![];
        for _ in 0..n {
            let (kp, ata) = self.player(&w, 500 * U);
            self.join(&w, round, &kp, ata, DEPOSIT).unwrap();
            players.push((kp, ata));
        }
        let mut r: Round = self.read(&round);
        r.state = RoundState::Revealed;
        r.winner = 2;
        r.claim_deadline = END + 7 * 86_400;
        r.payout_budget = 1_000 * U;
        self.write(&round, &r);
        self.set_time(END + 100);
        let collection = Keypair::new();
        let admin = self.admin_key();
        self.init_collection_as(&admin, &collection).unwrap();
        Game {
            round,
            collection,
            players,
        }
    }

    /// Sets what a player's position looks like at the end of the round.
    fn set_position(
        &mut self,
        round: Pubkey,
        owner: &Keypair,
        shares2: u64,
        cost2: u64,
        first2: u32,
    ) {
        let key = Env::position_pda(&round, &pk(&owner.pubkey()));
        let mut p: Position = self.read(&key);
        p.shares[2] = shares2;
        p.cost[2] = cost2;
        p.first_buy_t[2] = if shares2 > 0 { first2 } else { NEVER };
        p.cash = DEPOSIT - cost2;
        p.end_ts = END;
        self.write(&key, &p);
    }

    fn mint_ix(
        &self,
        g: &Game,
        who: &Keypair,
        asset: &Keypair,
        collection: Pubkey,
    ) -> solana_instruction::Instruction {
        let player = pk(&who.pubkey());
        let metas = lineup::accounts::MintCaseFile {
            player,
            round: g.round,
            position: Env::position_pda(&g.round, &player),
            receipt: Env::receipt_pda(&g.round, &player),
            case_file: case_file_pda(&g.round, &player),
            info: info_pda(),
            asset: pk(&asset.pubkey()),
            collection,
            collection_authority: auth(),
            core_program: MPL_CORE_ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        Env::ix(lineup::instruction::MintCaseFile {}.data(), metas)
    }

    fn claim_ix(&self, g: &Game, i: usize) -> solana_instruction::Instruction {
        let (kp, usdc) = &g.players[i];
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::Claim {
            player,
            round: g.round,
            vault: Env::vault_pda(&g.round),
            player_usdc: *usdc,
            position: Env::position_pda(&g.round, &player),
            receipt: Env::receipt_pda(&g.round, &player),
            token_program: anchor_spl::token::ID,
        }
        .to_account_metas(None);
        Env::ix(lineup::instruction::Claim {}.data(), metas)
    }

    /// Several instructions in one transaction, as the app sends mint and claim together.
    fn send_all(
        &mut self,
        ixs: &[solana_instruction::Instruction],
        signers: &[&Keypair],
    ) -> Result<(), u32> {
        self.svm.expire_blockhash();
        let msg = Message::new(ixs, Some(&signers[0].pubkey()));
        let tx = Transaction::new(signers, msg, self.svm.latest_blockhash());
        match self.svm.send_transaction(tx) {
            Ok(_) => Ok(()),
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

    fn mint(&mut self, g: &Game, i: usize) -> Result<Keypair, u32> {
        let asset = Keypair::new();
        let ix = self.mint_ix(g, &g.players[i].0, &asset, pk(&g.collection.pubkey()));
        let w = g.players[i].0.insecure_clone();
        self.send_all(&[ix], &[&w, &asset]).map(|_| asset)
    }

    fn core_data(&self, key: &Pubkey) -> Vec<u8> {
        self.svm.get_account(&addr(key)).expect("core account").data
    }
}

fn contains(hay: &[u8], needle: &str) -> bool {
    hay.windows(needle.len()).any(|w| w == needle.as_bytes())
}

#[test]
fn only_the_admin_creates_the_collection_and_only_once() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let w = e.world(10_000 * U);
    let _ = w;
    let stranger = Keypair::new();
    e.svm.airdrop(&stranger.pubkey(), 5_000_000_000).unwrap();
    let c = Keypair::new();
    assert_eq!(
        e.init_collection_as(&stranger, &c),
        Err(code(LineupError::Unauthorized))
    );
    let admin = e.admin_key();
    e.init_collection_as(&admin, &c).unwrap();

    let info: CollectionInfo = e.read(&info_pda());
    assert_eq!(info.collection, pk(&c.pubkey()));
    assert_eq!(info.uri_base, "https://lineup.test/c");
    // The collection is a real Core account whose update authority is our PDA (key byte 5 = CollectionV1).
    let data = e.core_data(&pk(&c.pubkey()));
    assert_eq!(
        e.svm.get_account(&addr(&pk(&c.pubkey()))).unwrap().owner,
        addr(&MPL_CORE_ID)
    );
    assert_eq!(&data[1..33], auth().as_ref());
    assert!(contains(&data, "Lineup case files"));
    // A second collection cannot replace it.
    assert!(e.init_collection_as(&admin, &Keypair::new()).is_err());
    assert_eq!(
        e.read::<CollectionInfo>(&info_pda()).collection,
        pk(&c.pubkey())
    );
}

#[test]
fn a_winner_mints_an_early_read_with_the_facts_on_the_asset() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(1);
    e.set_position(g.round, &g.players[0].0, 60 * U, 18_600_000, 42);
    let asset = e.mint(&g, 0).unwrap();
    let player = pk(&g.players[0].0.pubkey());

    let a = e.svm.get_account(&addr(&pk(&asset.pubkey()))).unwrap();
    assert_eq!(a.owner, addr(&MPL_CORE_ID));
    assert_eq!(a.data[0], 1, "Key::AssetV1");
    assert_eq!(&a.data[1..33], player.as_ref(), "the player owns it");
    assert_eq!(a.data[33], 2, "update authority is a collection");
    assert_eq!(&a.data[34..66], g.collection.pubkey().as_ref());
    let id = e.read::<Round>(&g.round).round_id;
    for want in [
        format!("Case file {id}: Early read").as_str(),
        format!("https://lineup.test/c?r={id}&v=early&p=31&t=42&n=60&c=").as_str(),
        "Early read",
        "entry_price_cents",
        "31",
        "first_buy_second",
        "42",
        "profit_usdc",
    ] {
        assert!(contains(&a.data, want), "asset should contain {want}");
    }

    let cf: CaseFile = e.read(&case_file_pda(&g.round, &player));
    assert_eq!(
        (
            cf.variant,
            cf.culprit,
            cf.first_buy_t,
            cf.shares,
            cf.entry_micro
        ),
        (Variant::EarlyRead, 2, 42, 60 * U, 310_000)
    );
    assert_eq!(cf.asset, pk(&asset.pubkey()));
    // payout = leftover cash + 60 winning shares; profit = payout - deposit.
    assert_eq!(
        cf.profit_micro,
        (DEPOSIT - 18_600_000 + 60 * U) as i64 - DEPOSIT as i64
    );
    assert!(
        !e.read::<Receipt>(&Env::receipt_pda(&g.round, &player))
            .settled,
        "minting does not claim"
    );
}

#[test]
fn close_call_and_plain_are_decided_from_what_the_position_did() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(2);
    e.set_position(g.round, &g.players[0].0, 10 * U, 9_000_000, 200); // last minute
    e.set_position(g.round, &g.players[1].0, 10 * U, 6_000_000, 100); // middle, 60 cents
    e.mint(&g, 0).unwrap();
    e.mint(&g, 1).unwrap();
    let v = |i: usize| {
        e.read::<CaseFile>(&case_file_pda(&g.round, &pk(&g.players[i].0.pubkey())))
            .variant
    };
    assert_eq!(v(0), Variant::CloseCall);
    assert_eq!(v(1), Variant::Plain);
}

#[test]
fn only_a_player_who_held_the_culprit_can_mint_and_only_once() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(2);
    e.set_position(g.round, &g.players[0].0, 5 * U, 2_000_000, 10);
    // Player 1 backed no one (no culprit shares).
    assert_eq!(
        e.mint(&g, 1).map(|_| ()),
        Err(code(LineupError::NotAWinner))
    );
    assert!(e
        .svm
        .get_account(&addr(&case_file_pda(
            &g.round,
            &pk(&g.players[1].0.pubkey())
        )))
        .is_none());

    e.mint(&g, 0).unwrap();
    // A second mint for the same round and player hits the marker that already exists.
    assert!(e.mint(&g, 0).is_err());
}

#[test]
fn nothing_is_minted_before_the_reveal_after_the_window_or_into_another_collection() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(1);
    e.set_position(g.round, &g.players[0].0, 5 * U, 2_000_000, 10);

    // Another collection address is refused before anything is created.
    let asset = Keypair::new();
    let bad = e.mint_ix(&g, &g.players[0].0, &asset, Pubkey::new_unique());
    let w = g.players[0].0.insecure_clone();
    assert_eq!(
        e.send_all(&[bad], &[&w, &asset]),
        Err(code(LineupError::WrongCollection))
    );

    let mut r: Round = e.read(&g.round);
    r.state = RoundState::Closed;
    e.write(&g.round, &r);
    assert_eq!(
        e.mint(&g, 0).map(|_| ()),
        Err(code(LineupError::InvalidState))
    );
    r.state = RoundState::Revealed;
    r.claim_deadline = END + 10;
    e.write(&g.round, &r);
    e.set_time(END + 11);
    assert_eq!(
        e.mint(&g, 0).map(|_| ()),
        Err(code(LineupError::ClaimWindowClosed))
    );
}

#[test]
fn mint_then_claim_in_one_transaction_pays_the_player_and_keeps_the_case_file() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(1);
    e.set_position(g.round, &g.players[0].0, 60 * U, 18_600_000, 42);
    let (kp, usdc) = (g.players[0].0.insecure_clone(), g.players[0].1);
    let before = e.token_balance(&usdc);
    let asset = Keypair::new();
    let mint = e.mint_ix(&g, &kp, &asset, pk(&g.collection.pubkey()));
    let claim = e.claim_ix(&g, 0);
    e.send_all(&[mint, claim], &[&kp, &asset]).unwrap();
    // leftover cash 81.4 + 60 winning shares = 141.4 USDC
    assert_eq!(
        e.token_balance(&usdc) - before,
        DEPOSIT - 18_600_000 + 60 * U
    );
    let player = pk(&kp.pubkey());
    assert!(
        e.svm
            .get_account(&addr(&Env::position_pda(&g.round, &player)))
            .is_none_or(|a| a.lamports == 0),
        "claim closed the position"
    );
    assert!(
        e.svm
            .get_account(&addr(&case_file_pda(&g.round, &player)))
            .is_some(),
        "the case file marker stays"
    );
    assert!(e.svm.get_account(&addr(&pk(&asset.pubkey()))).is_some());
}

#[test]
fn claiming_first_closes_the_position_so_the_case_file_can_no_longer_be_minted() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(1);
    e.set_position(g.round, &g.players[0].0, 5 * U, 2_000_000, 10);
    let kp = g.players[0].0.insecure_clone();
    let claim = e.claim_ix(&g, 0);
    e.send_all(&[claim], &[&kp]).unwrap();
    let asset = Keypair::new();
    let mint = e.mint_ix(&g, &kp, &asset, pk(&g.collection.pubkey()));
    // The Position is gone: Anchor's "account not initialised".
    assert_eq!(e.send_all(&[mint], &[&kp, &asset]), Err(3012));
}

#[test]
fn nobody_else_can_add_to_the_collection() {
    let Some(mut e) = Env::new() else { return };
    if !e.with_core() {
        return;
    }
    let g = e.revealed_game(1);
    // Call Core directly, naming the collection and its authority PDA. The PDA cannot sign, so Core refuses.
    let thief = Keypair::new();
    e.svm.airdrop(&thief.pubkey(), 5_000_000_000).unwrap();
    let asset = Keypair::new();
    let ix = lineup::mpl::CreateAsset {
        asset: pk(&asset.pubkey()),
        collection: pk(&g.collection.pubkey()),
        authority: auth(),
        payer: pk(&thief.pubkey()),
        owner: pk(&thief.pubkey()),
        name: "fake",
        uri: "x",
        attributes: &[],
    }
    .instruction();
    let ix = solana_instruction::Instruction {
        program_id: addr(&ix.program_id),
        accounts: ix
            .accounts
            .iter()
            .map(|m| solana_instruction::AccountMeta {
                pubkey: addr(&m.pubkey),
                is_signer: m.is_signer && m.pubkey != auth(),
                is_writable: m.is_writable,
            })
            .collect(),
        data: ix.data,
    };
    e.svm.expire_blockhash();
    let msg = Message::new(&[ix], Some(&thief.pubkey()));
    let tx = Transaction::new(&[&thief, &asset], msg, e.svm.latest_blockhash());
    assert!(
        e.svm.send_transaction(tx).is_err(),
        "Core must refuse an asset in our collection without our PDA's signature"
    );
}
