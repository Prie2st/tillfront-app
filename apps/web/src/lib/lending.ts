export interface VaultEvent {
  ledger: number;
  time: string;
  tx: string;
  kind: string;
  data: Record<string, string | number | null>;
}

/** The most events the API returns: everyone's latest, and one lender's own. */
export const historyLimit = 200;
export const lenderLimit = 1000;

/** `partial` means this copy of the API started too late to read the oldest events. */
export async function vaultHistory(lender?: string): Promise<{ events: VaultEvent[]; partial: boolean }> {
  const response = await fetch("/api/capital/events?limit=" + (lender ? `${lenderLimit}&lender=${lender}` : historyLimit));
  if (!response.ok) throw Error("Lending activity is unavailable.");
  const { events, partial = false } = await response.json();
  return { events, partial };
}

/** Where each shop's loan stands. Kept apart from the activity list, which drops old events. */
export async function latestLoans(): Promise<VaultEvent[]> {
  const response = await fetch("/api/capital/loans");
  if (!response.ok) throw Error("Loans are unavailable.");
  return (await response.json()).events;
}

export const personalEvents = (events: VaultEvent[], address: string) =>
  events.filter((e) => e.data.lp === address && (e.kind === "deposit" || e.kind === "withdraw"));

// Takes the lender's own history, which is bounded. Do not infer gains from an incomplete
// cost basis, or while the index is catching up to the contract balance.
export function positionTotals(events: VaultEvent[], address: string, shares: bigint, value: bigint) {
  if (events.length >= lenderLimit) return null;
  let deposited = 0n, withdrawn = 0n, recorded = 0n;
  for (const { kind, data } of personalEvents(events, address)) {
    if (data.amount == null || data.shares == null) return null;
    const amount = BigInt(data.amount);
    if (kind === "deposit") deposited += amount;
    else withdrawn += amount;
    recorded += (kind === "deposit" ? 1n : -1n) * BigInt(data.shares);
  }
  if (recorded !== shares) return null;
  return { deposited, withdrawn, earnings: value + withdrawn - deposited };
}

/** What each shop still has to pay back, from its latest event. */
export function owing(events: VaultEvent[]) {
  const left = new Map<string, bigint>();
  for (const { kind, data } of events) {
    const till = String(data.till ?? "");
    if (!till || left.has(till)) continue;
    left.set(till, kind === "advance" ? BigInt(data.principal ?? 0) + BigInt(data.fee ?? 0)
      : kind === "repayment" ? BigInt(data.remaining ?? 0) : 0n);
  }
  return left;
}

/** Active, named shops first. Unnamed tills that never made a sale are test setups or false starts. */
export function rankBusinesses<T extends { name: string | null; sales: string; orders: number }>(shops: T[]) {
  const sold = (s: T) => BigInt(s.sales) > 0n || s.orders > 0;
  const group = (s: T) => (s.name ? (sold(s) ? 0 : 2) : 1);
  const listed = shops
    .filter((s) => s.name || sold(s))
    .sort((a, b) => group(a) - group(b) || (BigInt(b.sales) > BigInt(a.sales) ? 1 : BigInt(b.sales) < BigInt(a.sales) ? -1 : 0));
  return { listed, hidden: shops.length - listed.length };
}

export function percentage(part: bigint, total: bigint) {
  if (total === 0n) return "0.00%";
  const result = Number((part * 10000n) / total) / 100;
  return result === 0 && part > 0n ? "<0.01%" : result.toFixed(2) + "%";
}
