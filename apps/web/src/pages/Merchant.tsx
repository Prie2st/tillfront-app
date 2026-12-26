import { ErrorPopup } from "../components/ErrorPopup";
import { Link, useLocation, useOutletContext, useNavigate, useSearchParams } from "react-router-dom";
import { Register } from "./Sale";
import { MerchantStore } from "./MerchantStore";
import { Icon, Dialog, LoadState } from "../components/Workspace";
import { Line, MoneyDialog, exact } from "../components/Actions";
import { useState } from "react";
import { authorize, countWaiting, request, sessionFor, StoreError, waitingCount } from "../lib/store";
import { stage, tookCancel } from "../lib/approval";

import { tillHistory } from "../lib/tillinfo";
import { ActionStatus, Progress, useAction, usePoll } from "../components/ui";
import { capital, factory, send, till } from "../lib/contracts";
import { tokenBalance } from "../lib/chain";
import { DEPLOYMENT, EXPLORER_CONTRACT } from "../lib/config";
import { fromUnits, roundedUsd, shortAddr, usd } from "../lib/money";
import type { Wallet } from "../lib/wallet";
import { ActivityCard, ShopCard } from "../components/MerchantExtras";
import { Local } from "../components/Local";
import { Secret, useHidden } from "../components/Secret";
import { savedCurrency } from "../lib/fx";

// A merchant has one till for good, so look it up once.
const tills = new Map<string, string>();
async function findTill(merchant: string) {
  const known = tills.get(merchant);
  if (known) return known;
  const id = (await factory().till_of({ merchant })).result;
  if (id) tills.set(merchant, id);
  return id;
}

export function Merchant() {
  const wallet = useOutletContext<Wallet>();
  const [query] = useSearchParams();
  const { data, error, refresh } = usePoll(
    async () => ({ id: await findTill(wallet.address) }),
    15000,
    [wallet.address],
  );
  const open = useAction();
  const view = query.get("view");
  const hasTill = !!data?.id;
  // The store screen keeps this count itself.
  usePoll(async () => {
    if (hasTill && view !== "store") await countWaiting(wallet);
  }, 30_000, [wallet, hasTill, view]);
  if (!data) return <LoadState label="your till" error={error} retry={refresh} />;
  if (!data.id)
    return (
      <div className="welcome center stack">
        <img src="/till-wallet.svg" width="150" alt="" />
        <h1>Create your till</h1>
        <p>
          Your till collects customer payments. Approve the setup once on Stellar testnet. Only you can move money from the till to your wallet.
        </p>
        <button
          className="primary big"
          data-guide="open-till"
          disabled={open.busy}
          onClick={() =>
            open.run(async () => {
              const r = await send(factory(wallet).create_till({ merchant: wallet.address }), wallet);
              await refresh();
              return r.hash;
            })
          }
        >
          {open.busy ? "Opening…" : "Open my till"} <Icon name="arrow" />
        </button>
        {open.busy && <ActionStatus sending="Setting up your till…" />}
        {open.errorPopup}
      </div>
    );
  if (view === "store") return <MerchantStore key={data.id} wallet={wallet} till={data.id} />;
  return <Dashboard wallet={wallet} tillId={data.id} />;
}
interface Snapshot {
  balance: bigint;
  idle: bigint;
  invested: bigint;
  keepIdle: bigint;
  sales: bigint;
  activePeriods: number;
  limit: bigint;
  owed: bigint;
  advance: { principal: bigint; fee: bigint; repaid: bigint } | null;
  wallet: bigint;
}

function Dashboard({ wallet, tillId }: { wallet: Wallet; tillId: string }) {
  const cfg = DEPLOYMENT.capitalConfig;
  const {
    data: s,
    error,
    refresh,
  } = usePoll<Snapshot>(
    async () => {
      const t = till(tillId);
      const c = capital();
      const [balance, idle, invested, keepIdle, stats, limit, owed, adv, walletBal] = await Promise.all([
        t.balance().then((x) => x.result),
        t.idle().then((x) => x.result),
        t.invested().then((x) => x.result),
        t.keep_idle().then((x) => x.result),
        t.sales_stats({ window: cfg.window_periods }).then((x) => x.result),
        c.limit({ till: tillId }).then((x) => x.result),
        c.owed({ till: tillId }).then((x) => x.result),
        c.advance({ till: tillId }).then((x) => x.result),
        tokenBalance(wallet.address),
      ]);
      return {
        balance: BigInt(balance),
        idle: BigInt(idle),
        invested: BigInt(invested),
        keepIdle: BigInt(keepIdle),
        sales: BigInt(stats.total),
        activePeriods: stats.active_periods,
        limit: BigInt(limit),
        owed: BigInt(owed),
        advance: adv
          ? { principal: BigInt(adv.principal), fee: BigInt(adv.fee), repaid: BigInt(adv.repaid) }
          : null,
        wallet: walletBal,
      };
    },
    10000,
    [tillId],
  );

  const hidden = useHidden();
  const [q] = useSearchParams();
  const { pathname } = useLocation();
  const nav = useNavigate();
  const view = q.get("view");
  const sale = pathname.replace(/\/$/, "") === "/merchant/sale";
  const [modal, show] = useState<"withdraw" | "yield" | null>(null);
  const [tab, setTab] = useState("Overview");
  const close = () => show(null);
  const props = { wallet, tillId, onChange: refresh };
  if (view === "activity" && !sale) return <ActivityCard {...props} />;
  if (view === "shop" && !sale) return <ShopCard {...props} />;
  if (view === "advance" && !sale)
    return s ? <AdvanceCard {...props} s={s} /> : <LoadState label="advances" error={error} retry={refresh} />;
  return (
    <>
      <div className="spread">
        <h1>My till</h1>
        <a className="address" href={EXPLORER_CONTRACT + tillId} target="_blank" rel="noreferrer">
          View on Stellar <Icon name="up" />
        </a>
      </div>
      {s ? (
        <>
          <div className="balance" data-guide="balance">
            <span>Till balance</span>
            <strong><Secret>{usd(s.balance)}</Secret></strong>
            <small>
              Test USDC {!hidden && <Local units={s.balance} cur={savedCurrency(tillId)} prefix="≈ " />}
            </small>
          </div>
          <div className="actions">
            <Link to="/merchant/sale" className="primary pill" data-guide="new-sale">
              <Icon name="plus" />
              New sale
            </Link>
            <button data-guide="withdraw" onClick={() => show("withdraw")} disabled={s.balance === 0n}>
              <Icon name="up" />
              Withdraw
            </button>
          </div>
          {error && (
            <>
              <ErrorPopup reason="We couldn’t refresh your balance." />
              <small>Showing the last known balance</small>
            </>
          )}
          <div className="tabs">
            {["Overview", "Activity", "Earnings"].map((t) => (
              <button key={t} data-guide={t.toLowerCase()} aria-pressed={t === tab} onClick={() => setTab(t)}>
                {t}
              </button>
            ))}
          </div>
          <div className="reveal" key={tab}>
            {tab === "Overview" ? (
              <>
                <SalesToday tillId={tillId} />
                <OrderQueue wallet={wallet} tillId={tillId} />
                <Line icon="till" label="Available in your till" hint="Ready to withdraw">
                  <Secret>{usd(s.idle)}</Secret>
                </Line>
                <Line
                  icon="earnings"
                  label="Earning interest in Blend"
                  hint={
                    <button className="link" onClick={() => show("yield")}>
                      Manage earnings
                    </button>
                  }
                >
                  <Secret>{usd(s.invested)}</Secret>
                </Line>
                <Line icon="advance" label={s.advance ? "Left to repay" : "Available advance"}
                  hint={<Link className="link" to="/merchant?view=advance">{s.advance ? "View repayment" : "Check eligibility"}</Link>}>
                  <Secret>{usd(s.advance ? s.owed : s.limit)}</Secret>
                </Line>
                <Line
                  icon="wallet"
                  label="Your wallet"
                  hint={"Separate from your till · " + shortAddr(wallet.address)}
                >
                  <Secret><span title={exact(s.wallet)}>{roundedUsd(s.wallet)}</span></Secret>
                </Line>
              </>
            ) : tab === "Earnings" ? (
              <>
                <Line icon="earnings" label="Earning in Blend"><Secret>{usd(s.invested)}</Secret></Line>
                <Line icon="till" label="Keep in your till"><Secret>{exact(s.keepIdle)}</Secret></Line>
                <p>Blend is a lending pool. Money above the amount you keep in your till can earn interest there. Withdrawing brings funds back automatically.</p>
                <button onClick={() => show("yield")}>Manage earnings</button>
              </>
            ) : (
              <ActivityCard {...props} compact />
            )}
          </div>
          {modal === "withdraw" && (
            <MoneyDialog
              title="Withdraw"
              close={close}
              max={s.balance}
              domain="till"
              action="Withdraw"
              summary={() => <Line label="To your wallet">{shortAddr(wallet.address)}</Line>}
              submit={async (amount) => {
                const r = await send(till(tillId, wallet).withdraw({ to: wallet.address, amount }), wallet);
                void refresh();
                return r;
              }}
            />
          )}
          {modal === "yield" && (
            <MoneyDialog
              title="Manage earnings"
              close={close}
              action="Keep in till"
              zero
              domain="till"
              initial={fromUnits(s.keepIdle, 2, 7).replaceAll(",", "")}
              summary={(value) => (
                <>
                  <p>
                    Choose how much to keep in the till. The rest goes into Blend to earn interest. You’ll approve the setting first, then the transfer.
                  </p>
                  <Line label="Target in Blend">{exact(s.balance > value ? s.balance - value : 0n)}</Line>
                </>
              )}
              submit={async (keep_idle) => {
                const r = await send(till(tillId, wallet).set_keep_idle({ keep_idle }), wallet);
                try {
                  await send(till(tillId, wallet).rebalance(), wallet);
                } catch {
                  throw new Error("Reserve saved. The rebalance failed. The keeper can rebalance it later.");
                } finally {
                  void refresh();
                }
                return r;
              }}
            />
          )}
        </>
      ) : (
        <LoadState label="your balance" error={error} retry={refresh} />
      )}
      {sale && (
        <Dialog
          title="New sale"
          close={() => {
            nav("/merchant", { replace: true });
            void refresh();
          }}
        >
          <Register tillId={tillId} />
        </Dialog>
      )}
    </>
  );
}

function SalesToday({ tillId }: { tillId: string }) {
  const { data, error, refresh } = usePoll(async () => {
    const events = await tillHistory(tillId);
    const start = new Date().setHours(0, 0, 0, 0);
    let total = 0n;
    for (const e of events) {
      if (e.time.getTime() < start) continue;
      if (e.kind === "paid") total += e.amount + e.tip;
      if (e.kind === "received") total += e.amount;
      if (e.kind === "refunded") total -= e.amount;
    }
    return total;
  }, 30_000, [tillId]);
  return (
    <Line icon="receipt" label="Today’s sales" hint="Includes tips, less refunds issued today">
      {error ? <button className="link" onClick={refresh}>Retry</button> : data === null ? "…" : <Secret>{usd(data)}</Secret>}
    </Line>
  );
}

function OrderQueue({ wallet, tillId }: { wallet: Wallet; tillId: string }) {
  const waiting = waitingCount.use();
  const [busy, lock] = useState(false);
  const [issue, warn] = useState("");
  // Only sellers with an open shop have orders to look for.
  const { data: shop } = usePoll(() => request<{ slug: string | null }>("/register/" + tillId), 300_000, [tillId]);
  async function check() {
    lock(true);
    warn("");
    try {
      await authorize(wallet, tillId);
      await countWaiting(wallet);
    } catch (e) {
      if (!tookCancel()) warn(e instanceof StoreError ? e.message : "We couldn’t check your orders. Try again.");
    } finally {
      stage.set(null);
      lock(false);
    }
  }
  if (!sessionFor(wallet)) {
    if (!shop?.slug) return null;
    return (
      <>
        <Line icon="orders" label="Orders to prepare"
          hint={issue || "Confirm it’s you to see your shop’s orders"}>
          <button className="link" disabled={busy} onClick={check}>{busy ? "Checking…" : "Check for new orders"}</button>
        </Line>
        {busy && <ActionStatus sending="Checking your orders…" />}
      </>
    );
  }
  return (
    <Line icon="orders" label="Orders to prepare"
      hint={<Link className="link" to="/merchant?view=store&tab=Orders">View orders</Link>}>
      {waiting}
    </Line>
  );
}

function AdvanceCard({
  wallet,
  tillId,
  s,
  onChange,
}: {
  wallet: Wallet;
  tillId: string;
  s: Snapshot;
  onChange: () => void;
}) {
  const [modal, show] = useState<"take" | "repay" | null>(null);
  const cfg = DEPLOYMENT.capitalConfig;
  const hidden = useHidden();
  const a = s.advance;
  return (
    <>
      <h1>Cash advances</h1>
      <div className="balance" data-guide="advance">
        <span>{a ? "Left to repay" : "Available advance"}</span>
        <strong><Secret>{exact(a ? s.owed : s.limit)}</Secret></strong>
        <small>{a ? "Automatic repayments" : "Based on recent sales"}</small>
      </div>
      {a ? (
        <>
          <button className="primary big" disabled={!s.wallet || !s.owed} onClick={() => show("repay")}>
            Repay from wallet
          </button>
          {!s.wallet && <p>Withdraw USDC from your till to make an extra repayment.</p>}
          <Line label="Repaid">
            <Secret>{exact(a.repaid)} of {exact(a.principal + a.fee)}</Secret>
          </Line>
          {!hidden && <Progress value={a.repaid} max={a.principal + a.fee} />}
          <Line label="Advance"><Secret>{exact(a.principal)}</Secret></Line>
          <Line label="Flat fee"><Secret>{exact(a.fee)}</Secret></Line>
        </>
      ) : (
        <>
          {s.limit > 0n ? (
            <button className="primary big" onClick={() => show("take")}>
              Take an advance
            </button>
          ) : (
            <p className="notice">
              To qualify, make a sale in at least {cfg.min_active_periods} of the last {cfg.window_periods} sales periods. Each period lasts {DEPLOYMENT.periodSecs / 60} minutes in test mode.
            </p>
          )}
          <Line label="Periods with sales">
            {s.activePeriods} of {cfg.window_periods}
          </Line>
          <Line label="Recent sales"><Secret>{usd(s.sales)}</Secret></Line>
          <Line label="Flat fee">{cfg.fee_bps / 100}%</Line>
        </>
      )}
      <Line label="Automatic repayment">{cfg.repay_bps / 100}% of each sale</Line>
      <Link className="pill" to="/merchant?view=activity">
        View activity <Icon name="arrow" />
      </Link>
      {modal === "repay" && (
        <MoneyDialog
          title="Repay from wallet"
          close={() => show(null)}
          action="Repay"
          domain="capital"
          max={s.wallet < s.owed ? s.wallet : s.owed}
          summary={(amount) => (
            <div>
              <Line label="From your wallet">{shortAddr(wallet.address)}</Line>
              <Line label="Left after repayment">{exact(s.owed - amount)}</Line>
              <p>Automatic repayments continue until the advance is paid off.</p>
            </div>
          )}
          submit={async (amount) => {
            const r = await send(capital(wallet).repay({ from: wallet.address, till: tillId, amount }), wallet);
            onChange();
            return r;
          }}
        />
      )}
      {modal === "take" && (
        <MoneyDialog
          title="Take an advance"
          close={() => show(null)}
          domain="capital"
          max={s.limit}
          action="Take"
          summary={(value) => {
            const fee = (value * BigInt(cfg.fee_bps)) / 10000n;
            return (
              <div>
                <Line label="Flat fee">{exact(fee)}</Line>
                <Line label="Total repayment">{exact(value + fee)}</Line>
                <p>{cfg.repay_bps / 100}% of each sale goes toward repayment.</p>
                <p className="small">
                  <b>What’s public</b> · Anyone can see your sales, this advance and its repayments on Stellar. Lenders
                  also see advances and repayments in Mallow.
                </p>
              </div>
            );
          }}
          submit={async (amount) => {
            const r = await send(capital(wallet).request_advance({ till: tillId, amount }), wallet);
            onChange();
            return r;
          }}
        />
      )}
    </>
  );
}
