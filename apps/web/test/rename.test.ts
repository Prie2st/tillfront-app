import test from "node:test";
import assert from "node:assert/strict";
import { adoptStorage } from "../src/lib/rename";

test("saved wallets and carts move to the new name without overwriting", () => {
  const data = new Map([
    ["tillfront.demo.merchant", "secret"],
    ["tillfront.session.merchant", "demo"],
    ["mallow.session.merchant", "passkey"],
    ["@StellarWalletsKit/x", "kept"],
  ]);
  const store = {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
  };
  for (let i = 0; i < 2; i++) adoptStorage(store, [...data.keys()]);
  assert.deepEqual(Object.fromEntries(data), {
    "mallow.demo.merchant": "secret",
    "mallow.session.merchant": "passkey",
    "tillfront.session.merchant": "demo",
    "@StellarWalletsKit/x": "kept",
  });
});
