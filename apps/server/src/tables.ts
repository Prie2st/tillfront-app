// Mallow was called Tillfront, and its tables carried that name.
type Query = (sql: string) => Promise<{ rows: Record<string, unknown>[] }>;

/**
 * Returns the prefix to use for a group of Postgres tables, moving them to the
 * new name first. Call it inside a transaction that holds the schema lock.
 *
 * Preview deployments may share production's database, so they never move
 * anything: they use the old tables until production has renamed them. The old
 * names stay as updatable views for servers that started before the move.
 */
export async function tablePrefix(query: Query, tables: string[], move = process.env.VERCEL_ENV !== "preview") {
  const exists = async (name: string) =>
    (await query(`SELECT to_regclass('${name}') IS NOT NULL AS found`)).rows[0].found === true;
  if (await exists("mallow_" + tables[0])) return "mallow";
  if (!(await exists("tillfront_" + tables[0]))) return "mallow";
  if (!move) return "tillfront";
  for (const table of tables) {
    await query(`ALTER TABLE tillfront_${table} RENAME TO mallow_${table}`);
    await query(`ALTER INDEX IF EXISTS tillfront_${table}_pkey RENAME TO mallow_${table}_pkey`);
    await query(`CREATE VIEW tillfront_${table} AS SELECT * FROM mallow_${table}`);
  }
  return "mallow";
}
