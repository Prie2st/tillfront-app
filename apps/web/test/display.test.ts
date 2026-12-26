import test from "node:test";
import assert from "node:assert/strict";
import { owing, rankBusinesses } from "../src/lib/lending";
import { centsText, toUnits } from "../src/lib/money";
import { pageTitle } from "../src/lib/title";

test("available amounts read to the cent and never round to nothing", () => {
  assert.equal(centsText(29999999n), "3.00");
  assert.equal(centsText(24533000n), "2.45");
  assert.equal(centsText(123456789999n), "12345.68");
  assert.equal(centsText(12n), "0.0000012");
  assert.equal(toUnits(centsText(12n)), 12n);
});

test("lenders see active named shops first, without empty test tills", () => {
  const shop = (name: string | null, sales: string, orders = 0) => ({ name, sales, orders });
  const { listed, hidden } = rankBusinesses([
    shop(null, "0"), shop("New shop", "0"), shop("Café", "50"), shop(null, "900", 3), shop("Bakery", "99999999999999999999"),
  ]);
  assert.deepEqual(listed.map((s) => s.name), ["Bakery", "Café", null, "New shop"]);
  assert.equal(hidden, 1);
});

test("a shop owes what its latest event says", () => {
  const e = (kind: string, till: string, data: Record<string, string>) => ({ kind, ledger: 1, time: "", tx: "", data: { till, ...data } });
  const left = owing([
    e("repayment", "A", { remaining: "0" }), e("repaid_in_full", "A", { principal: "50", fee: "3" }),
    e("repayment", "B", { remaining: "40" }), e("advance", "C", { principal: "100", fee: "6" }),
    e("written_off", "D", { principal_lost: "9" }), e("advance", "D", { principal: "10", fee: "1" }), e("advance", "B", { principal: "50", fee: "3" }),
    { kind: "deposit", ledger: 1, time: "", tx: "", data: { lp: "me", amount: "5", shares: "5" } },
  ]);
  assert.deepEqual([...left], [["A", 0n], ["B", 40n], ["C", 106n], ["D", 0n]]);
});

test("each workspace screen has its own title", () => {
  assert.equal(pageTitle("/merchant/"), "My till · Mallow");
  assert.equal(pageTitle("/merchant", "?view=store&tab=Orders"), "Orders · Mallow");
  assert.equal(pageTitle("/merchant/sale"), "New sale · Mallow");
  assert.equal(pageTitle("/lend", "?view=businesses"), "Shops · Mallow");
  assert.equal(pageTitle("/lend", "?view=unknown"), "Lend to shops · Mallow");
  assert.equal(pageTitle("/"), "Mallow — Point of sale on Stellar");
});
