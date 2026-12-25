import type { Role } from "./wallet";

export type BusinessSlot = Exclude<Role, "customer">;
export type WorkspaceName = "seller" | "lender";

export const destinations = { seller: "/merchant", lender: "/lend" } as const;
export const activeSlotKey = "tillfront.session.business";
export const lastWorkspaceKey = "tillfront.session.workspace";

// Old installations may have two independent wallets. Keep their original
// storage slots intact. A workspace change must never choose a different signer.
export function initialSlot(path: string, storage: Pick<Storage, "getItem">): BusinessSlot {
  const saved = storage.getItem(activeSlotKey);
  if (saved === "merchant" || saved === "lender") return saved;
  const preferred = path === "/lend" ? "lender" : "merchant";
  const other = preferred === "merchant" ? "lender" : "merchant";
  const connected = (slot: BusinessSlot) => storage.getItem("tillfront.session." + slot);
  if (connected(preferred)) return preferred;
  if (connected(other)) return other;
  return !storage.getItem("tillfront.demo." + preferred) && storage.getItem("tillfront.demo." + other)
    ? other : preferred;
}

export function lastWorkspace(storage: Pick<Storage, "getItem">) {
  const value = storage.getItem(lastWorkspaceKey);
  return value === "seller" || value === "lender" ? value : null;
}

export function lenderView(value: string | null) {
  return value === "businesses" || value === "activity" || value === "vault" ? value : "portfolio";
}
