import { useState } from "react";
import { Dialog, Icon, SimpleHeader } from "../components/Workspace";
import { ErrorPopup } from "../components/ErrorPopup";
import { clearWalletData } from "../lib/clearWalletData";

export function ResetWallets() {
  const [step, setStep] = useState<"start" | "confirm" | "busy" | "done" | "error">("start");
  const busy = step === "busy";

  async function reset() {
    if (step !== "confirm" || window.self !== window.top) return;
    setStep("busy");
    try {
      await clearWalletData();
      setStep("done");
    } catch {
      setStep("error");
    }
  }

  return (
    <>
      <SimpleHeader />
      <div className="entry">
        <section className="login">
          {step === "done" ? (
            <>
              <span className="success"><Icon name="check" /></span>
              <h1 role="status">Wallet data cleared</h1>
              <p>Choose “Create a passkey” to start a new wallet. Your old passkey stays in your password manager.</p>
              <a className="primary big pill" href="/merchant">Start fresh <Icon name="arrow" /></a>
            </>
          ) : (
            <>
              <img src="/till-wallet.svg" alt="" width="164" height="134" />
              <h1>Reset wallet data</h1>
              <p>Sign out of all Mallow accounts and remove saved wallets from this browser. Close your other Mallow tabs first.</p>
              <div className="choices">
                <button className="primary big" disabled={busy || window.self !== window.top} onClick={() => setStep("confirm")}>
                  Reset this browser
                </button>
                <a className="plain pill" href="/merchant">Back to my till</a>
              </div>
              <p className="small">Passkeys in your password manager, external wallets and Stellar records stay unchanged.</p>
            </>
          )}
        </section>
      </div>
      {(step === "confirm" || busy) && (
        <Dialog title="Clear wallet data?" busy={busy} close={() => setStep("start")}>
          <div className="stack">
            <p>This erases saved sign-ins, wallet connections, terminal pairing and demo keys from this browser.</p>
            <p>You’ll lose access to demo wallets and their test funds. Finish any pending transfers first.</p>
            <button className="primary big" disabled={busy} onClick={reset}>
              {busy ? "Clearing…" : "Clear wallet data"}
            </button>
            <button disabled={busy} onClick={() => setStep("start")}>Cancel</button>
          </div>
        </Dialog>
      )}
      {step === "error" && (
        <ErrorPopup reason="We couldn’t clear all wallet data. Close other Mallow tabs and try again." dismiss={() => setStep("start")} />
      )}
    </>
  );
}
