import type { CommerceDB } from "./storage.js";

// Shops are listed unless their owner opts out. Only the opt-outs are stored.
const BUCKET = "unlisted";

export const isListed = (db: CommerceDB, till: string) =>
  db.run(till, async (r) => !(await r.get<string>(BUCKET, till)));

export const setListed = (db: CommerceDB, till: string, listed: boolean) =>
  db.run(till, (r) => (listed ? r.remove(BUCKET, till) : r.put(BUCKET, till, till)));

export const unlistedTills = async (db: CommerceDB) => new Set(await db.run(BUCKET, (r) => r.all<string>(BUCKET)));

/**
 * What anyone may read about the shops on Mallow. An unlisted shop loses its
 * whole row, so neither its figures nor its place in the ranking gives it away.
 * The totals still count every shop.
 */
export function directory<T extends { till: string; sales: string }>(rows: T[], unlisted: Set<string>) {
  const tills = rows.filter((row) => !unlisted.has(row.till));
  const sales = rows.reduce((sum, row) => sum + BigInt(row.sales), 0n);
  return {
    tills,
    unlisted: rows.length - tills.length,
    totals: { tills: rows.length, sales: sales.toString() },
  };
}
