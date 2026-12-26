type Fetch = typeof fetch;

/**
 * Stellar's public testnet server sometimes accepts a request and never
 * answers. Ask again after a few seconds instead of waiting on it.
 *
 * Only for questions. `sendTransaction` goes straight through, once.
 * The web app has its own copy of this file.
 */
export function steadyFetch(base: Fetch, rpcUrl: string, waits = [8_000, 8_000, 30_000]): Fetch {
  const origin = new URL(rpcUrl).origin;
  return async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : "";
    const body = init?.body;
    if (!url.startsWith(origin) || typeof body !== "string" || /"method"\s*:\s*"sendTransaction"/.test(body))
      return base(input, init);
    let failure: unknown;
    for (const [i, wait] of waits.entries()) {
      const late = AbortSignal.timeout(wait);
      try {
        const reply = await base(input, { ...init, signal: init?.signal ? AbortSignal.any([init.signal, late]) : late });
        // Read it here, so an answer that stops halfway is asked for again too.
        return new Response(await reply.arrayBuffer(), {
          status: reply.status, statusText: reply.statusText, headers: reply.headers,
        });
      } catch (e) {
        if (init?.signal?.aborted) throw e;
        failure = e;
        if (!late.aborted && i < waits.length - 1) await new Promise((r) => setTimeout(r, 400));
      }
    }
    throw failure;
  };
}
