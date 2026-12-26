import { useState } from "react";
import { Icon, LoadState } from "./Workspace";
import { usePoll } from "./ui";
import { EXPLORER_CONTRACT, EXPLORER_TX } from "../lib/config";
import { shortAddr, roundedUsd, usd } from "../lib/money";
import { tillInfo } from "../lib/tillinfo";
import { Secret, useMask } from "./Secret";
import { historyLimit, latestLoans, owing, personalEvents, rankBusinesses, vaultHistory, type VaultEvent } from "../lib/lending";

interface TillRow {
  till: string;
  merchant: string;
  sales: string;
  tips: string;
  refunds: string;
  orders: number;
}

/** Shown when this copy of the app was set up after Stellar dropped the vault's first events. */
export function PartialHistory({ children }: { children: string }) {
  return <p className="muted small">{children} Stellar’s test network only keeps about 7 days of activity.</p>;
}

export function VaultActivity({ address }: { address?: string }) {
  const [mine, setMine] = useState(!!address);
  const mask = useMask();
  const { data, error, refresh } = usePoll(async () => {
    const [all, own] = await Promise.all([vaultHistory(), address ? vaultHistory(address) : null]);
    return { all, own };
  }, 15000, [address]);
  if (!data) return <LoadState label="activity" error={error} retry={refresh} />;
  const events = mine && address && data.own ? personalEvents(data.own.events, address) : data.all.events;
  return (
    <>
      {address && (
        <div className="tabs">
          <button aria-pressed={mine} onClick={() => setMine(true)}>Mine</button>
          <button aria-pressed={!mine} onClick={() => setMine(false)}>Everyone</button>
        </div>
      )}
      {error && <button className="link" onClick={refresh}>Couldn’t refresh. Retry</button>}
      {events.length === 0 ? (
        <p className="muted">{mine ? "Nothing yet. Money you add or cash out shows here." : "Nothing yet."}</p>
      ) : (
        <ul className="activity">
          {events.map((e, index) => (
            <li className="vault-event" key={e.tx + index}>
              <div className="spread">
                <span>
                  {mine ? (e.kind === "deposit" ? "You added " : "You cashed out ") + mask(roundedUsd(BigInt(String(e.data.amount)))) : describe(e, mask)}
                  <small>{new Date(e.time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}</small>
                </span>
                <a className="small" aria-label="View transaction" href={EXPLORER_TX + e.tx} target="_blank" rel="noreferrer">
                  <span>View transaction</span><Icon name="up" />
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
      {!mine && events.length >= historyLimit && <p className="muted small">Showing the latest {historyLimit}.</p>}
      {data.all.partial && <PartialHistory>Older activity isn’t shown here.</PartialHistory>}
    </>
  );
}

export function Businesses() {
  const { data, error, refresh } = usePoll(
    async () => {
      const [response, loans] = await Promise.all([fetch("/api/tills"), latestLoans()]);
      if (!response.ok) throw Error("Businesses are unavailable.");
      const directory: { tills: TillRow[]; unlisted: number; partial?: boolean } = await response.json();
      const debts = owing(loans);
      const tills = await Promise.all(directory.tills.map(async (t) => ({
        ...t, owes: debts.get(t.till) ?? 0n, name: await tillInfo(t.till).then((i) => i.name).catch(() => null),
      })));
      return { tills, unlisted: directory.unlisted, partial: !!directory.partial };
    },
    30000,
    [],
  );
  if (!data) return <LoadState label="shops" error={error} retry={refresh} />;
  const { listed, hidden } = rankBusinesses(data.tills);
  return (
    <div className="merchants">
      <p data-guide="businesses">Every shop here can borrow from the vault once it has regular sales. You lend to the vault, not to one shop.</p>
      {data.tills.length === 0 && <p>{data.partial ? "No new shops yet." : "No shops yet."}</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Shop</th>
            <th>Sales</th>
            <th>Still owes</th>
          </tr>
        </thead>
        <tbody>
          {listed.map((t) => (
            <tr key={t.till}>
              <td>
                <a title={t.till} href={EXPLORER_CONTRACT + t.till} target="_blank" rel="noreferrer">
                  {t.name ?? shortAddr(t.till)}
                </a>
              </td>
              <td>
                <Secret>{usd(t.sales)}</Secret>
                {BigInt(t.refunds) > 0n && <small><Secret>{usd(t.refunds)}</Secret> refunded</small>}
              </td>
              <td>{t.owes > 0n ? <Secret>{roundedUsd(t.owes)}</Secret> : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        {data.partial ? "Sales" : "All-time sales"} in test USDC. Still owes includes the fee.
        {hidden > 0 && ` ${hidden} unnamed ${hidden === 1 ? "till" : "tills"} with no sales ${hidden === 1 ? "isn’t" : "aren’t"} listed.`}
        {data.unlisted > 0 && ` ${data.unlisted} ${data.unlisted === 1 ? "business chose" : "businesses chose"} not to be listed.`}
      </p>
      {data.partial && <PartialHistory>Shops that opened earlier aren’t shown here.</PartialHistory>}
    </div>
  );
}

function describe(e: VaultEvent, mask: (amount: string) => string): string {
  const d = e.data;
  const till = shortAddr(String(d.till ?? ""));
  switch (e.kind) {
    case "advance":
      return `Shop ${till} borrowed ${mask(usd(String(d.principal)))} · ${mask(usd(String(d.fee)))} fee`;
    case "repayment":
      return `Shop ${till} paid back ${mask(roundedUsd(BigInt(String(d.amount))))} · ${mask(usd(String(d.remaining)))} to go`;
    case "repaid_in_full":
      return `Shop ${till} finished paying back`;
    case "written_off":
      return `Shop ${till} didn’t pay back · ${mask(usd(String(d.principal_lost)))} lost`;
    case "deposit":
      return `Lender ${shortAddr(String(d.lp))} added ${mask(roundedUsd(BigInt(String(d.amount))))}`;
    case "withdraw":
      return `Lender ${shortAddr(String(d.lp))} cashed out ${mask(roundedUsd(BigInt(String(d.amount))))}`;
    default:
      return e.kind;
  }
}
