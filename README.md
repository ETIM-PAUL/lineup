# Lineup

A murder mystery where every suspect is a stock. A crime is committed, four suspects go on the board, and each one trades like a share priced by the odds that they did it. Clues drop every 30 seconds. Players buy the suspect they believe and sell the ones they don't. When the round ends, the answer is revealed and every share of the guilty suspect pays $1.

Built for MagicBlock Solana Blitz v10 (Entertainment Finance). Runs on Solana devnet with MagicBlock Ephemeral Rollups for fast trading.

**Demo video:** [Watch the walkthrough](https://drive.google.com/file/d/1H3LWyuXn-6yI5bvaPgzhmtOvITAurAwf/view?usp=sharing)

![Lineup lobby: every suspect is a stock](assets/screenshots/lobby.png)

<p align="center">
  <img src="assets/screenshots/round.png" alt="A live round on a desktop: the lineup wall, the latest clue and the trade panel" width="68%">
  <img src="assets/screenshots/round-mobile.png" alt="The same round on a phone, with the trade dock above the tab bar" width="28%">
</p>

## How a round works

1. **Seal.** The operator hashes a case (the culprit and eight clues) and stores the hashes on Solana. The plain text stays in an encrypted vault.
2. **Draw.** A MagicBlock VRF draw picks a case from the pool for the round.
3. **Trade (4 minutes).** Players deposit test USDC and trade on an LMSR market that runs on the rollup. A clue lands every 30 seconds, and trading pauses for 5 seconds so nobody can act on it first.
4. **Reveal.** The operator publishes the culprit and its salt. The program checks them against the sealed hash. Every share of the guilty suspect pays $1.
5. **Claim.** Players claim their payout and can mint a case file (a Metaplex Core collectible) that records their entry price and profit.

If the operator never reveals, the round turns into a full refund after 10 minutes, and the operator's bond is paid out to the players.

## Contents

- [Architecture](#architecture)
- [Repo layout](#repo-layout)
- [Requirements](#requirements)
- [Quick start](#quick-start)
- [Run the game on devnet](#run-the-game-on-devnet)
- [Configuration](#configuration)
- [Scripts](#scripts)
- [Testing](#testing)
- [Deployment](#deployment)
- [Deploy to Render](#deploy-to-render)
- [Game parameters](#game-parameters)
- [Trust assumptions](#trust-assumptions)
- [Troubleshooting](#troubleshooting)
- [License](#license)

## Architecture

```
 Browser (apps/web) ───────────────┐
   wallet, trading, reveal         │ reads / trades
                                   ▼
        ┌──────────── Solana devnet ────────────┐        ┌───── MagicBlock ER ─────┐
        │  lineup program (Anchor)              │◄──────►│  Market + Positions     │
        │  config, cases, rounds, vault, bond   │ delegate│  (fast trading)         │
        └───────────────▲───────────────────────┘ /commit └─────────────────────────┘
                        │ create_case / open_round / reveal ...
   services/backend ────┘
     operator   admin key, seals cases, runs the keeper (127.0.0.1 only)
     serve      public: case cards, reveal bundles, faucet, leaderboards
```

- The **program** keeps the money and the rules. Trading happens on the rollup and its final state is committed back to Solana.
- The **keeper** advances a round on schedule: VRF draw, open, delegate, release clues, close, reveal, bring positions back.
- The **case service** serves public case cards and, only after the reveal, the full solution. It never serves a clue early.
- The **indexer** follows the program's transactions and powers the leaderboard and profile pages.

## Repo layout

| Path | What it is |
|---|---|
| `programs/lineup` | Anchor program: accounts and rules in `state/`, instructions for config, cases, rounds, trading, settlement, the VRF draw, collectibles, the operator bond and admin controls |
| `apps/web` | Next.js app: lobby, live round, reveal, case files, leaderboard, profile, design system (`/design`), and the operator console (`/operator`, off by default) |
| `services/backend` | Case vault, sealing, keeper, indexer, faucet, public case service and the operator console API |
| `packages/shared` | Game parameters, endpoints, LMSR maths, commit-reveal hashing, PDA helpers and the test vectors the program is checked against |
| `packages/case-generator` | Case schema, solver, validator, review and approval tooling, and the case files in `cases/` |
| `scripts` | Devnet setup, a full simulated round, refund test, faucet key and collection setup |

## Requirements

| Tool | Tested version |
|---|---|
| Node.js | 22 |
| pnpm | 12 |
| Rust | 1.99 |
| Solana CLI | 3.1 |
| Anchor CLI | 1.1.2 |
| Python 3 | any recent (case validation) |

The program uses `anchor-lang` 1.1.2 and `ephemeral-rollups-sdk` 0.20.0. For the live game you also need a Solana wallet extension (Phantom, Solflare or Backpack) set to **devnet**.

## Quick start

See the app with no chain and no wallet:

```bash
pnpm install
pnpm --filter @lineup/web dev     # http://localhost:3000
```

Open `/` for the lobby, `/round/demo` for a simulated round with bot traders, `/round/demo/reveal` for the reveal and `/design` for the design system.

## Run the game on devnet

This runs a real round against the deployed program. You need three processes and a funded deployer key.

**1. One-time setup**

```bash
solana-keygen new --no-bip39-passphrase -o keys/deployer.json        # admin and upgrade authority
solana-keygen new --no-bip39-passphrase -o keys/lineup-program.json  # program id
cp keys/lineup-program.json target/deploy/lineup-keypair.json
# fund keys/deployer.json with devnet SOL: https://faucet.solana.com
anchor build
anchor deploy --provider.cluster devnet --provider.wallet keys/deployer.json
pnpm devnet:setup         # creates the test USDC mint
pnpm devnet:faucet-key    # moves the mint authority to a separate faucet key
openssl rand -hex 32 > keys/vault.key   # encrypts the case answers: back this file up
```

`keys/` is gitignored. Every devnet command uses these project-local keys and never touches your global Solana CLI config.

**2. Approve a case.** A person has to read a case and sign it off before it can be sealed. Editing the file afterwards voids the approval.

```bash
pnpm cases approve lineup-010 "Your name"
pnpm cases pool           # shows how many cases are approved
```

**3. Configure.** Copy [.env.example](.env.example) to `.env` in the repo root and to `apps/web/.env.local`, then fill in the values (see [Configuration](#configuration)). At minimum set `CASE_VAULT_KEY` and a private devnet `BASE_RPC_URL`.

**4. Start the processes**, each in its own terminal:

```bash
pnpm operator                                    # admin API on 127.0.0.1:8788, prints a token
pnpm --filter @lineup/backend serve              # public service on :8787 (or PORT)
pnpm --filter @lineup/web dev                    # web app on :3000, with OPERATOR_UI=1 in apps/web/.env.local
```

**5. Play.** Open `http://localhost:3000/operator`, paste the token, seal the approved case and create a round. Then, in another tab, open `/round`, connect your wallet, get test USDC, join and trade. The operator page shows the keeper's progress through the reveal.

The operator console is the only part that holds the admin key. It listens on loopback only, needs the token, and `/operator` returns 404 unless `OPERATOR_UI=1`.

## Configuration

Settings are read from the environment. For the backend and scripts, a `.env` file in the repo root is loaded automatically, and a variable set in your terminal wins over the file. The web app reads `apps/web/.env.local`. Both files are gitignored.

**Backend and scripts**

| Variable | Default | Purpose |
|---|---|---|
| `CLUSTER` | `devnet` | `devnet` or `localnet` |
| `BASE_RPC_URL` | public devnet RPC | Solana RPC. Use a private URL for a live round: the public endpoint rate-limits |
| `SCAN_RPC_URL` | public devnet RPC | Used only for the rare `getProgramAccounts` scan after a reveal. Many free RPC plans refuse that call |
| `CASE_VAULT_KEY` | none (required) | 64 hex characters. Encrypts the case answers. Losing it means sealed cases cannot be revealed |
| `DEPLOYER_KEYPAIR` | `keys/deployer.json` | Admin key, loaded by `operator` and `seal` only |
| `OPERATOR_PORT` | `8788` | Port of the operator API |
| `OPERATOR_TOKEN` | random each start | Bearer token for the operator API |
| `OPERATOR_ORIGINS` | `http://localhost:3000`, `http://127.0.0.1:3000` | Extra allowed web origins, comma separated |
| `PORT` | `8787` | Port of the public case service |
| `FAUCET` | off | Set `1` to serve test USDC (devnet only) |
| `FAUCET_KEYPAIR` | none | Required with `FAUCET=1`. Must not be the admin key |
| `FAUCET_PER_IP_PER_DAY` | `5` | Faucet limit per address |
| `ALLOW_ORIGIN` | same-origin | CORS origin for the web app, or `*` |
| `PUBLIC_BASE_URL` | none | Public URL of the case service, used in collectible metadata |
| `TRUST_PROXY` | off | Set `1` only behind a proxy you control |
| `INDEX_POLL_MS` | `2000` | How often the indexer polls |

**Web app (`apps/web/.env.local`)**

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_BASE_RPC` | Solana RPC. Visible in the browser: use a devnet-only key |
| `NEXT_PUBLIC_SCAN_RPC` | RPC for the "my case files" lookup (needs `getProgramAccounts`) |
| `NEXT_PUBLIC_ER_RPC`, `NEXT_PUBLIC_ER_WS` | Rollup endpoints. Default to MagicBlock devnet |
| `NEXT_PUBLIC_CLUSTER` | `devnet` or `localnet` |
| `NEXT_PUBLIC_USDC_MINT` | Test USDC mint. Defaults to the deployed one |
| `NEXT_PUBLIC_FAUCET_URL` | The faucet, for example `http://localhost:8787/faucet` |
| `NEXT_PUBLIC_CASE_SERVICE_URL` | The case service, for example `http://localhost:8787` |
| `NEXT_PUBLIC_OPERATOR_URL` | The operator API. Defaults to `http://127.0.0.1:8788` |
| `OPERATOR_UI` | Set `1` to enable the `/operator` page |

## Scripts

Run from the repo root.

| Command | What it does |
|---|---|
| `pnpm typecheck` | TypeScript typecheck in every package |
| `pnpm test` | All TypeScript tests |
| `pnpm lint` | ESLint |
| `pnpm format` / `pnpm format:check` | Prettier |
| `pnpm cases <command>` | Case tooling: `verify`, `build`, `generate`, `crosscheck`, `approve <id> <reviewer>`, `pool` |
| `pnpm cases:validate` | Validate every case file against the schema and the solver |
| `pnpm program:build` | `anchor build` |
| `pnpm operator` | Operator console API (admin key, local only) |
| `pnpm devnet:setup` | Create the test USDC mint |
| `pnpm devnet:faucet-key` | Create the faucet key and hand it the mint authority |
| `pnpm devnet:round` | Run a whole simulated round with bot traders (`TRADERS=5` for a small run) |
| `pnpm devnet:collection` | Create the collectible collection |
| `pnpm --filter @lineup/scripts refund-round` | Refund a round that was not revealed |
| `pnpm --filter @lineup/backend seal` | Seal every approved case from the command line |

## Testing

```bash
pnpm typecheck && pnpm lint && pnpm test && pnpm cases:validate
anchor build                 # builds target/deploy/lineup.so and the IDL, which the program tests need
cargo test --workspace       # unit tests and LiteSVM integration tests against the compiled program
```

- **TypeScript:** vitest, in each package.
- **Program:** Rust unit tests plus LiteSVM tests for trading, settlement, the draw, commit-reveal, admin controls, case files and the rollup round-trip. Set `LINEUP_SKIP_SBF_TESTS=1` to skip the tests that need the compiled program.
- **Devnet:** `pnpm devnet:round` runs a full round on real devnet and checks that money is conserved to the last unit.

CI (`.github/workflows/ci.yml`) runs typecheck, tests, lint, the web build and case validation, plus `cargo fmt`, `clippy` and `cargo test` for the program.

## Deployment

| What | Address (devnet) |
|---|---|
| Program `lineup` | `5iZ9ZUE9LaizSBPuEZxDm3xzYy9myBoG7azPFBuiEXY9` |
| Test USDC mint (6 decimals) | `FjFrsNGMPFwtZ2Cy3txc5MM1QGt5P4LQLW7R4RpNR8r1` |
| Deployer and upgrade authority | `Fsm9c9RwBZqqs2xbJNaQVHnuxpp4tjk4evbgJZgytahQ` |

Endpoints are defined in `packages/shared/src/endpoints.ts`: Solana devnet, the MagicBlock Ephemeral Rollup `https://devnet-us.magicblock.app` (validator 2.0, required by SDK 0.20.x) and the Magic Router.

Before any mainnet use: move the upgrade authority to a multisig, set a bond that covers the largest round, and have the program audited by someone outside this project.

## Deploy to Render

`render.yaml` is a Render Blueprint for the two public pieces: the web app and the case service. The operator console and the admin key are not deployed; they stay on your machine.

1. Push the repo to GitHub. In Render choose **New > Blueprint**, pick the repo and apply it. It creates `lineup-api` (with a 1 GB disk at `/data`) and `lineup-web`. Both use the Starter plan, because a disk needs a paid instance and the case service must stay on so its indexer keeps following the chain.
2. Fill in the secrets Render asks for:

   | Service | Secret | Value |
   |---|---|---|
   | `lineup-api` | `CASE_VAULT_KEY` | The same key you use locally (`keys/vault.key`) |
   | `lineup-api` | `FAUCET_KEYPAIR_JSON` | The faucet key as a JSON array: `cat keys/faucet.json` |
   | `lineup-api` | `BASE_RPC_URL` | A private devnet RPC URL (leave blank to use the public one) |
   | `lineup-web` | `NEXT_PUBLIC_BASE_RPC` | A devnet RPC URL. It ends up in public browser code, so use a devnet-only key |
   | `lineup-web` | `NEXT_PUBLIC_SCAN_RPC` | `https://api.devnet.solana.com` |

3. If Render gives the services different addresses than `lineup-api.onrender.com` and `lineup-web.onrender.com`, update `ALLOW_ORIGIN` and `PUBLIC_BASE_URL` on the API and the two `NEXT_PUBLIC_*_URL` values on the web service, then redeploy the web service (those values are baked in at build time).
4. Copy the sealed-case vault onto the disk. In the API service's **Shell** tab, run the command printed by `base64 < vault/lineup-010.vault.json`, wrapped like this:
   ```bash
   mkdir -p /data/vault && echo '<paste the base64 output>' | base64 -d > /data/vault/lineup-010.vault.json
   ```
   Do this for each file in `vault/`. The files are encrypted, but they are useless without `CASE_VAULT_KEY`, so keep both private.
5. Check `https://lineup-api.onrender.com/health` returns `{"ok":true}`, then open the web app.

Anyone who can read the service's environment on Render can read `CASE_VAULT_KEY` and so every sealed answer, including future ones. That is acceptable for devnet play, but a mainnet deployment needs a different design (see [Trust assumptions](#trust-assumptions)).

## Game parameters

Defined in `packages/shared/src/params.ts` and mirrored in the program's constants.

| Parameter | Value |
|---|---|
| Suspects per case | 4 |
| Clues per case | 8, one every 30 seconds |
| Round length | 240 seconds |
| Trading pause after a clue | 5 seconds |
| Market maker | LMSR with b = 100 USDC |
| Trading fee | 1% |
| Trade size | 1 to 100 shares |
| Reveal timeout | 10 minutes, then the round is refunded |
| Claim window | 7 days |

## Trust assumptions

- The operator seals every case and holds the secret needed to reveal it. It cannot touch deposits, but it can decline to reveal, which turns the round into a full refund after 10 minutes. Nobody loses a deposit, but a win can be cancelled. The operator posts a bond that is paid out to the round's players when that happens.
- Trading and settlement run on one MagicBlock validator, pinned in the config. Its committed state is trusted.
- The case draw uses the MagicBlock VRF oracle.
- The admin can pause new rounds and bar wallets. Neither blocks claims or refunds.
- The public case service runs without the admin key. The faucet has its own key, which only controls the test mint.

## Troubleshooting

| Problem | Fix |
|---|---|
| `429 Too Many Requests` | The public devnet RPC rate-limits. Set `BASE_RPC_URL` and `NEXT_PUBLIC_BASE_RPC` to a private devnet URL |
| `getProgramAccounts is not available on the Free tier` | Set `SCAN_RPC_URL` and `NEXT_PUBLIC_SCAN_RPC` to the public devnet endpoint |
| `EADDRINUSE` on startup | Another process holds the port. Find it with `lsof -nP -iTCP:<port> -sTCP:LISTEN`, or change `PORT` |
| Operator page says it cannot reach the operator | Check `pnpm operator` is running, the token matches, and the web app is on port 3000 |
| `No case is approved` | Run `pnpm cases approve <id> "<name>"`. Editing a file afterwards voids the approval |
| A round was refunded | The drawn case had no answer in the vault (for example an old test case). Run `refund-round`, then try again |
| `Command "cases" not found` | Run it from the repo root, where `pnpm cases` is defined |
| `bigint: Failed to load bindings` | Harmless. A native add-on is missing and plain JavaScript is used instead |

## License

[MIT](LICENSE)

