import { ErrorPopup } from "../components/ErrorPopup";
import { Icon, CopyButton } from "../components/Workspace";
import { useEffect, useMemo, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { usePoll } from "../components/ui";
import { Local } from "../components/Local";
import { savedCurrency, type Currency } from "../lib/fx";
import { readOrder } from "../lib/tillinfo";
import { toUnits, usd } from "../lib/money";
import { request, shopUrl } from "../lib/store";

const KEYS = ["1", "2", "3", "4", "5", "6", "7", "8", "9", ".", "0", "⌫"];

/** Keypad + payment QR. Needs no wallet: used by the merchant and by paired staff phones. */
export function Register({ tillId }: { tillId: string }) {
  const { data: store } = usePoll(
    () => request<{ slug: string | null }>("/register/" + tillId),
    60_000,
    [tillId],
  );
  const cur = savedCurrency(tillId);
  const [text, setText] = useState("");
  const [charge, setCharge] = useState<{ order: bigint; amount: string } | null>(null);

  function press(k: string) {
    setText((t) => {
      if (k === "⌫") return t.slice(0, -1);
      if (t.length >= 10 || (k === "." && t.includes(".")) || (t.split(".")[1]?.length ?? 0) >= 2) return t;
      if (k === "." && !t) return "0.";
      return t === "0" && k !== "." ? k : t + k;
    });
  }
  useEffect(() => {
    if (charge) return;
    const input = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.metaKey || event.altKey || event.target instanceof HTMLInputElement) return;
      const key = event.key === "Backspace" ? "⌫" : event.key;
      if (KEYS.includes(key)) {
        event.preventDefault();
        press(key);
      }
    };
    window.addEventListener("keydown", input);
    return () => window.removeEventListener("keydown", input);
  }, [charge]);
  let valid = false;
  try {
    valid = toUnits(text || "0") > 0n;
  } catch {
    valid = false;
  }

  if (charge) {
    return (
      <Charge
        tillId={tillId}
        order={charge.order}
        amount={charge.amount}
        cur={cur}
        onDone={() => {
          setCharge(null);
          setText("");
        }}
      />
    );
  }

  return (
    <div className="register center">
      <div className="number" aria-live="polite">
        ${text || "0.00"}
      </div>
      <small>Test USDC {valid && <Local units={toUnits(text)} cur={cur} prefix="≈ " />}</small>
      <div className="keypad">
        {KEYS.map((k) => (
          <button key={k} aria-label={k === "⌫" ? "Delete digit" : undefined} onClick={() => press(k)}>
            {k === "⌫" ? <Icon name="delete" /> : k}
          </button>
        ))}
      </div>
      <button
        className="primary big"
        disabled={!valid}
        onClick={() => setCharge({ order: BigInt(Date.now()), amount: text })}
      >
        {valid ? "Request " + usd(toUnits(text)) : "Enter an amount"} <Icon name="arrow" />
      </button>
      {store?.slug && (
        <a className="link catalogue-link" href={shopUrl(store.slug)} target="_blank" rel="noopener">
          Sell from catalogue <Icon name="up" />
        </a>
      )}
    </div>
  );
}
function Charge({
  tillId,
  order,
  amount,
  cur,
  onDone,
}: {
  tillId: string;
  order: bigint;
  amount: string;
  cur: Currency | null;
  onDone: () => void;
}) {
  const url = useMemo(
    () =>
      `${window.location.origin}/pay/${tillId}/${order}?amount=${encodeURIComponent(amount)}${cur ? `&cur=${cur}` : ""}`,
    [tillId, order, amount, cur],
  );
  const { data: paid, error, refresh } = usePoll(async () => readOrder(tillId, order), 3000, [tillId, order]);

  const expected = toUnits(amount);
  if (paid)
    return (
      <div className="center stack" role="status">
        <span className="success">
          <Icon name="check" />
        </span>
        <h2>Payment received</h2>
        <div className="number">{usd(paid.amount + paid.tip)}</div>
        {paid.tip > 0n && <small>Includes a {usd(paid.tip)} tip</small>}
        {paid.amount !== expected && (
          <>
            <ErrorPopup reason="The payment amount differs from the amount charged." />
            <small>Amount charged {usd(expected)}</small>
          </>
        )}
        {paid.repaid > 0n && <p>{usd(paid.repaid)} went toward your advance.</p>}
        <a
          className="pill"
          href={"/receipt/" + tillId + "/" + order + (cur ? "?cur=" + cur : "")}
          target="_blank"
          rel="noreferrer"
        >
          View receipt
        </a>
        <button className="primary big" onClick={onDone}>
          Next sale
        </button>
      </div>
    );
  return (
    <div className="center stack">
      <div className="number">{usd(expected)}</div>
      <small>
        Test USDC <Local units={expected} cur={cur} prefix="≈ " />
      </small>
      <div className="qr">
        <QRCodeSVG title="Scan to pay" value={url} size={244} marginSize={4} />
      </div>
      {error ? (
        <>
          <ErrorPopup reason={error} />
          <button onClick={refresh}>Retry payment check</button>
        </>
      ) : (
        <span role="status">
          <i className="spinner" /> Waiting for payment
        </span>
      )}
      <CopyButton value={url} label="Copy payment link" />
      <a className="pill primary" href={url} target="_blank" rel="noreferrer">
        Open payment page <Icon name="up" />
      </a>
      <small>Ask the customer to scan this code, or share the payment link.</small>
      <details className="small"><summary>Order details</summary>Order {String(order)} · You can also save this link on an NFC sticker for tap to pay.</details>
      <button className="plain" onClick={onDone}>
        Cancel sale
      </button>
    </div>
  );
}
