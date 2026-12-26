import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { openTill, placeCard, topics, tours } from "../src/lib/guide";

const terms = { fee: "6%", share: "10%", periods: "2 of the last 4", press: "Click" };

test("everything the guide points at exists on a page", () => {
  const source = ["../src/pages/", "../src/components/"]
    .flatMap((dir) => readdirSync(new URL(dir, import.meta.url)).map((f) => new URL(dir + f, import.meta.url)))
    .filter((f) => f.pathname.endsWith(".tsx"))
    .map((f) => readFileSync(f, "utf8"))
    .join("\n");
  // Tabs and sidebar links take their names from their labels.
  const derived = new Set(["earned", "earnings", "nav-businesses", "nav-store", "nav-advance"]);
  const used = [openTill(terms), ...Object.values(topics(terms)).flat().map((t) => t.show), ...Object.values(tours(terms)).flat()];
  for (const { at, to } of used) {
    assert.ok(derived.has(at) || source.includes(`data-guide="${at}"`) || source.includes(`guide="${at}"`), at);
    assert.match(to, /^\/(lend|merchant)/);
  }
});

test("a tour stays on one page, so its next stop is always there", () => {
  for (const stops of Object.values(tours(terms))) assert.equal(new Set(stops.map((s) => s.to)).size, 1);
});

test("every stop says what to press", () => {
  for (const { text } of [openTill(terms), ...Object.values(tours(terms)).flat()]) assert.match(text, /Click [A-Z]/);
});

test("the card never leaves the screen or covers what it explains", () => {
  const card = { width: 350, height: 190 };
  for (const view of [{ width: 1440, height: 900 }, { width: 390, height: 844 }, { width: 768, height: 1024 }])
    for (const target of [
      { top: 130, left: 10, width: 220, height: 44 },
      { top: 300, left: view.width - 180, width: 160, height: 52 },
      { top: view.height - 70, left: 100, width: 90, height: 60 },
    ]) {
      const { left, top } = placeCard(target, card, view);
      assert.ok(left >= 16 && left + card.width <= view.width - 16 && top >= 16 && top + card.height <= view.height - 16);
      const apart = top >= target.top + target.height || top + card.height <= target.top || left >= target.left + target.width;
      assert.ok(apart, JSON.stringify({ view, target, left, top }));
    }
  assert.ok(placeCard(null, card, { width: 390, height: 844 }).top > 0);
});
