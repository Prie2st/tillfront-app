import test from "node:test";
import assert from "node:assert/strict";
import { steadyFetch } from "../src/lib/steadyFetch";

const rpc = "https://rpc.example";
const ask = (method: string) => ({ method: "POST", body: JSON.stringify({ method }) });

/** Hangs `silent` times, like a server that accepts a request and never answers. */
function flaky(silent: number) {
  let calls = 0;
  const base = ((_: unknown, init?: RequestInit) => {
    if (calls++ >= silent) return Promise.resolve(new Response("answer " + calls));
    return new Promise<Response>((_, no) => init?.signal?.addEventListener("abort", () => no(init.signal!.reason)));
  }) as typeof fetch;
  return { fetch: steadyFetch(base, rpc, [20, 20, 200]), calls: () => calls };
}

test("a silent Stellar server is asked again", async () => {
  const f = flaky(2);
  assert.equal(await (await f.fetch(rpc, ask("simulateTransaction"))).text(), "answer 3");
});

test("a payment is never sent twice, and other sites are left alone", async () => {
  for (const [url, method] of [[rpc, "sendTransaction"], ["https://shop.example", "simulateTransaction"]]) {
    const f = flaky(1);
    const result = await Promise.race([f.fetch(url, ask(method)), new Promise((r) => setTimeout(r, 120, "waiting"))]);
    assert.equal(result, "waiting");
    assert.equal(f.calls(), 1);
  }
});

test("a caller that gives up isn't retried", async () => {
  const f = flaky(3);
  await assert.rejects(f.fetch(rpc, { ...ask("getEvents"), signal: AbortSignal.timeout(5) }));
  assert.equal(f.calls(), 1);
});
