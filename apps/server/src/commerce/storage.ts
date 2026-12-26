import { DatabaseSync } from "node:sqlite";
import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { Pool } from "pg";
import { tablePrefix } from "../tables.js";

// Documents are scoped to a deployment. Keep images out of the catalogue
// record so changing an item's availability never rewrites every photo.
const schema = (t: string) => `
  CREATE TABLE IF NOT EXISTS ${t}_commerce (
    scope text NOT NULL, bucket text NOT NULL, id text NOT NULL, body text NOT NULL,
    PRIMARY KEY (scope, bucket, id)
  )`;
type Query = (sql: string, values: string[]) => Promise<{ body: string }[]>;

export class Records {
  constructor(
    private scope: string,
    private query: Query,
    private t = "mallow",
  ) {}
  async get<T>(bucket: string, id: string): Promise<T | null> {
    const [row] = await this.query(`SELECT body FROM ${this.t}_commerce WHERE scope=? AND bucket=? AND id=?`, [
      this.scope,
      bucket,
      id,
    ]);
    return row ? JSON.parse(row.body) : null;
  }
  async all<T>(bucket: string): Promise<T[]> {
    const rows = await this.query(`SELECT body FROM ${this.t}_commerce WHERE scope=? AND bucket=?`, [
      this.scope,
      bucket,
    ]);
    return rows.map((r) => JSON.parse(r.body));
  }
  async put(bucket: string, id: string, data: unknown) {
    await this.query(
      `INSERT INTO ${this.t}_commerce(scope,bucket,id,body) VALUES(?,?,?,?)
      ON CONFLICT(scope,bucket,id) DO UPDATE SET body=excluded.body`,
      [this.scope, bucket, id, JSON.stringify(data)],
    );
  }
  async remove(bucket: string, id: string) {
    await this.query(`DELETE FROM ${this.t}_commerce WHERE scope=? AND bucket=? AND id=?`, [
      this.scope,
      bucket,
      id,
    ]);
  }
  async claim(bucket: string, id: string, value: string) {
    const rows = await this.query(
      `INSERT INTO ${this.t}_commerce(scope,bucket,id,body) VALUES(?,?,?,?) ON CONFLICT DO NOTHING RETURNING body`,
      [this.scope, bucket, id, JSON.stringify(value)],
    );
    return rows.length === 1;
  }
  async pruneAccess() {
    await this.query(`DELETE FROM ${this.t}_commerce WHERE scope=? AND bucket='access' AND id<?`, [
      this.scope,
      Date.now().toString(),
    ]);
  }
}

export class CommerceDB {
  private pool?: Pool;
  private file?: DatabaseSync;
  private queue = Promise.resolve();
  private ready = false;
  private t = "mallow";
  constructor(
    private scope: string,
    url?: string,
    path?: string,
  ) {
    if (url) {
      this.pool = new Pool({
        connectionString: url,
        max: 3,
        connectionTimeoutMillis: 10000,
        idleTimeoutMillis: 10000,
      });
      this.pool.on("error", () => console.error("Commerce database disconnected"));
    } else if (path) {
      if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
      this.file = new DatabaseSync(path);
      this.file.exec("PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL;");
      const has = this.file.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
      if (has.get("tillfront_commerce") && !has.get("mallow_commerce"))
        this.file.exec("ALTER TABLE tillfront_commerce RENAME TO mallow_commerce");
      this.file.exec(schema(this.t));
    }
  }
  async close() {
    this.file?.close();
    await this.pool?.end();
  }

  // No RPC calls inside these transactions. The per-shop lock serializes
  // simultaneous carts, payment reconciliation and inventory edits.
  async run<T>(key: string, fn: (db: Records) => Promise<T>): Promise<T> {
    if (this.pool) {
      const c = await this.pool.connect();
      try {
        await c.query("BEGIN");
        if (!this.ready) {
          await c.query("SELECT pg_advisory_xact_lock(hashtext('mallow_commerce_schema'))");
          this.t = await tablePrefix((sql) => c.query(sql), ["commerce"]);
          await c.query(schema(this.t));
        }
        await c.query("SELECT pg_advisory_xact_lock(hashtext($1))", [this.scope + key]);
        const result = await fn(
          new Records(this.scope, async (sql, args) => {
            let n = 0;
            return (
              await c.query(
                sql.replace(/\?/g, () => "$" + ++n),
                args,
              )
            ).rows;
          }, this.t),
        );
        await c.query("COMMIT");
        this.ready = true;
        return result;
      } catch (e) {
        await c.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        c.release();
      }
    }
    const db = this.file;
    if (!db) throw new Error("Missing commerce database");
    const job = this.queue.then(async () => {
      db.exec("BEGIN IMMEDIATE");
      try {
        const result = await fn(
          new Records(this.scope, async (sql, args) => db.prepare(sql).all(...args) as { body: string }[]),
        );
        db.exec("COMMIT");
        return result;
      } catch (e) {
        db.exec("ROLLBACK");
        throw e;
      }
    });
    this.queue = job.then(
      () => {},
      () => {},
    );
    return job;
  }
}
