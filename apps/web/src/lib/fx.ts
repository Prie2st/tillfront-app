// Local-currency display using Reflector's fiat exchange-rate oracle on Stellar
// (SEP-40, base USD). Payments always settle in USDC; these are display prices.
import { xdr } from "@stellar/stellar-sdk";
import { read } from "./chain";
import { DEPLOYMENT } from "./config";

/** Currencies the testnet oracle publishes (checked with `assets()`). */
export const CURRENCIES = [
  { code: "EUR", name: "Euro" },
  { code: "GBP", name: "British pound" },
  { code: "CHF", name: "Swiss franc" },
  { code: "CAD", name: "Canadian dollar" },
  { code: "MXN", name: "Mexican peso" },
  { code: "ARS", name: "Argentine peso" },
  { code: "BRL", name: "Brazilian real" },
  { code: "THB", name: "Thai baht" },
] as const;
export type Currency = (typeof CURRENCIES)[number]["code"];

export const isCurrency = (c: string | null | undefined): c is Currency =>
  !!c && CURRENCIES.some((x) => x.code === c);

const MAX_AGE_SECS = 2 * 24 * 3600; // ignore stale quotes
const cache = new Map<Currency, { at: number; usdPer: number; ts: number }>();

/** USD per one unit of `cur` from the oracle, or null if unavailable/stale. */
export async function usdPer(cur: Currency): Promise<{ usdPer: number; ts: number } | null> {
  const oracle = DEPLOYMENT.fxOracle;
  if (!oracle) return null;
  const hit = cache.get(cur);
  if (hit && Date.now() - hit.at < 5 * 60_000) return hit;
  try {
    const asset = xdr.ScVal.scvVec([xdr.ScVal.scvSymbol("Other"), xdr.ScVal.scvSymbol(cur)]);
    const [p, decimals] = await Promise.all([
      read<{ price: bigint; timestamp: bigint } | null>(oracle, "lastprice", [asset]),
      read<number>(oracle, "decimals"),
    ]);
    if (!p) return null;
    const ts = Number(p.timestamp);
    if (Date.now() / 1000 - ts > MAX_AGE_SECS) return null;
    const v = { at: Date.now(), usdPer: Number(p.price) / 10 ** Number(decimals), ts };
    cache.set(cur, v);
    return v;
  } catch {
    return null;
  }
}

/** Formats a USDC amount (7 decimals) in `cur` at `usdPerUnit`. */
export function formatLocal(units: bigint, cur: Currency, usdPerUnit: number): string {
  const usd = Number(units) / 1e7;
  return new Intl.NumberFormat(undefined, { style: "currency", currency: cur, maximumFractionDigits: 2 }).format(
    usd / usdPerUnit,
  );
}

/** Merchant's chosen display currency, kept in this browser per till. */
export function savedCurrency(tillId: string): Currency | null {
  const c = localStorage.getItem(`mallow.cur.${tillId}`);
  return isCurrency(c) ? c : null;
}
export function saveCurrency(tillId: string, cur: Currency | null) {
  if (cur) localStorage.setItem(`mallow.cur.${tillId}`, cur);
  else localStorage.removeItem(`mallow.cur.${tillId}`);
}
