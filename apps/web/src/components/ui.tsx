import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorPopup } from "./ErrorPopup";
import { explain, type ErrorSource } from "../lib/errors";
import { EXPLORER_TX } from "../lib/config";

// Only hide a funding action when the server explicitly reports it is unavailable.
export function useDemoServices() {
  return usePoll(async () => {
    const res = await fetch("/api/health");
    if (!res.ok) return null;
    const health = await res.json();
    return { faucet: health.faucet !== null, sponsor: health.sponsor !== null };
  }, 60_000, []).data;
}

export function TxLink({ hash, label = "View transaction" }: { hash?: string; label?: string }) {
  if (!hash) return null;
  return (
    <a className="small" href={EXPLORER_TX + hash} target="_blank" rel="noreferrer">
      {label} ↗
    </a>
  );
}

export function Stat({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="stat">
      <div className="stat-label">{label}</div>
      <div className="stat-value">{value}</div>
      {hint && <div className="stat-hint">{hint}</div>}
    </div>
  );
}

export function Progress({ value, max }: { value: bigint; max: bigint }) {
  const pct = max > 0n ? Number((value * 1000n) / max) / 10 : 0;
  return (
    <div className="progress" aria-label={`${pct}%`}>
      <div style={{ width: `${Math.min(100, pct)}%` }} />
    </div>
  );
}

/** Polls `load` every `ms` while mounted. Returns data, error and a manual refresh. */
export function usePoll<T>(load: () => Promise<T>, ms: number, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const refresh = useCallback(async () => {
    try {
      setData(await loadRef.current());
      setError(null);
    } catch (e) {
      setError(explain(e, "load"));
    }
  }, []);
  useEffect(() => {
    let alive = true;
    void refresh();
    const t = setInterval(() => alive && void refresh(), ms);
    return () => {
      alive = false;
      clearInterval(t);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, refresh };
}

/** Runs an async action with busy/error/result state for a button. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [hash, setHash] = useState<string | undefined>();
  async function run(fn: () => Promise<string | undefined | void>, source: ErrorSource = "other") {
    setBusy(true);
    setError(null);
    setHash(undefined);
    try {
      const h = await fn();
      if (h) setHash(h);
    } catch (e) {
      setError(explain(e, source));
    } finally {
      setBusy(false);
    }
  }
  const errorPopup = error && <ErrorPopup reason={error} dismiss={() => setError(null)} />;
  return { busy, errorPopup, hash, run };
}
