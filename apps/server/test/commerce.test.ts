import test, { type TestContext } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Keypair, StrKey, rpc } from "@stellar/stellar-sdk";
import { commerce } from "../src/commerce/api.js";
import { CommerceDB } from "../src/commerce/storage.js";
import { commerceLedger, loginEnvelope, type Ledger, type Payment } from "../src/commerce/stellar.js";
import { available, reserve, type Order, type Shop } from "../src/commerce/model.js";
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
