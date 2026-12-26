import { useEffect } from "react";

const home = "Mallow — Point of sale on Stellar";
const seller: Record<string, string> = {
  store: "Store", activity: "Activity", advance: "Cash advances", shop: "Shop settings",
};
const lender: Record<string, string> = { vault: "Lending vault", businesses: "Businesses", activity: "Lending activity" };

/** What a page is called in browser tabs, history and screen readers. */
export function pageTitle(pathname: string, search = "") {
  const path = pathname.replace(/\/+$/, "");
  const q = new URLSearchParams(search);
  const view = q.get("view") ?? "", tab = q.get("tab");
  const [, first] = path.split("/");
  const name =
    path === "/merchant/sale" ? "New sale"
    : first === "merchant" ? (view === "store" && (tab === "Orders" || tab === "Analytics") ? tab : seller[view] ?? "My till")
    : first === "lend" ? lender[view] ?? "Lending"
    : ({ app: "Choose a workspace", s: "Shop", buy: "Checkout", pay: "Pay", receipt: "Receipt",
        terminal: "Staff terminal", reset: "Reset wallet data" } as Record<string, string>)[first];
  return name ? name + " · Mallow" : home;
}

/** Replaces the page's title once its real name has loaded. */
export function useTitle(name?: string | null) {
  useEffect(() => {
    if (name) document.title = name;
  }, [name]);
}
