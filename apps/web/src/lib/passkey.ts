// Passkey wallets (smart accounts) via Smart Account Kit.
//
// The wallet is a smart-account contract (C-address) whose signer is a passkey
// (Face ID / fingerprint / Windows Hello / security key). It holds USDC like any
// account, but it can't pay network fees itself, so the kit sends the signed
// call to our relayer (/api/relay), which pays the fee.
//
// Loaded lazily so pages that don't use passkeys don't pay for the bundle.
import type { contract } from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { HORIZON_URL, NETWORK_PASSPHRASE, RPC_URL } from "./config";
import { approving } from "./approval";
import type { Role, Wallet } from "./wallet";

// stellar-accounts v0.8.0 account build and the testnet WebAuthn verifier, as
// published by Smart Account Kit (docs/deployments-stellar-accounts-0.8-2026-10-25.md).
export const ACCOUNT_WASM_HASH =
  import.meta.env.VITE_ACCOUNT_WASM_HASH ?? "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1";
export const WEBAUTHN_VERIFIER =
  import.meta.env.VITE_WEBAUTHN_VERIFIER ?? "CC7EKIHQP3TN4CARQDND6CEOY2UXLWWC2X5GHTD5NLAT7BG5GPZIOM3F";

type Kit = import("smart-account-kit").SmartAccountKit;

export class PasskeyLoadError extends Error {}

type WebAuthn = typeof import("@simplewebauthn/browser");

// A passkey belongs to the address it was created on. Each site lists the other
// in /.well-known/webauthn, so browsers let either one use both kinds.
const sites = ["mallowpay.vercel.app", "stellarhacks-six.vercel.app"];
/** The other address whose passkeys work here, if this is one of ours. */
export const otherSite = sites.includes(location.hostname) ? sites.find((s) => s !== location.hostname) : undefined;
/** Remembers which address a wallet's passkey belongs to. Unset means this one. */
const siteKey = (address: string) => "mallow.passkey.site." + address;

/** Passkeys made before the rename say "Tillfront" in the person's password manager. */
function relabel(userHandle: string | undefined, rpId = location.hostname) {
  const old = userHandle && /^Tillfront ([^:]+):(\d+):/.exec(Buffer.from(userHandle, "base64").toString());
  const api = PublicKeyCredential as unknown as {
    signalCurrentUserDetails?: (d: { rpId: string; userId: string; name: string; displayName: string }) => Promise<void>;
  };
  if (!old || !api.signalCurrentUserDetails) return;
  const name = `Mallow ${old[1]} — ${new Date(Number(old[2])).toLocaleString()}`;
  api.signalCurrentUserDetails({ rpId, userId: userHandle, name, displayName: name }).catch(() => {});
}

function kitConfig(storage: import("smart-account-kit").StorageAdapter, webauthn: WebAuthn, site?: string | null) {
  const { startAuthentication, startRegistration, WebAuthnAbortService } = webauthn;
  const abort = () => WebAuthnAbortService.cancelCeremony();
  return {
    // The kit's own browser calls, wrapped only to report when a prompt is open.
    webAuthn: {
      startRegistration: (o: Parameters<typeof startRegistration>[0]) => approving(() => startRegistration(o), abort),
      startAuthentication: async (o: Parameters<typeof startAuthentication>[0]) => {
        const result = await approving(() => startAuthentication(o), abort);
        relabel(result.response.userHandle, o.optionsJSON.rpId);
        return result;
      },
    },
    ...(site ? { rpId: site } : {}),
    rpcUrl: RPC_URL,
    networkPassphrase: NETWORK_PASSPHRASE,
    accountWasmHash: ACCOUNT_WASM_HASH,
    webauthnVerifierAddress: WEBAUTHN_VERIFIER,
    relayerUrl: `${window.location.origin}/api/relay`,
    storage,
    sessionExpiryMs: 30 * 24 * 60 * 60 * 1000,
    rpName: "Mallow",
  };
}

async function loadKit() {
  try {
    const [{ SmartAccountKit }, { PasskeyStorage }, webauthn] = await Promise.all([
      import("smart-account-kit"),
      import("./passkeySession"),
      import("@simplewebauthn/browser"),
    ]);
    return { SmartAccountKit, PasskeyStorage, webauthn };
  } catch (cause) {
    throw new PasskeyLoadError("Couldn’t load passkey sign-in.", { cause });
  }
}

function toWallet(k: Kit, contractId: string, storage: import("./passkeySession").PasskeyStorage): Wallet {
  return {
    kind: "passkey",
    address: contractId,
    // New Mallow wallets use the kit's initial context rule for token calls.
    signStoreAuth: (entry) => k.signAuthEntry(entry, { contextRuleIds: [0] }),
    disconnect: () => k.disconnect().finally(() => storage.close()),
    signTransaction: async () => {
      throw new Error("Passkey wallets sign through the smart account, not a transaction envelope.");
    },
    submit: async (tx: contract.AssembledTransaction<unknown>) => {
      const r = await k.signAndSubmit(tx);
      if (!r.success) throw new Error(r.error?.message ?? "Passkey transaction failed");
      return { hash: r.hash };
    },
  };
}

/** Only resume an unexpired session for this role. Never open a passkey picker here. */
export async function restorePasskeyWallet(role: Role, address: string): Promise<Wallet | null> {
  const { SmartAccountKit, PasskeyStorage, webauthn } = await loadKit();
  const storage = new PasskeyStorage(role);
  try {
    if (!(await storage.canRestore(address))) return null;
    const k = new SmartAccountKit(kitConfig(storage, webauthn, localStorage.getItem(siteKey(address))));
    const result = await k.connectWallet({ prompt: false });
    return result?.contractId === address ? toWallet(k, address, storage) : null;
  } finally {
    await storage.close();
  }
}

/** Creates a new passkey and deploys its wallet (fee paid by the relayer). */
export async function createPasskeyWallet(role: Role, remember: boolean, onSaved?: () => void): Promise<Wallet> {
  const { SmartAccountKit, PasskeyStorage, webauthn } = await loadKit();
  const storage = new PasskeyStorage(role, remember);
  try {
    const k = new SmartAccountKit(kitConfig(storage, webauthn));
    if (onSaved) k.events.once("credentialCreated", onSaved);
    const r = await k.createWallet("Mallow", role === "customer" ? "Mallow customer" : "Mallow business", { autoSubmit: true });
    if (!r.submitResult?.success) {
      throw new Error(r.submitResult?.error?.message ?? "Could not create the wallet");
    }
    return toWallet(k, r.contractId, storage);
  } finally {
    await storage.close();
  }
}

/** Keep discovery inside the SDK call that holds the fresh WebAuthn proof. */
export async function connectExistingPasskey(
  role: Role,
  remember: boolean,
  onVerifying?: () => void,
  site?: string,
): Promise<Wallet> {
  const [{ SmartAccountKit, webauthn }, { SignInStorage, findWalletReceipt }] = await Promise.all([
    loadKit(),
    import("./walletReceipt"),
  ]).catch((cause) => {
    throw new PasskeyLoadError("Couldn’t load passkey sign-in.", { cause });
  });

  const storage = new SignInStorage(
    (id) => findWalletReceipt(id, k.deployerPublicKey, NETWORK_PASSPHRASE, HORIZON_URL),
    onVerifying,
    role,
    remember,
  );
  const k: Kit = new SmartAccountKit(kitConfig(storage, webauthn, site));
  try {
    const result = await k.connectWallet({ fresh: true });
    if (!result) throw new Error("No passkey wallet found");
    if (site) localStorage.setItem(siteKey(result.contractId), site);
    else localStorage.removeItem(siteKey(result.contractId));
    return toWallet(k, result.contractId, storage);
  } finally {
    // The SDK reopens IndexedDB on demand for subsequent wallet operations.
    await storage.close();
  }
}
