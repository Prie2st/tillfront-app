import { randomBytes, randomUUID } from "node:crypto";
import type { Payment } from "./stellar.js";
import type { StoredEvent } from "../indexer.js";

export type Product = {
  id: string;
  name: string;
  description: string;
  category: string;
  cents: number;
  photo: string;
  active: boolean;
  stock: number | null;
  revision: number;
};
/** How customers reach the shop. The seller chooses to publish it. */
export type Contact = { kind: "whatsapp" | "phone" | "email"; value: string };
export type Shop = {
  till: string;
  name: string;
  slug: string;
  description: string;
  pickup: string;
  contact?: Contact | null;
  published: boolean;
  products: Product[];
};
export type Line = Pick<Product, "id" | "name" | "cents"> & { quantity: number };
export type Order = {
  channel: "online" | "qr";
  id: string;
  key: string;
  created: number;
  expires: number;
  lines: Line[];
  /** What the customer asked for. Never goes on the ledger. */
  note?: string;
  cents: number;
  payment: Payment | null;
  fulfillment: "new" | "ready" | "completed";
  /** When the customer collected it. Orders from before December 26, 2026 don't have it. */
  completedAt?: number;
  shortage: boolean;
  /** The merchant returned a refunded order's items to stock. */
  restocked?: boolean;
};
export class Problem extends Error {
  constructor(
    message: string,
    readonly status: 400 | 401 | 403 | 404 | 409 | 429 | 503 = 400,
  ) {
    super(message);
  }
}
export function check(ok: unknown, message: string, status?: Problem["status"]): asserts ok {
  if (!ok) throw new Problem(message, status);
}
export function field(value: unknown, length: number, required = false) {
  check(
    typeof value === "string" && value.trim().length <= length && (!required || value.trim()),
    "Check the required fields and their lengths.",
  );
  return value.trim();
}
/** Values end up in links, so only plain numbers and addresses get through. */
export function contactOf(value: unknown): Contact | null {
  if (value === null) return null;
  const { kind, value: text } = (value ?? {}) as Record<string, unknown>;
  check(kind === "whatsapp" || kind === "phone" || kind === "email", "Choose how customers can reach you.");
  const given = field(text, 254, true);
  if (kind === "email") {
    check(/^[a-z0-9._+-]+@[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(given), "Enter an email address like hello@example.com.");
    return { kind, value: given };
  }
  const number = given.replace(/[\s().-]/g, "").replace(/^00/, "+");
  check(/^\+[1-9]\d{6,14}$/.test(number), "Start the number with + and your country code, like +234 801 234 5678.");
  return { kind, value: number };
}
export function validPayment(o: Order) {
  return !!o.payment && BigInt(o.payment.amount) === BigInt(o.cents) * 100000n;
}
export const fullyRefunded = (p: Payment) => BigInt(p.refunded) >= BigInt(p.amount) + BigInt(p.tip);

const DAY = 24 * 3600_000;
/** Orders that ended before links began to expire keep theirs for 30 days. */
export const EXPIRY_BEGAN = Date.UTC(2026, 11, 26);
/** When the customer's link to an order stops working, or null while the order is still open. */
export function linkEnds(o: Order, now = Date.now()): number | null {
  const refunded = !!o.payment && fullyRefunded(o.payment);
  if (!refunded && o.fulfillment !== "completed") return null;
  const ended = Math.max(refunded ? (o.payment!.refundedAt ?? now) : 0, o.completedAt ?? 0);
  return ended < EXPIRY_BEGAN ? EXPIRY_BEGAN + 30 * DAY : ended + DAY;
}
export function available(shop: Shop, orders: Order[], now = Date.now()) {
  const held = new Map<string, number>();
  for (const o of orders)
    if (!o.payment && o.expires > now) {
      for (const line of o.lines) held.set(line.id, (held.get(line.id) ?? 0) + line.quantity);
    }
  return shop.products
    .filter((p) => p.active)
    .map((p) => ({
      ...p,
      stock: p.stock === null ? null : Math.max(0, p.stock - (held.get(p.id) ?? 0)),
    }));
}

export function reserve(shop: Shop, orders: Order[], items: unknown, now = Date.now()): Order {
  check(shop.published, "This shop is closed.", 409);
  check(
    Array.isArray(items) && items.length > 0 && items.length <= 40,
    "Choose between 1 and 40 different products.",
  );
  const products = available(shop, orders, now);
  const seen = new Set<string>();
  const lines = items.map((item) => {
    check(item && typeof item.id === "string" && !seen.has(item.id), "Invalid or duplicate item.");
    seen.add(item.id);
    const p = products.find((p) => p.id === item.id);
    check(p && p.cents === item.cents, "The menu changed. Refresh your cart to see current prices.", 409);
    const q = item.quantity;
    check(Number.isSafeInteger(q) && q >= 1 && q <= 99, "Invalid quantity.");
    check(p.stock === null || q <= p.stock, p.name + " is no longer available in that quantity.", 409);
    return { id: p.id, name: p.name, cents: p.cents, quantity: q };
  });
  // Keep ids decimal, exact in JS and separate from the POS millisecond ids.
  const id = String(1_000_000_000_000_000 + randomBytes(6).readUIntBE(0, 6));
  check(!orders.some((o) => o.id === id), "Please try checkout again.", 409);
  return {
    id,
    key: randomUUID(),
    channel: "online",
    created: now,
    expires: now + 15 * 60_000,
    lines,
    cents: lines.reduce((sum, l) => sum + l.cents * l.quantity, 0),
    payment: null,
    fulfillment: "new",
    shortage: false,
  };
}

export function reconcile(o: Order, shop: Shop, payment: Payment) {
  const first = !o.payment;
  // The ledger holds refund totals but not their dates, so a date can arrive later.
  const dated = !!payment.refundedAt && !o.payment?.refundedAt;
  if (!first && !dated && BigInt(o.payment!.refunded) >= BigInt(payment.refunded)) return false;
  o.payment = payment;
  if (first && validPayment(o)) {
    for (const line of o.lines) {
      const p = shop.products.find((p) => p.id === line.id);
      if (p && p.stock !== null) {
        if (p.stock < line.quantity) o.shortage = true;
        p.stock = Math.max(0, p.stock - line.quantity);
        p.revision++;
      }
    }
  }
  return true;
}

export function indexedPayments(events: StoredEvent[]) {
  const payments = new Map<string, Payment>();
  for (const e of events) {
    const d = e.data;
    const id = String(d.order_id);
    if (e.kind === "paid") {
      payments.set(id, {
        amount: String(d.amount),
        tip: String(d.tip ?? 0),
        refunded: "0",
        timestamp: Date.parse(e.time),
      });
    } else if (e.kind === "refunded") {
      const p = payments.get(id);
      if (!p) continue;
      p.refunded = String(BigInt(p.refunded) + BigInt(String(d.amount)));
      if (fullyRefunded(p)) p.refundedAt = Date.parse(e.time);
    }
  }
  return payments;
}
