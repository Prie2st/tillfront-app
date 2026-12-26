import { ErrorPopup } from "./ErrorPopup";
import { useEffect, useLayoutEffect, useId, useRef, useState, type ComponentProps, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { centsText, fromUnits } from "../lib/money";
import { waitingCount } from "../lib/store";
import { destinations, lenderView, type WorkspaceName } from "../lib/workspaces";
import { Icon } from "./Icon";
import { Logo } from "./Logo";
import { useGuide } from "./Guide";
import { HideableAmounts, HideAmounts } from "./Secret";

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
      <Logo />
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

export function SimpleHeader({ children }: { children?: ReactNode }) {
  return (
    <header className="simple-header">
      <Brand />
      <Network />
      {children}
    </header>
  );
}

const roles = [
  { name: "seller", title: "Seller", image: "advance-register", action: "Run a business",
    description: "Sell online or in person, manage orders and get cash advances." },
  { name: "lender", title: "Lender", image: "lender-shop", action: "Fund businesses",
    description: "Pool funds with other lenders and share fees as shops repay." },
] as const;

export function WorkspaceOptions({ current, close }: { current?: WorkspaceName; close?: () => void }) {
  return (
    <div className={current ? "workspace-options switching" : "workspace-options"}>
      {roles.map(({ name, title, image, action, description }) => (
        <Link
          key={name}
          to={destinations[name]}
          replace={!current}
          onClick={(event) => {
            if (name === current) event.preventDefault();
            close?.();
          }}
          aria-current={name === current ? "true" : undefined}
          className="workspace-option"
        >
          <img src={"/landing/" + image + ".webp"} width="112" height="112" alt="" />
          <span>
            <strong>{current ? title + " workspace" : action}</strong>
            <small>{description}</small>
          </span>
          {current ? <Icon name={name === current ? "check" : "next"} /> : (
            <span className="pill primary">Continue as {name} <Icon name="arrow" /></span>
          )}
        </Link>
      ))}
    </div>
  );
}

const sellerSections = [
  ["/merchant", "home", "My till"],
  ["/merchant?view=store", "shop", "Store"],
  ["/merchant?view=store&tab=Orders", "orders", "Orders"],
  ["/merchant?view=store&tab=Analytics", "analytics", "Analytics"],
  ["/merchant?view=activity", "activity", "Activity"],
  ["/merchant?view=advance", "advance", "Advances"],
  ["/merchant?view=shop", "settings", "Settings"],
] as const;

const lenderSections = [
  ["/lend", "home", "Portfolio"],
  ["/lend?view=vault", "lend", "Vault"],
  ["/lend?view=businesses", "shop", "Businesses"],
  ["/lend?view=activity", "activity", "Activity"],
] as const;

export function Workspace({ children, account, current }: {
  children: ReactNode;
  account: ReactNode;
  current: WorkspaceName;
}) {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const view = params.get("view");
  const tab = params.get("tab");
  const waiting = waitingCount.use();
  const [switching, setSwitching] = useState(false);
  const guide = useGuide(current);
  const seller = current === "seller";
  const sections = seller ? sellerSections : lenderSections;
  const active = seller
    ? (view === "store" && (tab === "Orders" || tab === "Analytics")
        ? "/merchant?view=store&tab=" + tab
        : sellerSections.find(([url]) => url === "/merchant?view=" + view)?.[0] ?? "/merchant")
    : lenderView(view) === "portfolio" ? "/lend" : "/lend?view=" + view;
  const title = seller ? "Seller" : "Lender";
  return (
    <div className="workspace">
      <aside>
        <Brand />
        <button
          className="workspace-trigger"
          onClick={() => setSwitching(true)}
          aria-label={"Switch workspace, currently " + title}
          aria-haspopup="dialog"
          aria-expanded={switching}
        >
          <Icon name={seller ? "shop" : "lend"} />
          <span>{title}<span className="desktop-label"> workspace</span></span>
          <Icon name="chevronDown" />
        </button>
        <nav aria-label={title + " workspace"}>
          {sections.map(([url, icon, label]) => (
            <Link
              key={icon}
              to={url}
              data-guide={"nav-" + (icon === "shop" && !seller ? "businesses" : icon === "shop" ? "store" : icon)}
              className={seller && ["settings", "orders", "analytics"].includes(icon) ? "wide-only" : undefined}
              aria-current={active === url ? "page" : undefined}
              data-subview={seller && icon === "shop" && view === "store" ? true : undefined}
            >
              <Icon name={icon} />
              {label}
              {seller && (icon === "orders" || icon === "shop") && waiting > 0 && (
                <span className={"badge" + (icon === "shop" ? " narrow-only" : "")} role="img" aria-label={waiting + " to prepare"}>
                  {waiting}
                </span>
              )}
            </Link>
          ))}
        </nav>
        <div className="sidebar-end">
          <Network />
          <HideAmounts />
          {guide.button}
          {account}
        </div>
      </aside>
      <div className="canvas">
        {guide.offer}
        <HideableAmounts>{children}</HideableAmounts>
      </div>
      {guide.layer}
      {switching && (
        <Dialog title="Switch workspace" close={() => setSwitching(false)}>
          <p>Your wallet stays connected in both workspaces.</p>
          <WorkspaceOptions current={current} close={() => setSwitching(false)} />
        </Dialog>
      )}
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
          <span className="muted" title={"$" + fromUnits(max, 2, 7)}>${centsText(max)} available</span>
          <button
            type="button"
            className="link"
            disabled={disabled || max <= 0n}
            onClick={() => set(centsText(max))}
          >
            Use full amount
          </button>
        </div>
      )}
    </div>
  );
}
