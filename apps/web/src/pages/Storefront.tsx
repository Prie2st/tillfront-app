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
import { exact } from "../components/Actions";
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
  const [last, track] = useState(() => {
    try {
      const url = localStorage.getItem(storeKey(shop.till) + ".last");
      return url?.startsWith(orderUrl(shop.till, "")) ? url : "";
    } catch {
      return "";
    }
  });
  const hasPhotos = shop.products.some((p) => p.photo);
  const categories = [...new Set(shop.products.map((p) => p.category).filter(Boolean))];
  const selectedCategory = categories.includes(category) ? category : "";
  const items = shop.products.filter(
    (p) =>
      (!selectedCategory || selectedCategory === p.category) &&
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
    try {
      localStorage.setItem(storeKey(shop.till), JSON.stringify(next));
    } catch {
      /* Browsing can continue with the in-memory cart. */
    }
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
      track(url);
      try {
        localStorage.removeItem(storeKey(shop.till));
        localStorage.setItem(storeKey(shop.till) + ".last", url);
      } catch {
        /* A storage error must not interrupt an order already reserved. */
      }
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
      <section className="shop-hero">
        <div>
          <small>
            <span className="tf-dot" /> Pickup only · Test payments
          </small>
          <h1>{shop.name}</h1>
          {shop.description && <p>{shop.description}</p>}
          {shop.pickup && (
            <small className="pickup-info">
              <Icon name="shop" />
              {shop.pickup}
            </small>
          )}
        </div>
        <img src="/landing/lender-shop.webp" alt="" width="800" height="800" />
      </section>
      <div className="shop-tools spread">
        <h2>Catalogue</h2>
        <div className="shop-search">
          <Icon name="search" />
          <input
            type="search"
            aria-label="Search products"
            placeholder="Search products"
            value={term}
            onChange={(e) => search(e.target.value)}
          />
        </div>
      </div>
      {categories.length > 0 && (
        <div className="shop-filters">
          {["", ...categories].map((cat) => (
            <button key={cat} aria-pressed={cat === selectedCategory} onClick={() => filter(cat)}>
              {cat || "All"}
            </button>
          ))}
        </div>
      )}
      <div className={"shop-products" + (hasPhotos ? "" : " text-menu")}>
        {items.map((p) => (
          <article key={p.id}>
            <div className="product-view">
              {hasPhotos && (
                <button className="photo-button" onClick={() => show(p)} aria-label={"View " + p.name}>
                  <ProductPhoto product={p} />
                </button>
              )}
              <div className="product-action">
                {cart[p.id] ? (
                  picker(p)
                ) : p.stock === 0 ? (
                  <span>Sold out</span>
                ) : (
                  <button className="round" onClick={() => change(p, 1)} aria-label={"Add " + p.name}>
                    <Icon name="plus" />
                  </button>
                )}
              </div>
            </div>
            <div className="product-caption">
              <h3>
                <button className="plain" onClick={() => show(p)}>
                  {p.name}
                </button>
              </h3>
              {!hasPhotos && p.description && <small>{p.description}</small>}
              <span>{money(p.cents)}</span>
            </div>
          </article>
        ))}
      </div>
      {!items.length && (
        <p className="center">
          {shop.products.length ? (
            <>
              No matching products.{" "}
              <button
                className="link"
                onClick={() => {
                  search("");
                  filter("");
                }}
              >
                Clear filters
              </button>
            </>
          ) : (
            "No products available right now."
          )}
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
            {modal.photo && <ProductPhoto product={modal} />}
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
          <div className="stack shop-cart">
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
                <div className="spread cart-total">
                  <b>Total in test USDC</b>
                  <h2>{money(total)}</h2>
                </div>
                <div className="cart-pickup">
                  <b>Pickup at {shop.name}</b>
                  {shop.pickup && <small>{shop.pickup}</small>}
                  <small>We’ll hold your items for 15 minutes once you start checkout.</small>
                </div>
                {(issue || invalid) && (
                  <div className="error" role="alert">
                    {issue || "Reduce the quantity to match available stock."}
                  </div>
                )}
                <button className="primary big" disabled={busy || invalid} onClick={() => checkout(false)}>
                  {busy ? "Preparing…" : "Checkout"} <Icon name="arrow" />
                </button>
                <button disabled={busy || invalid} onClick={() => checkout(true)}>
                  Show QR code to pay on another device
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
      <div className="spread subtotal">
        <b>Subtotal</b>
        <b>{money(order.cents)}</b>
      </div>
      {order.payment && (
        <>
          {BigInt(order.payment.tip) > 0n && (
            <div className="spread">
              <span>Tip</span>
              <b>{exact(BigInt(order.payment.tip))}</b>
            </div>
          )}
          {BigInt(order.payment.refunded) > 0n && (
            <div className="spread">
              <span>Refunded</span>
              <b>{exact(BigInt(order.payment.refunded))}</b>
            </div>
          )}
          <div className="spread">
            <b>Net paid</b>
            <b>
              {exact(BigInt(order.payment.amount) + BigInt(order.payment.tip) - BigInt(order.payment.refunded))}
            </b>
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
  const state = status(order);
  const instructions: Record<string, string> = {
    "Amount mismatch": "The payment doesn’t match your order. Contact the shop before pickup.",
    "Check stock": "The shop needs to confirm stock. Check with them before pickup.",
    Paid: "Your payment arrived. Check back here to see when your order is ready.",
    "Ready for pickup": "Show your order number at the shop to collect your items.",
    Completed: "Your order has been collected.",
    Refunded: "The shop returned your payment to your wallet.",
    Expired: "The 15-minute hold ended. Return to the shop to start a new order.",
  };
  return (
    <div className={"store-checkout" + (closed ? " finished" : "")}>
      <Link to={shopUrl(slug)} className="shop-back">
        <Icon name="back" />
        {name}
      </Link>
      <h1>{closed ? "Order " + orderNumber(order) : "Checkout"}</h1>
      <div className="checkout-layout">
        <section className="checkout-summary">
          <div className="spread">
            <h2>{closed ? "Order summary" : "Order " + orderNumber(order)}</h2>
            <span className="order-status" role="status" data-status={state}>
              {state}
            </span>
          </div>
          <OrderLines order={order} />
          <div className="pickup-details">
            <Icon name="shop" />
            <div>
              <b>Pickup at {name}</b>
              {pickup && <small>{pickup}</small>}
              {!closed && (
                <small>
                  Items held until{" "}
                  {new Date(order.expires).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.
                </small>
              )}
            </div>
          </div>
          {error && <button onClick={refresh}>Retry order check</button>}
        </section>
        {closed ? (
          <div className="stack">
            <p role="status">{instructions[state]}</p>
            {order.payment ? (
              <>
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
          <Pay checkout={{ id: order.id, cents: order.cents, name, expires: order.expires, refresh }} />
        )}
      </div>
    </div>
  );
}
