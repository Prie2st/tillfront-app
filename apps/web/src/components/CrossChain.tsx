import { Icon } from "./Icon";
import { Select } from "./Workspace";
import { ErrorPopup } from "./ErrorPopup";
import { useEffect, useRef, useState } from "react";
import { TxLink } from "./ui";
import { DEPLOYMENT } from "../lib/config";
import { addTrustline, hasTrustline } from "../lib/chain";
import {
  SOURCE_CHAINS,
  burnFor,
  burnToStellar,
  clearPending,
  connectEvm,
  evmUsdcBalance,
  fastFeeBps,
  hasEvmWallet,
  loadPending,
  mintOnStellar,
  savePending,
  toCctpUnits,
  waitForAttestation,
  type SourceChain,
} from "../lib/cctp";
import { explain } from "../lib/errors";
import { exact } from "./Actions";
import { toUnits } from "../lib/money";
import type { Wallet } from "../lib/wallet";

/** CCTP amounts have 6 decimals; ours 7. */
const from6 = (v: bigint) => exact(v * 10n);

type Phase =
  | { k: "idle" }
  | { k: "busy"; text: string; burnTx?: string; chain?: SourceChain }
  | { k: "done"; mintTx: string; burnTx: string; chain: SourceChain }
  | { k: "error"; text: string; burnTx?: string; chain?: SourceChain };

/**
 * "Bring USDC from another chain": burns USDC on an EVM testnet with Circle
 * CCTP and lands it in this Stellar wallet. `need` (7 decimals) fixes the amount
 * to arrive; without it the user types one. Calls `onArrived` when it lands.
 */
export function CrossChainDeposit({
  wallet,
  need,
  onArrived,
  onBusy,
  cta = "Send",
}: {
  wallet: Wallet;
  need?: bigint;
  onArrived?: () => void;
  onBusy?: (v: boolean) => void;
  cta?: string;
}) {
  const [chainKey, setChainKey] = useState<SourceChain["key"]>("base");
  const chain = SOURCE_CHAINS.find((c) => c.key === chainKey)!;
  const [account, setAccount] = useState<`0x${string}` | null>(null);
  const [evmBal, setEvmBal] = useState<bigint | null>(null);
  const [balanceFailed, setBalanceFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const [feeBps, setFeeBps] = useState<number | null>(null);
  const [quoteFailed, setQuoteFailed] = useState(false);
  const [typed, setTyped] = useState("");
  const [phase, setPhase] = useState<Phase>({ k: "idle" });
  const resumed = useRef(false);

  const arrive7 =
    need ??
    (() => {
      try {
        return typed ? toUnits(typed) : 0n;
      } catch {
        return 0n;
      }
    })();
  const arrive = toCctpUnits(arrive7);
  const quote = feeBps === null || arrive === 0n ? null : burnFor(arrive, feeBps);

  useEffect(() => {
    let active = true;
    setFeeBps(null);
    setQuoteFailed(false);
    fastFeeBps(chain.domain)
      .then((n) => {
        if (active) setFeeBps(n);
      })
      .catch(() => {
        if (active) setQuoteFailed(true);
      });
    return () => {
      active = false;
    };
  }, [chain.domain, retry]);

  useEffect(() => {
    if (!account) return;
    let active = true;
    setEvmBal(null);
    setBalanceFailed(false);
    evmUsdcBalance(chain, account)
      .then((value) => {
        if (active) setEvmBal(value);
      })
      .catch(() => {
        if (active) setBalanceFailed(true);
      });
    return () => {
      active = false;
    };
  }, [account, chain, retry]);

  // Pick up a transfer that was in flight when the page was closed.
  useEffect(() => {
    if (resumed.current) return;
    resumed.current = true;
    const p = loadPending(wallet.address);
    if (!p) return;
    const c = SOURCE_CHAINS.find((x) => x.key === p.chainKey) ?? chain;
    setChainKey(c.key);
    void finish(c, p.txHash as `0x${string}`);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wallet.address]);

  useEffect(() => {
    onBusy?.(phase.k === "busy");
  }, [phase.k, onBusy]);
  if (!DEPLOYMENT.cctp) return null;

  async function connect() {
    try {
      setPhase({ k: "busy", text: "Connecting to your wallet…" });
      setAccount(await connectEvm(chain));
      setPhase({ k: "idle" });
    } catch (e) {
      setPhase({ k: "error", text: explain(e, "wallet") });
    }
  }

  async function finish(c: SourceChain, burnTx: `0x${string}`) {
    try {
      setPhase({
        k: "busy",
        text: "Waiting for Circle to confirm the transfer (usually under a minute)…",
        burnTx,
        chain: c,
      });
      const att = await waitForAttestation(c.domain, burnTx);
      setPhase({ k: "busy", text: "Arriving on Stellar…", burnTx, chain: c });
      const mintTx = await mintOnStellar(att);
      clearPending(wallet.address);
      setPhase({ k: "done", mintTx, burnTx, chain: c });
      onArrived?.();
    } catch (e) {
      const message = e instanceof Error ? e.message : String(e);
      // Already minted (e.g. by another tab): treat as done.
      if (/nonce|already/i.test(message)) {
        clearPending(wallet.address);
        setPhase({ k: "done", mintTx: "", burnTx, chain: c });
        onArrived?.();
        return;
      }
      setPhase({ k: "error", text: explain(e, "transfer"), burnTx, chain: c });
    }
  }

  async function send() {
    if (!account || !quote) return;
    try {
      setPhase({ k: "busy", text: "Checking your Stellar wallet…" });
      // A classic (G…) account needs a trustline to Circle's USDC to receive it.
      const usdc = DEPLOYMENT.cctp!.usdc;
      if (!(await hasTrustline(wallet.address, usdc))) {
        setPhase({ k: "busy", text: "Enabling Circle USDC on your Stellar account…" });
        await addTrustline(wallet.address, async (x) => (await wallet.signTransaction(x)).signedTxXdr, usdc);
      }
      const burnTx = await burnToStellar({
        chain,
        account,
        recipient: wallet.address,
        burn: quote.burn,
        maxFee: quote.maxFee,
        onStep: (text) => setPhase({ k: "busy", text, chain }),
      });
      savePending(wallet.address, { domain: chain.domain, txHash: burnTx, chainKey: chain.key });
      await finish(chain, burnTx);
    } catch (e) {
      setPhase({
        k: "error",
        text: explain(e, "transfer"),
      });
    }
  }

  const busy = phase.k === "busy";
  const pending = phase.k === "error" && !!phase.burnTx;
  const short = evmBal !== null && quote !== null && evmBal < quote.burn;

  if (phase.k === "done") {
    return (
      <div className="xchain">
        <p className="paid small">Arrived on Stellar ✓</p>
        <p className="small">
          <a href={phase.chain.explorer + phase.burnTx} target="_blank" rel="noreferrer">
            Sent from {phase.chain.name} <Icon name="up" />
          </a>{" "}
          · <TxLink hash={phase.mintTx || undefined} label="Received on Stellar" />
        </p>
      </div>
    );
  }

  return (
    <div className="xchain stack">
      <p>Move test USDC to Stellar through Circle CCTP. You’ll confirm the transfer in your EVM wallet.</p>
      <div className="row">
        <div className="field">
          <label htmlFor="xc-chain">From</label>
          <Select
            id="xc-chain"
            value={chainKey}
            disabled={busy || pending}
            onChange={(e) => {
              setAccount(null);
              setFeeBps(null);
              setChainKey(e.target.value as SourceChain["key"]);
              setPhase({ k: "idle" });
            }}
          >
            {SOURCE_CHAINS.map((c) => (
              <option key={c.key} value={c.key}>
                {c.name}
              </option>
            ))}
          </Select>
        </div>
        {need === undefined && (
          <div className="field">
            <label htmlFor="xc-amt">Amount (USDC)</label>
            <input
              id="xc-amt"
              inputMode="decimal"
              value={typed}
              disabled={busy || pending}
              onChange={(e) => setTyped(e.target.value)}
            />
          </div>
        )}
      </div>

      <div className="spread">
        <span>To Stellar</span>
        <b>{from6(arrive)} USDC</b>
      </div>
      {typed && !arrive && (
        <p className="error" role="alert">
          Enter a valid amount above zero.
        </p>
      )}
      {(quoteFailed || (account && balanceFailed)) && !busy && !pending && (
        <>
          <ErrorPopup reason={quoteFailed ? "We couldn’t load the transfer fee." : "We couldn’t check your wallet balance."} />
          <button className="link" onClick={() => setRetry((n) => n + 1)}>
            {quoteFailed ? "Reload fee" : "Check balance again"}
          </button>
        </>
      )}
      {!account ? (
        <>
          <button className="primary big" disabled={busy || pending || !hasEvmWallet()} onClick={connect}>
            Connect EVM wallet
          </button>
          {!hasEvmWallet() && (
            <p className="muted small">No EVM wallet detected in this browser. MetaMask or Rabby work.</p>
          )}
        </>
      ) : (
        <>
          <p className="muted small">
            <code>
              {account.slice(0, 6)}…{account.slice(-4)}
            </code>{" "}
            on {chain.name}: {evmBal === null ? "…" : `${from6(evmBal)} USDC`}
          </p>
          <button
            className="primary big"
            disabled={busy || !quote || short || evmBal === null || pending}
            onClick={send}
          >
            {busy ? "Working…" : quote ? `${cta} ${from6(quote.burn)} from ${chain.name}` : `${cta}`}
          </button>
          {quote && (
            <p className="muted small">
              {from6(arrive)} arrives on Stellar. Circle’s estimated fee is {(feeBps ?? 0) / 100}%. Any unused fee
              arrives too. No Stellar fee.
            </p>
          )}
          {short && (
            <p className="error small">
              Not enough USDC on {chain.name}. Get test USDC at{" "}
              <a href="https://faucet.circle.com" target="_blank" rel="noreferrer">
                faucet.circle.com <Icon name="up" />
              </a>
            </p>
          )}
        </>
      )}

      {phase.k === "busy" && <p className="muted small">{phase.text}</p>}
      {phase.k === "error" && (
        <>
          <ErrorPopup reason={phase.text} />
          {phase.burnTx && phase.chain && (
            <button className="link" onClick={() => finish(phase.chain!, phase.burnTx as `0x${string}`)}>
              Retry transfer confirmation
            </button>
          )}
        </>
      )}
      {phase.k === "busy" && phase.burnTx && phase.chain && (
        <p className="small">
          <a href={phase.chain.explorer + phase.burnTx} target="_blank" rel="noreferrer">
            Sent from {phase.chain.name} <Icon name="up" />
          </a>
        </p>
      )}
    </div>
  );
}
