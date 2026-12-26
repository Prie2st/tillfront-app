import { IndexedDBStorage, type StoredSession } from "smart-account-kit";
import type { Role } from "./wallet";

const roles: Role[] = ["merchant", "customer", "lender"];
const database = (role: Role) => "mallow.passkey." + role;
/** Where sessions were kept before the rename from Tillfront. */
const oldDatabase = (role: Role) => "tillfront.passkey." + role;

// The SDK has one current session per database. Keep verified credentials in
// its usual store, but don't let a checkout replace the merchant's session.
export class PasskeyStorage extends IndexedDBStorage {
  private sessions: IndexedDBStorage;

  constructor(private role: Role, private remember = true) {
    super();
    this.sessions = new IndexedDBStorage(database(role));
  }

  override getSession() {
    return this.sessions.getSession();
  }

  override saveSession(session: StoredSession) {
    return this.remember ? this.sessions.saveSession(session) : this.clearSession();
  }

  override clearSession() {
    return this.sessions.clearSession();
  }

  private async adoptOldSession() {
    const old = new IndexedDBStorage(oldDatabase(this.role));
    try {
      const session = await old.getSession();
      if (session) await this.sessions.saveSession(session);
    } finally {
      await old.close();
    }
    await IndexedDBStorage.deleteDatabase(oldDatabase(this.role)).catch(() => {});
  }

  // Carry over a matching pre-upgrade session without extending its lifetime.
  // The SDK must still verify the wallet on Stellar before it can be opened.
  async canRestore(address: string) {
    let session = await this.getSession();
    if (!session) {
      await this.adoptOldSession();
      session = await this.getSession();
    }
    if (!session) {
      const legacy = await super.getSession();
      if (!legacy || legacy.contractId !== address) return false;
      await this.sessions.saveSession(legacy);
      await super.clearSession();
      session = legacy;
    }
    if (session.contractId !== address) return false;
    if (typeof session.expiresAt !== "number" || !Number.isFinite(session.expiresAt) || session.expiresAt <= Date.now()) {
      await this.clearSession();
      return false;
    }
    return true;
  }

  override async close() {
    await Promise.all([this.sessions.close(), super.close()]);
  }
}

export async function clearPasskeySessions() {
  for (const name of roles.flatMap((role) => [database(role), oldDatabase(role)])) {
    const sessions = new IndexedDBStorage(name);
    try {
      await sessions.clearSession();
      if (await sessions.getSession()) throw new Error("Wallet storage is still in use");
    } finally {
      await sessions.close();
    }
  }
}
