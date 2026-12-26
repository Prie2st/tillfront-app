# AGENTS.md

Mallow was called Tillfront until December 2026. The contract crates and their `.wasm` files keep the old name on purpose: renaming a crate changes the compiled output, and this source must keep building to the `tillWasmHash` in `deployments/testnet.json`. Elsewhere the old name only appears where the code reads data saved before the rename (`rename.ts`, `passkeySession.ts`, `tables.ts`, store sign-in).

## Start the demo

```bash
npm run demo
```

One command, Node.js 22.13+ only. It installs dependencies, builds the contract clients, checks the testnet deployment in `deployments/testnet.json`, sets up a testnet account for the API (or uses `FAUCET_SECRET` / `SPONSOR_SECRET` from the environment or `.env`), and starts the API and the web app. It prints the URL. Ctrl+C stops everything. Details: README, "Run the demo".

## Layout

| Path | What |
|---|---|
| `contracts/` | Soroban contracts (Rust, soroban-sdk 30): `till`, `capital`, `factory`, `usdc_swap` (testnet only), `mock_blend`, shared `interfaces`; integration tests in `contracts/tests` |
| `packages/` | TypeScript clients generated from the contract wasm (`npm run bindings`, then `npm run build:clients`) |
| `apps/web` | React + Vite app: merchant dashboard and register, staff terminal, payment page, receipts, lender page |
| `apps/server` | Hono API: test-USDC faucet, fee relayer for passkey wallets (`relay.ts`), event indexer (`indexer.ts`, SQLite) |
| `apps/keeper` | Bot that syncs tills and moves idle balances into Blend |
| `scripts/` | `demo.mjs` (one-command demo), `build.sh`, `test.sh`, `deploy.sh`, `deploy-cctp.sh`, `upgrade-till.sh`, `smoke.sh` |
| `deployments/testnet.json` | Live contract ids the app and API use |

## Checks

```bash
./scripts/test.sh                                   # build wasm + all contract tests (needs Rust and the Stellar CLI)
npm run build -w @mallow/web                     # type-check + production build of the web app
npm run typecheck -w @mallow/server              # type-check the API
npm test -w @mallow/server                       # API tests (set TEST_DATABASE_URL and COMMERCE_TEST_DATABASE_URL to also run them on Postgres)
npm test -w @mallow/web                          # web unit tests
```

On Windows, if Rust paths get too long, set `CARGO_TARGET_DIR` to a short folder (e.g. `C:/rust-target`).

## Rules of the road

- Testnet only. Never commit secrets: keys live in the Stellar CLI config, `.env` or `apps/server/data/` (all git-ignored).
- Contract tests load the compiled wasm from `wasm/`: run `./scripts/build.sh` after changing a contract.
- Changing the till contract: bump `VERSION` in `contracts/till/src/lib.rs`, ship it with `./scripts/upgrade-till.sh`; older tills keep their code, and the app checks `version()`.
- The README's "What works today" and "Honest notes" must stay accurate: say what was tested and what wasn't.
