import { useCallback, useEffect, useRef, useState } from "react";
import { ErrorPopup } from "./ErrorPopup";
import { explain, type ErrorSource } from "../lib/errors";
import { canCancel, cancelPrompt, stage, tookCancel } from "../lib/approval";
import { EXPLORER_TX } from "../lib/config";
import { Icon } from "./Workspace";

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
      {label} <Icon name="up" />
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

/**
 * Loads now, then again `ms` after each reply while the page is visible.
 * One slow reply never stacks up more requests, and an older reply never
 * replaces a newer one. Returns data, error and a manual refresh.
 */
export function usePoll<T>(load: () => Promise<T>, ms: number, deps: unknown[]) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const loadRef = useRef(load);
  loadRef.current = load;
  const started = useRef(0);
  const settled = useRef(0);
  const refresh = useCallback(async () => {
    const turn = ++started.current;
    const settle = (apply: () => void) => {
      if (turn <= settled.current) return;
      settled.current = turn;
      apply();
    };
    try {
      const result = await loadRef.current();
      settle(() => {
        setData(result);
        setError(null);
      });
    } catch (e) {
      settle(() => setError(explain(e, "load")));
    }
  }, []);
  useEffect(() => {
    let alive = true;
    let waiting = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function tick() {
      clearTimeout(timer);
      if (waiting) return;
      waiting = true;
      // Give up waiting on a connection that has gone silent.
      let limit: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([refresh(), new Promise((done) => (limit = setTimeout(done, 20_000)))]);
      clearTimeout(limit);
      waiting = false;
      if (alive && !document.hidden) timer = setTimeout(tick, ms);
    }
    const onVisibility = () => (document.hidden ? clearTimeout(timer) : void tick());
    document.addEventListener("visibilitychange", onVisibility);
    void tick();
    return () => {
      alive = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
      // Whatever is still on its way was asked for something else.
      settled.current = started.current;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  return { data, error, refresh };
}

/** Says what an action is waiting for. Device prompts can open behind other windows. */
export function ActionStatus({ sending = "Sending…" }: { sending?: string }) {
  const step = stage.use();
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    setSlow(false);
    const timer = setTimeout(() => setSlow(true), step === "approve" ? 5_000 : 15_000);
    return () => clearTimeout(timer);
  }, [step]);
  return (
    <div className="action-status" role="status">
      {step === "approve" ? (
        <span>
          <i className="spinner" /> Waiting for your approval
        </span>
      ) : (
        <>
          {step === "approved" && (
            <span>
              <Icon name="check" /> Approved
            </span>
          )}
          <span>
            <i className="spinner" /> {step ? sending : "Getting ready…"}
          </span>
        </>
      )}
      {slow && step === "approve" && (
        <>
          <small>Look for a prompt from your device or wallet. It may be behind this window.</small>
          {canCancel() && (
            <button type="button" className="link" onClick={cancelPrompt}>
              Cancel and try again
            </button>
          )}
        </>
      )}
      {slow && step !== "approve" && <small>Still working. This can take a minute. Keep this page open.</small>}
    </div>
  );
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
    stage.set(null);
    try {
      const h = await fn();
      if (h) setHash(h);
    } catch (e) {
      if (!tookCancel()) setError(explain(e, source));
    } finally {
      stage.set(null);
      setBusy(false);
    }
  }
  const errorPopup = error && <ErrorPopup reason={error} dismiss={() => setError(null)} />;
  return { busy, errorPopup, hash, run };
}
