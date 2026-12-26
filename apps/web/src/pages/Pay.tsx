import { ErrorPopup } from "../components/ErrorPopup";
import { Dialog, Icon, LoadState } from "../components/Workspace";
import { Faucet, Line, exact } from "../components/Actions";
import { useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { StrKey } from "@stellar/stellar-sdk";
import { WalletGate } from "../components/WalletGate";
import { ActionStatus, TxLink, useAction, usePoll } from "../components/ui";
import { CrossChainDeposit } from "../components/CrossChain";
import { send, till, usdcSwap } from "../lib/contracts";
import { DEPLOYMENT } from "../lib/config";
import { tokenBalance } from "../lib/chain";
import { toUnits } from "../lib/money";
import type { Wallet } from "../lib/wallet";
import { Local } from "../components/Local";
import { isCurrency, type Currency } from "../lib/fx";
import { readOrder } from "../lib/tillinfo";
import { tillWithName } from "../lib/store";

export function Pay({
  checkout,
}: {
  checkout?: { id: string; cents: number; name: string; expires: number; refresh: () => void };
}) {
  const { till: tillId = "", order: urlOrder = "" } = useParams();
  const order = checkout?.id ?? urlOrder;
  const [q] = useSearchParams();
  const amountText = checkout ? (checkout.cents / 100).toFixed(2) : (q.get("amount") ?? "");
  const cur = isCurrency(q.get("cur")) ? (q.get("cur") as Currency) : null;
  const valid = StrKey.isValidContract(tillId);
  const { data: info } = usePoll(async () => (valid ? tillWithName(tillId) : null), 60000, [tillId]);

  let amount: bigint | null = null;
  try {
    amount = toUnits(amountText);
  } catch {
    amount = null;
  }
  if (!valid || !/^\d+$/.test(order) || !amount || amount <= 0n) {
    return (
      <div className="welcome center">
        <h1>Payment link not valid</h1>
        <p className="muted">Ask the seller to show the QR code again.</p>
      </div>
    );
  }

  return (
    <div className="till checkout">
      {!checkout && (
        <div className="balance">
          <p className="muted small">
            Pay{" "}
            {info?.name ? (
              <b>{info.name}</b>
            ) : (
              <>
                seller’s till {tillId.slice(0, 4)}…{tillId.slice(-4)}
              </>
            )}
          </p>
          <strong>{exact(amount)}</strong>
          <p className="muted small">
            <Local units={amount} cur={cur} prefix="≈ " />
            {cur && " · "}Test USDC · Order #{order.slice(-6)}
          </p>
        </div>
      )}
      <h2 className="pay-title">Payment</h2>
      <p className="payment-note">Pay with test dollars (USDC) on Stellar. No real money moves.</p>
      <WalletGate role="customer">
        {(w, account, sponsorAvailable) => (
          <>
            <PayWith
              checkout={checkout}
              shop={checkout?.name || info?.name}
              wallet={w}
              sponsorAvailable={sponsorAvailable}
              tillId={tillId}
              order={BigInt(order)}
              amount={amount}
              cur={cur}
              tips={(info?.version ?? 1) >= 2}
            />
            {account}
          </>
        )}
      </WalletGate>
    </div>
  );
}

const TIP_CHOICES = [0, 10, 15, 20];

function PayWith({
  checkout,
  sponsorAvailable,
  shop,
  wallet,
  tillId,
  order,
  amount,
  cur,
  tips,
}: {
  checkout?: { expires: number; refresh: () => void };
  sponsorAvailable?: boolean;
  shop?: string | null;
  wallet: Wallet;
  tillId: string;
  order: bigint;
  amount: bigint;
  cur: Currency | null;
  tips: boolean;
}) {
  const cctpUsdc = DEPLOYMENT.cctp?.usdc;
  const { data, error, refresh } = usePoll(
    async () => {
      const [bal, xbal, existing] = await Promise.all([
        tokenBalance(wallet.address),
        cctpUsdc && cctpUsdc !== DEPLOYMENT.token ? tokenBalance(wallet.address, cctpUsdc) : Promise.resolve(0n),
        readOrder(tillId, order),
      ]);
      return { bal, xbal, existing };
    },
    5000,
    [wallet.address, tillId, order],
  );
  const pay = useAction();
  const [busy, lock] = useState(false);
  const [paid, setPaid] = useState<{ hash?: string; amount: bigint; tip: bigint }>();
  const [showXChain, setShowXChain] = useState(false);
  const [tipPct, setTipPct] = useState(0);
  const [customTip, setCustomTip] = useState("");

  if (!data) return <LoadState label="payment" error={error} retry={refresh} />;
  const receipt = "/receipt/" + tillId + "/" + order + (cur ? "?cur=" + cur : "");
  const payment = data.existing ?? paid;
  if (payment) {
    const mine = !!paid || data.existing?.payer === wallet.address;
    return (
      <div className="center stack confirmed" role="status">
        <span className="success">
          <Icon name="check" />
        </span>
        <h1>{mine ? "Payment complete" : "Already paid"}</h1>
        <div className="number">{exact(payment.amount + payment.tip)}</div>
        <p>
          Paid to {shop || "the seller"}
          {payment.tip > 0n ? " including a " + exact(payment.tip) + " tip" : ""}.
        </p>
        <Link className="primary pill" to={receipt}>
          View receipt <Icon name="receipt" />
        </Link>
        <TxLink hash={paid?.hash} />
      </div>
    );
  }
  if (wallet.kind === "passkey" && sponsorAvailable === false) {
    return (
      <p className="notice small" role="status">
        Passkey payments are unavailable here. Open your wallet below, disconnect it and choose the demo or a
        browser wallet to pay.
      </p>
    );
  }
  let invalid = false;
  let tip = 0n;
  if (tips) {
    if (tipPct > 0) tip = (amount * BigInt(tipPct)) / 100n;
    else if (customTip) {
      try {
        tip = toUnits(customTip);
      } catch {
        invalid = true;
      }
    }
  }
  const total = amount + tip;

  // Pay from the till's USDC if there's enough; otherwise from USDC that came
  // in over CCTP (swapped 1:1 in the same transaction on testnet).
  const swap = usdcSwap(wallet);
  const fromBridged = data.bal < total && data.xbal >= total;
  const short = data.bal < total && !fromBridged;

  async function doPay() {
    if (checkout && checkout.expires <= Date.now()) {
      checkout.refresh();
      throw new Error("This checkout has expired. Return to the shop.");
    }
    const base = { payer: wallet.address, order_id: order, amount };
    const r = fromBridged
      ? tip > 0n
        ? await send(swap!.pay_tip({ ...base, till: tillId, tip }), wallet)
        : await send(swap!.pay({ ...base, till: tillId }), wallet)
      : tip > 0n
        ? await send(till(tillId, wallet).pay_tip({ ...base, tip }), wallet)
        : await send(till(tillId, wallet).pay(base), wallet);
    setPaid({ hash: r.hash, amount, tip });
    checkout?.refresh();
    await refresh();
    return r.hash;
  }

  return (
    <div className="stack">
      {tips && (
        <div className="tips">
          <h2>
            Add a tip <small>Optional</small>
          </h2>
          <div className="tip-options">
            {TIP_CHOICES.map((p) => (
              <button
                disabled={pay.busy}
                key={p}
                aria-pressed={!customTip && tipPct === p}
                onClick={() => {
                  setTipPct(p);
                  setCustomTip("");
                }}
              >
                {p ? p + "%" : "No tip"}
              </button>
            ))}
            <input
              aria-label="Custom tip in USDC"
              disabled={pay.busy}
              inputMode="decimal"
              placeholder="Other"
              value={customTip}
              onChange={(e) => {
                setCustomTip(e.target.value);
                setTipPct(0);
              }}
            />
          </div>
          {invalid && <small className="error">Enter a valid tip.</small>}
        </div>
      )}
      <div>
        <Line label="Available in your wallet">{exact(data.bal)}</Line>
        {data.xbal > 0n && <Line label="USDC from another network">{exact(data.xbal)}</Line>}
        {tip > 0n && <Line label="Tip">{exact(tip)}</Line>}
        <Line label="Total" hint={<Local units={total} cur={cur} prefix="≈ " />}>
          {exact(total)}
        </Line>
      </div>
      {short && (
        <>
          <p role="status" className="center">
            You need {exact(total - data.bal)} more in your wallet to pay.
          </p>
          {wallet.kind !== "extension" && <Faucet primary address={wallet.address} refresh={refresh} />}
          {DEPLOYMENT.cctp && (
            <button className="link" disabled={invalid} onClick={() => setShowXChain(true)}>
              Bring USDC from another network
            </button>
          )}
        </>
      )}
      {showXChain && (
        <Dialog title="Transfer USDC" close={() => setShowXChain(false)} busy={busy}>
          <CrossChainDeposit
            wallet={wallet}
            need={total > data.xbal ? total - data.xbal : 0n}
            onBusy={lock}
            onArrived={() => void refresh()}
          />
        </Dialog>
      )}
      {!short && (
        <button
          className="primary big"
          disabled={pay.busy || invalid || !!error}
          onClick={() => pay.run(doPay, fromBridged ? "swap" : "till")}
        >
          {pay.busy ? "Paying " + exact(total) + "…" : "Pay " + exact(total)}
        </button>
      )}
      {pay.busy ? (
        <ActionStatus sending="Sending your payment…" />
      ) : (
        !short && (
          <small className="center">
            {fromBridged ? "Paying with USDC from another network. " : ""}
            {wallet.kind === "passkey" ? "Mallow covers the network fee." : "Test payment only · No card fees"}
          </small>
        )
      )}
      <details className="small receipt-details">
        <summary>What’s public about this payment?</summary>
        <p>
          Anyone can see your wallet address, the amount, any tip, the time and the shop’s till on Stellar.
          {checkout && " Your items and any note aren’t on Stellar. The shop can see them, and so can anyone with your order link."}
        </p>
      </details>
      {pay.errorPopup}
      {error && (
        <>
          <ErrorPopup reason={error} />
          <button onClick={refresh}>Retry payment check</button>
        </>
      )}
    </div>
  );
}
