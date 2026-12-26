// Mallow was called Tillfront, and this browser may hold wallets, carts and
// settings saved under that name. Must run before anything reads storage.
export function adoptStorage(store: Pick<Storage, "getItem" | "setItem" | "removeItem">, keys: string[]) {
  for (const key of keys) {
    if (!key.startsWith("tillfront.")) continue;
    const name = "mallow." + key.slice("tillfront.".length);
    // Never overwrite: an older tab may still be writing the previous name.
    if (store.getItem(name) !== null) continue;
    store.setItem(name, store.getItem(key)!);
    store.removeItem(key);
  }
}

if (typeof window !== "undefined") {
  for (const kind of ["localStorage", "sessionStorage"] as const) {
    try {
      adoptStorage(window[kind], Object.keys(window[kind]));
    } catch {
      /* Storage is off or full. Whatever wasn't moved stays under its old name. */
    }
  }
}
