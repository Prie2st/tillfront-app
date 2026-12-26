// Event indexer.
//
// The public Stellar RPC only keeps about 7 days of contract events. This
// follows the deployment as it goes and stores each window atomically, so a
// till's sales history, receipts and CSV exports aren't limited to a week.
//
// It walks the ledgers in windows. In each window it first reads the Factory,
// the Capital vault and the USDC swap (a `till_created` event adds a till to
// the watch list), then every known till, at most 25 per RPC request (5
// filters x 5 contracts). Events are stored once (keyed by the RPC event id)
// with topic and data fields flattened into one JSON object.
//
// If the next ledger has expired, stop rather than advancing past missing data.
// The exception is a new local copy: it has nothing to protect, so it starts
// at the oldest ledger the RPC still has and records what it couldn't read.
import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { rpc, scValToNative, xdr } from "@stellar/stellar-sdk";

export interface IndexerConfig {
  server: rpc.Server;
  dbPath: string;
  startLedger: number;
  factory: string;
  capital: string;
  /** Other contracts to record (e.g. the testnet USDC swap). */
  extra: string[];
  /** Ledgers per RPC request window. */
  window?: number;
  pollMs?: number;
}

/** Fields that an event carries as topics (after its name), per event name. */
const TOPIC_FIELDS: Record<string, string[]> = {
  // till
  paid: ["order_id"],
  refunded: ["order_id"],
  withdrawn: ["to"],
  received: [],
  invested: [],
  divested: [],
  // capital
  deposit: ["lp"],
  withdraw: ["lp"],
  advance: ["till"],
  repayment: ["till"],
  repaid_in_full: ["till"],
  written_off: ["till"],
  // factory
  till_created: ["merchant"],
  // usdc swap
  swapped: ["user"],
};

/** What a shop's debt to the vault is read from. */
export const LOAN_KINDS = ["advance", "repayment", "repaid_in_full", "written_off"];

export interface StoredEvent {
  id: string;
  ledger: number;
  time: string;
  tx: string;
  contract: string;
  kind: string;
  /** Topic and data fields; i128/u64 values as decimal strings. */
  data: Record<string, string | number | boolean | null>;
}

const MAX_IDS = 5; // contract ids per filter
const MAX_FILTERS = 5; // filters per request
/** The oldest ledger expires every few seconds, so a new index starts a little after it. */
const EXPIRY_MARGIN = 100;

export class Indexer {
  readonly db: DatabaseSync;
  private stopped = false;
  private lastError: string | null = null;

  constructor(private cfg: IndexerConfig) {
    mkdirSync(dirname(cfg.dbPath), { recursive: true });
    this.db = new DatabaseSync(cfg.dbPath);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS tills (id TEXT PRIMARY KEY, merchant TEXT NOT NULL, ledger INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS events (
        id TEXT PRIMARY KEY,
        ledger INTEGER NOT NULL,
        time TEXT NOT NULL,
        tx TEXT NOT NULL,
        contract TEXT NOT NULL,
        kind TEXT NOT NULL,
        subject TEXT,
        data TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_contract ON events (contract, ledger);
      CREATE INDEX IF NOT EXISTS events_subject ON events (subject, ledger);
      CREATE TABLE IF NOT EXISTS gaps (from_ledger INTEGER NOT NULL, to_ledger INTEGER NOT NULL);
    `);
    // A new deployment (e.g. after a testnet reset) starts a fresh index.
    if (this.meta("factory") && this.meta("factory") !== cfg.factory) {
      this.db.exec("DELETE FROM events; DELETE FROM tills; DELETE FROM gaps; DELETE FROM meta;");
    }
    this.setMeta("factory", cfg.factory);
  }

  private meta(key: string): string | null {
    const row = this.db.prepare("SELECT value FROM meta WHERE key = ?").get(key) as { value: string } | undefined;
    return row?.value ?? null;
  }
  private setMeta(key: string, value: string) {
    this.db.prepare("INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value").run(key, value);
  }

  /** Last ledger fully indexed (0 if none). */
  indexedLedger(): number {
    return Number(this.meta("indexed") ?? 0);
  }

  tills(): { id: string; merchant: string; ledger: number }[] {
    return this.db.prepare("SELECT id, merchant, ledger FROM tills ORDER BY ledger").all() as {
      id: string;
      merchant: string;
      ledger: number;
    }[];
  }

  /** Ledgers that had already expired when this index was created. */
  gaps() {
    return this.db.prepare("SELECT from_ledger AS fromLedger, to_ledger AS toLedger FROM gaps").all() as {
      fromLedger: number;
      toLedger: number;
    }[];
  }

  status() {
    const events = (this.db.prepare("SELECT COUNT(*) AS n FROM events").get() as { n: number }).n;
    return {
      indexedLedger: this.indexedLedger(),
      startLedger: this.cfg.startLedger,
      tills: this.tills().length,
      events,
      gaps: this.gaps(),
      lastError: this.lastError,
    };
  }

  /** Events emitted by `contract`, oldest first, optionally after a ledger. */
  eventsOf(contract: string, opts: { afterLedger?: number; limit?: number } = {}): StoredEvent[] {
    const rows = this.db
      .prepare(
        "SELECT id, ledger, time, tx, contract, kind, data FROM events WHERE contract = ? AND ledger > ? ORDER BY ledger, id LIMIT ?",
      )
      .all(contract, opts.afterLedger ?? 0, opts.limit ?? 10_000) as (Omit<StoredEvent, "data"> & { data: string })[];
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
  }

  /** Newest events of the given kinds from `contract`. */
  latestOf(contract: string, kinds: string[], limit = 50): StoredEvent[] {
    const marks = kinds.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT id, ledger, time, tx, contract, kind, data FROM events WHERE contract = ? AND kind IN (${marks}) ORDER BY ledger DESC, id DESC LIMIT ?`,
      )
      .all(contract, ...kinds, limit) as (Omit<StoredEvent, "data"> & { data: string })[];
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
  }

  /** One lender's own deposits and withdrawals, newest first. */
  lenderEvents(capital: string, lender: string, limit: number): StoredEvent[] {
    const rows = this.db
      .prepare(
        "SELECT id, ledger, time, tx, contract, kind, data FROM events WHERE contract = ? AND subject = ? AND kind IN ('deposit', 'withdraw') ORDER BY ledger DESC, id DESC LIMIT ?",
      )
      .all(capital, lender, limit) as (Omit<StoredEvent, "data"> & { data: string })[];
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
  }

  /** The latest loan event of every shop that ever borrowed. */
  latestLoans(capital: string): StoredEvent[] {
    const marks = LOAN_KINDS.map(() => "?").join(",");
    const rows = this.db
      .prepare(
        `SELECT id, ledger, time, tx, contract, kind, data FROM (
           SELECT *, ROW_NUMBER() OVER (PARTITION BY subject ORDER BY ledger DESC, id DESC) AS n
           FROM events WHERE contract = ? AND kind IN (${marks})
         ) WHERE n = 1 ORDER BY ledger DESC, id DESC`,
      )
      .all(capital, ...LOAN_KINDS) as (Omit<StoredEvent, "data"> & { data: string })[];
    return rows.map((r) => ({ ...r, data: JSON.parse(r.data) }));
  }

  /** Sales, tips and refunds per till, from the stored events. */
  tillTotals(): { till: string; merchant: string; sales: string; tips: string; refunds: string; orders: number }[] {
    const out = [];
    for (const t of this.tills()) {
      let sales = 0n;
      let tips = 0n;
      let refunds = 0n;
      let orders = 0;
      for (const e of this.eventsOf(t.id)) {
        if (e.kind === "paid") {
          sales += BigInt(String(e.data.amount ?? 0)) + BigInt(String(e.data.tip ?? 0));
          tips += BigInt(String(e.data.tip ?? 0));
          orders++;
        } else if (e.kind === "received") sales += BigInt(String(e.data.amount ?? 0));
        else if (e.kind === "refunded") refunds += BigInt(String(e.data.amount ?? 0));
      }
      out.push({ till: t.id, merchant: t.merchant, sales: sales.toString(), tips: tips.toString(), refunds: refunds.toString(), orders });
    }
    return out;
  }

  stop() {
    this.stopped = true;
  }

  /** Runs until stopped: catches up as fast as the RPC allows, then polls. */
  async run() {
    while (!this.stopped) {
      try {
        const caughtUp = await this.step();
        this.lastError = null;
        if (caughtUp) await sleep(this.cfg.pollMs ?? 5000);
      } catch (e) {
        this.lastError = (e as Error).message?.slice(0, 300) ?? String(e);
        console.error("indexer:", this.lastError);
        await sleep(10_000);
      }
    }
  }

  async step(): Promise<boolean> {
    const indexed = this.indexedLedger();
    const gap = indexed === 0 ? await this.expired() : null;
    const batch = await nextWindow(this.cfg, gap?.toLedger ?? indexed, this.tills().map(t => t.id));
    if (!batch) return true;
    const insert = this.db.prepare(
      "INSERT INTO events (id, ledger, time, tx, contract, kind, subject, data) VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(id) DO NOTHING",
    );
    const addTill = this.db.prepare("INSERT OR IGNORE INTO tills (id, merchant, ledger) VALUES (?, ?, ?)");
    this.db.exec("BEGIN");
    try {
      for (const e of batch.events) {
        const d = e.data;
        const subject = (d.till ?? d.lp ?? d.to ?? d.merchant ?? d.user ?? null) as string | null;
        insert.run(e.id, e.ledger, e.time, e.tx, e.contract, e.kind, subject, JSON.stringify(d));
      }
      for (const t of batch.tills) addTill.run(t.id, t.merchant, t.ledger);
      if (gap) this.db.prepare("INSERT INTO gaps (from_ledger, to_ledger) VALUES (?, ?)").run(gap.fromLedger, gap.toLedger);
      this.setMeta("indexed", String(batch.to));
      this.db.exec("COMMIT");
    } catch (e) {
      this.db.exec("ROLLBACK");
      throw e;
    }
    if (gap) console.log(`indexer: starting at ledger ${gap.toLedger + 1}, older history has expired`);
    return batch.caughtUp;
  }

  /** The part of the deployment's history that a new index can no longer read. */
  private async expired() {
    const { oldestLedger, latestLedger } = await this.cfg.server.getHealth();
    if (!(oldestLedger > this.cfg.startLedger)) return null;
    return { fromLedger: this.cfg.startLedger, toLedger: Math.min(oldestLedger + EXPIRY_MARGIN, latestLedger) - 1 };
  }
}

export type Source = Omit<IndexerConfig, "dbPath">;

export interface LedgerWindow {
  to: number;
  caughtUp: boolean;
  events: StoredEvent[];
  tills: { id: string; merchant: string; ledger: number }[];
}

// Fetch the whole window before changing the database. In particular, a till
// can receive a payment in the same window in which it was created.
export async function nextWindow(cfg: Source, checkpoint: number, known: string[]): Promise<LedgerWindow | null> {
  const from = Math.max(checkpoint + 1, cfg.startLedger);
  const { latestLedger, oldestLedger } = await cfg.server.getHealth();
  if (!Number.isSafeInteger(latestLedger) || !Number.isSafeInteger(oldestLedger)) throw new Error("Missing RPC ledger bounds");
  if (from < oldestLedger) throw new Error(`History gap: need ledger ${from}, oldest available is ${oldestLedger}`);
  if (from > latestLedger) return null;
  const to = Math.min(from + (cfg.window ?? 10_000) - 1, latestLedger);
  const events = await fetchEvents(cfg.server, [cfg.factory, cfg.capital, ...cfg.extra].filter(Boolean), from, to);
  const tills: LedgerWindow["tills"] = [];
  const ids = new Set(known);
  for (const e of events) {
    if (e.contract !== cfg.factory || e.kind !== "till_created") continue;
    if (typeof e.data.till !== "string" || typeof e.data.merchant !== "string") throw new Error("Invalid till creation");
    const id = e.data.till;
    ids.add(id);
    tills.push({ id, merchant: e.data.merchant, ledger: e.ledger });
  }
  const all = [...ids];
  const size = MAX_IDS * MAX_FILTERS;
  for (let i = 0; i < all.length; i += size) {
    for (const e of await fetchEvents(cfg.server, all.slice(i, i + size), from, to)) events.push(e);
  }
  return { to, caughtUp: to === latestLedger, events, tills };
}

async function fetchEvents(server: rpc.Server, ids: string[], from: number, to: number) {
  const filters: rpc.Api.EventFilter[] = [];
  for (let i = 0; i < ids.length; i += MAX_IDS) filters.push({ type: "contract", contractIds: ids.slice(i, i + MAX_IDS) });
  const out: StoredEvent[] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const r = await server.getEvents(
      (cursor ? { filters, cursor, limit: 1000 } :
        { filters, startLedger: from, endLedger: to + 1, limit: 1000 }) as rpc.Api.GetEventsRequest,
    );
    if (!Number.isSafeInteger(r.latestLedger) || r.latestLedger < to) throw new Error("RPC returned a partial ledger window");
    for (const e of r.events) {
      if (e.ledger > to) return out;
      if (e.ledger < from) continue;
      const kind = String(scValToNative(e.topic[0]));
      out.push({
        id: e.id, ledger: e.ledger, time: e.ledgerClosedAt, tx: e.txHash,
        contract: e.contractId!.contractId(), kind, data: flatten(kind, e.topic, e.value),
      });
    }
    if (r.events.length < 1000) return out;
    if (!r.cursor || r.cursor === cursor) throw new Error("Stalled event pagination");
    cursor = r.cursor;
  }
  throw new Error("Event pagination limit exceeded");
}

function plain(v: unknown): string | number | boolean | null {
  if (typeof v === "bigint") return v.toString();
  if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") return v;
  if (v === null || v === undefined) return null;
  return JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? x.toString() : x));
}

/** Topic fields (by name) + data fields of an event, as plain JSON values. */
function flatten(kind: string, topic: xdr.ScVal[], value: xdr.ScVal): StoredEvent["data"] {
  const out: StoredEvent["data"] = {};
  const names = TOPIC_FIELDS[kind] ?? [];
  topic.slice(1).forEach((t, i) => {
    out[names[i] ?? `topic${i + 1}`] = plain(scValToNative(t));
  });
  const d = scValToNative(value) as unknown;
  if (d && typeof d === "object" && !Array.isArray(d)) {
    for (const [k, v] of Object.entries(d as Record<string, unknown>)) out[k] = plain(v);
  } else {
    out.value = plain(d);
  }
  return out;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
