import { useEffect, useState, type ReactNode } from "react";
import { Navigate, Outlet, useLocation } from "react-router-dom";
import { WalletGate } from "../components/WalletGate";
import { SimpleHeader, Workspace, WorkspaceOptions } from "../components/Workspace";
import type { Wallet } from "../lib/wallet";
import { activeSlotKey, destinations, initialSlot, lastWorkspace, lastWorkspaceKey, type BusinessSlot, type WorkspaceName } from "../lib/workspaces";
import { PublicVault } from "./Lend";

// The wallet gate stays mounted across both workspaces, even for a passkey
// that the user explicitly chose not to save on this device.
export function Business() {
  const pathname = useLocation().pathname.replace(/\/+$/, "");
  const [slot, setSlot] = useState(() => initialSlot(pathname, localStorage));
  const entry = pathname === "/lend" ? "lender" : pathname === "/app" ? null : "seller";
  return (
    <WalletGate
      key={slot}
      role={slot}
      onChangeSlot={setSlot}
      guest={entry === "lender" ? (connect) => <PublicVault connect={connect} /> : undefined}
    >
      {(wallet, account) => (
        <Connected wallet={wallet} account={account} entry={entry} slot={slot} />
      )}
    </WalletGate>
  );
}

function Connected({ wallet, account, entry, slot }: {
  wallet: Wallet;
  account: ReactNode;
  entry: WorkspaceName | null;
  slot: BusinessSlot;
}) {
  useEffect(() => {
    if (entry) localStorage.setItem(lastWorkspaceKey, entry);
    localStorage.setItem(activeSlotKey, slot);
  }, [entry, slot]);

  if (!entry) return <><SimpleHeader>{account}</SimpleHeader><Outlet /></>;

  return (
    <Workspace account={account} current={entry}>
      <Outlet context={wallet} />
    </Workspace>
  );
}

export function ChooseWorkspace() {
  const last = lastWorkspace(localStorage);
  if (last) return <Navigate to={destinations[last]} replace />;
  return (
    <div className="entry">
      <section className="workspace-intro reveal">
        <h1>How will you use Tillfront?</h1>
        <p>Choose where to start. You can switch anytime with the same wallet.</p>
        <WorkspaceOptions />
      </section>
    </div>
  );
}
