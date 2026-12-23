import { Workspace, Icon, Dialog, LoadState } from "../components/Workspace";
import { MoneyDialog, Line, Faucet, exact } from "../components/Actions";
import type { ReactNode } from "react";
import { useState } from "react";
import { WalletGate } from "../components/WalletGate";
import { usePoll } from "../components/ui";
import { CrossChainDeposit } from "../components/CrossChain";
import { VaultActivity } from "../components/VaultActivity";
import { capital, send, usdcSwap } from "../lib/contracts";
import { tokenBalance } from "../lib/chain";
import { DEPLOYMENT, EXPLORER_CONTRACT } from "../lib/config";
import { fromUnits, usd } from "../lib/money";
import type { Wallet } from "../lib/wallet";

const SCALE = 1_000_000n; // share price precision

export function Lend() {
  return (
    <WalletGate role="lender" guest={(connect) => <Vault connect={connect} />}>
      {(wallet, account) => <Vault wallet={wallet} account={account} />}
    </WalletGate>
  );
}
function Vault({ wallet, account, connect }: { wallet?: Wallet; account?: ReactNode; connect?: ReactNode }) {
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
    8000,
    [],
  );
  const cfg = DEPLOYMENT.capitalConfig;
  const price = v && v.shares > 0n ? Number((v.assets * SCALE) / v.shares) / Number(SCALE) : 1;

  return (
    <Workspace account={account}>
      <div className="spread">
        <h1>Lending vault</h1>
        <a className="address" target="_blank" rel="noreferrer" href={EXPLORER_CONTRACT + DEPLOYMENT.capital}>
          View on Stellar <Icon name="up" />
        </a>
      </div>
      {v ? (
        <>
          {wallet ? (
            <Position wallet={wallet} cash={v.cash} update={refresh} />
          ) : (
            <>
              <div className="balance">
                <span>Total in the lending pool</span>
                <strong>{usd(v.assets)}</strong>
                <small>Test USDC on Stellar</small>
              </div>
              <div className="center connect">
                <p>Pool your test dollars with other lenders to fund cash advances for shops.</p>
                {connect}
              </div>
            </>
          )}
          <div className="tabs">
            {["Overview", "Merchants", "Activity"].map((t) => (
              <button aria-pressed={tab === t} key={t} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <section className="reveal" key={tab}>
            {tab === "Overview" ? (
              <>
                <Line label="Total assets">{usd(v.assets)}</Line>
                <Line label="Available cash" hint="Available for withdrawals">
                  {usd(v.cash)}
                </Line>
                <Line label="Lent to merchants">{usd(v.receivable)}</Line>
                <Line label="Share price" hint="Started at 1.0000">
                  {price.toFixed(4)}
                </Line>
                <p>
                  Deposits fund merchant advances. A flat {cfg.fee_bps / 100}% fee increases the share price as
                  merchants repay from {cfg.repay_bps / 100}% of each sale.
                </p>
              </>
            ) : (
              <VaultActivity merchants={tab === "Merchants"} />
            )}
          </section>
          <p className="notice small">
            <b>Vault risks</b> · This testnet vault is unaudited. Unpaid advances can cause losses. Only available
            cash can be withdrawn.
          </p>
        </>
      ) : (
        <LoadState label="the vault" error={error} retry={refresh} />
      )}
    </Workspace>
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
    8000,
    [wallet.address],
  );

  const [modal, show] = useState<"deposit" | "withdraw" | "bridge" | "swap" | null>(null);
  const [busy, lock] = useState(false);
  if (!p) return <LoadState label="your position" error={error} retry={refresh} />;
  const close = () => show(null);
  const max = p.value < cash ? p.value : cash;
  const changed = () => Promise.all([refresh(), update()]);
  return (
    <>
      <div className="balance">
        <span>Your position</span>
        <strong>{usd(p.value)}</strong>
        <small>
          {fromUnits(p.shares, 2, 7)} shares · {usd(p.bal)} in wallet
        </small>
      </div>
      <div className="actions">
        <button className="primary" onClick={() => show("deposit")}>
          <Icon name="plus" />
          Deposit
        </button>
        <button disabled={max === 0n} onClick={() => show("withdraw")}>
          <Icon name="up" />
          Withdraw
        </button>
      </div>
      {DEPLOYMENT.cctp?.swap && (
        <div className="bridgeLinks">
          {p.xbal > 0n && <button onClick={() => show("swap")}>Deposit {exact(p.xbal)} bridged USDC</button>}
          <button className="plain" onClick={() => show("bridge")}>
            Transfer from another chain <Icon name="next" />
          </button>
        </div>
      )}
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
                Deposits fund merchant advances. Unpaid advances can cause losses and withdrawals depend on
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
          summary={(amount) => {
            const shares = amount === p.value ? p.shares : p.assets ? (amount * p.total) / p.assets : 0n;
            return (
              <>
                <Line label="Redeem">{fromUnits(shares, 2, 7)} shares</Line>
                <p>
                  Your wallet receives the value of these shares at the current price. Withdrawals depend on vault
                  cash.
                </p>
              </>
            );
          }}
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
          title="Deposit bridged USDC"
          action="Deposit"
          domain="swap"
          close={close}
          max={p.xbal}
          initial={fromUnits(p.xbal, 2, 7).replaceAll(",", "")}
          summary={() => (
            <p>Swap Circle USDC 1:1 for test USDC and deposit into the vault. Unpaid advances can cause losses.</p>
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
