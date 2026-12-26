import { roundedUsd } from "../src/lib/money";
import test from "node:test";
import assert from "node:assert/strict";
import { activeSlotKey, initialSlot, lastWorkspace, lastWorkspaceKey, lenderView } from "../src/lib/workspaces";
import { historyLimit, percentage, positionTotals, type VaultEvent } from "../src/lib/lending";

const saved = (items: Record<string, string>) => ({ getItem: (key: string) => items[key] ?? null });

test("both workspaces restore the same active wallet, regardless of the requested view", () => {
  const legacy = { "mallow.session.merchant": "demo", "mallow.session.lender": "passkey" };
  assert.equal(initialSlot("/lend", saved(legacy)), "lender");
  assert.equal(initialSlot("/merchant", saved(legacy)), "merchant");
  for (const path of ["/merchant", "/lend", "/app"]) {
    assert.equal(initialSlot(path, saved({ ...legacy, [activeSlotKey]: "lender" })), "lender");
    assert.equal(initialSlot(path, saved({ ...legacy, [activeSlotKey]: "merchant" })), "merchant");
  }
});

test("a single existing business wallet is reused without selecting customer credentials", () => {
  assert.equal(initialSlot("/app", saved({ "mallow.session.lender": "passkey" })), "lender");
  assert.equal(initialSlot("/lend", saved({ "mallow.demo.merchant": "present" })), "merchant");
  assert.equal(initialSlot("/app", saved({ [activeSlotKey]: "customer", "mallow.session.customer": "demo" })), "merchant");
});

test("only recognized workspace destinations and views are restored", () => {
  assert.equal(lastWorkspace(saved({})), null);
  assert.equal(lastWorkspace(saved({ [lastWorkspaceKey]: "seller" })), "seller");
  assert.equal(lastWorkspace(saved({ [lastWorkspaceKey]: "/unrelated" })), null);
  assert.equal(lenderView("store"), "portfolio");
  assert.equal(lenderView("activity"), "activity");
  assert.equal(lenderView("vault"), "vault");
  // Older links to the shops open the page that lists them now.
  assert.equal(lenderView("businesses"), "vault");
});

const event = (kind: string, lp: string, amount: string, shares: string): VaultEvent =>
  ({ kind, ledger: 1, time: "", tx: "", data: { lp, amount, shares } });

test("personal earnings include withdrawals and losses but exclude other lenders", () => {
  const events = [event("deposit", "me", "100", "90"), event("deposit", "them", "30", "27"),
    event("withdraw", "me", "50", "40")];
  assert.deepEqual(positionTotals(events, "me", 50n, 55n), { deposited: 100n, withdrawn: 50n, earnings: 5n });
  assert.equal(positionTotals(events, "me", 50n, 46n)?.earnings, -4n);
  assert.equal(positionTotals(events, "them", 27n, 30n)?.earnings, 0n);
});

test("missing, capped or unreconciled data cannot be displayed as earnings", () => {
  assert.equal(positionTotals([], "me", 1n, 1n), null);
  assert.equal(positionTotals(Array(historyLimit).fill(event("deposit", "me", "1", "1")), "me", BigInt(historyLimit), 1n), null);
  assert.equal(positionTotals([{ ...event("deposit", "me", "5", "5"), data: { lp: "me" } }], "me", 5n, 5n), null);
  assert.equal(percentage(0n, 0n), "0.00%");
  assert.equal(percentage(1n, 100000n), "<0.01%");
  assert.equal(percentage(25n, 100n), "25.00%");
});

test("portfolio and transaction amounts round once, without negative zero", () => {
  assert.equal(roundedUsd(49_999_999n), "$5.00");
  assert.equal(roundedUsd(-1n), "$0.00");
  assert.equal(roundedUsd(-50_000n), "−$0.01");
  assert.equal(roundedUsd(10_001_500_000n), "$1,000.15");
});
