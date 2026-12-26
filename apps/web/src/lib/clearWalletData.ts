import { LocalStorageKeys } from "@creit.tech/stellar-wallets-kit";

// Keep pending transfer receipts and display preferences. A wallet reset must
// never clear storage for unrelated features or revoke an external wallet.
export async function clearWalletData() {
  const keys = Object.keys(localStorage).filter((key) =>
    /^(mallow|tillfront)\.(terminal$|(demo|session|passkey|guide)\.)/.test(key),
  );
  keys.push(...Object.values(LocalStorageKeys));

  const { IndexedDBStorage } = await import("smart-account-kit");
  const { clearPasskeySessions } = await import("./passkeySession");
  await clearPasskeySessions();
  const storage = new IndexedDBStorage();
  try {
    await storage.clear();
    if (await storage.getSession() || (await storage.getAll()).length) {
      throw new Error("Wallet storage is still in use");
    }
  } finally {
    await storage.close();
  }
  for (const key of keys) localStorage.removeItem(key);
  for (const key of Object.keys(sessionStorage)) if (/^(mallow|tillfront)\.store\./.test(key)) sessionStorage.removeItem(key);
}
