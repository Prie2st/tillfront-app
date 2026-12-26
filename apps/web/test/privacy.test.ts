import test from "node:test";
import assert from "node:assert/strict";
import { hiddenKey, isHidden } from "../src/lib/privacy";

const saved = (items: Record<string, string>) => ({ getItem: (key: string) => items[key] ?? null });

test("amounts stay visible until someone hides them on this device", () => {
  assert.equal(isHidden(saved({})), false);
  assert.equal(isHidden(saved({ [hiddenKey]: "" })), false);
  assert.equal(isHidden(saved({ [hiddenKey]: "1" })), true);
});
