import { signal } from "./signal";

// Kept on this device only. Amounts are visible until someone hides them.
export const hiddenKey = "mallow.hideAmounts";
export const isHidden = (storage: Pick<Storage, "getItem">) => storage.getItem(hiddenKey) === "1";

function saved() {
  try {
    return isHidden(localStorage);
  } catch {
    return false;
  }
}

export const amountsHidden = signal(typeof window !== "undefined" && saved());

export function hideAmounts(hide: boolean) {
  amountsHidden.set(hide);
  try {
    if (hide) localStorage.setItem(hiddenKey, "1");
    else localStorage.removeItem(hiddenKey);
  } catch {
    /* Still applies until the page reloads. */
  }
}

// Hiding in one tab hides in the others too.
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key === hiddenKey || e.key === null) amountsHidden.set(saved());
  });
