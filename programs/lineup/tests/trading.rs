//! Phase 7 on the compiled program: seeded rounds, deposits, and LMSR trading with real SPL token accounts.
//! See tests/common/mod.rs for how the harness works and what happens when the .so is missing.

mod common;

use anchor_lang::{prelude::Pubkey, InstructionData, ToAccountMetas};
use common::*;
use lineup::{constants::*, error::LineupError, math::seed_amount, state::*};
use solana_keypair::Keypair;
use solana_signer::Signer;

const START: i64 = 1_000;
const SEED: u64 = 138_629_437; // b = 100 USDC: 100 * ln 4, rounded up

struct World {
    mint: Pubkey,
    treasury: Pubkey,
}

impl Env {
    /// Mint, a funded treasury and an initialised config that points at them.
    fn world(&mut self, treasury_usdc: u64) -> World {
        let mint = self.create_mint(6);
        let admin = pk(&self.admin.pubkey());
        let treasury = self.create_token_account(&mint, &admin, treasury_usdc);
        let mut args = Env::args();
        args.treasury = treasury;
        args.usdc_mint = mint;
        self.init_config(args).unwrap();
        self.set_time(500);
        World { mint, treasury }
    }

    fn round_pda(id: u64) -> Pubkey {
        Pubkey::find_program_address(&[ROUND_SEED, &id.to_le_bytes()], &lineup::ID).0
    }
    fn vault_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[VAULT_SEED, round.as_ref()], &lineup::ID).0
    }
    fn position_pda(round: &Pubkey, owner: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(
            &[POSITION_SEED, round.as_ref(), owner.as_ref()],
            &lineup::ID,
        )
        .0
    }
    fn receipt_pda(round: &Pubkey, owner: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[RECEIPT_SEED, round.as_ref(), owner.as_ref()], &lineup::ID).0
    }
    fn market_pda(round: &Pubkey) -> Pubkey {
        Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID).0
    }

    fn create_round_as(
        &mut self,
        w: &World,
        signer: &Keypair,
        start_ts: i64,
    ) -> Result<Pubkey, u32> {
        let id = self.read::<Config>(&self.config).next_round_id;
        let round = Self::round_pda(id);
        let metas = lineup::accounts::CreateRound {
            admin: pk(&signer.pubkey()),
            config: self.config,
            round,
            usdc_mint: w.mint,
            vault: Self::vault_pda(&round),
            treasury: w.treasury,
            token_program: anchor_spl::token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let ix = Self::ix(lineup::instruction::CreateRound { start_ts }.data(), metas);
        self.send(ix, &[signer]).map(|_| round)
    }

    fn create_round(&mut self, w: &World) -> Pubkey {
        let admin = self.admin_key();
        self.create_round_as(w, &admin, START).unwrap()
    }

    /// A funded player (SOL and USDC) with their own token account.
    fn player(&mut self, w: &World, usdc: u64) -> (Keypair, Pubkey) {
        let kp = Keypair::new();
        self.svm.airdrop(&kp.pubkey(), 5_000_000_000).unwrap();
        let ata = self.create_token_account(&w.mint, &pk(&kp.pubkey()), usdc);
        (kp, ata)
    }

    fn join(
        &mut self,
        w: &World,
        round: Pubkey,
        kp: &Keypair,
        usdc: Pubkey,
        deposit: u64,
    ) -> Result<(), u32> {
        let player = pk(&kp.pubkey());
        let metas = lineup::accounts::JoinRound {
            player,
            config: self.config,
            round,
            deny: Pubkey::find_program_address(&[DENY_SEED, player.as_ref()], &lineup::ID).0,
            vault: Self::vault_pda(&round),
            player_usdc: usdc,
            position: Self::position_pda(&round, &player),
            receipt: Self::receipt_pda(&round, &player),
            token_program: anchor_spl::token::ID,
            system_program: anchor_lang::system_program::ID,
        }
        .to_account_metas(None);
        let _ = w;
        let ix = Self::ix(lineup::instruction::JoinRound { deposit }.data(), metas);
        self.send(ix, &[kp])
    }

    /// Writes the delegated Market as it would look after `open_round` (built in phase 9/10).
    fn open_market(&mut self, round: Pubkey) -> Pubkey {
        let key = Self::market_pda(&round);
        let (_, bump) = Pubkey::find_program_address(&[MARKET_SEED, round.as_ref()], &lineup::ID);
        let cfg: Config = self.read(&self.config);
        let m = Market {
            round,
            case_id: self.case_id,
            state: MarketState::Trading,
            b_usdc: cfg.b_usdc,
            fee_bps: cfg.fee_bps,
            min_trade: cfg.min_trade,
            max_trade: cfg.max_trade,
            clue_pause_secs: cfg.clue_pause_secs,
            clue_interval_secs: cfg.clue_interval_secs,
            start_ts: START,
            end_ts: START + cfg.round_len_secs as i64,
            pause_until: 0,
            q: [0; NUM_SUSPECTS],
            collected: 0,
            fees: 0,
            next_clue: 0,
            clue_commits: [[1; 32]; CLUE_COUNT],
            clue_len: [0; CLUE_COUNT],
            clue_text: [[0; MAX_CLUE_BYTES]; CLUE_COUNT],
            trades: 0,
            bump,
        };
        self.write(&key, &m);
        key
    }

    fn trade(
        &mut self,
        round: Pubkey,
        kp: &Keypair,
        buy: bool,
        suspect: u8,
        shares: u64,
        limit: u64,
    ) -> Result<(), u32> {
        let owner = pk(&kp.pubkey());
        let metas = lineup::accounts::Trade {
            owner,
            market: Self::market_pda(&round),
            position: Self::position_pda(&round, &owner),
        }
        .to_account_metas(None);
        let data = if buy {
            lineup::instruction::Buy {
                suspect,
                shares,
                max_cost: limit,
            }
            .data()
        } else {
            lineup::instruction::Sell {
                suspect,
                shares,
                min_return: limit,
            }
            .data()
        };
        let ix = Self::ix(data, metas);
        self.send(ix, &[kp])
    }
}

// ---------------------------------------------------------------- create_round

#[test]
fn a_round_is_created_with_a_vault_seeded_to_exactly_the_worst_case_loss() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(1_000 * U);
    let round = e.create_round(&w);
    let vault = Env::vault_pda(&round);

    assert_eq!(seed_amount(100 * U), Some(SEED));
    assert_eq!(
        e.token_balance(&vault),
        SEED,
        "vault holds exactly b ln 4 (rounded up)"
    );
    assert_eq!(
        e.token_balance(&w.treasury),
        1_000 * U - SEED,
        "paid by the treasury"
    );
    assert_eq!(e.token_owner(&vault), round, "the Round PDA owns the vault");

    let r: Round = e.read(&round);
    assert_eq!(
        (r.round_id, r.state, r.seed_amount),
        (0, RoundState::Scheduled, SEED)
    );
    assert_eq!((r.start_ts, r.end_ts), (START, START + 240));
    assert_eq!((r.winner, r.vault_bump == 0), (NO_WINNER, false));
    assert_eq!(e.read::<Config>(&e.config).next_round_id, 1);
    eprintln!("create_round used {} compute units", e.last_cu);

    // a second round gets its own id and its own vault
    let admin = e.admin_key();
    let round2 = e.create_round_as(&w, &admin, START + 600).unwrap();
    assert_ne!(round, round2);
    assert_eq!(e.token_balance(&Env::vault_pda(&round2)), SEED);
    assert_eq!(
        e.token_balance(&vault),
        SEED,
        "round 1's vault is untouched"
    );
}

#[test]
fn only_the_admin_can_create_rounds_and_only_with_a_funded_treasury_and_a_future_start() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(1_000 * U);
    let (outsider, _) = e.player(&w, 0);
    assert_eq!(
        e.create_round_as(&w, &outsider, START),
        Err(code(LineupError::Unauthorized))
    );

    let admin = e.admin_key();
    assert_eq!(
        e.create_round_as(&w, &admin, 499),
        Err(code(LineupError::StartInPast))
    );
    assert_eq!(
        e.read::<Config>(&e.config).next_round_id,
        0,
        "failed attempts consume no round id"
    );

    let mut c: Config = e.read(&e.config);
    c.paused = true;
    let cfg_key = e.config;
    e.write(&cfg_key, &c);
    assert_eq!(
        e.create_round_as(&w, &admin, START),
        Err(code(LineupError::Paused))
    );
}

#[test]
fn a_treasury_that_cannot_cover_the_seed_blocks_round_creation() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(SEED - 1);
    let admin = e.admin_key();
    assert!(e.create_round_as(&w, &admin, START).is_err());
    assert_eq!(e.token_balance(&w.treasury), SEED - 1, "nothing was taken");
    assert_eq!(e.read::<Config>(&e.config).next_round_id, 0);
}

// ---------------------------------------------------------------- join_round

#[test]
fn joining_moves_the_deposit_into_the_vault_and_creates_a_position_and_receipt() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(1_000 * U);
    let round = e.create_round(&w);
    let (alice, alice_usdc) = e.player(&w, 300 * U);
    e.set_time(600);

    assert_eq!(e.join(&w, round, &alice, alice_usdc, 200 * U), Ok(()));
    eprintln!("join_round used {} compute units", e.last_cu);
    let me = pk(&alice.pubkey());
    assert_eq!(e.token_balance(&alice_usdc), 100 * U);
    assert_eq!(e.token_balance(&Env::vault_pda(&round)), SEED + 200 * U);

    let p: Position = e.read(&Env::position_pda(&round, &me));
    assert_eq!(
        (p.round, p.owner, p.cash, p.end_ts),
        (round, me, 200 * U, START + 240)
    );
    assert_eq!((p.shares, p.first_buy_t), ([0; 4], [NEVER; 4]));
    let r: Receipt = e.read(&Env::receipt_pda(&round, &me));
    assert_eq!(
        (r.round, r.owner, r.deposited, r.settled),
        (round, me, 200 * U, false)
    );
    let rd: Round = e.read(&round);
    assert_eq!((rd.total_deposited, rd.players), (200 * U, 1));

    assert!(
        e.join(&w, round, &alice, alice_usdc, 50 * U).is_err(),
        "one deposit per player per round"
    );
    assert_eq!(
        e.token_balance(&alice_usdc),
        100 * U,
        "the second attempt moved nothing"
    );
}

#[test]
fn deposits_outside_the_limits_or_after_the_round_ends_are_rejected() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(1_000 * U);
    let round = e.create_round(&w);
    let (p, usdc) = e.player(&w, 5_000 * U);
    e.set_time(600);
    assert_eq!(
        e.join(&w, round, &p, usdc, U - 1),
        Err(code(LineupError::BadDeposit))
    );
    assert_eq!(
        e.join(&w, round, &p, usdc, 501 * U),
        Err(code(LineupError::BadDeposit))
    );

    e.set_time(START + 240); // the round is over
    assert_eq!(
        e.join(&w, round, &p, usdc, 10 * U),
        Err(code(LineupError::InvalidState))
    );

    e.set_time(600);
    let mut c: Config = e.read(&e.config);
    c.paused = true;
    let cfg_key = e.config;
    e.write(&cfg_key, &c);
    assert_eq!(
        e.join(&w, round, &p, usdc, 10 * U),
        Err(code(LineupError::Paused))
    );
    assert_eq!(
        e.token_balance(&usdc),
        5_000 * U,
        "no failed join moved money"
    );
}

#[test]
fn barred_wallets_cannot_join_but_a_lamport_airdrop_to_the_deny_address_does_not_block_anyone() {
    let Some(mut e) = Env::new() else { return };
    let w = e.world(1_000 * U);
    let round = e.create_round(&w);
    e.set_time(600);
    let (bad, bad_usdc) = e.player(&w, 100 * U);
    let (good, good_usdc) = e.player(&w, 100 * U);

    // A real Deny account (owned by the program) for `bad`.
    let bad_key = pk(&bad.pubkey());
    let (deny, bump) = Pubkey::find_program_address(&[DENY_SEED, bad_key.as_ref()], &lineup::ID);
    e.write(
        &deny,
        &Deny {
            wallet: bad_key,
            bump,
        },
    );
    assert_eq!(
        e.join(&w, round, &bad, bad_usdc, 10 * U),
        Err(code(LineupError::Denied))
    );

    // Griefing attempt: someone sends lamports to the *good* player's deny address.
    let good_key = pk(&good.pubkey());
    let (good_deny, _) = Pubkey::find_program_address(&[DENY_SEED, good_key.as_ref()], &lineup::ID);
    e.svm.airdrop(&addr(&good_deny), 1_000_000).unwrap();
    assert_eq!(
        e.join(&w, round, &good, good_usdc, 10 * U),
        Ok(()),
        "a funded address is not a Deny account"
    );
}

// ---------------------------------------------------------------- buy / sell on the compiled program

fn started(
    e: &mut Env,
    usdc_each: u64,
    deposit: u64,
    players: usize,
) -> (World, Pubkey, Vec<Keypair>) {
    let w = e.world(10_000 * U);
    let round = e.create_round(&w);
    e.set_time(600);
    let mut kps = vec![];
    for _ in 0..players {
        let (kp, ata) = e.player(&w, usdc_each);
        e.join(&w, round, &kp, ata, deposit).unwrap();
        kps.push(kp);
    }
    e.open_market(round);
    e.set_time(1_100);
    (w, round, kps)
}

#[test]
fn buy_and_sell_move_exactly_the_quoted_amounts_and_respect_slippage() {
    let Some(mut e) = Env::new() else { return };
    let (_w, round, kps) = started(&mut e, 200 * U, 100 * U, 1);
    let me = pk(&kps[0].pubkey());
    let (mkt, pos) = (Env::market_pda(&round), Env::position_pda(&round, &me));

    // Slippage: one unit under the all-in price fails and changes nothing.
    assert_eq!(
        e.trade(round, &kps[0], true, 1, 50 * U, 15_180_080),
        Err(code(LineupError::Slippage))
    );
    assert_eq!(e.read::<Market>(&mkt).q, [0; 4]);

    assert_eq!(e.trade(round, &kps[0], true, 1, 50 * U, 15_180_081), Ok(()));
    eprintln!("buy used {} compute units", e.last_cu);
    assert!(
        e.last_cu < 150_000,
        "under the 200k default limit with headroom"
    );
    let (m, p): (Market, Position) = (e.read(&mkt), e.read(&pos));
    assert_eq!(
        (m.q[1], m.collected, m.fees, m.trades),
        (50 * U, 15_029_783, 150_298, 1)
    );
    assert_eq!(
        (p.cash, p.shares[1], p.cost[1]),
        (100 * U - 15_180_081, 50 * U, 15_180_081)
    );

    // Sell half back; demanding more than the payout fails.
    assert_eq!(
        e.trade(round, &kps[0], false, 1, 25 * U, u64::MAX),
        Err(code(LineupError::Slippage))
    );
    assert_eq!(e.trade(round, &kps[0], false, 1, 25 * U, 0), Ok(()));
    eprintln!("sell used {} compute units", e.last_cu);
    assert!(
        e.last_cu < 150_000,
        "under the 200k default limit with headroom"
    );
    let (m, p): (Market, Position) = (e.read(&mkt), e.read(&pos));
    assert_eq!(p.shares[1], 25 * U);
    assert_eq!(m.q[1], 25 * U);
    assert_eq!(p.cash + m.collected + m.fees, 100 * U, "value is conserved");
}

#[test]
fn only_the_owner_can_trade_a_position_and_the_market_rules_apply_on_the_program() {
    let Some(mut e) = Env::new() else { return };
    let (w, round, kps) = started(&mut e, 200 * U, 100 * U, 1);
    let (mallory, _) = e.player(&w, 0);
    let alice = pk(&kps[0].pubkey());

    // Mallory signs but points at Alice's position: the seeds do not match her key.
    let metas = lineup::accounts::Trade {
        owner: pk(&mallory.pubkey()),
        market: Env::market_pda(&round),
        position: Env::position_pda(&round, &alice),
    }
    .to_account_metas(None);
    let ix = Env::ix(
        lineup::instruction::Buy {
            suspect: 0,
            shares: U,
            max_cost: u64::MAX,
        }
        .data(),
        metas,
    );
    assert_eq!(e.send(ix, &[&mallory]), Err(2006), "ConstraintSeeds");
    // Mallory with her own (nonexistent) position.
    assert_eq!(
        e.trade(round, &mallory, true, 0, U, u64::MAX),
        Err(3012),
        "AccountNotInitialized"
    );

    // Whole shares and size limits.
    for bad in [0, 500_000, 101 * U, U + 1] {
        assert_eq!(
            e.trade(round, &kps[0], true, 0, bad, u64::MAX),
            Err(code(LineupError::BadTradeSize)),
            "{bad}"
        );
    }
    assert_eq!(
        e.trade(round, &kps[0], true, 7, U, u64::MAX),
        Err(code(LineupError::BadCulprit))
    );
    assert_eq!(
        e.trade(round, &kps[0], false, 0, U, 0),
        Err(code(LineupError::InsufficientFunds)),
        "nothing to sell"
    );
    assert!(e.trade(round, &kps[0], true, 0, 100 * U, u64::MAX).is_ok());
    assert!(e.trade(round, &kps[0], true, 0, 100 * U, u64::MAX).is_ok());
    assert_eq!(
        e.trade(round, &kps[0], true, 0, 100 * U, u64::MAX),
        Err(code(LineupError::InsufficientFunds)),
        "out of cash"
    );

    // Pause after a clue and the end of the round.
    let key = Env::market_pda(&round);
    let mut m: Market = e.read(&key);
    m.pause_until = 1_105;
    e.write(&key, &m);
    assert_eq!(
        e.trade(round, &kps[0], true, 1, U, u64::MAX),
        Err(code(LineupError::TradingPaused))
    );
    e.set_time(1_105);
    assert_eq!(e.trade(round, &kps[0], true, 1, U, u64::MAX), Ok(()));
    e.set_time(START + 240);
    assert_eq!(
        e.trade(round, &kps[0], true, 1, U, u64::MAX),
        Err(code(LineupError::TradingClosed))
    );
}

/// The compiled (sbf) program must agree with the host-side Rust on every trade: the same result,
/// or the same error. The vault must stay solvent for every possible winner after every trade.
#[test]
fn two_thousand_random_trades_on_the_compiled_program_match_the_host_math_and_stay_solvent() {
    let Some(mut e) = Env::new() else { return };
    const PLAYERS: usize = 8;
    const DEPOSIT: u64 = 500 * U;
    let (w, round, kps) = started(&mut e, DEPOSIT, DEPOSIT, PLAYERS);
    let vault = Env::vault_pda(&round);
    let (mkt, positions): (Pubkey, Vec<Pubkey>) = (
        Env::market_pda(&round),
        kps.iter()
            .map(|k| Env::position_pda(&round, &pk(&k.pubkey())))
            .collect(),
    );
    let _ = w;
    let total_deposited = DEPOSIT * PLAYERS as u64;
    assert_eq!(e.token_balance(&vault), SEED + total_deposited);

    let mut s = 0xdead_beef_cafe_f00du64;
    let mut next = move || {
        s ^= s << 13;
        s ^= s >> 7;
        s ^= s << 17;
        s
    };
    let (mut ok, mut rejected, mut max_cu) = (0u32, 0u32, 0u64);
    let mut favourite = 0usize;
    while ok < 2_000 {
        assert!(ok + rejected < 60_000, "not making progress");
        if next() % 300 == 0 {
            favourite = (next() % 4) as usize;
        }
        let who = (next() % PLAYERS as u64) as usize;
        let i = if next() % 100 < 55 {
            favourite
        } else {
            (next() % 4) as usize
        };
        let shares = if next() % 100 < 15 {
            80 + next() % 21
        } else {
            1 + next() % 30
        } * U;
        let buy = next() % 100 < 66;

        // What the host-side Rust says should happen.
        let (mut m_host, mut p_host): (Market, Position) = (e.read(&mkt), e.read(&positions[who]));
        let expect = if buy {
            m_host.buy(&mut p_host, i as u8, shares, u64::MAX, 1_100)
        } else {
            m_host.sell(&mut p_host, i as u8, shares, 0, 1_100)
        };

        let got = e.trade(
            round,
            &kps[who],
            buy,
            i as u8,
            shares,
            if buy { u64::MAX } else { 0 },
        );
        match expect {
            Err(err) => {
                assert_eq!(
                    got,
                    Err(code(err)),
                    "program and host disagree on a rejection"
                );
                rejected += 1;
            }
            Ok(fill) => {
                assert_eq!(
                    got,
                    Ok(()),
                    "program rejected a trade the host accepts: {fill:?}"
                );
                ok += 1;
                max_cu = max_cu.max(e.last_cu);
                let (m, p): (Market, Position) = (e.read(&mkt), e.read(&positions[who]));
                assert_eq!(
                    (m.q, m.collected, m.fees, m.trades),
                    (m_host.q, m_host.collected, m_host.fees, m_host.trades)
                );
                assert_eq!(
                    (p.cash, p.shares, p.cost),
                    (p_host.cash, p_host.shares, p_host.cost)
                );

                // Solvency after every trade.
                let cash: u64 = positions.iter().map(|k| e.read::<Position>(k).cash).sum();
                let vault_balance = e.token_balance(&vault);
                assert_eq!(
                    vault_balance,
                    SEED + total_deposited,
                    "trades never move tokens"
                );
                assert_eq!(
                    cash + m.collected + m.fees,
                    total_deposited,
                    "conservation after trade {ok}"
                );
                for q in m.q {
                    assert!(
                        cash + q <= vault_balance - m.fees,
                        "insolvent after trade {ok}"
                    );
                    assert!(
                        q <= SEED + m.collected,
                        "LMSR bound broken after trade {ok}"
                    );
                }
            }
        }
    }
    eprintln!("{ok} trades matched the host, {rejected} rejections matched, max {max_cu} compute units per trade");
    assert!(rejected > 0);
    assert!(
        max_cu < 150_000,
        "trades must fit the 200k default limit with headroom, max {max_cu}"
    );
    let m: Market = e.read(&mkt);
    let held: Vec<u64> = (0..NUM_SUSPECTS)
        .map(|w| {
            positions
                .iter()
                .map(|k| e.read::<Position>(k).shares[w])
                .sum()
        })
        .collect();
    assert_eq!(held, m.q.to_vec());
}
