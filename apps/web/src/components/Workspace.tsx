import { ErrorPopup } from "./ErrorPopup";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { fromUnits } from "../lib/money";
import { waitingCount } from "../lib/store";

// Stroke icons sized to the same grid as the arrows on the landing page.
const paths = {
  search: "M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6",
  bag: "M5 8h14l1.5 13h-17L5 8Zm4 1V6a3 3 0 0 1 6 0v3",
  minus: "M5 12h14",
  settings: "M3 6h4m4 0h10M3 18h10m4 0h4M9 4a2 2 0 1 0 .01 0M15 16a2 2 0 1 0 .01 0",
  home: "M3 10 12 3l9 7v10a1 1 0 0 1-1 1h-5v-7H9v7H4a1 1 0 0 1-1-1Z",
  activity: "M3 12a9 9 0 1 0 9-9 9 9 0 0 0-9 9ZM12 7v5l3 2",
  advance: "M3 17l6-6 4 4 8-9m-6 0h6v6",
  shop: "M3 10 5 4h14l2 6a3 3 0 0 1-6 0 3 3 0 0 1-6 0 3 3 0 0 1-6 0ZM5 13v7h14v-7M10 20v-4h4v4",
  lend: "M2 9 12 3l10 6H2ZM5 12v6m5-6v6m4-6v6m5-6v6M3 21h18",
  wallet: "M19 8V4L5 6a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h15V8H4m16 4h-4a2 2 0 0 0 0 4h4",
  plus: "M12 4v16M4 12h16",
  arrow: "M4 12h16m-7-7 7 7-7 7",
  up: "M5 19 19 5M6 5h13v13",
  down: "M19 5 5 19m13 0H5V6",
  back: "M20 12H4m7 7-7-7 7-7",
  next: "m9 6 6 6-6 6",
  close: "M6 6l12 12M6 18 18 6",
  check: "m4 12 5 5L20 6",
  copy: "M8 8h12v13H8zM4 16V4h11",
  receipt: "M5 21V3l3 2 4-2 4 2 3-2v18l-3-2-4 2-4-2-3 2ZM9 10h6m-6 4h4",
  key: "M13 13a5.5 5.5 0 1 0-2-2L3 19v2h4v-3h3v-2Zm3-5h.01",
  demo: "M8 3h8M10 3v6L4 19q-1 2 1 2h14q2 0 1-2L14 9V3M8 14h8",
  browser: "M3 6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 9h18M7 6.5h.01M10 6.5h.01",
  delete: "M2 12l6-7h13v14H8ZM11 9l6 6m0-6-6 6",
};

export function Icon({ name }: { name: keyof typeof paths }) {
  return (
    <svg
      viewBox="0 0 24 24"
      width="20"
      height="20"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={paths[name]} />
    </svg>
  );
}

function Brand() {
  return (
    <Link to="/" className="tf-brand">
      <img src="/mark.svg" alt="" />
      Tillfront
    </Link>
  );
}

function Network() {
  return (
    <span className="network">
      <i className="tf-dot" />
      <span>Test mode</span>
    </span>
  );
}

export function SimpleHeader({ switchRole = false }: { switchRole?: boolean }) {
  return (
    <header className="simple-header">
      <Brand />
      <Network />
      {switchRole && (
        <Link className="pill" to="/lend">
          Lend <Icon name="up" />
        </Link>
      )}
    </header>
  );
}

const sections = [
  ["/merchant", "home", "My till"],
  ["/merchant?view=store", "bag", "Store"],
  ["/merchant?view=activity", "activity", "Activity"],
  ["/merchant?view=advance", "advance", "Advances"],
  ["/merchant?view=shop", "settings", "Settings"],
  ["/lend", "lend", "Lend"],
] as const;

export function Workspace({ children, account }: { children: ReactNode; account?: ReactNode }) {
  const { pathname, search } = useLocation();
  const view = new URLSearchParams(search).get("view");
  const waiting = waitingCount.use();
  const active =
    pathname === "/lend" ? "lend" : (sections.find(([href]) => href === "/merchant?view=" + view)?.[1] ?? "home");
  return (
    <div className="workspace" data-view={view || active}>
      <aside>
        <Brand />
        <nav aria-label="Workspace">
          {sections.map(([url, icon, label]) => (
            <Link
              key={icon}
              to={url}
              // Phones reach these two from the account button.
              className={icon === "settings" || icon === "lend" ? "wide-only" : undefined}
              aria-current={active === icon ? "page" : undefined}
            >
              <Icon name={icon} />
              {label}
              {icon === "bag" && waiting > 0 && (
                <span className="badge" role="img" aria-label={waiting + " to prepare"}>
                  {waiting}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <div className="sidebar-end">
          <Network />
          {account}
        </div>
      </aside>
      <div className="canvas">{children}</div>
    </div>
  );
}

export function Dialog({
  title,
  children,
  close,
  busy = false,
}: {
  title: string;
  children: ReactNode;
  close: () => void;
  busy?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  return (
    <dialog
      ref={ref}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      onClick={(e) => {
        if (e.target === ref.current && !busy) close();
      }}
    >
      <div className="dialog-body">
        <div className="spread">
          <h2 id={id}>{title}</h2>
          <button className="round" aria-label="Close" onClick={close} disabled={busy}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
    </dialog>
  );
}

export function CopyButton({ value, label }: { value: string; label: string }) {
  const [status, setStatus] = useState<"copied" | "failed" | null>(null);
  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(null), 2400);
    return () => clearTimeout(timer);
  }, [status]);
  return (
    <>
      <button
        type="button"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            setStatus("copied");
          } catch {
            setStatus("failed");
          }
        }}
      >
        <Icon name={status === "copied" ? "check" : "copy"} />
        {status === "copied" ? "Copied" : label}
      </button>
      {status === "failed" && (
        <input readOnly aria-label={label} onFocus={(e) => e.target.select()} value={value} />
      )}
    </>
  );
}

export function LoadState({ label, error, retry }: { label: string; error?: string | null; retry?: () => void }) {
  return (
    <div className="load-state" role="status">
      {error ? (
        <>
          <ErrorPopup reason={error} />
          <p>Couldn’t load {label}.</p>
          {retry && <button onClick={retry}>Try again</button>}
        </>
      ) : (
        <>
          <i className="spinner" /> Loading {label}…
        </>
      )}
    </div>
  );
}

export function Amount({
  label,
  value,
  set,
  max,
  disabled,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  max?: bigint;
  disabled?: boolean;
}) {
  const id = useId();
  return (
    <div className="amount-field">
      <label htmlFor={id}>{label}</label>
      <div className="row">
        <input
          id={id}
          placeholder="0.00"
          inputMode="decimal"
          autoComplete="off"
          value={value}
          maxLength={24}
          onChange={(e) => set(e.target.value)}
          disabled={disabled}
        />
        <b>Test USDC</b>
      </div>
      {max !== undefined && (
        <div className="spread small">
          <span className="muted">${fromUnits(max, 2, 7)} available</span>
          <button
            type="button"
            className="link"
            disabled={disabled || max <= 0n}
            onClick={() => set(fromUnits(max, 2, 7).replaceAll(",", ""))}
          >
            Use full amount
          </button>
        </div>
      )}
    </div>
  );
}
