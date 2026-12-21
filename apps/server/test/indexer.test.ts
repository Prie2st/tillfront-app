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
