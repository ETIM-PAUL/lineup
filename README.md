# Lineup

A murder mystery where every suspect is a stock. Clues drop live, prices move, and players profit by working out who did it before the crowd does. Built for MagicBlock Solana Blitz v10 (Entertainment Finance).

## Repo layout

| Path | What it is |
|---|---|
| `programs/lineup` | Anchor program: phase 4 account layouts and rules in `state/`, `math.rs`; instructions for config, cases, rounds, trading, settlement, the VRF draw, collectibles and admin controls |
| `apps/web` | Next.js web app. Phase 5 design system and clickable prototype on mock data (`/`, `/round`, `/round/reveal`, `/collection`, `/leaderboard`, `/design`) |
| `services/backend` | Case sealing and clue release service (stub until phase 12) |
| `packages/shared` | Game parameters (phase 1), Solana / Ephemeral Rollup endpoints, float LMSR, commit-reveal sealer, and the Python-generated test vectors the program is checked against |
| `packages/case-generator` | Case JSON schema, validator and hand-written cases (phase 2) |
| `scripts` | Devnet setup and the delegate / commit round-trip check |

## Tooling (tested versions)

Node 22, pnpm 12, Rust 1.99, Solana CLI 3.1, Anchor CLI 1.1.2. The program uses `anchor-lang` 1.1.2 and `ephemeral-rollups-sdk` 0.20.0.

## Getting started

```bash
pnpm install
pnpm typecheck && pnpm test && pnpm cases:validate
anchor build            # builds target/deploy/lineup.so and the IDL (needed by the LiteSVM tests)
cargo test --workspace  # unit tests, plus integration tests that run the compiled program in LiteSVM
```

## Devnet

All devnet commands use the project-local keypair in `keys/` (gitignored). They never read or change your global Solana CLI config.

```bash
solana-keygen new --no-bip39-passphrase -o keys/deployer.json   # once
solana-keygen new --no-bip39-passphrase -o keys/lineup-program.json   # once, program id
cp keys/lineup-program.json target/deploy/lineup-keypair.json
# fund keys/deployer.json with ~5 devnet SOL at https://faucet.solana.com
anchor deploy --provider.cluster devnet --provider.wallet keys/deployer.json
pnpm devnet:setup       # creates our test USDC mint and mints some to the deployer
```

Deployed on devnet (phase 3):

| What | Address |
|---|---|
| Program `lineup` | `5iZ9ZUE9LaizSBPuEZxDm3xzYy9myBoG7azPFBuiEXY9` |
| Test USDC mint (6 decimals, our mint authority) | `FjFrsNGMPFwtZ2Cy3txc5MM1QGt5P4LQLW7R4RpNR8r1` |
| Deployer / upgrade authority | `Fsm9c9RwBZqqs2xbJNaQVHnuxpp4tjk4evbgJZgytahQ` |

Endpoints (from `packages/shared/src/endpoints.ts`): Solana devnet `https://api.devnet.solana.com`, Ephemeral Rollup `https://devnet-us.magicblock.app` (validator 2.0, required by SDK 0.20.x), Magic Router `https://devnet-router.magicblock.app`.

## CI

`.github/workflows/ci.yml` runs on every PR: TypeScript typecheck, tests, lint, web build and case validation, plus `cargo fmt`, `clippy` and `cargo test` for the program. A full `anchor build` and ER integration tests are added in phase 4 when the real program has tests.

## Trust assumptions

- The operator seals every case and holds the secret needed to reveal it. It cannot touch deposits, but it can decline
  to reveal, which turns a round into a full refund after 10 minutes. Nobody loses a deposit; a win can be cancelled. The operator posts a bond that is paid to the round's players when that happens.
- Trading and settlement run on one MagicBlock validator, pinned in the config. Its committed state is trusted.
- The case draw uses the MagicBlock VRF oracle.
- The admin can pause new rounds and bar wallets. Neither blocks claims or refunds.

## Operator console (this machine only)

Sealing cases and creating rounds need the admin key, so they are not part of the public app. Instead:

```bash
CASE_VAULT_KEY=<64 hex> pnpm operator                       # prints a token; listens on 127.0.0.1 only
cd apps/web && OPERATOR_UI=1 pnpm dev                        # then open http://localhost:3000/operator and paste the token
```

The page seals approved cases, creates a round (and runs its keeper: draw, clues, close, reveal), tops up the bond and pauses the program.
It refuses to create a round when the pool is empty, a pooled case has no secrets in the vault, the bond is short or the program is paused.
A case still needs a person to approve it first: `pnpm cases approve <id> "<name>"`.
