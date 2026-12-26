import { strict as assert } from "node:assert";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { Contract, nativeToScVal, rpc, StrKey, xdr } from "@stellar/stellar-sdk";
import { Indexer } from "../src/indexer.js";
import { PostgresIndexer } from "../src/postgres.js";

function fixture() {
  const factory = StrKey.encodeContract(randomBytes(32));
  const capital = StrKey.encodeContract(randomBytes(32));
  const till = StrKey.encodeContract(randomBytes(32));
  const health = { oldestLedger: 1, latestLedger: 10 };
  const event = (id: string, contract: string, kind: string, topic: string, data: object) => ({
    id, contractId: new Contract(contract), ledger: 10, ledgerClosedAt: "2026-01-01T00:00:00Z",
    txHash: "hash", topic: [xdr.ScVal.scvSymbol(kind), nativeToScVal(topic)], value: nativeToScVal(data),
  });
  const created = event("1", factory, "till_created", "alice", { till });
  const payment = event("2", till, "paid", "order", { amount: 9007199254740993n, tip: 10n });
  const rpcStub = {
    fail: false,
    async getHealth() { return health; },
    async getEvents({ filters, startLedger }: {filters: {contractIds: string[]}[]; startLedger: number}) {
      assert.ok(startLedger >= health.oldestLedger);
      const core = filters[0].contractIds.includes(factory);
      if (this.fail && !core) throw new Error("till RPC failed");
      return { latestLedger: health.latestLedger, events: startLedger > 10 ? [] : [core ? created : payment] };
    },
  };
  const cfg = { factory, capital, extra: [], server: rpcStub as unknown as rpc.Server, startLedger: 10 };
  return { cfg, rpcStub, till, health, payment };
}

test("an incomplete window writes nothing and expired ledgers cannot be skipped", async (t) => {
  const { cfg, rpcStub, health, till } = fixture();
  const index = new Indexer({ ...cfg, dbPath: ":memory:" });
  t.after(() => index.db.close());
  rpcStub.fail = true;
  await assert.rejects(index.step(), /till RPC failed/);
  assert.equal(index.indexedLedger(), 0);
  assert.equal(index.status().tills, 0);
  assert.equal(index.status().events, 0);
  rpcStub.fail = false;
  await index.step();
  assert.equal(index.eventsOf(till)[0].data.order_id, "order");
  health.oldestLedger = health.latestLedger = 12;
  await assert.rejects(index.step(), /History gap: need ledger 11/);
  assert.equal(index.indexedLedger(), 10);
  assert.equal(index.status().events, 2);
});

test("a new local index starts where the RPC's history does and records what it missed", async (t) => {
  const { cfg, rpcStub, health, till } = fixture();
  // The deployment is older than anything the RPC still has.
  health.oldestLedger = 5;
  health.latestLedger = 400;
  const starts: number[] = [];
  const getEvents = rpcStub.getEvents.bind(rpcStub);
  rpcStub.getEvents = async (request) => {
    starts.push(request.startLedger);
    const core = request.filters[0].contractIds.includes(cfg.factory);
    if (rpcStub.fail) throw new Error("RPC failed");
    const { events } = await getEvents({ ...request, startLedger: 10 });
    return { latestLedger: health.latestLedger, events: request.startLedger > 200 ? [] : events.map((e) => ({ ...e, ledger: core ? 150 : 160 })) };
  };
  const index = new Indexer({ ...cfg, startLedger: 2, dbPath: ":memory:" });
  t.after(() => index.db.close());

  // A failed first read records nothing, so the next try starts over.
  rpcStub.fail = true;
  await assert.rejects(index.step(), /RPC failed/);
  assert.deepEqual(index.gaps(), []);
  assert.equal(index.indexedLedger(), 0);

  rpcStub.fail = false;
  starts.length = 0;
  assert.equal(await index.step(), true);
  assert.deepEqual([...new Set(starts)], [105]); // oldest ledger plus the safety margin
  assert.deepEqual(index.status().gaps.map((g) => ({ ...g })), [{ fromLedger: 2, toLedger: 104 }]);
  assert.equal(index.indexedLedger(), 400);
  assert.deepEqual(index.tills().map((row) => row.id), [till]);
  assert.equal(index.eventsOf(till).length, 1);

  // Once it holds data, it still refuses to skip anything.
  health.oldestLedger = 500;
  health.latestLedger = 600;
  await assert.rejects(index.step(), /History gap: need ledger 401/);
  assert.equal(index.gaps().length, 1);
});

test("Postgres rolls back failed writes, deduplicates concurrent syncs and resumes after restart",
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    const { cfg, payment, till, health } = fixture();
    const connect = () => new PostgresIndexer(cfg, process.env.TEST_DATABASE_URL!);
    const first = connect();
    const second = connect();
    try {
      // A missing transaction hash fails the event insert after the till and checkpoint writes.
      const tx = payment.txHash;
      Reflect.deleteProperty(payment, "txHash");
      await assert.rejects(first.step(), { code: "23502" });
      const status = await first.status();
      assert.equal(status.indexedLedger, 0);
      assert.equal(status.resumedFromLedger, 0);
      assert.equal(status.tills, 0);
      assert.equal(status.events, 0);
      payment.txHash = tx;
      await Promise.all([first.step(), second.step()]);
      assert.equal((await second.status()).events, 2);
    } finally {
      await Promise.all([first.close(), second.close()]);
    }

    health.oldestLedger = health.latestLedger = 11;
    const restarted = connect();
    t.after(() => restarted.close());
    await restarted.step();
    assert.equal((await restarted.status()).resumedFromLedger, 10);
    assert.equal(await restarted.indexedLedger(), 11);
    assert.deepEqual(await restarted.tillTotals(11), [
      { till, merchant: "alice", sales: "9007199254741003", tips: "10", orders: 1, refunds: "0" },
    ]);
    assert.deepEqual(await restarted.eventsOf(till, { afterLedger: 10, through: 11 }), []);
    assert.deepEqual(await restarted.eventsOf(till, { afterLedger: 0, through: 9 }), []);
    assert.equal((await restarted.latestOf(till, ["paid"], 1, 11))[0].data.order_id, "order");
    health.oldestLedger = health.latestLedger = 13;
    await assert.rejects(restarted.step(), /History gap/);
    assert.equal((await restarted.status()).resumedFromLedger, 10);
    assert.equal(await restarted.indexedLedger(), 11);
    assert.equal((await restarted.status()).events, 2);
  });

// A busy vault: one early lender and one early loan, then 300 deposits by others.
function busyVault() {
  const { cfg, health } = fixture();
  const vault = new Contract(cfg.capital);
  const shop = StrKey.encodeContract(randomBytes(32));
  const paidUp = StrKey.encodeContract(randomBytes(32));
  let n = 0;
  const event = (kind: string, topic: string, data: object) => ({
    id: String(++n).padStart(6, "0"), contractId: vault, ledger: 10 + n, ledgerClosedAt: "2026-01-01T00:00:00Z",
    txHash: "hash" + n, topic: [xdr.ScVal.scvSymbol(kind), nativeToScVal(topic)], value: nativeToScVal(data),
  });
  const events = [
    event("deposit", "early", { amount: 25n, shares: 25n }),
    event("advance", shop, { principal: 100n, fee: 6n }),
    event("advance", paidUp, { principal: 50n, fee: 3n }),
    event("repayment", shop, { amount: 10n, remaining: 96n }),
    event("repayment", paidUp, { amount: 53n, remaining: 0n }),
    event("repaid_in_full", paidUp, {}),
    event("withdraw", "early", { amount: 5n, shares: 5n }),
    ...Array.from({ length: 300 }, (_, i) => event("deposit", "other" + i, { amount: 1n, shares: 1n })),
  ];
  health.latestLedger = 10 + n;
  cfg.server = {
    getHealth: async () => health,
    getEvents: async () => ({ latestLedger: health.latestLedger, events }),
  } as unknown as rpc.Server;
  return { cfg, shop, paidUp, through: health.latestLedger };
}

const kindsOf = (events: { kind: string }[]) => events.map((e) => e.kind);

test("a busy vault can't bury a lender's own history or what a shop owes", async (t) => {
  const { cfg, shop, paidUp } = busyVault();
  const index = new Indexer({ ...cfg, dbPath: ":memory:" });
  t.after(() => index.db.close());
  await index.step();
  assert.ok(!index.latestOf(cfg.capital, ["deposit", "withdraw", "advance"], 200).some((e) => e.data.lp === "early" || e.data.till));
  assert.deepEqual(kindsOf(index.lenderEvents(cfg.capital, "early", 1000)), ["withdraw", "deposit"]);
  assert.deepEqual(kindsOf(index.lenderEvents(cfg.capital, "early", 1)), ["withdraw"]);
  assert.deepEqual(index.lenderEvents(cfg.capital, "nobody", 1000), []);
  assert.deepEqual(index.latestLoans(cfg.capital).map((e) => [e.data.till, e.kind, e.data.remaining]),
    [[paidUp, "repaid_in_full", undefined], [shop, "repayment", "96"]]);
});

test("Postgres keeps a lender's own history and what a shop owes in a busy vault",
  { skip: !process.env.TEST_DATABASE_URL }, async (t) => {
    const { cfg, shop, paidUp, through } = busyVault();
    const index = new PostgresIndexer(cfg, process.env.TEST_DATABASE_URL!);
    t.after(() => index.close());
    await index.step();
    assert.deepEqual(kindsOf(await index.lenderEvents(cfg.capital, "early", 1000, through)), ["withdraw", "deposit"]);
    assert.deepEqual(kindsOf(await index.lenderEvents(cfg.capital, "early", 1000, 12)), ["deposit"]);
    assert.deepEqual(await index.lenderEvents(cfg.capital, "nobody", 1000, through), []);
    const loans = new Map((await index.latestLoans(cfg.capital, through)).map((e) => [e.data.till, [e.kind, e.data.remaining]]));
    assert.deepEqual(loans, new Map([[shop, ["repayment", "96"]], [paidUp, ["repaid_in_full", undefined]]]));
  });
