import { ErrorPopup } from "./ErrorPopup";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { fromUnits } from "../lib/money";
import { waitingCount } from "../lib/store";
import { Icon } from "./Icon";

export { Icon };

export function Select(props: ComponentProps<"select">) {
  return (
    <span className="select-control">
      <select {...props} />
      <Icon name="chevronDown" />
    </span>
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
  ["/merchant?view=store", "shop", "Store"],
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
    <div className="workspace">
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
              {icon === "shop" && waiting > 0 && (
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
