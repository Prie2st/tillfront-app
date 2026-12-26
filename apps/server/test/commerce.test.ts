import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Keypair, StrKey, rpc } from "@stellar/stellar-sdk";
import { commerce } from "../src/commerce/api.js";
import { CommerceDB } from "../src/commerce/storage.js";
import { commerceLedger, loginEnvelope, type Ledger, type Payment } from "../src/commerce/stellar.js";
import { directory, unlistedTills } from "../src/commerce/listing.js";
import { EXPIRY_BEGAN, available, linkEnds, reserve, type Order, type Shop } from "../src/commerce/model.js";
import type { StoredEvent } from "../src/indexer.js";

const shop = {
  slug: "corner-cafe",
  name: "Corner Café",
  description: "Coffee",
  pickup: "Counter",
  published: true,
};
const product = { name: "Latte", description: "", category: "Coffee", stock: 1, cents: 425, active: true };
const paid = { amount: "42500000", tip: "2500000", refunded: "0", timestamp: Date.now() };

async function fixture(t: TestContext) {
  const db = new CommerceDB("test-" + randomUUID(), process.env.COMMERCE_TEST_DATABASE_URL, ":memory:");
  t.after(() => db.close());
  const merchant = Keypair.random();
  const till = StrKey.encodeContract(Keypair.random().rawPublicKey());
  const address = merchant.publicKey();
  let payment: Payment | null = null;
  const events: StoredEvent[] = [];
  const ledger: Ledger = {
    ...commerceLedger(
      new rpc.Server("https://soroban-testnet.stellar.org"),
      { admin: address, token: till, factory: till },
      async () => events,
    ),
    owns: async (a, id) => a === address && id === till,
    payment: async () => payment,
  };
  const api = commerce(db, ledger);
  let session = "";
  async function send(
    path: string,
    body?: unknown,
    expected = 200,
    method = body === undefined ? "GET" : path.startsWith("/manage") ? "PUT" : "POST",
  ) {
    const r = await api.request(path, {
      method,
      headers: { "Content-Type": "application/json", Authorization: "Bearer " + session },
      body: JSON.stringify(body),
    });
    const j = (await r.json()) as any;
    assert.equal(r.status, expected, path + " " + (j.error ?? ""));
    return j;
  }
  const challenge = async (id = till) => (await send("/challenge", { address, till: id })).challenge as string;
  function sign(value: string, key = merchant, name?: string) {
    const tx = loginEnvelope(address, value.slice(13), name);
    tx.sign(key);
    return { challenge: value, signature: tx.toXDR() };
  }
  async function login() {
    const proof = sign(await challenge());
    session = (await send("/session", proof)).session;
    return proof;
  }
  async function create() {
    await login();
    await send("/manage/shop", shop);
    await send("/manage/product", product);
    return (await send("/manage")).shop as Shop;
  }
  const checkout = "/checkout/" + till;
  return {
    api,
    db,
    send,
    login,
    challenge,
    sign,
    create,
    till,
    checkout,
    events,
    setPayment: (p: Payment) => {
      payment = p;
    },
  };
}

test("owner proof is bound to the merchant and till, single use and revocable", async (t) => {
  const f = await fixture(t);
  await f.send("/manage", undefined, 401);
  await f.send("/manage/shop", shop, 401);
  await f.send("/session", f.sign(await f.challenge(), Keypair.random()), 403);
  await f.send("/session", f.sign(await f.challenge(StrKey.encodeContract(Keypair.random().rawPublicKey()))), 403);
  const proof = await f.login();
  await f.send("/session", proof, 401);
  await f.send("/session", undefined, 200, "DELETE");
  await f.send("/manage", undefined, 401);
  // Pages loaded before the rename to Mallow sign the previous name.
  await f.send("/session", f.sign(await f.challenge(), undefined, "Tillfront store login"));
  await f.send("/session", f.sign(await f.challenge(), undefined, "Another login"), 403);
});

test("drafts and hidden products are private, stale edits and invalid quantities are rejected", async (t) => {
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const line = { id: p.id, cents: p.cents, quantity: 1 };
  await f.send("/manage/shop", { ...shop, published: false });
  await f.send("/shops/" + shop.slug, undefined, 404);
  await f.send(f.checkout, { items: [line] }, 409);
  await f.send("/manage/shop", shop);
  await f.send("/manage/product", { ...p, active: false });
  await f.send("/manage/product", p, 409);
  assert.deepEqual((await f.send("/shops/" + shop.slug)).products, []);
  await f.send(f.checkout, { items: [line] }, 409);
  await f.send("/manage/product", { ...p, revision: p.revision + 1 });
  await f.send(f.checkout, { items: [line, line] }, 400);
  for (const quantity of [0, -1, 1.5, "1", 100]) await f.send(f.checkout, { items: [{ ...line, quantity }] }, 400);
  await f.send(f.checkout, { items: [{ ...line, cents: 1 }] }, 409);
});

test("only one checkout can hold the last unit, unpaid holds expire and prices are frozen", async (t) => {
  const f = await fixture(t);
  const s = await f.create();
  const items = [{ id: s.products[0].id, cents: 425, quantity: 1 }];
  const attempt = () => f.api.request(f.checkout, { method: "POST", body: JSON.stringify({ items, total: 1 }) });
  const results = await Promise.all([attempt(), attempt()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [201, 409]);
  const o: Order = (await f.send("/manage")).orders[0];
  assert.equal(o.cents, 425);
  assert.equal(available(s, [o], o.expires - 1)[0].stock, 0);
  assert.equal(available(s, [o], o.expires)[0].stock, 1);
  await f.send("/manage/product", { ...s.products[0], cents: 725 });
  assert.equal((await f.send("/manage")).orders[0].lines[0].cents, 425);
});

test("an incorrect payment never unlocks pickup or decrements stock", async (t) => {
  const f = await fixture(t);
  const s = await f.create();
  const o = reserve(s, [], [{ ...s.products[0], quantity: 1 }]);
  const { key } = await f.send(f.checkout, { items: o.lines }, 201);
  const next = "/manage/order/" + key;
  await f.send(next, { stage: "ready" }, 409);
  f.setPayment({ ...paid, amount: "1000000" });
  await f.send("/order/" + f.till + "/" + key);
  await f.send(next, { stage: "ready" }, 409);
  assert.equal((await f.send("/manage")).shop.products[0].stock, 1);
});

test("shop links stay fixed, QR orders are attributed and a fresh full refund blocks pickup", async (t) => {
  const f = await fixture(t);
  const p = (await f.create()).products[0];
  await f.send("/manage/shop", { ...shop, slug: "renamed" }, 409);
  assert.equal((await f.send("/register/" + f.till)).slug, shop.slug);
  const { key } = await f.send(f.checkout, { items: [{ ...p, quantity: 1 }], channel: "qr" }, 201);
  f.setPayment(paid);
  const { order } = await f.send("/order/" + f.till + "/" + key);
  assert.equal(order.channel, "qr");
  f.setPayment({ ...paid, refunded: "45000000" });
  await f.send("/manage/order/" + key, { stage: "ready" }, 409);
  assert.equal((await f.send("/manage")).orders[0].fulfillment, "new");
});

test("ledger payment and refund reconciliation are idempotent across tracking and merchant views", async (t) => {
  const f = await fixture(t);
  const p = (await f.create()).products[0];
  const { key } = await f.send(f.checkout, { items: [{ ...p, quantity: 1 }] }, 201);
  const link = "/order/" + f.till + "/" + key;
  const { order } = await f.send(link);
  const event = {
    kind: "paid",
    time: new Date(paid.timestamp).toISOString(),
    data: { order_id: order.id, amount: paid.amount, tip: paid.tip },
  } as StoredEvent;
  f.events.push(event);
  assert.equal((await f.send("/manage")).orders[0].payment.amount, paid.amount);
  f.setPayment(paid);
  await f.send(link);
  await f.send(link);
  const path = "/manage/order/" + key;
  await f.send(path, { stage: "completed" }, 409);
  await f.send(path, { stage: "ready" });
  assert.equal((await f.send(link)).order.fulfillment, "ready");
  await f.send(path, { stage: "completed" });
  f.events.push({ ...event, kind: "refunded", data: { order_id: order.id, amount: "2000000" } });
  await f.send("/manage");
  await f.send(link);
  const result = await f.send("/manage");
  assert.equal(result.shop.products[0].revision, 2);
  assert.equal(result.shop.products[0].stock, 0);
  assert.equal(result.orders[0].payment.refunded, "2000000");
  assert.equal(result.orders[0].fulfillment, "completed");
});

test("retrying a checkout returns the order it already reserved", async (t) => {
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const body = { key: randomUUID(), items: [{ id: p.id, cents: p.cents, quantity: 1 }] };
  const tries = await Promise.all([1, 2, 3].map(() => f.send(f.checkout, body, 201)));
  assert.deepEqual(tries, Array(3).fill({ key: body.key }));
  assert.equal((await f.send("/manage")).orders.length, 1);
  await f.send(f.checkout, { ...body, key: randomUUID() }, 409);
  await f.send(f.checkout, { ...body, key: "../orders" }, 400);
});

test("a fully refunded order can return its items to stock once", async (t) => {
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const { key } = await f.send(f.checkout, { items: [{ id: p.id, cents: p.cents, quantity: 1 }] }, 201);
  const path = "/manage/order/" + key + "/restock";
  const stock = async () => (await f.send("/manage")).shop.products[0].stock;
  await f.send(path, {}, 409);
  f.setPayment(paid);
  await f.send("/order/" + f.till + "/" + key);
  assert.equal(await stock(), 0);
  f.setPayment({ ...paid, refunded: "42500000" });
  await f.send(path, {}, 409);
  f.setPayment({ ...paid, refunded: "45000000" });
  assert.equal((await f.api.request(path, { method: "PUT", body: "{}" })).status, 401);
  await Promise.all([f.send(path, {}), f.send(path, {})]);
  assert.equal(await stock(), 1);
  assert.equal((await f.send("/manage")).orders[0].restocked, true);
});

test("a published shop names its till, and its link ignores letter case", async (t) => {
  const f = await fixture(t);
  await f.create();
  assert.deepEqual(await f.send("/register/" + f.till), { slug: shop.slug, name: shop.name });
  assert.equal((await f.send("/shops/" + shop.slug.toUpperCase())).name, shop.name);
  await f.send("/manage/shop", { ...shop, published: false });
  assert.deepEqual(await f.send("/register/" + f.till), { slug: null, name: null });
});

const DAY = 24 * 3600_000;
const order = (o: Partial<Order>) => ({ fulfillment: "new", payment: null, ...o }) as Order;

test("an order link outlives the order by a day, and older orders by 30 days", () => {
  const now = EXPIRY_BEGAN + 5 * DAY;
  const refunded = { ...paid, refunded: "45000000" };
  const grace = EXPIRY_BEGAN + 30 * DAY;
  // Still open: awaiting payment, paid, ready, partly refunded.
  assert.equal(linkEnds(order({}), now), null);
  assert.equal(linkEnds(order({ payment: paid }), now), null);
  assert.equal(linkEnds(order({ payment: paid, fulfillment: "ready" }), now), null);
  assert.equal(linkEnds(order({ payment: { ...paid, refunded: "42500000" } }), now), null);
  // Ended: collected, fully refunded, or both.
  assert.equal(linkEnds(order({ payment: paid, fulfillment: "completed", completedAt: now }), now), now + DAY);
  assert.equal(linkEnds(order({ payment: { ...refunded, refundedAt: now - 1 } }), now), now - 1 + DAY);
  assert.equal(linkEnds(order({ payment: refunded }), now), now + DAY);
  assert.equal(
    linkEnds(
      order({ payment: { ...refunded, refundedAt: now }, fulfillment: "completed", completedAt: now - 3 * DAY }),
      now,
    ),
    now + DAY,
  );
  // Ended before links began to expire.
  assert.equal(linkEnds(order({ payment: paid, fulfillment: "completed" }), now), grace);
  assert.equal(linkEnds(order({ payment: { ...refunded, refundedAt: EXPIRY_BEGAN - 1 } }), now), grace);
});

test("a customer's link expires a day after pickup, while the owner keeps the order", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: EXPIRY_BEGAN + 10 * DAY });
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const { key } = await f.send(f.checkout, { items: [{ id: p.id, cents: p.cents, quantity: 1 }] }, 201);
  const link = "/order/" + f.till + "/" + key;
  const path = "/manage/order/" + key;
  f.setPayment(paid);
  assert.equal((await f.send(link)).ends, null);
  await f.send(path, { stage: "ready" });
  assert.equal((await f.send(link)).ends, null);
  await f.send(path, { stage: "completed" });
  const { order: o, ends } = await f.send(link);
  assert.ok(Math.abs(o.completedAt - Date.now()) < 10_000);
  assert.equal(ends, o.completedAt + DAY);

  const bucket = "orders:" + f.till;
  await f.db.run(f.till, (r) => r.put(bucket, key, { ...o, completedAt: Date.now() - DAY - 1000 }));
  // Only who to ask, and nothing about the order.
  await f.send("/manage/shop", { ...shop, contact: { kind: "email", value: "hello@example.com" } });
  assert.deepEqual(await f.send(link, undefined, 410), {
    error: "This order link has expired.",
    name: shop.name,
    contact: { kind: "email", value: "hello@example.com" },
  });
  assert.equal((await f.send("/manage")).orders[0].id, o.id);
  await f.send(path + "/check", {});
  assert.equal((await f.api.request(path + "/check", { method: "PUT", body: "{}" })).status, 401);

  // A refund after pickup gives the customer another day to see it.
  f.setPayment({ ...paid, refunded: "45000000" });
  const again = await f.send(link);
  assert.ok(Math.abs(again.ends - Date.now() - DAY) < 10_000);
});

test("a refund found late expires the link from the day it happened", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: EXPIRY_BEGAN + 10 * DAY });
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const { key } = await f.send(f.checkout, { items: [{ id: p.id, cents: p.cents, quantity: 1 }] }, 201);
  const link = "/order/" + f.till + "/" + key;
  const { order: o } = await f.send(link);
  const at = Date.now() - 2 * DAY;
  const event = { time: new Date(at).toISOString(), data: { order_id: o.id, amount: paid.amount, tip: paid.tip } };
  f.events.push(
    { ...event, kind: "paid" } as StoredEvent,
    { ...event, kind: "refunded", data: { order_id: o.id, amount: "45000000" } } as StoredEvent,
  );
  f.setPayment({ ...paid, refunded: "45000000" });
  const [saved] = (await f.send("/manage")).orders as Order[];
  assert.equal(saved.payment!.refundedAt, at);
  assert.equal(linkEnds(saved), at + DAY);
  await f.send(link, undefined, 410);
});

test("only the owner can unlist a till, with or without a store, and it leaves no trace in the directory", async (t) => {
  const f = await fixture(t);
  await f.send("/manage/listing", { listed: false }, 401);
  await f.login();
  assert.deepEqual(await f.send("/manage/listing"), { listed: true });
  await f.send("/manage/listing", { listed: "no" }, 400);
  await f.send("/manage/listing", { listed: false });
  assert.deepEqual(await f.send("/manage/listing"), { listed: false });

  const rows = [
    { till: f.till, merchant: "G1", sales: "9007199254740993", tips: "5", refunds: "3", orders: 7 },
    { till: "C2", merchant: "G2", sales: "10", tips: "0", refunds: "0", orders: 1 },
  ];
  const hidden = directory(rows, await unlistedTills(f.db));
  assert.deepEqual(hidden.tills, [rows[1]]);
  assert.equal(hidden.unlisted, 1);
  assert.deepEqual(hidden.totals, { tills: 2, sales: "9007199254741003" });
  for (const secret of [f.till, "G1", rows[0].sales]) assert.ok(!JSON.stringify(hidden).includes(secret));

  await f.send("/manage/listing", { listed: true });
  assert.deepEqual(directory(rows, await unlistedTills(f.db)).tills, rows);
});

test("a seller chooses a public contact, and only safe numbers and addresses are kept", async (t) => {
  const f = await fixture(t);
  await f.create();
  const open = async () => (await f.send("/shops/" + shop.slug)).contact;
  const save = (contact: unknown, status = 200) => f.send("/manage/shop", { ...shop, contact }, status);
  assert.equal(await open(), null);
  await save({ kind: "whatsapp", value: " 00234 (801) 234-5678 " });
  assert.deepEqual(await open(), { kind: "whatsapp", value: "+2348012345678" });
  // Pages opened before contacts existed must not wipe one.
  await f.send("/manage/shop", shop);
  assert.deepEqual(await open(), { kind: "whatsapp", value: "+2348012345678" });
  for (const value of ["08012345678", "+0123456789", "+12", "+1234567890123456", "", "javascript:alert(1)", "+234801234567x", 5])
    await save({ kind: "phone", value }, 400);
  for (const value of ["shop", "a@b", "a@b.com?bcc=x@y.com", "a b@c.com", "a@b.com,c@d.com", "<a@b.com>", "a@b.com&x"])
    await save({ kind: "email", value }, 400);
  for (const contact of [{ kind: "link", value: "https://example.com" }, "x", 5, {}, []]) await save(contact, 400);
  assert.deepEqual(await open(), { kind: "whatsapp", value: "+2348012345678" });
  await save({ kind: "email", value: "hello+shop@mail.example.com" });
  assert.equal((await open()).kind, "email");
  await save(null);
  assert.equal(await open(), null);
});

test("an order note reaches the seller and the order link, trimmed and limited", async (t) => {
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  await f.send("/manage/product", { ...p, stock: null });
  const items = [{ id: p.id, cents: p.cents, quantity: 1 }];
  const { key } = await f.send(f.checkout, { items, note: "  No sugar.\nI’ll come at 5 <b>  " }, 201);
  assert.equal((await f.send("/order/" + f.till + "/" + key)).order.note, "No sugar.\nI’ll come at 5 <b>");
  assert.equal((await f.send("/manage")).orders[0].note, "No sugar.\nI’ll come at 5 <b>");
  for (const note of ["x".repeat(201), 5, {}]) await f.send(f.checkout, { items, note }, 400);
  assert.equal((await f.send("/manage")).orders.length, 1);
  for (const note of ["   ", undefined]) {
    const { key } = await f.send(f.checkout, { items, note }, 201);
    assert.ok(!("note" in (await f.send("/order/" + f.till + "/" + key)).order));
  }
});

test("only the owner can look up what a sale contained", async (t) => {
  const f = await fixture(t);
  const [p] = (await f.create()).products;
  const items = [{ id: p.id, cents: p.cents, quantity: 1 }];
  const { key } = await f.send(f.checkout, { items, note: "No sugar" }, 201);
  const { order: o } = await f.send("/order/" + f.till + "/" + key);
  const path = "/manage/sale/" + o.id;
  assert.deepEqual(await f.send(path), { lines: o.lines, note: "No sugar" });
  assert.ok(!JSON.stringify(await f.send(path)).includes(key));
  await f.send("/manage/sale/1", undefined, 404);
  assert.equal((await f.api.request(path)).status, 401);
  assert.equal((await f.api.request(path, { headers: { Authorization: "Bearer " + "1".repeat(77) } })).status, 401);
});
