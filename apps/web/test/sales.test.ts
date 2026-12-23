import test from "node:test";
import assert from "node:assert/strict";
import { salesSummary } from "../src/lib/sales";
import type { Order } from "../../server/src/commerce/model";

const today = new Date(2026, 11, 23, 15);
const order = (cents: number, payment: Partial<Order["payment"]> | null, more: Partial<Order> = {}): Order => ({
  channel: "online",
  id: "1",
  key: "k",
  created: 0,
  expires: 0,
  lines: [{ id: "loaf", name: "Loaf", cents, quantity: 1 }],
  cents,
  payment: payment && {
    amount: String(cents * 100000),
    tip: "0",
    refunded: "0",
    timestamp: today.getTime(),
    ...payment,
  },
  fulfillment: "new",
  shortage: false,
  ...more,
});

test("tips and partial refunds change net sales, and a full refund is not a sale", () => {
  const s = salesSummary(
    [
      order(650, { tip: "13000000", refunded: "20000000" }),
      order(150, { refunded: "15000000" }, { channel: "qr" }),
      order(300, null),
    ],
    7,
    today,
  );
  assert.equal(s.net, 58000000n);
  assert.equal(s.refunds, 35000000n);
  assert.equal(s.count, 1);
  assert.equal(s.units, 1);
  assert.equal(s.qr, 0n);
  assert.deepEqual(s.top.map((p) => [p.name, p.quantity, p.cents]), [["Loaf", 1, 650]]);
});

test("each range keeps every sale in its own bar and ignores older or mismatched payments", () => {
  for (const days of [7, 30, 90]) {
    const first = new Date(2026, 11, 23 - days + 1).getTime();
    const s = salesSummary(
      [
        order(100, {}),
        order(200, { timestamp: first }, { channel: "qr" }),
        order(400, { timestamp: first - 1 }),
        order(800, { amount: "1" }),
      ],
      days,
      today,
    );
    assert.equal(s.net, 30000000n);
    assert.equal(s.qr, 20000000n);
    assert.equal(s.bars[0], 20000000n);
    assert.equal(s.bars.at(-1), 10000000n);
    assert.equal(s.bars.reduce((a, b) => a + b, 0n), s.net);
  }
});
