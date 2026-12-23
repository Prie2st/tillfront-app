import { ErrorPopup } from "./ErrorPopup";
import { CopyButton, Dialog, Icon, LoadState } from "./Workspace";
import { Line, MoneyDialog, exact } from "./Actions";
import { Link, useSearchParams } from "react-router-dom";
import { useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ActionStatus, TxLink, useAction, usePoll } from "./ui";
import { Local } from "./Local";
import { send, till } from "../lib/contracts";
import { EXPLORER_TX } from "../lib/config";
import { CURRENCIES, isCurrency, saveCurrency, savedCurrency, type Currency } from "../lib/fx";
import { shortAddr, usd } from "../lib/money";
import { isStoreOrder } from "../lib/store";
import {
  download,
  historyCsv,
  tillHistoryWithSource,
  tillInfo,
  type Dated,
  type TillEvent,
} from "../lib/tillinfo";
import type { Wallet } from "../lib/wallet";

/** Shop name, display currency and staff phones. */
export function ShopCard({ wallet, tillId }: { wallet: Wallet; tillId: string }) {
  const { data: info, error, refresh } = usePoll(() => tillInfo(tillId, true), 60000, [tillId]);
  const [name, setName] = useState("");
  const [cur, setCur] = useState<Currency | null>(savedCurrency(tillId));
  const [pairing, setPairing] = useState(false);
  const save = useAction();
  const [editing, edit] = useState(false);
  if (!info) return <LoadState label="shop" error={error} retry={refresh} />;

  const pairUrl = `${window.location.origin}/terminal/${tillId}${cur ? `?cur=${cur}` : ""}`;

  return (
    <>
      <h1>Shop settings</h1>
      <section className="settings">
        <h2>Till name</h2>
        {info.version >= 2 ? (
          <>
            <div className="spread">
              <span>{info.name || "Set a name for receipts and checkout"}</span>
              <button
                onClick={() => {
                  setName(info.name ?? "");
                  edit(true);
                }}
              >
                Edit name
              </button>
            </div>
            {editing && (
              <Dialog title="Till name" close={() => edit(false)} busy={save.busy}>
                <div className="stack">
                  <label htmlFor="shop">Shown on register payments and receipts. Edit your online shop name in Store.</label>
                  <input
                    id="shop"
                    placeholder="e.g. Mia’s Bakery"
                    maxLength={64}
                    value={name}
                    disabled={save.busy}
                    onChange={(e) => setName(e.target.value)}
                  />
                  {save.errorPopup}
                  <button
                    className="primary big"
                    disabled={save.busy || !name.trim() || name.trim() === info.name}
                    onClick={() =>
                      save.run(
                        async () => {
                          const r = await send(till(tillId, wallet).set_name({ name: name.trim() }), wallet);
                          await refresh();
                          edit(false);
                          return r.hash;
                        },
                        "till",
                      )
                    }
                  >
                    {save.busy ? "Saving…" : "Save name"}
                  </button>
                  {save.busy && <ActionStatus />}
                </div>
              </Dialog>
            )}
            <TxLink hash={save.hash} />
          </>
        ) : (
          <p>This older till does not support shop names, tips or refunds.</p>
        )}
      </section>
      <section className="settings">
        <h2>Display currency</h2>
        <label htmlFor="cur">Show prices in</label>
        <select
          id="cur"
          value={cur ?? ""}
          onChange={(e) => {
            const c = isCurrency(e.target.value) ? e.target.value : null;
            saveCurrency(tillId, c);
            setCur(c);
          }}
        >
          <option value="">USD only</option>
          {CURRENCIES.map((c) => (
            <option key={c.code} value={c.code}>
              {c.code} · {c.name}
            </option>
          ))}
        </select>

        <p>
          Customers pay in USDC. Estimates use{" "}
          <a target="_blank" rel="noreferrer" href="https://reflector.network">
            Reflector
          </a>{" "}
          rates. {cur && <Local units={100000000n} cur={cur} prefix="$10 ≈ " />}
        </p>
      </section>
      <section className="settings">
        <h2>Staff terminal</h2>
        <p>Staff can take payments without access to your wallet, refunds or advances.</p>
        <button onClick={() => setPairing(true)}>
          <Icon name="plus" />
          Add a staff phone
        </button>
        {pairing && (
          <Dialog title="Pair a staff phone" close={() => setPairing(false)}>
            <div className="stack center">
              <p>Scan with the staff phone to open this shop’s register. Payments go straight to your till.</p>
              <div className="qr">
                <QRCodeSVG value={pairUrl} size={238} marginSize={4} />
              </div>
              <CopyButton value={pairUrl} label="Copy pairing link" />
              <a className="pill primary" href={pairUrl} target="_blank" rel="noreferrer">
                Open terminal <Icon name="up" />
              </a>
            </div>
          </Dialog>
        )}
      </section>
    </>
  );
}
/** Recent activity from on-chain events, with refunds, receipts and CSV export. */
export function ActivityCard({
  wallet,
  tillId,
  onChange,
  compact = false,
}: {
  wallet: Wallet;
  tillId: string;
  compact?: boolean;
  onChange: () => void;
}) {
  const { data, error, refresh } = usePoll(
    async () => {
      const [info, h] = await Promise.all([tillInfo(tillId), tillHistoryWithSource(tillId)]);
      return { info, events: h.events, source: h.source };
    },
    15000,
    [tillId],
  );
  const cur = savedCurrency(tillId);
  const [show, setShow] = useState(8);
  // A store order links straight to its payment.
  const focus = useSearchParams()[0].get("order");
  if (!data) return <LoadState label="activity" error={error} retry={refresh} />;

  const refundedBy = new Map<string, bigint>();
  for (const e of data.events)
    if (e.kind === "refunded")
      refundedBy.set(e.order.toString(), (refundedBy.get(e.order.toString()) ?? 0n) + e.amount);
  const shown = [...data.events].reverse().filter((e) => e.kind !== "invested" && e.kind !== "divested");
  const isFocus = (e: TillEvent) => e.kind === "paid" && String(e.order) === focus;
  const limit = compact ? 4 : Math.max(show, shown.findIndex(isFocus) + 1);
  const tips = data.events.reduce((a, e) => a + (e.kind === "paid" ? e.tip : 0n), 0n);

  return (
    <section>
      <div className="spread">
        {compact ? <h2>Recent activity</h2> : <h1>Activity</h1>}
        {compact ? (
          <Link to="/merchant?view=activity">View all</Link>
        ) : (
          <button
            disabled={!data.events.length}
            onClick={() =>
              download(
                "tillfront-" + tillId.slice(0, 6) + "-" + new Date().toISOString().slice(0, 10) + ".csv",
                historyCsv(tillId, data.events),
              )
            }
          >
            <Icon name="down" />
            Export CSV
          </button>
        )}
      </div>
      {tips > 0n && <p>{usd(tips)} in tips</p>}
      {shown.length === 0 ? (
        <div className="empty">
          <Icon name="receipt" />
          <h2>No activity yet</h2>
          <p>Paid sales will appear here.</p>
          <Link to="/merchant/sale" className="pill">
            New sale
          </Link>
        </div>
      ) : (
        <ul className="activity">
          {shown.slice(0, limit).map((e, i) => (
            <Row
              key={e.tx + e.kind + ("order" in e ? e.order : i)}
              e={e}
              open={!compact && isFocus(e)}
              cur={cur}
              wallet={wallet}
              tillId={tillId}
              canRefund={data.info.version >= 2}
              refunded={"order" in e ? (refundedBy.get(String(e.order)) ?? 0n) : 0n}
              onChange={() => {
                void refresh();
                onChange();
              }}
            />
          ))}
        </ul>
      )}
      {!compact && shown.length > limit && <button onClick={() => setShow(limit + 20)}>Show more</button>}
      {error ? (
        <>
          <ErrorPopup reason="We couldn’t refresh your activity." />
          <small>Showing saved activity</small>
        </>
      ) : (
        !compact && (
          <small>
            {data.source === "indexer"
              ? "Showing saved payment history"
              : "Recent history only. Stellar keeps about 7 days of events."}
          </small>
        )
      )}
    </section>
  );
}
function Row({
  e,
  open,
  cur,
  tillId,
  wallet,
  canRefund,
  refunded,
  onChange,
}: {
  e: Dated<TillEvent>;
  open: boolean;
  cur: Currency | null;
  tillId: string;
  wallet: Wallet;
  canRefund: boolean;
  refunded: bigint;
  onChange: () => void;
}) {
  const [view, set] = useState<"details" | "refund" | null>(open ? "details" : null);
  const [returned, setReturned] = useState(false);
  const inbound = e.kind === "paid" || e.kind === "received";
  const total = e.kind === "paid" ? e.amount + e.tip : e.amount;
  const title = {
    paid: "Sale",
    received: "Direct transfer",
    withdrawn: "Withdrawal",
    refunded: "Refund",
    invested: "Invested",
    divested: "Divested",
  }[e.kind];
  const time = e.time.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
  const left = total - refunded;
  return (
    <li>
      <button className="plain event" onClick={() => set("details")}>
        <span className={"avatar " + (inbound ? "in" : "")}>
          <Icon name={inbound ? "down" : "up"} />
        </span>
        <span>
          {title}
          {"order" in e && " #" + String(e.order).slice(-6)}
          {refunded > 0n && e.kind === "paid" && " · " + (left > 0n ? "Partly refunded" : "Refunded")}
          <small>{time}</small>
        </span>
        <b>
          {inbound ? "+" : "−"}
          {exact(total)}
        </b>
        <Icon name="next" />
      </button>
      {view === "details" && (
        <Dialog title={title} close={() => set(null)}>
          <div className="center">
            <div className="number">{exact(total)}</div>
            <small>
              {time} <Local units={total} cur={cur} prefix="≈ " />
            </small>
          </div>
          {"order" in e && <Line label="Order">{String(e.order)}</Line>}
          {"payer" in e && <Line label="Customer">{shortAddr(e.payer)}</Line>}
          {"to" in e && <Line label="To">{shortAddr(e.to)}</Line>}
          {"tip" in e && <Line label="Tip">{exact(e.tip)}</Line>}
          {"repaid" in e && e.repaid > 0n && <Line label="Advance repayment">{exact(e.repaid)}</Line>}
          {e.kind === "paid" && refunded > 0n && <Line label="Refunded">{exact(refunded)}</Line>}
          <div className="stack center">
            <a href={EXPLORER_TX + e.tx} target="_blank" rel="noreferrer">
              View transaction ↗
            </a>
            {e.kind === "paid" && (
              <>
                <a
                  className="pill primary"
                  target="_blank"
                  rel="noreferrer"
                  href={"/receipt/" + tillId + "/" + e.order + (cur ? "?cur=" + cur : "")}
                >
                  View receipt
                </a>
                {canRefund && left > 0n && <button onClick={() => set("refund")}>Refund payment</button>}
              </>
            )}
          </div>
        </Dialog>
      )}
      {view === "refund" && e.kind === "paid" && (
        <MoneyDialog
          close={() => set(null)}
          title="Refund payment"
          action="Refund"
          max={left}
          domain="till"
          summary={() => (
            <p>
              Send money back to the customer. Refund part of the payment or use the full amount. Refunds can’t be
              undone.
              {isStoreOrder(e.order) &&
                " Stock doesn’t change by itself. After a full refund you can put the items back in stock."}
            </p>
          )}
          after={
            returned && (
              <Link className="pill" to={"/merchant?view=store&tab=Orders&order=" + e.order}>
                Put items back in stock
              </Link>
            )
          }
          submit={async (amount) => {
            const r = await send(till(tillId, wallet).refund({ order_id: e.order, amount }), wallet);
            setReturned(amount === left && isStoreOrder(e.order));
            onChange();
            return r;
          }}
        />
      )}
    </li>
  );
}
