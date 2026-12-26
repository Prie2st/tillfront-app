import { Logo } from "../components/Logo";
import { useTitle } from "../lib/title";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { QRCodeSVG } from "qrcode.react";
import { CopyButton, Dialog, Icon, LoadState } from "../components/Workspace";
import { usePoll } from "../components/ui";
import {
  find,
  money,
  orderNumber,
  orderUrl,
  photoUrl,
  request,
  restoreCart,
  saveCart,
  savedCart,
  savedNote,
  saveNote,
  shopUrl,
  status,
  storeKey,
  type Cart,
  type Order,
  type Product,
  type Shop,
} from "../lib/store";
import { exact } from "../components/Actions";
import { Secret } from "../components/Secret";
import { contactLink, type Contact } from "../lib/contact";
import { Pay } from "./Pay";

export function ProductPhoto({ product: p }: { product: Product }) {
  return (
    <span className="product-photo">
      {p.photo ? <img alt="" loading="lazy" src={photoUrl(p.photo)} /> : <Icon name="bag" />}
    </span>
  );
}

/** Shows the number or address too, for devices with no app to open it. */
export function ContactShop({ contact, order }: { contact?: Contact | null; order?: Order }) {
  if (!contact) return null;
  const web = contact.kind === "whatsapp";
  return (
    <a
      className="pill contact-shop"
      href={contactLink(contact, order && orderNumber(order))}
      {...(web && { target: "_blank", rel: "noopener noreferrer" })}
    >
      <Icon name={contact.kind === "phone" ? "phone" : "message"} />
      <span>{web ? "Message the shop on WhatsApp" : (contact.kind === "phone" ? "Call " : "Email ") + contact.value}</span>
    </a>
  );
}

export function OrderNote({ order }: { order: Order }) {
  if (!order.note) return null;
  return (
    <div className="order-note">
      <b>Note for the shop</b>
      <p>{order.note}</p>
    </div>
  );
}

export function Storefront() {
  const { slug = "" } = useParams();
  const { data, error, refresh } = usePoll(
    async () => ({ slug, ...(await find<Shop>("/shops/" + encodeURIComponent(slug))) }),
    30000,
    [slug],
  );
  useTitle(data?.slug === slug ? data.found?.name : null);
  if (!data || data.slug !== slug)
    return (
      <div className="public-shop">
        <LoadState label="storefront" error={error} retry={refresh} />
      </div>
    );
  if (!data.found)
    return (
      <div className="welcome center stack">
        <img src="/landing/lender-shop.webp" width="150" height="150" alt="" />
        <h1>This shop isn’t open</h1>
        <p>The link may be wrong, or the shop may be closed for now. Check with the shop, then try again.</p>
        <button onClick={refresh}>Check again</button>
      </div>
    );
  // A missed refresh keeps the last catalogue, so an open cart or QR code stays put.
  return <Browse key={data.found.till} shop={data.found} stale={!!error} refresh={refresh} />;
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
function Browse({ shop, stale, refresh }: { shop: Shop; stale: boolean; refresh: () => void }) {
  const nav = useNavigate();
  const [term, search] = useState("");
  const [category, filter] = useState("");
  const [cart, setCart] = useState<Cart>(() => savedCart(shop.till));
  const [note, setNote] = useState(() => savedNote(shop.till));
  // One id per checkout attempt, so retrying can't reserve the same cart twice.
  const attempt = useRef<string>(undefined);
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
    saveCart(shop.till, next);
    attempt.current = undefined;
    warn("");
  }
  const picker = (p: Product) => (
    <Quantity value={cart[p.id]} max={Math.min(p.stock ?? 99, 99)} change={(n) => change(p, n)} name={p.name} />
  );
  async function checkout(asQr: boolean) {
    lock(true);
    warn("");
    // Plain-HTTP dev hosts have no randomUUID. The server then picks the id.
    attempt.current ??= crypto.randomUUID?.();
    try {
      const { key } = await request<{ key: string }>("/checkout/" + shop.till, "POST", {
        key: attempt.current,
        channel: asQr ? "qr" : "online",
        note,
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
      attempt.current = undefined;
      setCart({});
      setNote("");
      saveNote(shop.till, "");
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
        <div className="shop-name">
          <span className="avatar">
            <Icon name="shop" />
          </span>
          <b>{shop.name}</b>
        </div>
        <div className="row">
          {last && (
            <Link className="link" to={last}>
              Last order
            </Link>
          )}
          <button onClick={() => show("cart")}>
            <Icon name="bag" />
            Cart{count > 0 && " · " + count}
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
              <Icon name="pickup" />
              {shop.pickup}
            </small>
          )}
          <ContactShop contact={shop.contact} />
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
      {stale && (
        <button className="link" onClick={refresh}>
          Couldn’t update the catalogue. Retry
        </button>
      )}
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
      <footer className="shop-footer">
        <Link to="/">
          Powered by <Logo />
        </Link>
      </footer>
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
                <div className="store-form">
                  <label>
                    Note for the shop (optional)
                    <textarea
                      rows={2}
                      maxLength={200}
                      value={note}
                      disabled={busy}
                      placeholder="For example, no sugar"
                      onChange={(e) => {
                        setNote(e.target.value);
                        saveNote(shop.till, e.target.value);
                        attempt.current = undefined;
                      }}
                    />
                  </label>
                  <small>The shop and anyone with your order link can read this. Leave out private details.</small>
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
        <QrOrder
          url={qr}
          till={shop.till}
          close={(expired) => {
            if (expired) {
              setCart(restoreCart(shop.till, expired));
              setNote(savedNote(shop.till));
            }
            setQr("");
            refresh();
          }}
        />
      )}
    </div>
  );
}

type Purchase = {
  order: Order;
  ends: number | null;
  slug: string;
  name: string;
  pickup: string;
  contact: Contact | null;
};
function usePurchase(till: string, key: string) {
  return usePoll(
    () => find<Purchase>("/order/" + encodeURIComponent(till) + "/" + encodeURIComponent(key)),
    8000,
    [till, key],
  );
}

function QrOrder({ url, till, close }: { url: string; till: string; close: (expired?: Order) => void }) {
  const { data, error } = usePurchase(till, url.split("/").pop()!);
  const order = data?.found?.order;
  const state = order && status(order);
  if (order?.payment && state !== "Amount mismatch" && state !== "Refunded")
    return (
      <Dialog title={"Order " + orderNumber(order)} close={() => close()}>
        <div className="center stack" role="status">
          <span className="success">
            <Icon name="check" />
          </span>
          <h2>Payment received</h2>
          <div className="number">{exact(BigInt(order.payment.amount) + BigInt(order.payment.tip))}</div>
          {BigInt(order.payment.tip) > 0n && <small>Includes a {exact(BigInt(order.payment.tip))} tip</small>}
          <button className="primary big" onClick={() => close()}>
            Next order
          </button>
        </div>
      </Dialog>
    );
  return (
    <Dialog title="Scan to check out" close={() => close()}>
      <div className="center stack">
        {order && <h2>{money(order.cents)}</h2>}
        {state === "Awaiting payment" && (
          <div className="qr">
            <QRCodeSVG value={location.origin + url} size={220} title="Checkout link" />
          </div>
        )}
        <p role="status">{error || state || "Checking payment…"}</p>
        {state === "Awaiting payment" && <CopyButton label="Copy checkout link" value={location.origin + url} />}
        {state === "Expired" && (
          <button className="primary big" onClick={() => close(order)}>
            Put items back in cart
          </button>
        )}
      </div>
    </Dialog>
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
          <b><Secret>{money(l.cents * l.quantity)}</Secret></b>
        </div>
      ))}
      <div className="spread subtotal">
        <b>Subtotal</b>
        <b><Secret>{money(order.cents)}</Secret></b>
      </div>
      {order.payment && (
        <>
          {BigInt(order.payment.tip) > 0n && (
            <div className="spread">
              <span>Tip</span>
              <b><Secret>{exact(BigInt(order.payment.tip))}</Secret></b>
            </div>
          )}
          {BigInt(order.payment.refunded) > 0n && (
            <div className="spread">
              <span>Refunded</span>
              <b><Secret>{exact(BigInt(order.payment.refunded))}</Secret></b>
            </div>
          )}
          <div className="spread">
            <b>Net paid</b>
            <b>
              <Secret>
                {exact(BigInt(order.payment.amount) + BigInt(order.payment.tip) - BigInt(order.payment.refunded))}
              </Secret>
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
  useTitle(data?.found && "Order " + orderNumber(data.found.order) + " · " + data.found.name);
  const nav = useNavigate();
  const expires = data?.found?.order.expires;
  const [now, tick] = useState(Date.now);
  useEffect(() => {
    if (!expires) return;
    const timer = setTimeout(() => tick(Date.now()), Math.max(0, expires - Date.now() + 50));
    return () => clearTimeout(timer);
  }, [expires]);
  if (!data) return <LoadState label="order" error={error} retry={refresh} />;
  if (data.expired)
    return (
      <div className="welcome center">
        <h1>This order link has expired</h1>
        <p>
          Order links stop working 24 hours after pickup or a full refund. {data.expired.name} still has the order, so
          contact them if you need help with it.
        </p>
        <ContactShop contact={data.expired.contact} />
      </div>
    );
  if (!data.found)
    return (
      <div className="welcome center">
        <h1>Order not found</h1>
        <p>This order link isn’t complete. Ask the shop for the link again.</p>
      </div>
    );
  const { order, ends, name, pickup, slug, contact } = data.found;
  const closed = !!order.payment || order.expires <= Math.max(Date.now(), now);
  const state = status(order);
  const instructions: Record<string, string> = {
    "Amount mismatch": "The payment doesn’t match your order. Contact the shop before pickup.",
    "Check stock": "The shop needs to confirm stock. Check with them before pickup.",
    Paid: "Your payment arrived. Check back here to see when your order is ready.",
    "Ready for pickup": "Show your order number at the shop to collect your items.",
    Completed: "Your order has been collected.",
    Refunded: "The shop returned your payment to your wallet.",
    Expired: "The 15-minute hold ended and no payment arrived. Put your items back in the cart to try again.",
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
          <OrderNote order={order} />
          <div className="pickup-details">
            <Icon name="pickup" />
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
          <ContactShop contact={contact} order={order} />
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
                {ends && (
                  <small>
                    This link works until{" "}
                    {new Date(ends).toLocaleString([], { dateStyle: "medium", timeStyle: "short" })}. Save your receipt
                    if you need it later.
                  </small>
                )}
              </>
            ) : (
              <button
                className="primary"
                onClick={() => {
                  restoreCart(till, order);
                  nav(shopUrl(slug));
                }}
              >
                Put items back in cart
              </button>
            )}
          </div>
        ) : (
          <Pay checkout={{ id: order.id, cents: order.cents, name, expires: order.expires, refresh }} />
        )}
      </div>
    </div>
  );
}
