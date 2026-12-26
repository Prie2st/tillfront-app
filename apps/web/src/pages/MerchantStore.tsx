import { useEffect, useState, type FormEvent } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CopyButton, Dialog, Icon, LoadState, Select } from "../components/Workspace";
import { ActionStatus, usePoll } from "../components/ui";
import { stage, tookCancel } from "../lib/approval";
import { usd } from "../lib/money";
import { Secret, useMask } from "../components/Secret";
import { exact } from "../components/Actions";
import { salesSummary } from "../lib/sales";
import type { Wallet } from "../lib/wallet";
import { tillInfo } from "../lib/tillinfo";
import {
  authorize,
  encodePhoto,
  endSession,
  money,
  orderNumber,
  photoUrl,
  request,
  sessionFor,
  shopUrl,
  status,
  StoreError,
  waitingCount,
  waitingOrders,
  type Order,
  type Product,
  type ReceiptState,
  type Shop,
} from "../lib/store";
import type { Contact } from "../lib/contact";
import { OrderLines, OrderNote, ProductPhoto } from "./Storefront";

type Dashboard = { shop: Shop | null; orders: Order[] };
type Save = (path: string, body: unknown) => Promise<void>;
const onFailure = (e: unknown) =>
  e instanceof StoreError ? e.message : "Please try again or reconnect your wallet.";

export function MerchantStore({ wallet, till }: { wallet: Wallet; till: string }) {
  const [session, signIn] = useState(() => sessionFor(wallet));
  const [error, warn] = useState("");
  const [busy, lock] = useState(false);
  async function login() {
    lock(true);
    warn("");
    try {
      signIn(await authorize(wallet, till));
    } catch (e) {
      if (!tookCancel()) warn(onFailure(e));
    } finally {
      stage.set(null);
      lock(false);
    }
  }
  if (!session)
    return (
      <div className="welcome center stack store-entry">
        <img src="/landing/lender-shop.webp" width="172" height="172" alt="" />
        <h1>Your online store</h1>
        <p>Share your products, take payments and manage pickup orders in one place.</p>
        <button className="primary big" data-guide="store" disabled={busy} onClick={login}>
          {busy ? "Verifying…" : "Manage store"}
          <Icon name="arrow" />
        </button>
        {busy ? (
          <ActionStatus sending="Checking your till…" />
        ) : (
          <small>Confirm you own this till with your wallet. This check won’t move any money.</small>
        )}
        {error && (
          <div role="alert" className="error">
            {error}
          </div>
        )}
      </div>
    );
  return (
    <Manage
      till={till}
      session={session}
      logout={() => {
        endSession(wallet);
        signIn(undefined);
      }}
    />
  );
}

function Manage({ till, session, logout }: { till: string; session: string; logout: () => void }) {
  const [params, setParams] = useSearchParams();
  const tab = params.get("tab");
  const active = tab === "Orders" || tab === "Analytics" ? tab : "Catalogue";
  const [edit, setEdit] = useState<"shop" | "new" | Product | null>(null);
  // Activity links back to an order after its refund.
  const linked = params.get("order") ?? "";
  const [selected, select] = useState(linked);
  const [term, search] = useState("");
  const [filter, filterBy] = useState("Open");
  const [name, suggest] = useState("");
  const auth = async <T,>(path: string, method = "GET", body?: unknown) => {
    try {
      return await request<T>("/manage" + path, method, body, session);
    } catch (e) {
      if (e instanceof StoreError && e.status === 401) logout();
      throw e;
    }
  };
  const { data, error, refresh } = usePoll(
    async () => {
      const result = await auth<Dashboard>("");
      waitingCount.set(waitingOrders(result.orders));
      if (!result.shop)
        void tillInfo(till)
          .then((info) => suggest(info.name ?? ""))
          .catch(() => {});
      return result;
    },
    12000,
    [session, till],
  );
  const save: Save = async (path, body) => {
    await auth(path, "PUT", body);
    await refresh();
    setEdit(null);
    select("");
  };
  if (!data) return <LoadState label="store" error={error} retry={refresh} />;
  const { shop, orders } = data;
  if (!shop)
    return (
      <div className="store-setup">
        <h1 data-guide="store">Create your storefront</h1>
        <p>Choose your shop link, then add products. Customers can only see your shop once you publish it.</p>
        <ShopForm save={save} initial={name} />
      </div>
    );
  const url = shopUrl(shop.slug);
  const waiting = waitingOrders(orders);
  const selectedOrder = orders.find((o) => o.id === selected);
  const products = shop.products.filter((p) =>
    (p.name + " " + p.category).toLowerCase().includes(term.toLowerCase()),
  );
  const visible = orders.filter(
    (o) =>
      filter === "All" ||
      (filter === "Open" ? ["Paid", "Ready for pickup", "Check stock"].includes(status(o)) : filter === status(o)),
  );
  return (
    <section className="store-manager">
      <div className="spread">
        <h1 data-guide="store">{active === "Catalogue" ? "Store" : active}</h1>
        <button onClick={() => setEdit("shop")}>
          <Icon name="edit" />
          Edit shop
        </button>
      </div>
      <div className="store-banner">
        <img src="/landing/lender-shop.webp" alt="" />
        <div className="store-identity">
          <small>{shop.published ? "Published" : "Draft"} · Pickup only</small>
          <h2>{shop.name}</h2>
          <small>{url}</small>
        </div>
        <div className="row">
          {shop.published ? (
            <>
              <Link className="pill primary" to={url} target="_blank" rel="noopener">
                Open shop <Icon name="up" />
              </Link>
              <CopyButton value={location.origin + url} label="Copy link" />
            </>
          ) : (
            <button className="primary" onClick={() => setEdit("shop")}>
              Publish shop
            </button>
          )}
        </div>
      </div>
      {shop.published && !shop.contact && (
        <p className="small add-contact">
          Customers have no way to reach you yet.{" "}
          <button className="link" onClick={() => setEdit("shop")}>
            Add a contact
          </button>
        </p>
      )}
      <div className="tabs store-tabs">
        {(
          [
            ["Catalogue", "catalogue"],
            ["Orders", "orders"],
            ["Analytics", "analytics"],
          ] as const
        ).map(([t, icon]) => (
          <button key={t} aria-pressed={active === t} onClick={() => setParams({ view: "store", tab: t })}>
            <Icon name={icon} />
            {t}
            {t === "Orders" && waiting > 0 && (
              <span className="badge" role="img" aria-label={waiting + " to prepare"}>
                {waiting}
              </span>
            )}
          </button>
        ))}
      </div>
      {error && (
        <button className="link" onClick={refresh}>
          Couldn’t update data. Retry
        </button>
      )}
      {active === "Orders" ? (
        <>
          <div className="shop-tools spread">
            <h2>Pickup orders</h2>
            <Select aria-label="Filter orders" value={filter} onChange={(e) => filterBy(e.target.value)}>
              {["Open", "All", "Awaiting payment", "Completed", "Refunded", "Expired", "Amount mismatch"].map(
                (f) => (
                  <option key={f}>{f}</option>
                ),
              )}
            </Select>
          </div>
          {!visible.length && (
            <p className="empty">
              {orders.length
                ? filter === "Open"
                  ? "Nothing to prepare right now. Choose All to see past orders."
                  : "No orders match this filter."
                : "When customers check out, their pickup orders will appear here."}
            </p>
          )}
          {visible.length > 0 && (
            <div className="order-columns" aria-hidden="true">
              <span>Order</span>
              <span>Checkout</span>
              <span>Status</span>
              <span>Amount</span>
            </div>
          )}
          {visible.map((o) => {
            const state = status(o);
            const amount = o.payment
              ? exact(BigInt(o.payment.amount) + BigInt(o.payment.tip) - BigInt(o.payment.refunded))
              : money(o.cents);
            return (
              <button className="store-row store-item order-row" key={o.id} onClick={() => select(o.id)}>
                <span className="order-ref">
                  <b>{orderNumber(o)}</b>
                  <small>
                    {new Date(o.created).toLocaleString([], {
                      month: "short",
                      day: "numeric",
                      hour: "numeric",
                      minute: "2-digit",
                    })}
                    {o.note && " · Note"}
                  </small>
                </span>
                <span className="order-channel">{o.channel === "qr" ? "QR code" : "Online"}</span>
                <span className="order-status" data-status={state}>
                  {state}
                </span>
                <span className="order-value">
                  <b><Secret>{amount}</Secret></b>
                  <small>
                    {!o.payment
                      ? "Order total"
                      : BigInt(o.payment.refunded) > 0n
                        ? "Net paid"
                        : BigInt(o.payment.tip) > 0n
                          ? "With tip"
                          : "Paid"}
                  </small>
                </span>
                <Icon name="next" />
              </button>
            );
          })}
        </>
      ) : active === "Analytics" ? (
        <Analytics orders={orders} />
      ) : (
        <>
          <div className="shop-tools spread">
            <div className="shop-search">
              <Icon name="search" />
              <input
                type="search"
                placeholder="Search products"
                aria-label="Search products"
                value={term}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <button className="primary" onClick={() => setEdit("new")}>
              <Icon name="plus" />
              Add product
            </button>
          </div>
          {!products.length && (
            <p>
              {term
                ? "No matching products."
                : shop.published
                  ? "Add a product to give customers something to order."
                  : "Start with a product, then publish your shop to take orders."}
            </p>
          )}
          {products.map((p) => (
            <button key={p.id} className="store-row store-item" onClick={() => setEdit(p)}>
              <ProductPhoto product={p} />
              <span>
                <b>{p.name}</b>
                <small>
                  {[
                    p.category,
                    !p.active
                      ? "Hidden"
                      : p.stock === 0
                        ? "Sold out"
                        : p.stock === null
                          ? "Available"
                          : p.stock + " in stock",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </small>
              </span>
              <b>{money(p.cents)}</b>
              <Icon name="next" />
            </button>
          ))}
        </>
      )}
      {edit === "shop" && (
        <Dialog title="Shop details" close={() => setEdit(null)}>
          <ShopForm shop={shop} save={save} />
        </Dialog>
      )}
      {edit && edit !== "shop" && (
        <Dialog title={edit === "new" ? "Add product" : "Edit product"} close={() => setEdit(null)}>
          <ProductForm product={edit === "new" ? undefined : edit} save={save} />
        </Dialog>
      )}
      {selectedOrder && (
        <Dialog title={"Order " + orderNumber(selectedOrder)} close={() => select("")}>
          <OrderDetail
            order={selectedOrder}
            tracked={selectedOrder.lines.some(
              (l) => (shop.products.find((p) => p.id === l.id)?.stock ?? null) !== null,
            )}
            linked={selectedOrder.id === linked}
            till={till}
            save={save}
            check={async () => {
              await auth("/order/" + selectedOrder.key + "/check", "PUT", {});
              await refresh();
            }}
          />
        </Dialog>
      )}
    </section>
  );
}

function Form({
  children,
  label,
  submit,
  disabled,
}: {
  children: React.ReactNode;
  label: string;
  submit: () => Promise<void>;
  disabled?: boolean;
}) {
  const [busy, lock] = useState(false);
  const [error, warn] = useState("");
  async function handle(e: FormEvent) {
    e.preventDefault();
    lock(true);
    warn("");
    try {
      await submit();
    } catch (err) {
      warn(onFailure(err));
    } finally {
      lock(false);
    }
  }
  return (
    <form className="stack store-form" onSubmit={handle}>
      {children}
      {error && (
        <div role="alert" className="error">
          {error}
        </div>
      )}
      <button type="submit" className="primary big" disabled={busy || disabled}>
        {busy ? "Saving…" : label}
      </button>
    </form>
  );
}

function ShopForm({ shop, initial, save }: { shop?: Shop; initial?: string; save: Save }) {
  const [name, setName] = useState<string | undefined>(shop?.name);
  const title = name ?? initial ?? "";
  const [slug, setSlug] = useState<string | undefined>(shop?.slug);
  const link =
    slug ??
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40);
  const [description, describe] = useState(shop?.description ?? "");
  const [pickup, instruct] = useState(shop?.pickup ?? "");
  const [kind, reachBy] = useState<Contact["kind"] | "">(shop?.contact?.kind ?? "");
  const [reach, reachAt] = useState(shop?.contact?.value ?? "");
  const [published, publish] = useState(shop?.published ?? false);
  return (
    <Form
      label={shop ? (published && !shop.published ? "Publish shop" : "Save changes") : "Create shop"}
      submit={() => 
        save("/shop", {
          name: title,
          slug: link,
          description,
          pickup,
          contact: kind ? { kind, value: reach } : null,
          published,
        })
      }
    >
      <label>
        Shop name
        <input required maxLength={60} value={title} onChange={(e) => setName(e.target.value)} />
      </label>
      <label>
        Permanent link
        <input
          required
          disabled={!!shop}
          maxLength={40}
          minLength={3}
          value={link}
          onChange={(e) => setSlug(e.target.value.toLowerCase())}
        />
        <small>
          {location.host}/s/{link || "your-shop"}
        </small>
        {!shop && <small>You can’t change this link later. Use 3–40 letters, numbers or hyphens.</small>}
      </label>
      <label>
        About the shop
        <textarea
          maxLength={240}
          rows={2}
          value={description}
          onChange={(e) => describe(e.target.value)}
          placeholder="What do you sell?"
        />
      </label>
      <label>
        Public pickup instructions
        <textarea
          rows={2}
          maxLength={180}
          value={pickup}
          onChange={(e) => instruct(e.target.value)}
          placeholder="Location and pickup hours"
        />
      </label>
      <label>
        How customers can reach you
        <Select
          value={kind}
          onChange={(e) => {
            const next = e.target.value as typeof kind;
            // A number works for both calls and WhatsApp. An address doesn't.
            if ((next === "email") !== (kind === "email")) reachAt("");
            reachBy(next);
          }}
        >
          <option value="">Don’t show a contact</option>
          <option value="whatsapp">WhatsApp</option>
          <option value="phone">Phone call</option>
          <option value="email">Email</option>
        </Select>
      </label>
      {kind && (
        <label>
          {kind === "email" ? "Email address" : "Phone number"}
          <input
            required
            type={kind === "email" ? "email" : "tel"}
            maxLength={254}
            value={reach}
            onChange={(e) => reachAt(e.target.value)}
            placeholder={kind === "email" ? "hello@example.com" : "+234 801 234 5678"}
          />
          <small>Anyone who visits your shop can see this. Use a business contact, not a private one.</small>
        </label>
      )}
      {shop && (
        <label className="store-toggle">
          <input type="checkbox" checked={published} onChange={(e) => publish(e.target.checked)} />
          Publish storefront
        </label>
      )}
    </Form>
  );
}

function ProductForm({ product: p, save }: { product?: Product; save: Save }) {
  const [name, title] = useState(p?.name ?? "");
  const [category, group] = useState(p?.category ?? "");
  const [description, describe] = useState(p?.description ?? "");
  const [price, priceAt] = useState(p ? (p.cents / 100).toFixed(2) : "");
  const [stock, quantity] = useState(String(p?.stock ?? ""));
  const [active, list] = useState(p?.active ?? true);
  const [image, photo] = useState<string | null | undefined>();
  const [upload, loading] = useState(false);
  const [error, warn] = useState("");
  const preview = image === undefined && p?.photo ? photoUrl(p.photo) : image;
  return (
    <Form
      label={p ? "Save product" : "Add product"}
      disabled={upload}
      submit={() =>
        save("/product", {
          id: p?.id,
          revision: p?.revision,
          name,
          category,
          description,
          active,
          image,
          cents: Math.round(Number(price) * 100),
          stock: stock === "" ? null : Number(stock),
        })
      }
    >
      <div className="row">
        {preview && <img className="image-preview" alt="Product preview" src={preview} />}
        <label className="upload-photo">
          <Icon name="upload" />
          {upload ? "Processing…" : preview ? "Replace photo" : "Add photo"}
          <input
            type="file"
            accept="image/jpeg,image/png,image/webp"
            disabled={upload}
            onChange={async (e) => {
              const file = e.currentTarget.files?.[0];
              if (!file) return;
              e.currentTarget.value = "";
              warn("");
              loading(true);
              try {
                photo(await encodePhoto(file));
              } catch (err) {
                warn((err as Error).message);
              } finally {
                loading(false);
              }
            }}
          />
        </label>
        {preview && (
          <button className="plain" type="button" onClick={() => photo(null)}>
            Remove
          </button>
        )}
      </div>
      {error && (
        <small className="error" role="alert">
          {error}
        </small>
      )}
      <label>
        Product name
        <input required maxLength={70} value={name} onChange={(e) => title(e.target.value)} />
      </label>
      <div className="row">
        <label>
          Price (test USDC)
          <input
            type="number"
            inputMode="decimal"
            min="0.01"
            max="1000000"
            step="0.01"
            required
            value={price}
            placeholder="0.00"
            onChange={(e) => priceAt(e.target.value)}
          />
        </label>
        <label>
          Stock
          <input
            type="number"
            inputMode="numeric"
            min="0"
            step="1"
            max="1000000"
            value={stock}
            placeholder="Unlimited"
            onChange={(e) => quantity(e.target.value)}
          />
        </label>
      </div>
      <label>
        Category
        <input maxLength={40} value={category} onChange={(e) => group(e.target.value)} />
      </label>
      <label>
        Description
        <textarea rows={2} maxLength={500} value={description} onChange={(e) => describe(e.target.value)} />
      </label>
      <label className="store-toggle">
        <input type="checkbox" checked={active} onChange={(e) => list(e.target.checked)} />
        Show in shop
      </label>
    </Form>
  );
}

function OrderDetail({
  order: o,
  tracked,
  linked,
  till,
  save,
  check: recheck,
}: {
  order: Order;
  /** Something in it has a stock count. */
  tracked: boolean;
  linked: boolean;
  till: string;
  save: Save;
  /** Looks for the payment or refund on Stellar. */
  check: () => Promise<void>;
}) {
  const state = status(o);
  const [issue, warn] = useState("");
  const [busy, lock] = useState(false);
  async function check() {
    lock(true);
    warn("");
    try {
      await recheck();
    } catch (e) {
      warn(onFailure(e));
    } finally {
      lock(false);
    }
  }
  // Arriving from a refund, the saved order may not include it yet.
  useEffect(() => {
    if (linked && status(o) !== "Refunded") void check();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className="stack">
      <b className="order-status" data-status={state}>
        {state}
      </b>
      <small>
        {o.channel === "qr" ? "QR code" : "Online checkout"} · {new Date(o.created).toLocaleString()}
      </small>
      <OrderNote order={o} />
      <OrderLines order={o} />
      {o.shortage && <small>Stock was short when payment arrived. Check availability before marking ready.</small>}
      {o.payment && (
        <Link
          to={"/receipt/" + till + "/" + o.id}
          state={
            {
              sale: { lines: o.lines, note: o.note },
              back: { to: "/merchant?view=store&tab=Orders&order=" + o.id, label: "Back to orders" },
            } satisfies ReceiptState
          }
          className="link"
        >
          View receipt <Icon name="up" />
        </Link>
      )}
      {o.payment && (
        <Link to={"/merchant?view=activity&order=" + o.id} className="link">
          {state === "Refunded" ? "View payment" : "Refund order"} <Icon name="arrow" />
        </Link>
      )}
      {issue && <small className="error">{issue}</small>}
      {state === "Refunded" && o.restocked && <small>These items are back in stock.</small>}
      {state === "Refunded" && !o.restocked && tracked && !o.shortage && (
        <Form label="Put items back in stock" submit={() => save("/order/" + o.key + "/restock", {})}>
          <small>Do this if you kept the items and can sell them again.</small>
        </Form>
      )}
      <button disabled={busy} onClick={check}>
        {busy ? "Checking…" : "Check payment"}
      </button>
      {["Paid", "Check stock", "Ready for pickup"].includes(state) && (
        <Form
          label={o.fulfillment === "ready" ? "Complete order" : "Mark ready for pickup"}
          submit={() => save("/order/" + o.key, { stage: o.fulfillment === "ready" ? "completed" : "ready" })}
        >
          {null}
        </Form>
      )}
    </div>
  );
}

function Analytics({ orders }: { orders: Order[] }) {
  const [days, setDays] = useState(7);
  const mask = useMask();
  const [selected, inspect] = useState<number | null>(null);
  const { dates, step, bars, top, net, refunds, qr, count, units } = salesSummary(orders, days);
  const max = bars.reduce((a, b) => (a > b ? a : b), 1n);
  const date = (d: Date) => d.toLocaleDateString([], { month: "short", day: "numeric" });
  const interval = (i: number) =>
    step === 1
      ? date(dates[i])
      : date(dates[i * step]) + " – " + date(dates[Math.min(days - 1, (i + 1) * step - 1)]);
  return (
    <div className="shop-analytics">
      <div className="shop-tools spread">
        <h2>Store sales</h2>
        <Select
          aria-label="Date range"
          value={days}
          onChange={(e) => {
            inspect(null);
            setDays(Number(e.target.value));
          }}
        >
          {[7, 30, 90].map((n) => (
            <option key={n} value={n}>
              Last {n} days
            </option>
          ))}
        </Select>
      </div>
      <div className="analytics-overview">
        <div className="chart-panel">
          <small>Net sales · Test USDC</small>
          <strong><Secret>{usd(net)}</Secret></strong>
          <div className="shop-bars">
            {bars.map((n, i) => (
              <button
                key={i}
                aria-pressed={selected === i}
                aria-label={interval(i) + " · " + mask(usd(n))}
                onClick={() => inspect(selected === i ? null : i)}
              >
                <span style={{ height: Number((n * 10000n) / max) / 100 + "%" }} />
              </button>
            ))}
          </div>
          <div className="spread" aria-live="polite">
            <small>{selected === null ? date(dates[0]) : interval(selected)}</small>
            <small>{selected === null ? "Today" : <Secret>{usd(bars[selected])}</Secret>}</small>
          </div>
        </div>
        <dl className="shop-stats">
          <div>
            <dt>Orders paid</dt>
            <dd>{count}</dd>
          </div>
          <div>
            <dt>Average per order</dt>
            <dd>{count ? <Secret>{usd(net / BigInt(count))}</Secret> : "—"}</dd>
          </div>
          <div>
            <dt>Items sold</dt>
            <dd>{units}</dd>
          </div>
          <div>
            <dt>Refunds</dt>
            <dd><Secret>{usd(refunds)}</Secret></dd>
          </div>
          <div>
            <dt>Online checkout</dt>
            <dd><Secret>{usd(net - qr)}</Secret></dd>
          </div>
          <div>
            <dt>QR checkout</dt>
            <dd><Secret>{usd(qr)}</Secret></dd>
          </div>
        </dl>
      </div>
      <h2>Top products</h2>
      {top.slice(0, 10).map((item) => (
        <div className="store-row" key={item.id}>
          <div>
            <b>{item.name}</b>
            <small>{item.quantity} sold</small>
          </div>
          <b><Secret>{money(item.cents)}</Secret></b>
        </div>
      ))}
      {!count && <p>No verified storefront payments yet for these dates.</p>}
      <small>
        Only catalogue orders count here. Net sales include tips and subtract refunds on the day of the sale.
        Fully refunded orders don’t count as orders or items sold. Product totals exclude tips and partial refunds.
      </small>
    </div>
  );
}
