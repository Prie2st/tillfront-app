import { useEffect, useRef, useState, type ReactNode } from "react";
import { endSession } from "../lib/store";
import {
  connectExtension,
  demoWallet,
  forgetDemoWallet,
  prepareDemoWallet,
  rememberChoice,
  rememberedChoice,
  type Role,
  type Wallet,
} from "../lib/wallet";
import { addTrustline, hasTrustline } from "../lib/chain";
import {
  connectExistingPasskey,
  createPasskeyWallet,
  otherSite,
  PasskeyLoadError,
  restorePasskeyWallet,
} from "../lib/passkey";
import { explain } from "../lib/errors";
import { ErrorPopup, type ErrorNotice } from "./ErrorPopup";
import { Dialog, CopyButton, Icon, SimpleHeader } from "./Workspace";
import { forgetTours } from "../lib/guide";
import { shortAddr } from "../lib/money";
import { stage, tookCancel } from "../lib/approval";
import { ActionStatus, useDemoServices } from "./ui";
import { Link, useLocation } from "react-router-dom";
import { lastWorkspaceKey, activeSlotKey, type BusinessSlot } from "../lib/workspaces";

export function WalletGate({
  role,
  children,
  guest,
  onChangeSlot,
}: {
  role: Role;
  onChangeSlot?: (slot: BusinessSlot) => void;
  children: (w: Wallet, account: ReactNode, sponsorAvailable?: boolean) => ReactNode;
  guest?: (connect: ReactNode) => ReactNode;
}) {
  const { pathname } = useLocation();
  const selling = pathname.startsWith("/merchant");
  const other = role === "merchant" ? "lender" : "merchant";
  const [step, setStep] = useState<"options" | "passkey">("options");
  const [showGate, setShowGate] = useState(false);
  const [showAccount, setShowAccount] = useState(false);
  const [resetting, setResetting] = useState(false);
  const started = useRef(false);
  const addressKey = "mallow.passkey." + role;
  const [remember, setRemember] = useState(true);
  const [restoring, setRestoring] = useState(() => {
    const choice = rememberedChoice(role);
    return choice === "passkey" || choice === "demo";
  });
  const [wallet, setWallet] = useState<Wallet | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<ErrorNotice | null>(null);
  const [needsTrust, setNeedsTrust] = useState(false);
  const services = useDemoServices();
  const approval = stage.use();
  const [lost, setLost] = useState(false);

  // Offer access to the second wallet for people who used both roles before
  // the workspaces shared a connection. Never migrate or overwrite their keys.
  const alternate = onChangeSlot && (rememberedChoice(other) || localStorage.getItem("mallow.demo." + other)) && (
    <button className="plain other-wallet" disabled={!!busy || restoring} onClick={() => {
      if (wallet) endSession(wallet);
      localStorage.setItem(activeSlotKey, other);
      onChangeSlot(other);
    }}>
      Use saved {other === "merchant" ? "seller" : "lender"} wallet
    </button>
  );

  /** `saved` means we're reopening it unasked, so a failure isn't a sign-in problem. */
  async function useDemo(saved = false) {
    setError(null);
    setBusy("Opening your demo…");
    try {
      const w = demoWallet(role);
      await prepareDemoWallet(w, setBusy);
      rememberChoice(role, "demo");
      setLost(false);
      setWallet(w);
    } catch (e) {
      if (saved) setLost(true);
      else setError({ reason: explain(e, "wallet") });
    } finally {
      setRestoring(false);
      stage.set(null);
      setBusy(null);
    }
  }

  async function usePasskey(mode: "new" | "existing" | "other") {
    setError(null);
    setBusy(mode === "new" ? "Creating your passkey wallet…" : "Waiting for your passkey…");
    try {
      const w = mode === "new"
        ? await createPasskeyWallet(role, remember, () => setBusy("Passkey saved. Setting up your wallet…"))
        : await connectExistingPasskey(
            role,
            remember,
            () => setBusy("Verifying your wallet on Stellar…"),
            mode === "other" ? otherSite : undefined,
          );
      if (mode === "new" && role !== "customer") forgetTours();
      if (remember) localStorage.setItem(addressKey, w.address);
      else localStorage.removeItem(addressKey);
      rememberChoice(role, remember ? "passkey" : null);
      setWallet(w);
    } catch (e) {
      if (e instanceof PasskeyLoadError) {
        setError({
          reason: "Passkey sign-in couldn’t load.",
          action: { label: "Refresh page", run: () => window.location.reload() },
        });
      } else if (!tookCancel()) {
        setError({ reason: explain(e, "passkey") });
      }
    } finally {
      stage.set(null);
      setBusy(null);
    }
  }

  async function useExtension() {
    setError(null);
    try {
      // The wallet kit presents its own picker outside the native dialog.
      if (guest) setShowGate(false);
      setBusy("Waiting for your wallet…");
      const w = await connectExtension();
      setNeedsTrust(!(await hasTrustline(w.address)));
      setWallet(w);
    } catch (e) {
      if (guest) setShowGate(true);
      setError({ reason: explain(e, "wallet") });
    } finally {
      setBusy(null);
    }
  }

  async function enableUsdc() {
    if (!wallet) return;
    setError(null);
    setBusy("Enabling USDC…");
    try {
      await addTrustline(wallet.address, async (x) => (await wallet.signTransaction(x)).signedTxXdr);
      setNeedsTrust(false);
    } catch (e) {
      setError({ reason: explain(e) });
    } finally {
      stage.set(null);
      setBusy(null);
    }
  }

  async function restore(quiet = false) {
    if (!quiet) setRestoring(true);
    setError(null);
    try {
      const address = localStorage.getItem(addressKey);
      if (!address || rememberedChoice(role) !== "passkey") return setLost(false);
      const saved = await restorePasskeyWallet(role, address);
      // A different tab may have disconnected or switched accounts while we waited.
      if (localStorage.getItem(addressKey) !== address || rememberedChoice(role) !== "passkey") return;
      setLost(false);
      if (saved) setWallet(saved);
      else {
        localStorage.removeItem(addressKey);
        rememberChoice(role, null);
      }
    } catch (e) {
      if (e instanceof PasskeyLoadError) setError({
        reason: "Passkey sign-in couldn’t load.",
        action: { label: "Refresh page", run: () => window.location.reload() },
      });
      else setLost(true);
    } finally {
      setRestoring(false);
    }
  }

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    const choice = rememberedChoice(role);
    if (choice === "demo") void useDemo(true);
    if (choice === "passkey") void restore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [role]);

  // The saved wallet is fine, the network isn't. Keep trying while they wait.
  const reopening = useRef(false);
  const reopen = useRef(async () => {});
  reopen.current = async () => {
    if (reopening.current) return;
    reopening.current = true;
    await (rememberedChoice(role) === "demo" ? useDemo(true) : restore(true));
    reopening.current = false;
  };
  useEffect(() => {
    if (!lost) return;
    const retry = () => void (!document.hidden && reopen.current());
    const timer = setInterval(retry, 10_000);
    window.addEventListener("online", retry);
    return () => {
      clearInterval(timer);
      window.removeEventListener("online", retry);
    };
  }, [lost]);

  useEffect(() => {
    if (wallet?.kind !== "passkey" || !remember) return;
    function onStorage(event: StorageEvent) {
      if (event.key !== addressKey && event.key !== null) return;
      if (localStorage.getItem(addressKey) === wallet?.address) return;
      if (wallet && role !== "customer") endSession(wallet);
      setShowAccount(false);
      setWallet(null);
      setStep("options");
    }
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, [wallet, addressKey, remember, role]);

  function disconnect() {
    if (wallet && role !== "customer") endSession(wallet);
    if (wallet?.kind === "passkey") {
      localStorage.removeItem(addressKey);
      void wallet.disconnect?.().catch(() => {
        setError({ reason: "We couldn’t clear this browser’s saved session." });
      });
    }
    setShowAccount(false);
    setNeedsTrust(false);
    setShowGate(false);
    setStep("options");
    setError(null);
    rememberChoice(role, null);
    if (role !== "customer") localStorage.removeItem(lastWorkspaceKey);
    setWallet(null);
  }

  function resetDemo() {
    setResetting(false);
    forgetDemoWallet(role);
    disconnect();
  }

  const status = busy && (approval === "approve" ? <ActionStatus /> : (
    <p className="small muted" role="status" aria-live="polite">
      <i className="spinner" /> {busy}
    </p>
  ));
  const popup = error && <ErrorPopup {...error} dismiss={() => setError(null)} />;

  if (!wallet) {
    if (restoring && role !== "customer") return (
      <div className="entry" role="status">
        <p><i className="spinner" /> {busy || "Opening your saved wallet…"}</p>
      </div>
    );
    if (lost) {
      const reconnect = (
        <div className="choices">
          <button className="primary big" disabled={!!busy} onClick={() => reopen.current()}>Try again</button>
          <button className="plain" onClick={() => setLost(false)}>Use another wallet</button>
        </div>
      );
      const reason = "Your wallet is still saved in this browser. We’ll keep trying to reconnect.";
      if (role === "customer") return <><p className="center" role="status">We can’t reach Stellar right now. {reason}</p>{reconnect}</>;
      return (
        <>
          <SimpleHeader />
          <div className="entry">
            <div className="login" role="status">
              <img src="/till-wallet.svg" alt="" width="164" height="134" />
              <h1>We can’t reach Stellar right now</h1>
              <p>{reason}</p>
              {reconnect}
            </div>
          </div>
        </>
      );
    }
    const choices = restoring ? (
      <div className="choices">
        <p className="small muted" role="status"><i className="spinner" /> {busy || "Opening your saved wallet…"}</p>
      </div>
    ) : (
      <div className="choices" key={step}>
        {step === "options" ? (
          <>
            <button className="primary big demo-action" disabled={!!busy} onClick={() => useDemo()}>
              {rememberedChoice(role) === "demo" ? "Continue demo" : "Try the demo"}
              <Icon name="arrow" />
            </button>
            <small className="choice-hint">
              {role === "customer" && services?.faucet === false
                ? "You’ll need test USDC. Free top-ups are off on this site."
                : "We’ll set up a test wallet in this browser. No app needed."}
            </small>
            <div className="or">or</div>
            <button
              className="big"
              disabled={!!busy}
              onClick={() => {
                setStep("passkey");
                setError(null);
              }}
            >
              <Icon name="key" /> Continue with passkey
            </button>
            <button className="big" disabled={!!busy} onClick={useExtension}>
              <Icon name="browser" />
              Connect browser wallet
            </button>
            {alternate}
            <details className="small">
              <summary>Which option should I use?</summary>
              <p>A wallet holds your test balance. Choose the demo to try Mallow, or use a passkey to sign in with your device.</p>
              <p>Use Freighter, LOBSTR, xBull or another Stellar wallet set to Testnet.</p>
            </details>
          </>
        ) : (
          <>
            <p className="muted">
              Sign in with Face ID, a fingerprint or Windows Hello. {services?.sponsor === false
                ? "Passkey payments are unavailable here. Choose the demo or a browser wallet to make payments."
                : "Mallow covers the network fee for passkey payments."}
            </p>
            <label className="remember-wallet">
              <input
                type="checkbox"
                checked={remember}
                disabled={!!busy}
                onChange={(event) => setRemember(event.target.checked)}
              />
              Remember this browser for 30 days
            </label>
            <button className="primary big" disabled={!!busy} onClick={() => usePasskey("existing")}>
              Use existing passkey
            </button>
            <button className="big" disabled={!!busy || services?.sponsor === false} onClick={() => usePasskey("new")}>
              Create a passkey
            </button>
            {otherSite && (
              <button className="plain" disabled={!!busy} onClick={() => usePasskey("other")}>
                Use a passkey from {otherSite}
              </button>
            )}
            <button
              className="plain"
              disabled={!!busy}
              onClick={() => {
                setStep("options");
                setError(null);
              }}
            >
              <Icon name="back" />
              Other options
            </button>
          </>
        )}
        {status}
      </div>
    );
    if (guest)
      return guest(
        <>
          <button className="primary big" disabled={restoring || !!busy} onClick={() => setShowGate(true)}>
            {restoring ? "Opening your saved wallet…" : busy || "Get started"} <Icon name="arrow" />
          </button>
          {showGate && (
            <Dialog
              title="Connect a lending wallet"
              busy={!!busy}
              close={() => {
                setShowGate(false);
                setStep("options");
                setError(null);
              }}
            >
              {choices}
            </Dialog>
          )}
          {popup}
        </>,
      );
    if (role === "customer") return <>{choices}{popup}</>;
    return (
      <>
        <SimpleHeader>
          <Link className="pill" to="/lend">Lend <Icon name="up" /></Link>
        </SimpleHeader>
        {popup}
        <div className="entry">
          <div className="login">
            <img src="/till-wallet.svg" alt="" width="164" height="134" />
            <h1>{selling ? "Start selling" : "Welcome to Mallow"}</h1>
            <p>{selling
              ? "Take payments in person or online with test dollars (USDC). No real money moves."
              : "Use one wallet to run a shop or fund other businesses. You’ll choose a workspace next."}</p>
            {choices}
          </div>
        </div>
      </>
    );
  }

  const label =
    wallet.kind === "demo" ? "Demo wallet" : wallet.kind === "passkey" ? "Passkey wallet" : "Browser wallet";
  const account = (
    <>
      <button className="plain account" aria-label={"Manage " + label} onClick={() => setShowAccount(true)}>
        <span className="avatar">
          <Icon name="wallet" />
        </span>
        <span>
          {label}
          <small>{shortAddr(wallet.address)}</small>
        </span>
        <Icon name="next" />
      </button>
      {showAccount && (
        <Dialog
          title={resetting ? "New demo wallet" : label}
          close={() => {
            setShowAccount(false);
            setResetting(false);
          }}
        >
          {resetting ? (
            <div className="stack">
              <p>
                A new wallet leaves your test funds behind. You’ll lose access to this wallet in this browser.
                {role !== "customer" && " This includes your shop and any funds in the lending vault."}
              </p>
              <button onClick={() => setResetting(false)}>Cancel</button>
              <button className="primary" onClick={resetDemo}>
                Start over
              </button>
            </div>
          ) : (
            <>
              {selling && (
                <div className="account-links narrow-only">
                  <Link to="/merchant?view=shop" onClick={() => setShowAccount(false)}>
                    <Icon name="settings" /> Settings <Icon name="next" />
                  </Link>
                </div>
              )}
              <p className="muted small">Wallet address · Stellar testnet</p>
              <code>{wallet.address}</code>
              <div className="stack">
                <CopyButton value={wallet.address} label="Copy address" />
                {alternate}
                {wallet.kind === "demo" && <button onClick={() => setResetting(true)}>New demo wallet</button>}
                <button className="primary" onClick={disconnect}>
                  Disconnect wallet
                </button>
              </div>
            </>
          )}
        </Dialog>
      )}
    </>
  );
  if (needsTrust) {
    const enable = (
      <div className="stack">
        <p>Approve a one-time setup in your wallet so it can receive test dollars (USDC).</p>
        <button className="primary" disabled={!!busy} onClick={enableUsdc}>
          Enable USDC
        </button>
        <button disabled={!!busy} onClick={disconnect}>
          Disconnect wallet
        </button>
        {status}
        {popup}
      </div>
    );
    if (guest) return guest(enable);
    return (
      <>
        {role !== "customer" && <SimpleHeader />}
        <div className="till">{enable}</div>
      </>
    );
  }
  return children(wallet, account, services?.sponsor);
}
