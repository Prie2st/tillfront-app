// Mallow demo API.
//
// POST /api/faucet { address }  -> sends FAUCET_AMOUNT of the deployment's test
//   token from the FAUCET_SECRET account. Testnet only, rate limited per address.
// POST /api/relay  { func, auth } -> fee-sponsored submission for passkey wallets (see relay.ts)
// GET  /api/health              -> { ok, faucet, sponsor, token }
// GET  /api/indexer             -> indexer status (see indexer.ts)
// GET  /api/tills               -> every listed till with its merchant and totals, plus totals for all tills
// GET  /api/tills/:id/events    -> a till's full event history (?after=<ledger>)
// GET  /api/capital/events      -> latest vault activity (advances, repayments, deposits…), at most 200
//   ?lender=<address>           -> only that lender's deposits and withdrawals, at most 1000
// GET  /api/capital/loans       -> the latest loan event of every shop that ever borrowed
//
// Env: FAUCET_SECRET (a testnet account holding the token), SPONSOR_SECRET (a
// funded testnet account that pays fees for passkey wallets), DEPLOYMENT
// (default ../../deployments/testnet.json), PORT (8787), FAUCET_AMOUNT (250000000 = 25 USDC),
// ACCOUNT_WASM_HASHES (comma-separated smart-account wasm hashes allowed for wallet creation),
// DATABASE_URL or POSTGRES_URL for shared Postgres storage, otherwise SQLite.
// INDEXER (set to 0 to turn the event indexer off), INDEX_DB (default data/index-<network>.db).
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { Hono } from "hono";
import { serve } from "@hono/node-server";
import {
  Address,
  Contract,
  Keypair,
  Networks,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { MAX_FEE, enqueue, relay, type RelayConfig } from "./relay.js";
import { steadyFetch } from "./steadyFetch.js";
import { Indexer, LOAN_KINDS } from "./indexer.js";
import { commerce } from "./commerce/api.js";
import { directory, unlistedTills } from "./commerce/listing.js";
import { CommerceDB } from "./commerce/storage.js";
import { commerceLedger } from "./commerce/stellar.js";
import { PostgresIndexer } from "./postgres.js";
import { faucetSource, FaucetUnavailable, type FaucetDeployment } from "./refill.js";

const env = process.env;
const onVercel = env.VERCEL === "1";
const deployment = JSON.parse(
  env.DEPLOYMENT
    ? readFileSync(resolve(env.DEPLOYMENT), "utf8")
    : readFileSync(new URL("../../../deployments/testnet.json", import.meta.url), "utf8"),
) as FaucetDeployment & {
  admin: string;
  capital: string;
  factory: string;
  tillWasmHash: string;
  previousTillWasmHashes?: string[];
  startLedger: number;
  cctp?: { forwarder: string; swap: string | null };
};
if (deployment.network !== "testnet") throw new Error("The faucet only runs on testnet.");

const RPC_URL = env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const PASSPHRASE = Networks.TESTNET;
const AMOUNT = BigInt(env.FAUCET_AMOUNT ?? "250000000");
if (AMOUNT <= 0n) throw new Error("FAUCET_AMOUNT must be positive");
const COOLDOWN_MS = 10 * 60 * 1000;
globalThis.fetch = steadyFetch(globalThis.fetch, RPC_URL);
const server = new rpc.Server(RPC_URL);
const faucet = env.FAUCET_SECRET ? Keypair.fromSecret(env.FAUCET_SECRET) : null;
const sponsor = env.SPONSOR_SECRET ? Keypair.fromSecret(env.SPONSOR_SECRET) : null;
// stellar-accounts v0.8.0 (the account build Smart Account Kit deploys for new wallets)
const ACCOUNT_WASM_HASHES = (env.ACCOUNT_WASM_HASHES ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1")
  .split(",")
  .map((s) => s.trim())
  .filter(Boolean);
const relayConfig: RelayConfig | null = sponsor
  ? {
      server,
      passphrase: PASSPHRASE,
      sponsor,
      // Plus Circle's CCTP forwarder (completes a cross-chain deposit; needs no
      // user signature) and the testnet USDC swap.
      allowedContracts: [
        deployment.token,
        deployment.capital,
        deployment.factory,
        ...(deployment.cctp ? [deployment.cctp.forwarder, deployment.cctp.swap ?? ""] : []),
      ].filter(Boolean),
      tillWasmHashes: [deployment.tillWasmHash, ...(deployment.previousTillWasmHashes ?? [])],
      accountWasmHashes: ACCOUNT_WASM_HASHES,
    }
  : null;
const lastGrant = new Map<string, number>();
const relayHits = new Map<string, number[]>();

async function sendTokens(to: string): Promise<string> {
  if (!faucet) throw new Error("Faucet not configured");
  const account = env.FAUCET_AUTO_REFILL === "0"
    ? await server.getAccount(faucet.publicKey())
    : await faucetSource(server, faucet, deployment, AMOUNT);
  const tx = new TransactionBuilder(account, { fee: MAX_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(
      new Contract(deployment.token).call(
        "transfer",
        new Address(faucet.publicKey()).toScVal(),
        new Address(to).toScVal(),
        nativeToScVal(AMOUNT, { type: "i128" }),
      ),
    )
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(faucet);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("Transaction rejected");
  const res = await server.pollTransaction(sent.hash);
  if (res.status !== "SUCCESS") throw new Error(`Transaction ${res.status}`);
  return sent.hash;
}

const source = {
  server,
  startLedger: deployment.startLedger,
  factory: deployment.factory,
  capital: deployment.capital,
  extra: deployment.cctp?.swap ? [deployment.cctp.swap] : [],
};
const databaseUrl = env.DATABASE_URL || env.POSTGRES_URL;
const indexer = env.INDEXER === "0" ? null
  : databaseUrl ? new PostgresIndexer(source, databaseUrl)
  : new Indexer({
      ...source,
      dbPath: onVercel ? ":memory:" : resolve(env.INDEX_DB ?? `data/index-${deployment.network}.db`),
    });

export const app = new Hono();

app.onError((error, c) => {
  if (c.req.method === "GET" && indexer instanceof PostgresIndexer) {
    console.error("Indexer read failed");
    return c.json({ error: "History unavailable" }, 503);
  }
  console.error(error);
  return c.json({ error: "Internal server error" }, 500);
});

// The daily Vercel cron calls /api/indexer even when nobody visits. Requests
// in the same process share a refresh. Other instances coordinate via Postgres.
if (indexer instanceof Indexer && !onVercel) {
  void indexer.run();
} else if (indexer) {
  let refresh: Promise<void> | undefined;
  let lastSync = 0;
  async function sync(index: Indexer | PostgresIndexer) {
    for (let i = 0; i < 32; i++) {
      if (await index.step()) {
        lastSync = Date.now();
        return;
      }
    }
    throw new Error("Indexer catching up");
  }
  app.use("/api/*", async (c, next) => {
    if (c.req.method !== "GET" || c.req.path === "/api/health") return next();
    const store = c.req.path.startsWith("/api/commerce/");
    if (store && c.req.path !== "/api/commerce/manage") return next();
    if (Date.now() - lastSync > 5000) {
      try {
        refresh ??= sync(indexer).finally(() => { refresh = undefined; });
        await refresh;
      } catch (error) {
        // Connection errors can contain database URLs. Never log them verbatim.
        console.error("Indexer sync failed", error instanceof Error && error.message.startsWith("History gap:")
          ? error.message : "Check database and RPC availability");
        if (!store) return c.json({ error: "Full history unavailable" }, 503);
      }
    }
    await next();
  });
}

const isContract = (id: string) => StrKey.isValidContract(id);
// A new local copy can't read what the RPC has already dropped (see indexer.ts).
const isPartial = () => indexer instanceof Indexer && indexer.gaps().length > 0;

const storeDB = new CommerceDB(
  [env.VERCEL_ENV ?? "local", deployment.factory, deployment.startLedger].join(":"),
  databaseUrl,
  onVercel ? undefined : resolve(env.COMMERCE_DB ?? "data/commerce-testnet.db"),
);
app.route("/api/commerce", commerce(storeDB, commerceLedger(server, deployment, async id => {
  if (!indexer) return [];
  return indexer.eventsOf(id, { afterLedger: 0, through: await indexer.indexedLedger() });
})));

app.get("/api/indexer", async (c) => {
  if (!indexer) return c.json({ error: "Indexer is off" }, 503);
  return c.json({ storage: onVercel ? "temporary" : "sqlite", ...await indexer.status() });
});

app.get("/api/tills", async (c) => {
  if (!indexer) return c.json({ error: "Indexer is off" }, 503);
  const indexedLedger = await indexer.indexedLedger();
  // If the owners' choices can't be read, this fails instead of listing everyone.
  const [rows, unlisted] = await Promise.all([indexer.tillTotals(indexedLedger), unlistedTills(storeDB)]);
  const { totals, ...listed } = directory(rows, unlisted);
  // Totals claim to cover every till, so leave them out when some are missing.
  return c.json({ indexedLedger, ...listed, ...(isPartial() ? { partial: true } : { totals }) });
});

app.get("/api/tills/:id/events", async (c) => {
  if (!indexer) return c.json({ error: "Indexer is off" }, 503);
  const id = c.req.param("id");
  if (!isContract(id)) return c.json({ error: "Invalid till" }, 400);
  const afterLedger = Number(c.req.query("after") ?? 0);
  if (!Number.isSafeInteger(afterLedger) || afterLedger < 0) return c.json({ error: "Invalid ledger" }, 400);
  const indexedLedger = await indexer.indexedLedger();
  // Tills opened before a partial index began aren't followed. The app then reads the RPC itself.
  if (isPartial() && indexer instanceof Indexer && !indexer.tills().some((till) => till.id === id)) {
    return c.json({ error: "Full history unavailable" }, 503);
  }
  const events = await indexer.eventsOf(id, { afterLedger, through: indexedLedger });
  return c.json({ indexedLedger, events });
});

app.get("/api/capital/events", async (c) => {
  if (!indexer) return c.json({ error: "Indexer is off" }, 503);
  const lender = c.req.query("lender");
  if (lender !== undefined && !StrKey.isValidEd25519PublicKey(lender) && !isContract(lender)) {
    return c.json({ error: "Invalid address" }, 400);
  }
  const limit = Math.min(lender ? 1000 : 200, Math.max(1, Math.trunc(Number(c.req.query("limit")) || 50)));
  const indexedLedger = await indexer.indexedLedger();
  const events = lender
    ? await indexer.lenderEvents(deployment.capital, lender, limit, indexedLedger)
    : await indexer.latestOf(deployment.capital, ["deposit", "withdraw", ...LOAN_KINDS], limit, indexedLedger);
  return c.json({ indexedLedger, events, ...(isPartial() && { partial: true }) });
});

app.get("/api/capital/loans", async (c) => {
  if (!indexer) return c.json({ error: "Indexer is off" }, 503);
  const indexedLedger = await indexer.indexedLedger();
  return c.json({ indexedLedger, events: await indexer.latestLoans(deployment.capital, indexedLedger) });
});

app.get("/api/health", (c) =>
  c.json({ ok: true, faucet: faucet?.publicKey() ?? null, sponsor: sponsor?.publicKey() ?? null, token: deployment.token }),
);

app.post("/api/relay", async (c) => {
  if (!relayConfig) return c.json({ success: false, error: "Fee sponsoring not configured" }, 503);
  // Simple per-IP limit: 20 sponsored transactions per 10 minutes.
  const ip = c.req.header("x-forwarded-for") ?? "local";
  const now = Date.now();
  const hits = (relayHits.get(ip) ?? []).filter((t) => now - t < 10 * 60 * 1000);
  if (hits.length >= 20) return c.json({ success: false, error: "Too many requests, try again later" }, 429);
  relayHits.set(ip, [...hits, now]);
  const body = (await c.req.json().catch(() => ({}))) as { func?: string; auth?: string[] };
  const r = await relay(relayConfig, body);
  return c.json(r.json, r.status as 200);
});

app.post("/api/faucet", async (c) => {
  if (!faucet) return c.json({ error: "Faucet not configured" }, 503);
  const body = (await c.req.json().catch(() => ({}))) as { address?: unknown };
  const address = String(body.address ?? "");
  if (!StrKey.isValidEd25519PublicKey(address) && !StrKey.isValidContract(address)) {
    return c.json({ error: "Invalid address" }, 400);
  }
  const last = lastGrant.get(address) ?? 0;
  if (Date.now() - last < COOLDOWN_MS) {
    return c.json({ error: "Already sent recently. Try again in a few minutes." }, 429);
  }
  lastGrant.set(address, Date.now());
  const job = enqueue(() => sendTokens(address));
  try {
    const hash = await job;
    return c.json({ hash, amount: AMOUNT.toString() });
  } catch (e) {
    lastGrant.delete(address);
    if (e instanceof FaucetUnavailable) {
      c.header("Retry-After", "30");
      return c.json({ error: "Test USDC is temporarily unavailable. Try again shortly." }, 503);
    }
    const msg = (e as Error).message;
    console.error("faucet error:", msg);
    return c.json(
      { error: msg.includes("trustline") ? "Enable USDC on this account first." : "Faucet failed: " + msg.slice(0, 160) },
      500,
    );
  }
});

if (!onVercel) {
  const port = Number(env.PORT ?? 8787);
  serve({ fetch: app.fetch, port });
  console.log(
    `mallow api on http://localhost:${port} (faucet ${faucet?.publicKey() ?? "disabled"}, sponsor ${sponsor?.publicKey() ?? "disabled"})`,
  );
}
