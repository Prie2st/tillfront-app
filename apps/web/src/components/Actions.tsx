import { useState, type ReactNode } from "react";
import type { IconName } from "./Icon";
import { Amount, Dialog, Icon } from "./Workspace";
import { ActionStatus, TxLink, useAction, useDemoServices } from "./ui";
import { centsText, toUnits, fromUnits } from "../lib/money";

export function exact(units: bigint) {
  return "$" + fromUnits(units, 2, 7);
}

export function Line({
  label,
  children,
  hint,
  icon,
  guide,
}: {
  label: string;
  children: ReactNode;
  /** Lets the guide point here. */
  guide?: string;
  hint?: ReactNode;
  icon?: IconName;
}) {
  return (
    <div className="line" data-guide={guide}>
      {icon && (
        <span className="line-icon">
          <Icon name={icon} />
        </span>
      )}
      <span>
        {label}
        {hint && <small>{hint}</small>}
      </span>
      <b>{children}</b>
    </div>
  );
}

export function MoneyDialog({
  title,
  close,
  max,
  action,
  summary,
  submit,
  zero = false,
  domain,
  initial = "",
  after,
}: {
  title: string;
  close: () => void;
  max?: bigint;
  action: string;
  summary: (amount: bigint) => ReactNode;
  submit: (amount: bigint) => Promise<{ hash?: string }>;
  zero?: boolean;
  domain: "till" | "capital" | "swap";
  initial?: string;
  /** Shown once confirmed, above Done. */
  after?: ReactNode;
}) {
  const [amount, set] = useState(initial);
  const [done, setDone] = useState(false);
  const tx = useAction();
  let value = 0n,
    issue = "";
  try {
    // Balances can end in a fraction of a cent. The amount shown as available means all of it.
    value = max !== undefined && amount.trim() === centsText(max) ? max : toUnits(amount);
    if (value === 0n && !zero) issue = "Enter an amount above zero.";
    if (max !== undefined && value > max) issue = "Enter an amount within the available balance.";
  } catch {
    issue = "Enter a valid amount with up to 7 decimal places.";
  }
  const shown = value === max ? "$" + centsText(value) : exact(value);
  return (
    <Dialog title={title} busy={tx.busy} close={close}>
      {done ? (
        <div className="center stack" role="status">
          <span className="success">
            <Icon name="check" />
          </span>
          <h2>Confirmed</h2>
          <div className="number">{shown}</div>
          <TxLink hash={tx.hash} />
          {after}
          <button className="primary big" onClick={close}>
            Done
          </button>
        </div>
      ) : (
        <div className="stack">
          <Amount label="Amount" value={amount} set={set} max={max} disabled={tx.busy} />
          {amount && issue && (
            <p className="error" role="alert">
              {issue}
            </p>
          )}
          {summary(issue ? 0n : value)}
          {tx.errorPopup}
          <button
            className="primary big"
            disabled={tx.busy || !!issue}
            onClick={() =>
              tx.run(
                async () => {
                  const res = await submit(value);
                  setDone(true);
                  return res.hash;
                },
                domain,
              )
            }
          >
            {tx.busy ? "Confirming…" : action + (!issue ? " " + shown : "")}
          </button>
          {tx.busy && <ActionStatus />}
        </div>
      )}
    </Dialog>
  );
}
export function Faucet({
  address,
  refresh,
  primary,
  label = "Add $25 in test USDC",
}: {
  address: string;
  refresh: () => Promise<void>;
  primary?: boolean;
  label?: string;
}) {
  const tx = useAction();
  const services = useDemoServices();
  if (services?.faucet === false) {
    return <p className="notice small" role="status">Free test funds are unavailable here. Use a wallet that already has test USDC, or send test USDC to your wallet address.</p>;
  }
  return (
    <div className="stack">
      <button
        className={primary ? "primary big" : undefined}
        disabled={tx.busy}
        onClick={() =>
          tx.run(async () => {
            const r = await fetch("/api/faucet", {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ address }),
            });
            const j = await r.json();
            if (!r.ok) throw new Error(j.error ?? "Faucet unavailable");
            await refresh();
            return j.hash;
          }, "faucet")
        }
      >
        {tx.busy ? "Adding test funds…" : label}
      </button>
      {tx.errorPopup}
      <TxLink hash={tx.hash} />
    </div>
  );
}
