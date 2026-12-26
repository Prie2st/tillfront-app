import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { DEPLOYMENT } from "./config";
import { server } from "./chain";
import { signal } from "./signal";
import { tillInfo, type TillInfo } from "./tillinfo";
import type { Wallet } from "./wallet";
import type { Contact, Order, Product, Shop } from "../../../server/src/commerce/model";
export type { Order, Product, Shop };

export const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const photoUrl = (photo: string) => "/api/commerce/photo/" + photo;
export const shopUrl = (slug: string) => "/s/" + encodeURIComponent(slug);
export const orderUrl = (till: string, key: string) => "/buy/" + till + "/" + key;
export const orderNumber = (order: Order) => "#" + order.id.slice(-6);
export const storeKey = (till: string) => "mallow.cart." + till;
export function status(order: Order) {
  const p = order.payment;
  if (!p) return order.expires > Date.now() ? "Awaiting payment" : "Expired";
  if (BigInt(p.refunded) >= BigInt(p.amount) + BigInt(p.tip)) return "Refunded";
  if (BigInt(p.amount) !== BigInt(order.cents) * 100000n) return "Amount mismatch";
  if (order.fulfillment === "completed") return "Completed";
  if (order.fulfillment === "ready") return "Ready for pickup";
  return order.shortage ? "Check stock" : "Paid";
}
/** Paid orders the merchant still has to prepare. */
export const waitingOrders = (orders: Order[]) => orders.filter((o) => ["Paid", "Check stock"].includes(status(o))).length;
export const waitingCount = signal(0);
/** Updates the count, if this tab may already read the shop's orders. */
export async function countWaiting(wallet: Wallet) {
  const session = sessionFor(wallet);
  if (!session) return;
  try {
    waitingCount.set(waitingOrders((await request<{ orders: Order[] }>("/manage", "GET", undefined, session)).orders));
  } catch (e) {
    if (e instanceof StoreError && e.status === 401) endSession(wallet);
  }
}
/** Register sales use a timestamp as their id. Storefront ids start above any of those. */
export const isStoreOrder = (id: bigint) => id >= 1_000_000_000_000_000n;
export class StoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly data?: unknown,
  ) {
    super(message);
  }
}
export async function request<T>(path: string, method = "GET", data?: unknown, session?: string): Promise<T> {
  const res = await fetch("/api/commerce" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(session ? { Authorization: "Bearer " + session } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  }).catch(() => {
    throw new StoreError("We couldn’t reach the shop. Check your connection and try again.", 0);
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result)
    throw new StoreError(result?.error || "Store service unavailable. Please try again.", res.status, result);
  return result;
}

/** What was sold. Kept in the browser's own history when opening a receipt, never in its link. */
export type Sale = { lines: Order["lines"]; note?: string };
export type ReceiptState = { sale?: Sale; back?: { to: string; label: string } };
export const saleOf = (id: string, session: string) => request<Sale>("/manage/sale/" + id, "GET", undefined, session);
/** The items only describe the payment if they add up to it. */
export const addsUp = (sale: Sale, amount: bigint) =>
  BigInt(sale.lines.reduce((sum, l) => sum + l.cents * l.quantity, 0)) * 100000n === amount;

/** What's left of an order link once it has expired. */
export type Expired = { name: string; contact: Contact | null };

/** Loads something a public link points to. A dead link is an answer, not an outage. */
export async function find<T>(path: string): Promise<{ found: T | null; expired?: Expired }> {
  try {
    return { found: await request<T>(path) };
  } catch (e) {
    if (e instanceof StoreError && e.status === 404) return { found: null };
    if (e instanceof StoreError && e.status === 410) return { found: null, expired: e.data as Expired };
    throw e;
  }
}

/** The name customers know: the till's own name, or its published shop. */
export async function tillWithName(till: string): Promise<TillInfo> {
  const info = await tillInfo(till);
  if (info.name) return info;
  const shop = await request<{ name?: string | null }>("/register/" + till).catch(() => null);
  return { ...info, name: shop?.name ?? null };
}

const noteKey = (till: string) => storeKey(till) + ".note";
export function savedNote(till: string) {
  try {
    return localStorage.getItem(noteKey(till)) ?? "";
  } catch {
    return "";
  }
}
export function saveNote(till: string, note: string) {
  try {
    if (note) localStorage.setItem(noteKey(till), note);
    else localStorage.removeItem(noteKey(till));
  } catch {
    /* The note stays in the open cart. */
  }
}

export type Cart = Record<string, number>;
export function savedCart(till: string): Cart {
  try {
    return JSON.parse(localStorage.getItem(storeKey(till)) || "{}") ?? {};
  } catch {
    return {};
  }
}
export function saveCart(till: string, cart: Cart) {
  try {
    localStorage.setItem(storeKey(till), JSON.stringify(cart));
  } catch {
    /* Browsing can continue with the in-memory cart. */
  }
}
/** Puts an unpaid order's items and note back, keeping anything added since. */
export function restoreCart(till: string, order: Order) {
  if (order.note && !savedNote(till)) saveNote(till, order.note);
  const cart = { ...Object.fromEntries(order.lines.map((l) => [l.id, l.quantity])), ...savedCart(till) };
  saveCart(till, cart);
  return cart;
}

// Kept for this browser tab, so a reload doesn't ask for another approval.
// It still needs the same wallet to be open. Disconnecting ends it.
const sessions = new WeakMap<Wallet, string>();
const sessionKey = (w: Wallet) => "mallow.store." + w.address;
function savedSession(w: Wallet) {
  try {
    const session = sessionStorage.getItem(sessionKey(w));
    return session && Number(session.slice(0, 13)) > Date.now() ? session : undefined;
  } catch {
    return undefined;
  }
}
export function endSession(w: Wallet) {
  const session = sessionFor(w);
  sessions.delete(w);
  waitingCount.set(0);
  try {
    sessionStorage.removeItem(sessionKey(w));
  } catch {
    /* Nothing was saved. */
  }
  if (session) void request("/session", "DELETE", undefined, session).catch(() => {});
}
/** Store sign-ins still open in this tab, whichever wallet made them. */
export function tabSessions() {
  try {
    return Object.keys(sessionStorage)
      .filter((key) => key.startsWith("mallow.store."))
      .map((key) => sessionStorage.getItem(key) ?? "")
      .filter((session) => Number(session.slice(0, 13)) > Date.now());
  } catch {
    return [];
  }
}
export const sessionFor = (wallet: Wallet) => sessions.get(wallet) ?? savedSession(wallet);
export async function authorize(wallet: Wallet, till: string) {
  const address = wallet.address;
  const { challenge } = await request<{ challenge: string }>("/challenge", "POST", { address, till });
  if (!/^\d{13}[a-f0-9]{64}$/.test(challenge)) throw new Error("Invalid store challenge");
  const nonce = Buffer.from(challenge.slice(13), "hex");
  let signature: string;
  if (wallet.signStoreAuth) {
    // Only sign a zero allowance to the challenge address. No funds move.
    const tx = new TransactionBuilder(new Account(DEPLOYMENT.admin, "0"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(DEPLOYMENT.token).call(
          "approve",
          new Address(address).toScVal(),
          new Address(StrKey.encodeEd25519PublicKey(nonce)).toScVal(),
          nativeToScVal(0n, { type: "i128" }),
          nativeToScVal(0, { type: "u32" }),
        ),
      )
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || sim.result?.auth.length !== 1)
      throw new Error("Could not prepare passkey verification.");
    signature = await wallet.signStoreAuth(sim.result.auth[0].toXDR("base64"));
  } else {
    const tx = new TransactionBuilder(new Account(address, "-1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime: 0, maxTime: 0 },
    })
      .addOperation(Operation.manageData({ name: "Mallow store login", value: nonce }))
      .build();
    signature = (await wallet.signTransaction(tx.toXDR(), { address, networkPassphrase: Networks.TESTNET }))
      .signedTxXdr;
  }
  const { session } = await request<{ session: string }>("/session", "POST", { challenge, signature });
  sessions.set(wallet, session);
  try {
    sessionStorage.setItem(sessionKey(wallet), session);
  } catch {
    /* The session still works until the page reloads. */
  }
  return session;
}

export async function encodePhoto(file: File) {
  if (file.size > 10_000_000 || !["image/jpeg", "image/webp", "image/png"].includes(file.type))
    throw new Error("Choose a JPEG, PNG or WebP under 10 MB.");
  const image = await createImageBitmap(file).catch(() => {
    throw new Error("We couldn’t read that photo. Try another one.");
  });
  try {
    const c = document.createElement("canvas");
    const scale = Math.min(1, 960 / Math.max(image.width, image.height));
    c.width = Math.max(1, Math.round(scale * image.width));
    c.height = Math.max(1, Math.round(scale * image.height));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    const result = c.toDataURL("image/jpeg", 0.82);
    if (result.length > 600000) throw new Error("Choose a smaller image.");
    return result;
  } finally {
    image.close();
  }
}
