import { Icon, LoadState } from "./Workspace";
import { usePoll } from "./ui";
import { EXPLORER_CONTRACT, EXPLORER_TX } from "../lib/config";
import { shortAddr, usd } from "../lib/money";
import { tillInfo } from "../lib/tillinfo";

interface VaultEvent {
  ledger: number;
  time: string;
  tx: string;
  kind: string;
  data: Record<string, string | number | null>;
}
interface TillRow {
  till: string;
  merchant: string;
  sales: string;
  tips: string;
  refunds: string;
  orders: number;
}

/**
 * What lenders fund, from the indexer: every merchant till with its sales, and
 * the vault's latest advances, repayments, deposits and withdrawals. Hidden if
 * the API/indexer isn't running.
 */
export function VaultActivity({ merchants }: { merchants: boolean }) {
  const { data, error, refresh } = usePoll(
    async () => {
      const [ev, ti] = await Promise.all([
        fetch("/api/capital/events?limit=15").then((r) => (r.ok ? r.json() : null)),
        fetch("/api/tills").then((r) => (r.ok ? r.json() : null)),
      ]);
      if (!ev || !ti) throw Error("History is unavailable right now.");
      const tills = ti.tills as TillRow[];
      const names = await Promise.all(
        tills.map((t) =>
          tillInfo(t.till)
            .then((i) => i.name)
            .catch(() => null),
        ),
      );
      return { events: ev.events as VaultEvent[], tills: tills.map((t, i) => ({ ...t, name: names[i] })) };
    },
    15000,
    [],
  );
  if (!data) return <LoadState label="vault history" error={error} retry={refresh} />;

  return merchants ? (
    <div className="merchants">
      {data.tills.length === 0 && <p>No merchant tills yet.</p>}
      <table className="table">
        <thead>
          <tr>
            <th>Till</th>
            <th>Orders</th>
            <th>Sales</th>
            <th>Refunded</th>
          </tr>
        </thead>
        <tbody>
          {data.tills.map((t) => (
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
      <p className="muted small">Every till opened through the factory, with all-time sales recorded on-chain.</p>
    </div>
  ) : (
    <div>
      {data.events.length === 0 ? (
        <p className="muted">Nothing yet.</p>
      ) : (
        <ul className="activity">
          {data.events.map((e) => (
            <li className="vault-event" key={e.tx + e.kind + e.ledger}>
              <div className="spread">
                <span>
                  {describe(e)}
                  <br />
                  <span className="muted small">
                    {new Date(e.time).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" })}
                  </span>
                </span>
                <a className="small" href={EXPLORER_TX + e.tx} target="_blank" rel="noreferrer">
                  View transaction <Icon name="up" />
                </a>
              </div>
            </li>
          ))}
        </ul>
      )}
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
      return `Till ${till} repaid ${usd(String(d.amount))} automatically · ${usd(String(d.remaining))} to go`;
    case "repaid_in_full":
      return `Till ${till} repaid its advance in full`;
    case "written_off":
      return `Advance to till ${till} written off (${usd(String(d.principal_lost))} lost)`;
    case "deposit":
      return `Lender ${shortAddr(String(d.lp))} deposited ${usd(String(d.amount))}`;
    case "withdraw":
      return `Lender ${shortAddr(String(d.lp))} withdrew ${usd(String(d.amount))}`;
    default:
      return e.kind;
  }
}
