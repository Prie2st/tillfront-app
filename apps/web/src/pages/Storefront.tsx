import { useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { CopyButton, Dialog, Icon, LoadState } from "../components/Workspace";
import { usePoll } from "../components/ui";
import {
  money,
  orderNumber,
  orderUrl,
  photoUrl,
  request,
  shopUrl,
  status,
  storeKey,
  type Order,
  type Product,
  type Shop,
} from "../lib/store";
import { usd } from "../lib/money";
import { Pay } from "./Pay";

export function ProductPhoto({ product: p }: { product: Product }) {
  return (
    <span className="product-photo">
      {p.photo ? <img alt="" loading="lazy" src={photoUrl(p.photo)} /> : <Icon name="bag" />}
    </span>
  );
}

export function Storefront() {
  const { slug = "" } = useParams();
  const shop = usePoll(() => request<Shop>("/shops/" + encodeURIComponent(slug)), 30000, [slug]);
  if (!shop.data || shop.data.slug !== slug || shop.error)
    return (
      <div className="public-shop">
        <LoadState label="storefront" error={shop.error} retry={shop.refresh} />
      </div>
    );
  return <Browse key={shop.data.till} shop={shop.data} refresh={shop.refresh} />;
}

type Cart = Record<string, number>;
function saved(till: string): Cart {
  try {
    return JSON.parse(localStorage.getItem(storeKey(till)) || "{}") ?? {};
  } catch {
    return {};
  }
}
function Quantity({
  value,
  change,
  max,
  name,
}: {
  value: number;
  change: (n: number) => void;
  max: number;
  name: string;
}) {
  return (
    <div className="quantity">
      <button aria-label={value === 1 ? "Remove " + name : "Decrease " + name} onClick={() => change(value - 1)}>
        <Icon name="minus" />
      </button>
      <b>{value}</b>
      <button aria-label={"Increase " + name} disabled={value >= max} onClick={() => change(value + 1)}>
        <Icon name="plus" />
      </button>
    </div>
  );
}
function Browse({ shop, refresh }: { shop: Shop; refresh: () => void }) {
  const nav = useNavigate();
  const [term, search] = useState("");
  const [category, filter] = useState("");
  const [cart, setCart] = useState<Cart>(() => saved(shop.till));
  const [modal, show] = useState<Product | "cart" | null>(null);
  const [issue, warn] = useState("");
  const [busy, lock] = useState(false);
  const [qr, setQr] = useState("");
  const categories = [...new Set(shop.products.map((p) => p.category).filter(Boolean))];
  const items = shop.products.filter(
    (p) =>
      (!category || category === p.category) &&
      [p.name, p.category, p.description].join(" ").toLowerCase().includes(term.trim().toLowerCase()),
  );
  const lines = shop.products.filter((p) => cart[p.id] > 0);
  const total = lines.reduce((v, p) => v + p.cents * cart[p.id], 0);
  const count = lines.reduce((v, p) => v + cart[p.id], 0);
  const unavailable = Object.keys(cart).some((id) => cart[id] > 0 && !lines.some((p) => p.id === id));
  const invalid = lines.some((p) => cart[p.id] > (p.stock ?? 99));
  function change(p: Product, value: number) {
    const next = { ...cart, [p.id]: value };
    if (!value) delete next[p.id];
    setCart(next);
    localStorage.setItem(storeKey(shop.till), JSON.stringify(next));
    warn("");
  }
  const picker = (p: Product) => (
    <Quantity value={cart[p.id]} max={Math.min(p.stock ?? 99, 99)} change={(n) => change(p, n)} name={p.name} />
  );
  async function checkout(asQr: boolean) {
    lock(true);
    warn("");
    try {
      const { key } = await request<{ key: string }>("/checkout/" + shop.till, "POST", {
        channel: asQr ? "qr" : "online",
        items: lines.map((p) => ({ id: p.id, cents: p.cents, quantity: cart[p.id] })),
      });
      const url = orderUrl(shop.till, key);
      localStorage.removeItem(storeKey(shop.till));
      localStorage.setItem(storeKey(shop.till) + ".last", url);
      setCart({});
      show(null);
      if (asQr) setQr(url);
      else nav(url);
    } catch (e) {
      warn((e as Error).message);
      refresh();
    } finally {
      lock(false);
    }
  }
  const last = localStorage.getItem(storeKey(shop.till) + ".last");
  return (
    <div className="public-shop">
      <header className="spread">
        <Link to="/" className="tf-brand">
          <img src="/mark.svg" alt="" />
          Tillfront
        </Link>
        <div className="row">
          {last && (
            <Link className="link" to={last}>
              Last order
            </Link>
          )}
          <button className="primary" onClick={() => show("cart")}>
            <Icon name="bag" />
            Cart · {count}
          </button>
        </div>
      </header>
      <div className="shop-hero">
        <div>
          <small>
            <span className="tf-dot" /> Stellar testnet · Pickup
          </small>
          <h1>{shop.name}</h1>
          {shop.description && <p>{shop.description}</p>}
          {shop.pickup && <small>{shop.pickup}</small>}
        </div>
        <img src="/landing/lender-shop.webp" alt="" width="800" height="800" />
      </div>
      <div className="shop-tools spread">
        <h2>Catalogue</h2>
        <input
          type="search"
          aria-label="Search products"
          placeholder="Search products"
          value={term}
          onChange={(e) => search(e.target.value)}
        />
      </div>
      {categories.length > 0 && (
        <div className="shop-filters">
          {["", ...categories].map((cat) => (
            <button key={cat} aria-pressed={cat === category} onClick={() => filter(cat)}>
              {cat || "All"}
            </button>
          ))}
        </div>
      )}
      <div className="shop-products">
        {items.map((p) => (
          <article key={p.id}>
            <button className="photo-button" onClick={() => show(p)} aria-label={"View " + p.name}>
              <ProductPhoto product={p} />
            </button>
            <div className="spread">
              <div>
                <h3>{p.name}</h3>
                <small>
                  {money(p.cents)}
                  {p.stock === 0 ? " · Sold out" : ""}
                </small>
              </div>
              {cart[p.id] ? (
                picker(p)
              ) : (
                <button
                  className="round"
                  disabled={p.stock === 0}
                  onClick={() => change(p, 1)}
                  aria-label={"Add " + p.name}
                >
                  <Icon name="plus" />
                </button>
              )}
            </div>
          </article>
        ))}
      </div>
      {!items.length && (
        <p className="center">
          {shop.products.length ? "No matching products." : "No products available right now."}
        </p>
      )}
      {count > 0 && (
        <button className="primary cart-float" onClick={() => show("cart")}>
          View cart · {count}
          <span>{money(total)}</span>
          <Icon name="arrow" />
        </button>
      )}
      {modal && modal !== "cart" && (
        <Dialog title={modal.name} close={() => show(null)}>
          <div className="stack product-detail">
            <ProductPhoto product={modal} />
            {modal.description && <p>{modal.description}</p>}
            <div className="spread">
              <b>{money(modal.cents)}</b>
              <small>{modal.stock === null ? "Test USDC" : modal.stock + " in stock"}</small>
            </div>
            <button
              className="primary"
              disabled={(cart[modal.id] || 0) >= Math.min(99, modal.stock ?? 99)}
              onClick={() => {
                change(modal, (cart[modal.id] || 0) + 1);
                show("cart");
              }}
            >
              Add to cart
            </button>
          </div>
        </Dialog>
      )}
      {modal === "cart" && (
        <Dialog title="Your cart" close={() => show(null)} busy={busy}>
          <div className="stack">
            {unavailable && <small>Items no longer listed have been left out.</small>}
            {lines.map((p) => (
              <div key={p.id} className="store-row">
                <ProductPhoto product={p} />
                <div>
                  <b>{p.name}</b>
                  <small>{money(p.cents * cart[p.id])}</small>
                </div>
                {picker(p)}
              </div>
            ))}
            {!count ? (
              <>
                <p>Your cart is empty.</p>
                <button onClick={() => show(null)}>Browse products</button>
              </>
            ) : (
              <>
                <div className="spread">
                  <b>Total · Test USDC</b>
                  <h2>{money(total)}</h2>
                </div>
                <small>
                  Pickup at {shop.name}. {shop.pickup}
                </small>
                <small>Items are held for 15 minutes at checkout.</small>
                {(issue || invalid) && (
                  <div className="error" role="alert">
                    {issue || "Reduce the quantity to match available stock."}
                  </div>
                )}
                <button className="primary big" disabled={busy || invalid} onClick={() => checkout(false)}>
                  {busy ? "Preparing…" : "Checkout"} <Icon name="arrow" />
                </button>
                <button disabled={busy || invalid} onClick={() => checkout(true)}>
                  Show payment QR
                </button>
              </>
            )}
          </div>
        </Dialog>
      )}
      {qr && (
        <Dialog
          title="Scan to check out"
          close={() => {
            setQr("");
            refresh();
          }}
        >
          <QrOrder url={qr} till={shop.till} />
        </Dialog>
      )}
    </div>
  );
}

type Purchase = { order: Order; slug: string; name: string; pickup: string };
function usePurchase(till: string, key: string) {
  return usePoll(
    () => request<Purchase>("/order/" + encodeURIComponent(till) + "/" + encodeURIComponent(key)),
    8000,
    [till, key],
  );
}

function QrOrder({ url, till }: { url: string; till: string }) {
  const { data, error } = usePurchase(till, url.split("/").pop()!);
  return (
    <div className="center stack">
      {data && <h2>{money(data.order.cents)}</h2>}
      {data && !data.order.payment && data.order.expires > Date.now() && (
        <div className="qr">
          <QRCodeSVG value={location.origin + url} size={220} title="Checkout link" />
        </div>
      )}
      <p role="status">{error || (data ? status(data.order) : "Checking payment…")}</p>
      {data && !data.order.payment && data.order.expires > Date.now() && (
        <CopyButton label="Copy checkout link" value={location.origin + url} />
      )}
    </div>
  );
}

export function OrderLines({ order }: { order: Order }) {
  return (
    <div className="order-lines">
      {order.lines.map((l) => (
        <div className="spread" key={l.id}>
          <span>
            {l.quantity} × {l.name}
          </span>
          <b>{money(l.cents * l.quantity)}</b>
        </div>
      ))}
      <div className="spread">
        <b>Subtotal</b>
        <b>{money(order.cents)}</b>
      </div>
      {order.payment && (
        <>
          {BigInt(order.payment.tip) > 0n && (
            <div className="spread">
              <span>Tip</span>
              <b>{usd(order.payment.tip)}</b>
            </div>
          )}
          {BigInt(order.payment.refunded) > 0n && (
            <div className="spread">
              <span>Refunded</span>
              <b>{usd(order.payment.refunded)}</b>
            </div>
          )}
          <div className="spread">
            <b>Net paid</b>
            <b>{usd(BigInt(order.payment.amount) + BigInt(order.payment.tip) - BigInt(order.payment.refunded))}</b>
          </div>
        </>
      )}
    </div>
  );
}

export function StoreCheckout() {
  const { till = "", key = "" } = useParams();
  const { data, error, refresh } = usePurchase(till, key);
  const expires = data?.order.expires;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => tick(Date.now()), Math.max(0, expires - Date.now() + 50));
    return () => clearTimeout(timer);
  }, [expires]);
  if (!data) return <LoadState label="order" error={error} retry={refresh} />;
  const { order, name, pickup, slug } = data;
  const closed = !!order.payment || order.expires <= Math.max(Date.now(), now);
  return (
    <div className="store-checkout">
      <Link to={shopUrl(slug)} className="link">
        ← {name}
      </Link>
      <div className="spread">
        <h2>Order {orderNumber(order)}</h2>
        <span className="order-status" role="status">
          {status(order)}
        </span>
      </div>
      <OrderLines order={order} />
      <p>
        Pickup at {name}. {pickup}
      </p>
      {error && <button onClick={refresh}>Retry order check</button>}
      {closed ? (
        <div className="stack">
          {order.payment ? (
            <>
              <p>
                {status(order) === "Amount mismatch"
                  ? "Ask the shop to review the payment before pickup."
                  : "Save this link to check your order status."}
              </p>
              <Link className="primary pill" to={"/receipt/" + till + "/" + order.id}>
                View receipt <Icon name="receipt" />
              </Link>
              <CopyButton label="Copy tracking link" value={location.href} />
            </>
          ) : (
            <Link className="primary pill" to={shopUrl(slug)}>
              Return to shop
            </Link>
          )}
        </div>
      ) : (
        <>
          <small>
            Items held until{" "}
            {new Date(order.expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
          </small>
          <Pay checkout={{ id: order.id, cents: order.cents, name, expires: order.expires, refresh }} />
        </>
      )}
    </div>
  );
}
