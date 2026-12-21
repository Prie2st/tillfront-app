import { Pool, type PoolClient } from "pg";
import { nextWindow, type Source, type StoredEvent } from "./indexer.js";

// One checkpoint per deployment. A testnet reset must not clear earlier history.
const schema = `
  CREATE TABLE IF NOT EXISTS tillfront_checkpoints (
    deployment text PRIMARY KEY, ledger bigint NOT NULL, synced_at timestamptz
  );
  CREATE TABLE IF NOT EXISTS tillfront_tills (
    deployment text NOT NULL, id text NOT NULL, merchant text NOT NULL, ledger bigint NOT NULL,
    PRIMARY KEY (deployment, id)
  );
  CREATE TABLE IF NOT EXISTS tillfront_events (
    deployment text NOT NULL, id text NOT NULL, ledger bigint NOT NULL, time text NOT NULL,
    tx text NOT NULL, contract text NOT NULL, kind text NOT NULL, data jsonb NOT NULL,
    PRIMARY KEY (deployment, id)
  );
  CREATE INDEX IF NOT EXISTS tillfront_contract_events ON tillfront_events (deployment, contract, ledger, id);
`;

export class PostgresIndexer {
  private pool: Pool;
  private deployment: string;
  private ready?: Promise<void>;
  private resumedFromLedger?: number;

  constructor(private cfg: Source, connectionString: string) {
    this.deployment = `testnet:${cfg.factory}:${cfg.startLedger}`;
    this.pool = new Pool({ connectionString, max: 3, connectionTimeoutMillis: 10000, idleTimeoutMillis: 10000 });
    this.pool.on("error", () => console.error("Indexer database connection lost"));
  }

  close() { return this.pool.end(); }

  private async transaction(run: (client: PoolClient) => Promise<void>) {
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await run(client);
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK").catch(() => {});
      throw error;
    } finally {
      client.release();
    }
  }

  private async initialize() {
    // Multiple Vercel instances may start simultaneously.
    await this.transaction(async client => {
      await client.query("SELECT pg_advisory_xact_lock(hashtext('tillfront_schema_v1'))");
      await client.query(schema);
      await client.query(
        "INSERT INTO tillfront_checkpoints (deployment,ledger) VALUES ($1,0) ON CONFLICT DO NOTHING",
        [this.deployment],
      );
    });
  }

  async step(): Promise<boolean> {
    this.ready ??= this.initialize().catch(error => { this.ready = undefined; throw error; });
    await this.ready;
    const { rows: [state] } = await this.pool.query<{ ledger: string; ids: string[] }>(
      `SELECT ledger, ARRAY(SELECT id FROM tillfront_tills WHERE deployment=$1 ORDER BY ledger,id) AS ids
       FROM tillfront_checkpoints WHERE deployment=$1`, [this.deployment],
    );
    // Keep the first committed checkpoint this instance saw, before any backfill.
    this.resumedFromLedger ??= Number(state.ledger);
    // Fetch outside the transaction. Never hold a database lock during RPC calls.
    const batch = await nextWindow(this.cfg, Number(state.ledger), state.ids);
    if (!batch) return true;
    let advanced = false;
    await this.transaction(async client => {
      // If another instance won this window, discard our duplicate response.
      const advance = await client.query(
        `UPDATE tillfront_checkpoints SET ledger=$2, synced_at=now()
         WHERE deployment=$1 AND ledger=$3`, [this.deployment, batch.to, state.ledger],
      );
      if (!advance.rowCount) return;
      advanced = true;
      if (batch.tills.length) await client.query(
        `INSERT INTO tillfront_tills (deployment,id,merchant,ledger)
         SELECT $1,id,merchant,ledger FROM jsonb_to_recordset($2) AS t(id text,merchant text,ledger bigint)
         ON CONFLICT DO NOTHING`, [this.deployment, JSON.stringify(batch.tills)],
      );
      if (batch.events.length) await client.query(
        `INSERT INTO tillfront_events (deployment,id,ledger,time,tx,contract,kind,data)
         SELECT $1,id,ledger,time,tx,contract,kind,data FROM jsonb_to_recordset($2)
         AS e(id text,ledger bigint,time text,tx text,contract text,kind text,data jsonb)
         ON CONFLICT DO NOTHING`, [this.deployment, JSON.stringify(batch.events)],
      );
    });
    return advanced && batch.caughtUp;
  }

  async indexedLedger() {
    const {rows} = await this.pool.query("SELECT ledger FROM tillfront_checkpoints WHERE deployment=$1", [this.deployment]);
    return Number(rows[0].ledger);
  }

  async status() {
    const {rows: [row]} = await this.pool.query(
      `SELECT ledger, synced_at,
       EXISTS (SELECT 1 FROM pg_settings WHERE name LIKE 'neon.%') AS is_neon,
       (SELECT count(*) FROM tillfront_tills WHERE deployment=$1) AS tills,
       (SELECT count(*) FROM tillfront_events WHERE deployment=$1) AS events
       FROM tillfront_checkpoints WHERE deployment=$1`, [this.deployment],
    );
    return {
      storage: "postgres", provider: row.is_neon ? "neon" : undefined,
      resumedFromLedger: this.resumedFromLedger,
      indexedLedger: Number(row.ledger), startLedger: this.cfg.startLedger,
      syncedAt: row.synced_at, tills: Number(row.tills), events: Number(row.events), gaps: [], lastError: null,
    };
  }

  async eventsOf(contract: string, opts: { afterLedger: number; through: number }) {
    const {rows} = await this.pool.query<StoredEvent>(
      `SELECT id, ledger::int, time, tx, contract, kind, data FROM tillfront_events
       WHERE deployment=$1 AND contract=$2 AND ledger>$3 AND ledger<=$4 ORDER BY ledger,id`,
      [this.deployment, contract, opts.afterLedger, opts.through],
    );
    return rows;
  }

  async latestOf(contract: string, kinds: string[], limit: number, through: number) {
    const {rows} = await this.pool.query<StoredEvent>(
      `SELECT id, ledger::int, time, tx, contract, kind, data FROM tillfront_events
       WHERE deployment=$1 AND contract=$2 AND kind=ANY($3) AND ledger<=$4 ORDER BY ledger DESC,id DESC LIMIT $5`,
      [this.deployment, contract, kinds, through, limit],
    );
    return rows;
  }

  async tillTotals(through: number) {
    // Preserve the original API's decimal strings, including amounts beyond JS safe integers.
    const {rows} = await this.pool.query(
      `SELECT t.id AS till, t.merchant,
        COALESCE(sum((e.data->>'amount')::numeric + COALESCE((e.data->>'tip')::numeric,0))
          FILTER (WHERE kind IN ('paid','received')),0)::text AS sales,
        COALESCE(sum((e.data->>'tip')::numeric) FILTER (WHERE kind='paid'),0)::text AS tips,
        COALESCE(sum((e.data->>'amount')::numeric) FILTER (WHERE kind='refunded'),0)::text AS refunds,
        count(*) FILTER (WHERE kind='paid')::int AS orders
       FROM tillfront_tills t LEFT JOIN tillfront_events e
         ON e.deployment=t.deployment AND e.contract=t.id AND e.ledger<=$2
       WHERE t.deployment=$1 AND t.ledger<=$2 GROUP BY t.id,t.merchant,t.ledger ORDER BY t.ledger,t.id`,
      [this.deployment, through],
    );
    return rows;
  }
}
