// Two ways to sign:
//  * a browser wallet (Varial/Freighter, LOBSTR, xBull, ...) via Stellar Wallets Kit,
//  * a "demo wallet": a throwaway TESTNET key kept in this browser's localStorage,
//    so anyone can try the full flow without installing anything. Customers have a
//    separate wallet. Both business workspaces share one active storage slot.
import { Keypair, TransactionBuilder, type contract } from "@stellar/stellar-sdk";
import { StellarWalletsKit, Networks } from "@creit.tech/stellar-wallets-kit";
import { defaultModules } from "@creit.tech/stellar-wallets-kit/modules/utils";
import { approving, stage } from "./approval";
import { NETWORK_PASSPHRASE } from "./config";
import { forgetTours } from "./guide";
import { addTrustline, friendbot, hasTrustline, accountExists } from "./chain";

export type Role = "merchant" | "customer" | "lender";

export interface Wallet {
  kind: "extension" | "demo" | "passkey";
  address: string;
  signStoreAuth?: (entry: string) => Promise<string>;
  disconnect?: () => Promise<void>;
  signTransaction: (
    xdr: string,
    opts?: { networkPassphrase?: string; address?: string },
  ) => Promise<{ signedTxXdr: string; signerAddress?: string }>;
  /** Passkey wallets submit contract calls themselves (signed by the smart account, fee sponsored). */
  submit?: (tx: contract.AssembledTransaction<unknown>) => Promise<{ hash?: string }>;
}

let kitReady = false;
function kit() {
  if (!kitReady) {
    StellarWalletsKit.init({ modules: defaultModules(), network: Networks.TESTNET });
    kitReady = true;
  }
  return StellarWalletsKit;
}

export async function connectExtension(): Promise<Wallet> {
  const { address } = await kit().authModal();
  return {
    kind: "extension",
    address,
    signTransaction: (xdr, opts) =>
      approving(() => kit().signTransaction(xdr, { networkPassphrase: NETWORK_PASSPHRASE, address, ...opts })),
  };
}

const demoKey = (role: Role) => `mallow.demo.${role}`;

export function demoWallet(role: Role): Wallet {
  let secret = localStorage.getItem(demoKey(role));
  if (!secret) {
    secret = Keypair.random().secret();
    localStorage.setItem(demoKey(role), secret);
    if (role !== "customer") forgetTours();
  }
  const kp = Keypair.fromSecret(secret);
  return {
    kind: "demo",
    address: kp.publicKey(),
    signTransaction: async (xdr) => {
      const tx = TransactionBuilder.fromXDR(xdr, NETWORK_PASSPHRASE);
      tx.sign(kp);
      stage.set("sending");
      return { signedTxXdr: tx.toXDR(), signerAddress: kp.publicKey() };
    },
  };
}

/** Makes a demo wallet usable: funded with test XLM and able to hold the token. */
export async function prepareDemoWallet(w: Wallet, onStep?: (s: string) => void): Promise<void> {
  if (!(await accountExists(w.address))) {
    onStep?.("Creating testnet account…");
    await friendbot(w.address);
  }
  if (!(await hasTrustline(w.address))) {
    onStep?.("Enabling USDC…");
    await addTrustline(w.address, async (xdr) => (await w.signTransaction(xdr)).signedTxXdr);
  }
}

export function forgetDemoWallet(role: Role) {
  localStorage.removeItem(demoKey(role));
}

const sessionKey = (role: Role) => `mallow.session.${role}`;
export function rememberChoice(role: Role, kind: Wallet["kind"] | null) {
  if (kind) localStorage.setItem(sessionKey(role), kind);
  else localStorage.removeItem(sessionKey(role));
}
export function rememberedChoice(role: Role): Wallet["kind"] | null {
  return (localStorage.getItem(sessionKey(role)) as Wallet["kind"]) ?? null;
}
