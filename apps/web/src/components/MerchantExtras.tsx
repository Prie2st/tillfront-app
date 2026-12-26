import { ErrorPopup } from "./ErrorPopup";
import { CopyButton, Dialog, Icon, LoadState, Select } from "./Workspace";
import { Line, MoneyDialog, exact } from "./Actions";
import { Link, useSearchParams } from "react-router-dom";
import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { ActionStatus, TxLink, useAction, usePoll } from "./ui";
import { Local } from "./Local";
import { Secret, useHidden } from "./Secret";
import { stage, tookCancel } from "../lib/approval";
import { send, till } from "../lib/contracts";
import { EXPLORER_TX } from "../lib/config";
import { CURRENCIES, isCurrency, saveCurrency, savedCurrency, type Currency } from "../lib/fx";
import { shortAddr, usd } from "../lib/money";
import {
  addsUp,
  authorize,
  endSession,
  isStoreOrder,
  money,
  request,
  saleOf,
  sessionFor,
  StoreError,
  type ReceiptState,
  type Sale,
} from "../lib/store";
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
            <p>{info.name || "Set a name for receipts and checkout"}</p>
            <button
              onClick={() => {
                setName(info.name ?? "");
                edit(true);
              }}
            >
              <Icon name="edit" /> Edit name
            </button>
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
        <h2 id="currency-title">Display currency</h2>
        <Select
          aria-labelledby="currency-title"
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
        </Select>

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
          <Icon name="phone" />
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
      <Listing wallet={wallet} tillId={tillId} />
    </>
  );
}

/** What a sale contained. The payment is public, but its items aren't, so the owner signs in to see them. */
function SoldItems({ id, amount, wallet, tillId, sale, found }: {
  id: bigint;
  amount: bigint;
  wallet: Wallet;
  tillId: string;
  sale?: Sale;
  found: (sale: Sale) => void;
}) {
  const [session, signIn] = useState(() => sessionFor(wallet));
  const [busy, lock] = useState(false);
  const [issue, warn] = useState("");
  const store = isStoreOrder(id);
  async function load(key?: string) {
    lock(true);
    warn("");
    try {
      const open = key ?? (await authorize(wallet, tillId));
      signIn(open);
      found(await saleOf(String(id), open));
    } catch (e) {
      if (e instanceof StoreError && e.status === 401) {
        endSession(wallet);
        signIn(undefined);
      }
      if (!tookCancel()) warn(e instanceof StoreError ? e.message : "We couldn’t load the items. Try again.");
    } finally {
      stage.set(null);
      lock(false);
    }
  }
  useEffect(() => {
    if (store && session && !sale) void load(session);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  if (!store) return <Line label="Items sold">Keypad sale</Line>;
  if (sale)
    return (
      <div className="order-lines sold-items">
        <div>
          <b>Items sold</b>
        </div>
        {sale.lines.map((l) => (
          <div className="spread" key={l.id}>
            <span>
              {l.quantity} × {l.name}
            </span>
            <b>
              <Secret>{money(l.cents * l.quantity)}</Secret>
            </b>
          </div>
        ))}
        {sale.note && <small>Note: {sale.note}</small>}
        {!addsUp(sale, amount) && <small>The customer paid a different amount from this order.</small>}
      </div>
    );
  return (
    <div className="stack center sold-items">
      {busy ? (
        session ? <small role="status">Loading items…</small> : <ActionStatus sending="Checking your till…" />
      ) : (
        <>
          <button onClick={() => load(session)}>Show items sold</button>
          <small>{issue || "Confirm it’s you to see them. No money moves."}</small>
        </>
      )}
    </div>
  );
}

/** Whether lenders can look this shop up. Needs the same owner check as the store. */
function Listing({ wallet, tillId }: { wallet: Wallet; tillId: string }) {
  const [session, signIn] = useState(() => sessionFor(wallet));
  const [listed, set] = useState<boolean | null>(null);
  const [busy, lock] = useState(false);
  const [issue, warn] = useState("");
  async function attempt(work: () => Promise<void>) {
    lock(true);
    warn("");
    try {
      await work();
    } catch (e) {
      if (e instanceof StoreError && e.status === 401) {
        endSession(wallet);
        signIn(undefined);
        set(null);
      }
      if (!tookCancel()) warn(e instanceof StoreError ? e.message : "We couldn’t check your listing. Try again.");
    } finally {
      stage.set(null);
      lock(false);
    }
  }
  const load = async (key: string) =>
    set((await request<{ listed: boolean }>("/manage/listing", "GET", undefined, key)).listed);
  const open = () =>
    attempt(async () => {
      const key = session ?? (await authorize(wallet, tillId));
      signIn(key);
      await load(key);
    });
  const change = () =>
    attempt(async () =>
      set((await request<{ listed: boolean }>("/manage/listing", "PUT", { listed: !listed }, session)).listed),
    );
  useEffect(() => {
    if (session) void attempt(() => load(session));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <section className="settings">
      <h2>Public business listing</h2>
      <p>
        Show your business and sales figures in Mallow’s lender directory. Transactions remain publicly accessible on
        Stellar, and lenders always see advances and repayments.
      </p>
      {listed === null ? (
        <button disabled={busy} onClick={open}>
          {busy ? "Checking…" : "Manage listing"}
        </button>
      ) : (
        <button disabled={busy} onClick={change}>
          <Icon name={listed ? "hidden" : "visible"} />
          {listed ? "Hide my business" : "List my business"}
        </button>
      )}
      <p role="status">
        {issue ||
          (listed === null
            ? "Confirm it’s you to change this. No money moves."
            : listed
              ? "Your business is listed."
              : "Your business is hidden from the directory.")}
      </p>
      {busy && !session && <ActionStatus sending="Checking your till…" />}
    </section>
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
        {compact ? <h2>Recent activity</h2> : <h1 data-guide="activity">Activity</h1>}
        {compact ? (
          <Link to="/merchant?view=activity">View all</Link>
        ) : (
          <button
            disabled={!data.events.length}
            onClick={() =>
              download(
                "mallow-" + tillId.slice(0, 6) + "-" + new Date().toISOString().slice(0, 10) + ".csv",
                historyCsv(tillId, data.events),
              )
            }
          >
            <Icon name="download" />
            Export CSV
          </button>
        )}
      </div>
      {tips > 0n && <p><Secret>{usd(tips)}</Secret> in tips</p>}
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
  const [sale, setSale] = useState<Sale>();
  const hidden = useHidden();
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
          <Secret>
            {inbound ? "+" : "−"}
            {exact(total)}
          </Secret>
        </b>
        <Icon name="next" />
      </button>
      {view === "details" && (
        <Dialog title={title} close={() => set(null)}>
          <div className="center">
            <div className="number"><Secret>{exact(total)}</Secret></div>
            <small>
              {time} {!hidden && <Local units={total} cur={cur} prefix="≈ " />}
            </small>
          </div>
          {e.kind === "paid" && (
            <SoldItems id={e.order} amount={e.amount} wallet={wallet} tillId={tillId} sale={sale} found={setSale} />
          )}
          {"order" in e && <Line label="Order">{String(e.order)}</Line>}
          {"payer" in e && <Line label="Customer">{shortAddr(e.payer)}</Line>}
          {"to" in e && <Line label="To">{shortAddr(e.to)}</Line>}
          {"tip" in e && <Line label="Tip"><Secret>{exact(e.tip)}</Secret></Line>}
          {"repaid" in e && e.repaid > 0n && <Line label="Advance repayment"><Secret>{exact(e.repaid)}</Secret></Line>}
          {e.kind === "paid" && refunded > 0n && <Line label="Refunded"><Secret>{exact(refunded)}</Secret></Line>}
          <div className="stack center">
            <a href={EXPLORER_TX + e.tx} target="_blank" rel="noreferrer">
              View transaction <Icon name="up" />
            </a>
            {e.kind === "paid" && (
              <>
                <Link
                  className="pill primary"
                  to={"/receipt/" + tillId + "/" + e.order + (cur ? "?cur=" + cur : "")}
                  state={
                    {
                      sale,
                      back: {
                        to: "/merchant?view=activity" + (isStoreOrder(e.order) ? "&order=" + e.order : ""),
                        label: "Back to activity",
                      },
                    } satisfies ReceiptState
                  }
                >
                  View receipt
                </Link>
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
