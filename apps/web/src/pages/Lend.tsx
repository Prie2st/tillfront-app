import { SimpleHeader, Icon, Dialog, LoadState } from "../components/Workspace";
import { MoneyDialog, Line, Faucet, exact } from "../components/Actions";
import type { ReactNode } from "react";
import { useState } from "react";
import { Link, useOutletContext, useSearchParams } from "react-router-dom";
import { lenderView } from "../lib/workspaces";
import { percentage, positionTotals, vaultHistory } from "../lib/lending";
import { usePoll } from "../components/ui";
import { CrossChainDeposit } from "../components/CrossChain";
import { Businesses, VaultActivity } from "../components/VaultActivity";
import { capital, send, usdcSwap } from "../lib/contracts";
import { tokenBalance } from "../lib/chain";
import { DEPLOYMENT, EXPLORER_CONTRACT } from "../lib/config";
import { fromUnits, roundedUsd } from "../lib/money";
import { Secret, useMask } from "../components/Secret";
import type { Wallet } from "../lib/wallet";

export function Lend() {
  const wallet = useOutletContext<Wallet>();
  const view = lenderView(useSearchParams()[0].get("view"));
  if (view === "activity") return (
    <section><h1>Activity</h1><VaultActivity address={wallet.address} /></section>
  );
  if (view === "businesses") return (
    <section><h1>Businesses</h1><Businesses /></section>
  );
  return <Vault wallet={view === "portfolio" ? wallet : undefined} />;
}

export function PublicVault({ connect }: { connect: ReactNode }) {
  return (
    <>
      <SimpleHeader>
        <Link className="pill" to="/merchant">Sell <Icon name="up" /></Link>
      </SimpleHeader>
      <div className="canvas public-vault"><Vault connect={connect} /></div>
    </>
  );
}

function Vault({ wallet, connect }: { wallet?: Wallet; connect?: ReactNode }) {
  const [tab, setTab] = useState("Overview");
  const {
    data: v,
    error,
    refresh,
  } = usePoll(
    async () => {
      const c = capital();
      const [assets, cash, receivable, shares] = await Promise.all([
        c.total_assets().then((x) => BigInt(x.result)),
        c.cash().then((x) => BigInt(x.result)),
        c.receivable().then((x) => BigInt(x.result)),
        c.total_shares().then((x) => BigInt(x.result)),
      ]);
      return { assets, cash, receivable, shares };
    },
    15000,
    [],
  );
  const cfg = DEPLOYMENT.capitalConfig;

  const loading = <LoadState label="the vault" error={error} retry={refresh} />;
  if (wallet) return (
    <>
      <div className="spread">
        <h1>Portfolio</h1>
        <Link className="address" to="/lend?view=vault">View vault <Icon name="next" /></Link>
      </div>
      {v ? <Position wallet={wallet} cash={v.cash} update={refresh} /> : loading}
      {v && error && <p role="status">Showing the last known vault balance. <button className="link" onClick={refresh}>Retry</button></p>}
    </>
  );

  return (
    <>
      <div className="spread">
        <h1>Lending vault</h1>
        <a className="address vault-link" aria-label="View on Stellar" target="_blank" rel="noreferrer"
          href={EXPLORER_CONTRACT + DEPLOYMENT.capital}>
          <span>View on Stellar</span> <Icon name="up" />
        </a>
      </div>
      {v ? (
        <>
          <div className="balance">
            <span>Total in the lending pool</span>
            <strong><Secret>{roundedUsd(v.assets)}</Secret></strong>
            <small>Test USDC on Stellar</small>
          </div>
          <div className="center connect">
            <p>Pool your test dollars with other lenders to fund cash advances for shops. Cash out any time the vault has the funds.</p>
            {connect ?? <Link to="/lend" className="primary pill">Manage my position <Icon name="arrow" /></Link>}
          </div>
          {connect && (
            <div className="tabs">
              {["Overview", "Businesses", "Activity"].map((t) => (
                <button aria-pressed={tab === t} key={t} onClick={() => setTab(t)}>{t}</button>
              ))}
            </div>
          )}
          <section className="reveal" key={tab}>
            {connect && tab === "Businesses" ? <Businesses /> : connect && tab === "Activity" ? <VaultActivity /> : (
              <>
                <Line icon="wallet" label="Available cash" hint="Available for withdrawals"><Secret>{roundedUsd(v.cash)}</Secret></Line>
                <Line icon="shop" label="Lent to shops" hint="Outstanding principal"><Secret>{roundedUsd(v.receivable)}</Secret></Line>
                <Line icon="analytics" label="Vault utilization" hint="Share of funds currently lent out">
                  {percentage(v.receivable, v.assets)}
                </Line>
                <Line icon="advance" label="Growth since launch" hint="Advance fees less any losses">
                  {percentage(v.assets - v.shares, v.shares)}
                </Line>
                <p>
                  Shops pay a flat {cfg.fee_bps / 100}% fee and repay from {cfg.repay_bps / 100}% of each sale.
                  Lenders share the fees in proportion to their shares in the vault.
                </p>
              </>
            )}
          </section>
          <p className="notice small">
            <b>Vault risks</b> · This testnet vault is unaudited. Unpaid advances can cause losses. Only available
            cash can be withdrawn.
          </p>
        </>
      ) : loading}
    </>
  );
}

function Earnings({ address, shares, value }: { address: string; shares: bigint; value: bigint }) {
  const { data, error, refresh } = usePoll(async () => {
    const [events, status] = await Promise.all([
      vaultHistory(),
      fetch("/api/indexer").then((r) => r.ok ? r.json() : null),
    ]);
    const complete = status?.startLedger === DEPLOYMENT.startLedger &&
      status.indexedLedger >= status.startLedger && status.gaps?.length === 0;
    return { events, complete };
  }, 15000, [address, shares]);
  if (!data || error) return <LoadState label="earnings" error={error} retry={refresh} />;
  const totals = data.complete && positionTotals(data.events, address, shares, value);
  if (!totals) return (
    <p>We can’t verify your full deposit history yet. <Link to="/lend?view=activity">View recent transactions</Link></p>
  );
  return (
    <>
      <Line icon="down" label="Total deposited"><Secret>{roundedUsd(totals.deposited)}</Secret></Line>
      <Line icon="up" label="Total withdrawn"><Secret>{roundedUsd(totals.withdrawn)}</Secret></Line>
      <Line icon="earnings" label="Net earnings" hint="Position value plus withdrawals, less deposits">
        <Secret>{roundedUsd(totals.earnings)}</Secret>
      </Line>
      <p>As shops repay, your share of the fees increases your position value. Losses reduce it.</p>
    </>
  );
}

function Position({ wallet, cash, update }: { wallet: Wallet; cash: bigint; update: () => Promise<void> }) {
  const {
    data: p,
    error,
    refresh,
  } = usePoll(
    async () => {
      const c = capital();
      const [shares, value, total, assets, bal, xbal] = await Promise.all([
        c.shares({ lp: wallet.address }).then((x) => BigInt(x.result)),
        c.value_of({ lp: wallet.address }).then((x) => BigInt(x.result)),
        c.total_shares().then((x) => BigInt(x.result)),
        c.total_assets().then((x) => BigInt(x.result)),
        tokenBalance(wallet.address),
        DEPLOYMENT.cctp?.swap ? tokenBalance(wallet.address, DEPLOYMENT.cctp.usdc) : Promise.resolve(0n),
      ]);
      return { shares, value, total, assets, bal, xbal };
    },
    15000,
    [wallet.address],
  );

  const mask = useMask();
  const [tab, setTab] = useState("Overview");
  const [modal, show] = useState<"deposit" | "withdraw" | "bridge" | "swap" | null>(null);
  const [busy, lock] = useState(false);
  if (!p) return <LoadState label="your balance" error={error} retry={refresh} />;
  const close = () => show(null);
  const max = p.value < cash ? p.value : cash;
  const changed = () => Promise.all([refresh(), update()]);
  return (
    <>
      <div className="balance" data-guide="balance">
        <span>Your lending balance</span>
        <strong><Secret>{roundedUsd(p.value)}</Secret></strong>
        <small title={mask(exact(p.bal))}>Test USDC · <Secret>{roundedUsd(p.bal)}</Secret> in your wallet</small>
      </div>
      {error && <p role="status">Showing the last known position. <button className="link" onClick={refresh}>Retry</button></p>}
      <div className="actions">
        <button className="primary" data-guide="deposit" onClick={() => show("deposit")}>
          <Icon name="plus" />
          Deposit
        </button>
        <button data-guide="cash-out" aria-describedby="cash-out-hint" disabled={max === 0n} onClick={() => show("withdraw")}>
          <Icon name="up" />
          Withdraw
        </button>
      </div>
      <p className="small center cash-out-hint" id="cash-out-hint">
        {p.shares === 0n
          ? "Nothing to withdraw yet. Once you deposit, you can cash out here."
          : max < p.value
            ? <>You can cash out {mask(roundedUsd(max))} now. The rest is lent to shops and frees up as they repay.</>
            : "Cash out any time. Withdraw the full amount to leave."}
      </p>
      {DEPLOYMENT.cctp?.swap && (
        <div className="bridgeLinks">
          {p.xbal > 0n && <button onClick={() => show("swap")}>Deposit {mask(exact(p.xbal))} from another network</button>}
          <button className="plain" onClick={() => show("bridge")}>
            Bring USDC from another network <Icon name="next" />
          </button>
        </div>
      )}
      <div className="tabs">
        {["Overview", "Earnings"].map((t) => (
          <button key={t} data-guide={t === "Earnings" ? "earned" : undefined} aria-pressed={tab === t} onClick={() => setTab(t)}>{t}</button>
        ))}
      </div>
      <section className="reveal" key={tab}>
        {tab === "Earnings" ? <Earnings address={wallet.address} shares={p.shares} value={p.value} /> : (
          <>
            {p.shares === 0n && (
              <p className="notice">Deposit test USDC to fund cash advances for shops. You’ll earn a share of the fees as they repay.</p>
            )}
            <Line icon="wallet" guide="available" label="Available to withdraw" hint="Limited by cash in the vault"><Secret>{roundedUsd(max)}</Secret></Line>
            <Line icon="analytics" label="Your share of the vault"><Secret>{percentage(p.shares, p.total)}</Secret></Line>
            <Line icon="lend" label="Total in the vault"
              hint={<Link className="link" to="/lend?view=businesses">Explore businesses</Link>}>
              <Secret>{roundedUsd(p.assets)}</Secret>
            </Line>
            <p className="small">This testnet vault is unaudited. Unpaid advances can cause losses.</p>
          </>
        )}
      </section>
      {modal === "bridge" && (
        <Dialog title="Transfer USDC" close={close} busy={busy}>
          <CrossChainDeposit wallet={wallet} onBusy={lock} onArrived={() => void refresh()} />
        </Dialog>
      )}
      {modal === "deposit" && (
        <MoneyDialog
          title="Deposit"
          close={close}
          max={p.bal}
          domain="capital"
          action="Deposit"
          summary={() => (
            <>
              {wallet.kind !== "extension" && p.bal === 0n && (
                <Faucet address={wallet.address} refresh={refresh} />
              )}
              <p>
                Deposits fund advances for shops. Unpaid advances can cause losses and withdrawals depend on
                available cash.
              </p>
            </>
          )}
          submit={async (amount) => {
            const r = await send(capital(wallet).deposit({ lp: wallet.address, amount }), wallet);
            void changed();
            return r;
          }}
        />
      )}
      {modal === "withdraw" && (
        <MoneyDialog
          title="Withdraw"
          close={close}
          max={max}
          domain="capital"
          action="Withdraw"
          summary={(amount) => (
            <>
              <Line label="Your remaining balance">{roundedUsd(p.value > amount ? p.value - amount : 0n)}</Line>
              <p>
                {p.value <= cash
                  ? "Choose Use full amount to take everything out and leave the vault. The money goes to your wallet."
                  : "The money goes to your wallet. The vault has lent out the rest of its cash, so you can take that part out as shops repay."}
              </p>
            </>
          )}
          after={
            <p className="small">
              It’s in your wallet now. You can deposit again whenever you like.
            </p>
          }
          submit={async (amount) => {
            const shares = amount === p.value ? p.shares : (amount * p.total) / p.assets;
            if (!shares) throw Error("Amount too small to redeem a share.");
            const r = await send(capital(wallet).withdraw({ lp: wallet.address, shares }), wallet);
            void changed();
            return r;
          }}
        />
      )}
      {modal === "swap" && (
        <MoneyDialog
          title="Deposit USDC from another network"
          action="Deposit"
          domain="swap"
          close={close}
          max={p.xbal}
          initial={fromUnits(p.xbal, 2, 7).replaceAll(",", "")}
          summary={() => (
            <p>Your USDC converts one-to-one to test USDC and goes into the vault. Unpaid advances can cause losses.</p>
          )}
          submit={async (amount) => {
            const r = await send(
              usdcSwap(wallet)!.deposit({ lp: wallet.address, capital: DEPLOYMENT.capital, amount }),
              wallet,
            );
            void changed();
            return r;
          }}
        />
      )}
    </>
  );
}
