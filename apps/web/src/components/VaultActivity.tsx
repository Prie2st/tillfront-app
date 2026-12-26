import { useState } from "react";
import { Icon, LoadState } from "./Workspace";
import { usePoll } from "./ui";
import { EXPLORER_CONTRACT, EXPLORER_TX } from "../lib/config";
import { shortAddr, roundedUsd, usd } from "../lib/money";
import { tillInfo } from "../lib/tillinfo";
import { personalEvents, rankBusinesses, vaultHistory, type VaultEvent } from "../lib/lending";

interface TillRow {
  till: string;
  merchant: string;
  sales: string;
  tips: string;
  refunds: string;
  orders: number;
}

export function VaultActivity({ address }: { address?: string }) {
  const [mine, setMine] = useState(!!address);
  const { data, error, refresh } = usePoll(vaultHistory, 15000, []);
  if (!data) return <LoadState label="vault history" error={error} retry={refresh} />;
  const events = mine && address ? personalEvents(data, address) : data;
  return (
    <>
      {address && (
        <div className="tabs">
          <button aria-pressed={mine} onClick={() => setMine(true)}>My transactions</button>
          <button aria-pressed={!mine} onClick={() => setMine(false)}>Vault activity</button>
        </div>
      )}
      {error && <button className="link" onClick={refresh}>Couldn’t refresh. Retry</button>}
      {events.length === 0 ? (
        <p className="muted">{mine ? "No recent deposits or withdrawals for this wallet." : "No vault activity yet."}</p>
      ) : (
        <ul className="activity">
          {events.map((e, index) => (
            <li className="vault-event" key={e.tx + index}>
              <div className="spread">
                <span>
                  {mine ? (e.kind === "deposit" ? "Deposited " : "Withdrew ") + roundedUsd(BigInt(String(e.data.amount))) : describe(e)}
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
    </>
  );
}

export function Businesses() {
  const { data, error, refresh } = usePoll(
    async () => {
      const response = await fetch("/api/tills");
      if (!response.ok) throw Error("Businesses are unavailable.");
      const tills: TillRow[] = (await response.json()).tills;
      return Promise.all(tills.map(async (t) => ({
        ...t, name: await tillInfo(t.till).then((i) => i.name).catch(() => null),
      })));
    },
    30000,
    [],
  );
  if (!data) return <LoadState label="businesses" error={error} retry={refresh} />;
  const { listed, hidden } = rankBusinesses(data);
  return (
    <div className="merchants">
      <p>Shops registered with Mallow, including those without an advance. Your deposit funds the shared vault.</p>
      {data.length === 0 && <p>No shops yet.</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Shop</th>
            <th>Orders</th>
            <th>Sales</th>
            <th>Refunded</th>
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
              <td>{t.orders}</td>
              <td>{usd(t.sales)}</td>
              <td>{BigInt(t.refunds) > 0n ? usd(t.refunds) : "–"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">
        All-time sales and refunds in test USDC.
        {hidden > 0 && ` ${hidden} unnamed ${hidden === 1 ? "till" : "tills"} with no sales ${hidden === 1 ? "isn’t" : "aren’t"} listed.`}
      </p>
    </div>
  );
}

function describe(e: VaultEvent): string {
  const d = e.data;
  const till = shortAddr(String(d.till ?? ""));
  switch (e.kind) {
    case "advance":
      return `Advance of ${usd(String(d.principal))} to till ${till} (fee ${usd(String(d.fee))})`;
    case "repayment":
      return `Till ${till} repaid ${roundedUsd(BigInt(String(d.amount)))} · ${usd(String(d.remaining))} to go`;
    case "repaid_in_full":
      return `Till ${till} repaid its advance in full`;
    case "written_off":
      return `Advance to till ${till} written off (${usd(String(d.principal_lost))} lost)`;
    case "deposit":
      return `Lender ${shortAddr(String(d.lp))} deposited ${roundedUsd(BigInt(String(d.amount)))}`;
    case "withdraw":
      return `Lender ${shortAddr(String(d.lp))} withdrew ${roundedUsd(BigInt(String(d.amount)))}`;
    default:
      return e.kind;
  }
}
