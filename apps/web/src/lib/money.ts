/** USDC on Stellar uses seven decimal places. */
const DECIMALS = 7;

const SCALE = 10n ** BigInt(DECIMALS);

/** "12.5" -> 125000000n. Throws on invalid input. */
export function toUnits(text: string): bigint {
  const t = text.trim();
  if (!/^\d+(\.\d+)?$/.test(t)) throw new Error("Enter an amount like 12.50");
  const [whole, frac = ""] = t.split(".");
  if (frac.length > DECIMALS) throw new Error(`At most ${DECIMALS} decimals`);
  return BigInt(whole) * SCALE + BigInt(frac.padEnd(DECIMALS, "0"));
}

/** 125000000n -> "12.50" (2 decimals by default, more if needed to stay exact up to `max`). */
export function fromUnits(v: bigint | number | string, min = 2, max = 2): string {
  const n = BigInt(v);
  const neg = n < 0n;
  const a = neg ? -n : n;
  const whole = a / SCALE;
  let frac = (a % SCALE).toString().padStart(DECIMALS, "0").slice(0, max);
  while (frac.length > min && frac.endsWith("0")) frac = frac.slice(0, -1);
  const w = whole.toLocaleString("en-US");
  return `${neg ? "-" : ""}${w}${frac ? "." + frac : ""}`;
}

export const usd = (v: bigint | number | string) => `$${fromUnits(v)}`;

export function shortAddr(a: string): string {
  return a.length > 12 ? `${a.slice(0, 4)}…${a.slice(-4)}` : a;
}

/** Text for an amount field, to the nearest cent. Smaller amounts stay exact. */
export function centsText(units: bigint) {
  const cents = fromUnits(units + SCALE / 200n).replaceAll(",", "");
  return Number(cents) > 0 ? cents : fromUnits(units, 2, DECIMALS).replaceAll(",", "");
}

// A share redemption can leave a fraction of a cent. Round displayed balances
// consistently in both workspaces, keeping the exact units for transaction limits.
export function roundedUsd(units: bigint) {
  const magnitude = units < 0n ? -units : units;
  const halfCent = SCALE / 200n;
  return (units <= -halfCent ? "−" : "") + usd(magnitude + halfCent);
}
