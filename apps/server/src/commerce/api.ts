import { createHash, randomBytes, randomUUID } from "node:crypto";
import { StrKey } from "@stellar/stellar-sdk";
import { Hono, type Context } from "hono";
import { bodyLimit } from "hono/body-limit";
import { isListed, setListed } from "./listing.js";
import { CommerceDB, type Records } from "./storage.js";
import {
  Problem,
  available,
  check,
  contactOf,
  field,
  fullyRefunded,
  indexedPayments,
  linkEnds,
  reconcile,
  reserve,
  validPayment,
  type Product,
  type Shop,
  type Order,
} from "./model.js";
import type { Ledger } from "./stellar.js";

type Access = { address: string; till: string; kind: "challenge" | "session" };
const token = () => randomBytes(32).toString("hex");
const accessKey = (value: string) => value.slice(0, 13) + createHash("sha256").update(value).digest("hex");
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const orderBucket = (till: string) => "orders:" + till;

async function shopOf(db: Records, till: string) {
  const shop = await db.get<Shop>("shop", till);
  check(shop, "Shop not found.", 404);
  return shop;
}

async function json(c: Context) {
  const data = await c.req.json().catch(() => null);
  check(data && typeof data === "object" && !Array.isArray(data), "Invalid request.");
  return data as Record<string, unknown>;
}

export function commerce(db: CommerceDB, ledger: Ledger) {
  const api = new Hono();
  api.use("*", bodyLimit({ maxSize: 700_000, onError: (c) => c.json({ error: "Image too large." }, 413) }));
  api.use("*", async (c, next) => {
    c.header("Cache-Control", "private, no-store");
    await next();
  });
  api.onError((e, c) => {
    if (e instanceof Problem) return c.json({ error: e.message }, e.status);
    console.error("Store request failed", c.req.method);
    return c.json({ error: "Store service unavailable. Please try again." }, 503);
  });

  async function issue(auth: Access, ms: number) {
    const value = String(Date.now() + ms) + token();
    await db.run("access", async (r) => {
      await r.pruneAccess();
      await r.put("access", accessKey(value), auth);
    });
    return value;
  }
  async function access(value: string, kind: Access["kind"]) {
    check(
      /^\d{13}[a-f0-9]{64}$/.test(value) && Number(value.slice(0, 13)) > Date.now(),
      "Sign in to manage your shop.",
      401,
    );
    return db.run("access", async (r) => {
      const a = await r.get<Access>("access", accessKey(value));
      check(a?.kind === kind, "Sign in to manage your shop.", 401);
      if (kind === "challenge") await r.remove("access", accessKey(value));
      return a;
    });
  }
  async function owner(c: Context) {
    return (await access(c.req.header("Authorization")?.replace(/^Bearer /, "") ?? "", "session")).till;
  }

  api.post("/challenge", async (c) => {
    const { address, till } = await json(c);
    check(
      typeof address === "string" &&
        (StrKey.isValidEd25519PublicKey(address) || StrKey.isValidContract(address)) &&
        typeof till === "string" &&
        StrKey.isValidContract(till),
      "Invalid wallet or till.",
    );
    return c.json({ challenge: await issue({ address, till, kind: "challenge" }, 180000) });
  });
  api.post("/session", async (c) => {
    const { challenge, signature } = await json(c);
    check(
      typeof challenge === "string" && typeof signature === "string" && signature.length < 24000,
      "Invalid proof.",
    );
    const a = await access(challenge, "challenge");
    const signed = await ledger.verify(a.address, challenge.slice(13), signature).catch(() => false);
    check(signed && (await ledger.owns(a.address, a.till)), "Could not verify this shop owner.", 403);
    return c.json({ session: await issue({ ...a, kind: "session" }, 8 * 3600000) });
  });
  api.delete("/session", async (c) => {
    const value = c.req.header("Authorization")?.replace(/^Bearer /, "") ?? "";
    await db.run("access", (r) => r.remove("access", accessKey(value)));
    return c.json({ ok: true });
  });

  api.get("/manage", async (c) => {
    const till = await owner(c);
    const payments = indexedPayments(await ledger.history(till).catch(() => []));
    return c.json(
      await db.run(till, async (r) => {
        const shop = await r.get<Shop>("shop", till);
        if (!shop) return { shop: null, orders: [] };
        const orders = await r.all<Order>(orderBucket(till));
        let changed = false;
        for (const o of orders) {
          const p = payments.get(o.id);
          if (p && reconcile(o, shop, p)) {
            await r.put(orderBucket(till), o.key, o);
            changed = true;
          }
        }
        if (changed) await r.put("shop", till, shop);
        return { shop, orders: orders.sort((a, b) => b.created - a.created) };
      }),
    );
  });

  // Any till can choose this, with or without an online store.
  api.get("/manage/listing", async (c) => c.json({ listed: await isListed(db, await owner(c)) }));
  api.put("/manage/listing", async (c) => {
    const till = await owner(c);
    const { listed } = await json(c);
    check(typeof listed === "boolean", "Invalid request.");
    await setListed(db, till, listed);
    return c.json({ listed });
  });

  api.put("/manage/shop", async (c) => {
    const till = await owner(c);
    const b = await json(c);
    const slug = field(b.slug, 40, true).toLowerCase();
    check(
      /^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$/.test(slug),
      "Use 3–40 letters, numbers or hyphens for the shop link.",
    );
    return c.json(
      await db.run(till, async (r) => {
        const prev = await r.get<Shop>("shop", till);
        check(!prev || prev.slug === slug, "This shop already has a permanent link.", 409);
        // Insert-only slug ownership is enforced by the primary key across shops.
        if (!prev) check(await r.claim("slug", slug, till), "That link is taken. Try another.", 409);
        const shop: Shop = {
          till,
          slug,
          name: field(b.name, 60, true),
          description: field(b.description, 240),
          pickup: field(b.pickup, 180),
          // Pages opened before this existed don't send it. Keep what's saved.
          contact: b.contact === undefined ? (prev?.contact ?? null) : contactOf(b.contact),
          published: b.published === true,
          products: prev?.products ?? [],
        };
        await r.put("shop", till, shop);
        return { ok: true };
      }),
    );
  });

  api.put("/manage/product", async (c) => {
    const till = await owner(c);
    const b = await json(c);
    const { stock, cents } = b;
    check(
      typeof cents === "number" && Number.isSafeInteger(cents) && cents > 0 && cents <= 100000000,
      "Enter a price from $0.01 to $1,000,000.",
    );
    check(
      stock === null ||
        (typeof stock === "number" && Number.isSafeInteger(stock) && stock >= 0 && stock <= 1000000),
      "Invalid stock.",
    );
    return c.json(
      await db.run(till, async (r) => {
        const shop = await shopOf(r, till);
        const old = shop.products.find((p) => p.id === b.id);
        check(
          !b.id || (old && b.revision === old.revision),
          "This product has changed. Reload before editing.",
          409,
        );
        check(old || shop.products.length < 200, "Catalogue limit reached.");
        let photo = old?.photo ?? "";
        if (b.image !== undefined) {
          if (photo) await r.remove("photos", photo);
          photo = "";
          if (b.image !== null) {
            check(
              typeof b.image === "string" &&
                b.image.length <= 600000 &&
                /^data:image\/(webp|jpeg);base64,[a-zA-Z0-9+/]+=*$/.test(b.image),
              "Choose a smaller product photo.",
            );
            photo = randomUUID();
            await r.put("photos", photo, b.image);
          }
        }
        const p: Product = {
          id: old?.id ?? randomUUID(),
          name: field(b.name, 70, true),
          description: field(b.description, 500),
          category: field(b.category, 40),
          cents,
          photo,
          active: b.active === true,
          stock,
          revision: (old?.revision ?? 0) + 1,
        };
        if (old) Object.assign(old, p);
        else shop.products.unshift(p);
        await r.put("shop", till, shop);
        return { ok: true };
      }),
    );
  });

  api.get("/photo/:id", async (c) => {
    const id = c.req.param("id");
    const value = await db.run(id, (r) => r.get<string>("photos", id));
    check(value, "Photo unavailable.", 404);
    const [type, bytes] = value.split(",");
    return c.body(new Uint8Array(Buffer.from(bytes, "base64")), 200, {
      "Content-Type": type.includes("webp") ? "image/webp" : "image/jpeg",
      "Cache-Control": "public, max-age=86400, immutable",
      "X-Content-Type-Options": "nosniff",
    });
  });

  api.get("/register/:till", async (c) => {
    const till = c.req.param("till");
    const shop = await db.run(till, (r) => r.get<Shop>("shop", till));
    return c.json(shop?.published ? { slug: shop.slug, name: shop.name } : { slug: null, name: null });
  });

  api.get("/shops/:slug", async (c) => {
    const slug = c.req.param("slug").toLowerCase();
    const till = await db.run(slug, (r) => r.get<string>("slug", slug));
    check(till, "Shop not found.", 404);
    return c.json(
      await db.run(till, async (r) => {
        const shop = await shopOf(r, till);
        check(shop.published, "This shop is currently closed.", 404);
        return { ...shop, products: available(shop, await r.all<Order>(orderBucket(till))) };
      }),
    );
  });

  api.post("/checkout/:till", async (c) => {
    const till = c.req.param("till");
    const b = await json(c);
    check(b.key === undefined || (typeof b.key === "string" && UUID.test(b.key)), "Invalid checkout.");
    const key = b.key as string | undefined;
    const note = field(b.note ?? "", 200);
    return c.json(
      await db.run(till, async (r) => {
        // A retry after a lost response returns the order it already reserved.
        if (key && (await r.get<Order>(orderBucket(till), key))) return { key };
        const shop = await shopOf(r, till);
        const orders = await r.all<Order>(orderBucket(till));
        check(
          orders.filter((o) => !o.payment && o.expires > Date.now()).length < 100,
          "Too many pending orders. Try again later.",
          429,
        );
        const order = reserve(shop, orders, b.items);
        if (key) order.key = key;
        if (note) order.note = note;
        if (b.channel === "qr") order.channel = "qr";
        await r.put(orderBucket(till), order.key, order);
        return { key: order.key };
      }),
      201,
    );
  });

  /** Brings a saved order up to date with its payment on the ledger. */
  async function settle(till: string, key: string) {
    const bucket = orderBucket(till);
    const initial = await db.run(till, (r) => r.get<Order>(bucket, key));
    check(initial, "Order not found.", 404);
    const payment = await ledger.payment(till, initial.id);
    if (payment && fullyRefunded(payment) && !initial.payment?.refundedAt) {
      // A refund the history doesn't have yet has only just happened.
      const known = indexedPayments(await ledger.history(till).catch(() => [])).get(initial.id);
      payment.refundedAt = known?.refundedAt ?? Date.now();
    }
    return db.run(till, async (r) => {
      const shop = await shopOf(r, till);
      const order = await r.get<Order>(bucket, key);
      check(order, "Order not found.", 404);
      if (payment && reconcile(order, shop, payment)) {
        await r.put(bucket, key, order);
        await r.put("shop", till, shop);
      }
      return { order, shop };
    });
  }

  // The private checkout link identifies this cart, but never proves payment.
  // It stops working a day after the order ends. The owner's routes don't.
  api.get("/order/:till/:key", async (c) => {
    const { order, shop } = await settle(c.req.param("till"), c.req.param("key"));
    const ends = linkEnds(order);
    const contact = shop.contact ?? null;
    // Nothing about the order, only how to ask the shop about it.
    if (ends !== null && ends <= Date.now())
      return c.json({ error: "This order link has expired.", name: shop.name, contact }, 410);
    return c.json({ order, ends, slug: shop.slug, name: shop.name, pickup: shop.pickup, contact });
  });

  // What was in a sale. Payments are public by number, so only the owner may ask.
  api.get("/manage/sale/:id", async (c) => {
    const till = await owner(c);
    const orders = await db.run(till, (r) => r.all<Order>(orderBucket(till)));
    const order = orders.find((o) => o.id === c.req.param("id"));
    check(order, "Order not found.", 404);
    return c.json({ lines: order.lines, note: order.note ?? "" });
  });

  api.put("/manage/order/:key/check", async (c) => {
    await settle(await owner(c), c.req.param("key"));
    return c.json({ ok: true });
  });

  api.put("/manage/order/:key", async (c) => {
    const till = await owner(c);
    const key = c.req.param("key");
    const { stage } = await json(c);
    const current = await db.run(till, (r) => r.get<Order>(orderBucket(till), key));
    check(current, "Order not found.", 404);
    const payment = await ledger.payment(till, current.id);
    check(
      payment &&
        BigInt(payment.amount) === BigInt(current.cents) * 100000n &&
        BigInt(payment.refunded) < BigInt(payment.amount) + BigInt(payment.tip),
      "A matching payment is required before fulfilment.",
      409,
    );
    return c.json(
      await db.run(till, async (r) => {
        const o = await r.get<Order>(orderBucket(till), key);
        check(
          o &&
            o.payment &&
            validPayment(o) &&
            BigInt(o.payment.refunded) < BigInt(o.payment.amount) + BigInt(o.payment.tip),
          "A matching payment is required before fulfilment.",
          409,
        );
        if (BigInt(payment.refunded) > BigInt(o.payment.refunded)) o.payment = payment;
        check(
          (stage === "ready" && o.fulfillment === "new") || (stage === "completed" && o.fulfillment === "ready"),
          "Refresh to see the latest order status.",
          409,
        );
        o.fulfillment = stage;
        if (stage === "completed") o.completedAt = Date.now();
        await r.put(orderBucket(till), key, o);
        return { ok: true };
      }),
    );
  });

  // Refunds happen on the ledger and never touch stock by themselves.
  api.put("/manage/order/:key/restock", async (c) => {
    const till = await owner(c);
    const key = c.req.param("key");
    const current = await db.run(till, (r) => r.get<Order>(orderBucket(till), key));
    check(current, "Order not found.", 404);
    const payment = await ledger.payment(till, current.id);
    check(
      payment && BigInt(payment.refunded) >= BigInt(payment.amount) + BigInt(payment.tip),
      "Refund the whole order before returning its items to stock.",
      409,
    );
    return c.json(
      await db.run(till, async (r) => {
        const shop = await shopOf(r, till);
        const o = await r.get<Order>(orderBucket(till), key);
        check(o, "Order not found.", 404);
        reconcile(o, shop, payment);
        // A short or mismatched order never took its full quantity out of stock.
        check(validPayment(o) && !o.shortage, "Update the stock for these products by hand.", 409);
        if (!o.restocked) {
          for (const line of o.lines) {
            const p = shop.products.find((p) => p.id === line.id);
            if (p && p.stock !== null) {
              p.stock = Math.min(1_000_000, p.stock + line.quantity);
              p.revision++;
            }
          }
          o.restocked = true;
        }
        await r.put(orderBucket(till), key, o);
        await r.put("shop", till, shop);
        return { ok: true };
      }),
    );
  });
  return api;
}
