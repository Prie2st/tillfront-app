import { strict as assert } from "node:assert";
import { randomUUID } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { Pool } from "pg";
import { CommerceDB } from "../src/commerce/storage.js";
import { tablePrefix } from "../src/tables.js";

const url = process.env.COMMERCE_TEST_DATABASE_URL;
const old = `CREATE TABLE tillfront_commerce (
  scope text NOT NULL, bucket text NOT NULL, id text NOT NULL, body text NOT NULL, PRIMARY KEY (scope, bucket, id))`;

test("a local database keeps its shops when the table gets its new name", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mallow-"));
  const path = join(dir, "shop.db");
  const before = new DatabaseSync(path);
  before.exec(old + "; INSERT INTO tillfront_commerce VALUES ('local','shop','a','\"Orbit\"')");
  before.close();
  for (let i = 0; i < 2; i++) {
    const db = new CommerceDB("local", undefined, path);
    assert.equal(await db.run("a", (r) => r.get("shop", "a")), "Orbit");
    await db.close();
  }
  rmSync(dir, { recursive: true, force: true });
});

test("previews leave shared tables alone and production moves them once", { skip: !url }, async (t) => {
  const schema = "move_" + randomUUID().replaceAll("-", "");
  const admin = new Pool({ connectionString: url });
  await admin.query("CREATE SCHEMA " + schema);
  const scoped = url + (url!.includes("?") ? "&" : "?") + "options=-csearch_path%3D" + schema;
  const pool = new Pool({ connectionString: scoped });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  await pool.query(old + "; INSERT INTO tillfront_commerce VALUES ('production','shop','a','\"Orbit\"')");
  const query = (sql: string) => pool.query(sql);
  const kind = async (name: string) =>
    (await pool.query("SELECT relkind FROM pg_class WHERE oid=to_regclass($1)", [name])).rows[0]?.relkind;

  assert.equal(await tablePrefix(query, ["commerce"], false), "tillfront");
  assert.equal(await kind("tillfront_commerce"), "r");
  assert.equal(await kind("mallow_commerce"), undefined);

  // Several servers can start at the same moment.
  const servers = [1, 2, 3].map(() => new CommerceDB("production", scoped));
  assert.deepEqual(await Promise.all(servers.map((s) => s.run("a", (r) => r.get("shop", "a")))), ["Orbit", "Orbit", "Orbit"]);
  assert.equal(await kind("mallow_commerce"), "r");
  assert.equal(await kind("tillfront_commerce"), "v");

  // A server that started earlier still writes to the old name.
  await pool.query(`INSERT INTO tillfront_commerce VALUES ('production','shop','a','"Orbit Café"')
    ON CONFLICT(scope,bucket,id) DO UPDATE SET body=excluded.body`);
  assert.equal(await servers[0].run("a", (r) => r.get("shop", "a")), "Orbit Café");
  assert.equal(await tablePrefix(query, ["commerce"], false), "mallow");
  await Promise.all(servers.map((s) => s.close()));
});
