// Mallow keeper.
//
// Every INTERVAL_SECS, for every till the factory has created:
//   1. If tokens were sent straight to the till (wallet transfer, per-order
//      muxed address), call `sync` so they are split and recorded as sales.
//   2. If the idle balance is above the merchant's keep_idle by more than
//      MIN_REBALANCE, call `rebalance` to move it into the yield pool.
//
// Both calls are permissionless, so the keeper needs no special rights: it
// only pays transaction fees. Discovered tills are kept in a state file because
// the public RPC only keeps about 7 days of events.
//
// Env: KEEPER_SECRET (required), DEPLOYMENT (default ../../deployments/testnet.json),
//      RPC_URL, NETWORK_PASSPHRASE, INTERVAL_SECS (60), MIN_REBALANCE (10000000 = 1 USDC),
//      STATE_FILE (default ./data/keeper-state.json). Pass --once for a single pass.
import { readFileSync, writeFileSync, mkdirSync, existsSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { Keypair, Networks } from "@stellar/stellar-sdk";
import { basicNodeSigner } from "@stellar/stellar-sdk/contract";
import { Client as TillClient } from "@tillfront/till";
import { tillCreatedEvents, tokenBalance, type ChainConfig } from "./chain.js";

interface Deployment {
  network: string;
  startLedger: number;
  token: string;
  pool: string;
  factory: string;
}

interface State {
  nextLedger: number;
  tills: Record<string, { merchant: string; ledger: number }>;
}

const env = process.env;
const once = process.argv.includes("--once");
const deploymentPath = resolve(env.DEPLOYMENT ?? "../../deployments/testnet.json");
const statePath = resolve(env.STATE_FILE ?? "./data/keeper-state.json");
const intervalMs = Number(env.INTERVAL_SECS ?? 60) * 1000;
const minRebalance = BigInt(env.MIN_REBALANCE ?? "10000000");

if (!env.KEEPER_SECRET) {
  console.error("KEEPER_SECRET is required (a funded testnet account's secret key).");
  process.exit(1);
}
let keypair: Keypair;
try {
  keypair = Keypair.fromSecret(env.KEEPER_SECRET);
} catch {
  console.error("KEEPER_SECRET is not a valid Stellar secret key (S...).");
  process.exit(1);
}
if (!existsSync(deploymentPath)) {
  console.error(`${deploymentPath} not found. Deploy first: ./scripts/deploy.sh`);
  process.exit(1);
}
const deployment: Deployment = JSON.parse(readFileSync(deploymentPath, "utf8"));
const chain: ChainConfig = {
  rpcUrl: env.RPC_URL ?? "https://soroban-testnet.stellar.org",
  networkPassphrase: env.NETWORK_PASSPHRASE ?? Networks.TESTNET,
};
const signer = basicNodeSigner(keypair, chain.networkPassphrase);

function loadState(): State {
  if (existsSync(statePath)) return JSON.parse(readFileSync(statePath, "utf8"));
  return { nextLedger: deployment.startLedger, tills: {} };
}

function saveState(s: State) {
  mkdirSync(dirname(statePath), { recursive: true });
  writeFileSync(statePath, JSON.stringify(s, null, 2));
}

function till(contractId: string) {
  return new TillClient({
    contractId,
    networkPassphrase: chain.networkPassphrase,
    rpcUrl: chain.rpcUrl,
    publicKey: keypair.publicKey(),
    ...signer,
  });
}

const fmt = (stroops: bigint) => (Number(stroops) / 1e7).toFixed(2);
const log = (...a: unknown[]) => console.log(new Date().toISOString(), ...a);

async function discover(state: State) {
  const { events, nextLedger } = await tillCreatedEvents(chain, deployment.factory, state.nextLedger);
  for (const e of events) {
    if (!state.tills[e.till]) {
      state.tills[e.till] = { merchant: e.merchant, ledger: e.ledger };
      log(`new till ${e.till} (merchant ${e.merchant})`);
    }
  }
  state.nextLedger = nextLedger;
}

async function service(tillId: string) {
  const t = till(tillId);
  const balance = await tokenBalance(chain, deployment.token, tillId, keypair.publicKey());
  const idle = BigInt((await t.idle()).result);
  if (balance > idle) {
    const tx = await t.sync();
    await tx.signAndSend();
    log(`${tillId}: synced ${fmt(balance - idle)} received outside checkout`);
  }

  const pool = (await t.pool()).result;
  if (!pool) return;
  const idleNow = BigInt((await t.idle()).result);
  const keep = BigInt((await t.keep_idle()).result);
  if (idleNow - keep >= minRebalance) {
    const tx = await t.rebalance();
    await tx.signAndSend();
    log(`${tillId}: moved ${fmt(idleNow - keep)} into the yield pool`);
  }
}

async function pass(state: State) {
  await discover(state);
  saveState(state);
  for (const id of Object.keys(state.tills)) {
    try {
      await service(id);
    } catch (err) {
      log(`${id}: ${(err as Error).message}`);
    }
  }
}

async function main() {
  log(`keeper ${keypair.publicKey()} on ${deployment.network}, factory ${deployment.factory}`);
  const state = loadState();
  for (;;) {
    try {
      await pass(state);
    } catch (err) {
      log(`pass failed: ${(err as Error).message}`);
    }
    if (once) break;
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

main();
