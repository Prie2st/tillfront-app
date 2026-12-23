import { Client as TillClient } from "@tillfront/till";
import { Client as CapitalClient } from "@tillfront/capital";
import { Client as FactoryClient } from "@tillfront/factory";
import { Client as SwapClient } from "@tillfront/usdc-swap";
import type { contract } from "@stellar/stellar-sdk";
import { DEPLOYMENT, NETWORK_PASSPHRASE, RPC_URL } from "./config";
import type { Wallet } from "./wallet";

// The most we'd pay to get into a busy ledger (0.01 test XLM). The network only
// charges the going rate, and can drop transactions that bid the minimum.
const MAX_FEE = "100000";

// A smart-account (passkey) wallet can't be a transaction source; its calls are
// built with any funded account as source and resubmitted by the relayer.
const base = (w?: Wallet) => ({
  networkPassphrase: NETWORK_PASSPHRASE,
  rpcUrl: RPC_URL,
  ...(w && w.kind !== "passkey" ? { publicKey: w.address, signTransaction: w.signTransaction, fee: MAX_FEE } : {}),
  // Demo wallets sign at once, so a dropped transaction can expire quickly and be
  // retried. Browser wallets keep the default, since people need time to approve.
  ...(w?.kind === "demo" ? { timeoutInSeconds: 60 } : {}),
  ...(w && w.kind === "passkey" ? { publicKey: DEPLOYMENT.admin } : {}),
});

export const till = (id: string, w?: Wallet) => new TillClient({ contractId: id, ...base(w) });
export const capital = (w?: Wallet) => new CapitalClient({ contractId: DEPLOYMENT.capital, ...base(w) });
export const factory = (w?: Wallet) => new FactoryClient({ contractId: DEPLOYMENT.factory, ...base(w) });
/** Testnet USDC swap (CCTP USDC -> till token); null if not deployed or not needed. */
export const usdcSwap = (w?: Wallet) =>
  DEPLOYMENT.cctp?.swap ? new SwapClient({ contractId: DEPLOYMENT.cctp.swap, ...base(w) }) : null;

/**
 * Signs and submits a contract call. Returns the tx hash and, for browser/demo
 * wallets, the value returned by the contract (passkey submissions go through
 * the relayer, which only reports the hash).
 */
export async function send<T>(
  p: Promise<contract.AssembledTransaction<T>>,
  wallet?: Wallet,
): Promise<{ result?: T; hash?: string }> {
  const tx = await p;
  if (wallet?.submit) {
    const { hash } = await wallet.submit(tx as contract.AssembledTransaction<unknown>);
    return { hash };
  }
  try {
    const sent = await tx.signAndSend();
    return { result: sent.result, hash: sent.sendTransactionResponse?.hash };
  } catch (e) {
    // A till buckets sales by period. If a period ends between simulation and
    // execution, the call touches a key that wasn't simulated: simulate again once.
    if (!/outside of the footprint/.test(String(e))) throw e;
    await tx.simulate();
    const sent = await tx.signAndSend();
    return { result: sent.result, hash: sent.sendTransactionResponse?.hash };
  }
}
