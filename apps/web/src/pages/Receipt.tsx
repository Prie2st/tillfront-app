import { CopyButton, Icon, LoadState } from "../components/Workspace";
import { exact } from "../components/Actions";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { StrKey } from "@stellar/stellar-sdk";
import { useEffect, useState } from "react";
import { usePoll } from "../components/ui";
import { Local } from "../components/Local";
import { EXPLORER_CONTRACT, EXPLORER_TX } from "../lib/config";
import { isCurrency, type Currency } from "../lib/fx";
import { shortAddr } from "../lib/money";
import { readOrder, tillHistory } from "../lib/tillinfo";
import { addsUp, isStoreOrder, money, saleOf, tabSessions, tillWithName, type ReceiptState } from "../lib/store";

/**
 * A receipt, built from on-chain data anyone can read. The items aren't on the
 * ledger or in the link, so only the seller's own browser adds them.
 */
export function Receipt() {
  const { till: tillId = "", order = "" } = useParams();
  const [q] = useSearchParams();
  const cur = isCurrency(q.get("cur")) ? (q.get("cur") as Currency) : null;
  const ok = StrKey.isValidContract(tillId) && /^\d+$/.test(order);

  const { sale: given, back } = (useLocation().state ?? {}) as ReceiptState;
  const [sale, setSale] = useState(given);
  useEffect(() => {
    if (sale || !ok || !isStoreOrder(BigInt(order))) return;
    let alive = true;
    // A sign-in for another till finds nothing.
    for (const session of tabSessions())
      void saleOf(order, session).then((s) => alive && setSale(s), () => {});
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tillId, order]);

  const { data, error, refresh } = usePoll(
    async () => {
      if (!ok) return null;
      const id = BigInt(order);
      const [info, o] = await Promise.all([tillWithName(tillId), readOrder(tillId, id)]);
      // The payment transaction, if it's still in the RPC's ~7-day event window.
      const events = o ? await tillHistory(tillId).catch(() => []) : [];
      const paid = events.find((e) => e.kind === "paid" && e.order === id);
      const refunds = events.filter((e) => e.kind === "refunded" && e.order === id);
      return { info, o, tx: paid?.tx, refunds };
    },
    15000,
    [tillId, order],
  );

  if (!ok) return <div className="welcome center">This receipt link isn't valid.</div>;
  if (!data) return <LoadState label="receipt" error={error} retry={refresh} />;
  if (!data.o) return <div className="welcome center">No payment found for order {order} at this till.</div>;
  const { o, info } = data;
  const total = o.amount + o.tip;
  const lines = sale && addsUp(sale, o.amount) ? sale.lines : null;

  return (
    <div className="till">
      {back && (
        <Link to={back.to} className="shop-back noprint">
          <Icon name="back" />
          {back.label}
        </Link>
      )}
      <div className="receipt center">
        <span className="success">
          <Icon name="check" />
        </span>
        <h1>Payment receipt</h1>
        <h2>{info.name ?? `Till ${shortAddr(tillId)}`}</h2>
        <p className="muted small">
          {new Date(o.timestamp * 1000).toLocaleString()} · Order #{order.slice(-6)}
        </p>
        <table>
          <tbody>
            {lines?.map((l) => (
              <tr key={l.id}>
                <td>
                  {l.quantity} × {l.name}
                </td>
                <td>{money(l.cents * l.quantity)}</td>
              </tr>
            ))}
            <tr>
              <td>{lines ? "Subtotal" : "Amount"}</td>
              <td>{exact(o.amount)}</td>
            </tr>
            {o.tip > 0n && (
              <tr>
                <td>Tip</td>
                <td>{exact(o.tip)}</td>
              </tr>
            )}
            <tr className="total">
              <td>Paid</td>
              <td>{exact(total)} USDC</td>
            </tr>
            {cur && (
              <tr>
                <td className="muted">In {cur}</td>
                <td className="muted">
                  <Local units={total} cur={cur} />
                </td>
              </tr>
            )}
            {o.refunded > 0n && (
              <tr>
                <td>Refunded</td>
                <td>−{exact(o.refunded)}</td>
              </tr>
            )}
            {o.refunded > 0n && (
              <tr className="total">
                <td>Net paid</td>
                <td>{exact(total - o.refunded)}</td>
              </tr>
            )}
          </tbody>
        </table>
        <p className="muted small">
          Paid with test USDC on Stellar. No real money moved.
        </p>
        <details className="small receipt-details">
          <summary>Payment details</summary>
          <p className="small">Order {order}<br />Paid by <code>{shortAddr(o.payer)}</code> · No card fees</p>
          {data.tx ? (
            <a href={EXPLORER_TX + data.tx} target="_blank" rel="noreferrer">
              Payment transaction <Icon name="up" />
            </a>
          ) : (
            <a href={EXPLORER_CONTRACT + tillId} target="_blank" rel="noreferrer">
              Till contract <Icon name="up" />
            </a>
          )}
          {data.refunds.map((r) => (
            <span key={r.tx}>
              {" · "}
              <a href={EXPLORER_TX + r.tx} target="_blank" rel="noreferrer">
                Refund <Icon name="up" />
              </a>
            </span>
          ))}
        </details>
        <div className="stack noprint">
          <button className="primary big" onClick={() => window.print()}>
            Print / save as PDF
          </button>
          <CopyButton value={window.location.href} label="Copy link" />
          {lines ? (
            <small>Only you can see the items here. The copied link leaves them out, so print or save the receipt to share them.</small>
          ) : (
            back && isStoreOrder(BigInt(order)) && <small>To add the items, go back and choose Show items sold first.</small>
          )}
        </div>
      </div>
    </div>
  );
}
