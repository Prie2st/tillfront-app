// Cross-chain deposits with Circle CCTP V2: USDC on an EVM testnet -> Stellar.
//
// 1. On the EVM chain (MetaMask or any injected wallet) the user burns USDC with
//    depositForBurnWithHook. Recipient and caller are Circle's CctpForwarder on
//    Stellar; the hook data names the real Stellar recipient (Circle's rule for
//    Stellar: never mint to an account directly).
// 2. Circle's attestation service (Iris) signs the burn.
// 3. Anyone can complete it on Stellar with CctpForwarder.mint_and_forward,
//    which mints and forwards to the recipient in one call. We send that through
//    our fee relayer, so the user pays no Stellar fee.
//
// Docs: https://developers.circle.com/cctp/references/stellar
//
// viem is imported lazily: only people who use this flow download it.
import { Address, StrKey, xdr } from "@stellar/stellar-sdk";
import { DEPLOYMENT } from "./config";

export const IRIS = "https://iris-api-sandbox.circle.com";
export const STELLAR_DOMAIN = DEPLOYMENT.cctp?.domain ?? 27;
/** Fast transfer (attested at "confirmed", seconds); 2000 would be standard (finalized, ~15 min, free). */
const FAST = 1000;

// CCTP V2 testnet contracts are at the same address on every EVM testnet.
const TOKEN_MESSENGER = "0x8FE6B999Dc680CcFDD5Bf7EB0974218be2542DAA" as const;

export interface SourceChain {
  key: "base" | "ethereum" | "arbitrum";
  name: string;
  chainId: number;
  domain: number;
  usdc: `0x${string}`;
  explorer: string;
}

export const SOURCE_CHAINS: SourceChain[] = [
  {
    key: "base",
    name: "Base Sepolia",
    chainId: 84532,
    domain: 6,
    usdc: "0x036CbD53842c5426634e7929541eC2318f3dCF7e",
    explorer: "https://sepolia.basescan.org/tx/",
  },
  {
    key: "ethereum",
    name: "Ethereum Sepolia",
    chainId: 11155111,
    domain: 0,
    usdc: "0x1c7D4B196Cb0C7B01d743Fbc6116a902379C7238",
    explorer: "https://sepolia.etherscan.io/tx/",
  },
  {
    key: "arbitrum",
    name: "Arbitrum Sepolia",
    chainId: 421614,
    domain: 3,
    usdc: "0x75faf114eafb1BDbe2F0316DF893fd58CE46AA4d",
    explorer: "https://sepolia.arbiscan.io/tx/",
  },
];

const ERC20 = [
  {
    type: "function",
    name: "balanceOf",
    stateMutability: "view",
    inputs: [{ name: "a", type: "address" }],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "allowance",
    stateMutability: "view",
    inputs: [
      { name: "o", type: "address" },
      { name: "s", type: "address" },
    ],
    outputs: [{ type: "uint256" }],
  },
  {
    type: "function",
    name: "approve",
    stateMutability: "nonpayable",
    inputs: [
      { name: "s", type: "address" },
      { name: "v", type: "uint256" },
    ],
    outputs: [{ type: "bool" }],
  },
] as const;

const TOKEN_MESSENGER_ABI = [
  {
    type: "function",
    name: "depositForBurnWithHook",
    stateMutability: "nonpayable",
    inputs: [
      { name: "amount", type: "uint256" },
      { name: "destinationDomain", type: "uint32" },
      { name: "mintRecipient", type: "bytes32" },
      { name: "burnToken", type: "address" },
      { name: "destinationCaller", type: "bytes32" },
      { name: "maxFee", type: "uint256" },
      { name: "minFinalityThreshold", type: "uint32" },
      { name: "hookData", type: "bytes" },
    ],
    outputs: [],
  },
] as const;

const hex = (b: Uint8Array) => Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
const unhex = (h: string) => Uint8Array.from((h.replace(/^0x/, "").match(/../g) ?? []).map((x) => parseInt(x, 16)));

/** A Stellar contract id as the raw 32 bytes CCTP uses. */
export function contractBytes32(contractId: string): `0x${string}` {
  return `0x${hex(StrKey.decodeContract(contractId))}`;
}

/**
 * Hook data for CctpForwarder: 24 zero bytes, version (u32 BE, 0), length (u32
 * BE), then the recipient's strkey (G…, M… or C…) as UTF-8.
 */
export function forwardHookData(recipient: string): `0x${string}` {
  const r = new TextEncoder().encode(recipient);
  const out = new Uint8Array(32 + r.length);
  new DataView(out.buffer).setUint32(28, r.length, false);
  out.set(r, 32);
  return `0x${hex(out)}`;
}

/** Stellar USDC has 7 decimals, CCTP amounts 6: 1 stroop-of-6 = 10 stroops. */
export const toCctpUnits = (stellarUnits: bigint) => (stellarUnits + 9n) / 10n;

/** Fast-transfer fee in basis points for source -> Stellar, from Circle. */
export async function fastFeeBps(domain: number): Promise<number> {
  const r = await fetch(`${IRIS}/v2/burn/USDC/fees/${domain}/${STELLAR_DOMAIN}`);
  if (!r.ok) throw new Error("Could not get the CCTP fee from Circle");
  const rows = (await r.json()) as { finalityThreshold: number; minimumFee: number }[];
  return rows.find((x) => x.finalityThreshold === FAST)?.minimumFee ?? 0;
}

/**
 * What to burn so at least `arrive` (6 decimals) is minted on Stellar. The fee
 * is taken at mint, up to `maxFee`; we allow 50% over Circle's quote plus one
 * unit. Any unused fee arrives on Stellar too.
 */
export function burnFor(arrive: bigint, feeBps: number) {
  const bpsX100 = BigInt(Math.ceil(feeBps * 1.5 * 100));
  const maxFee = (arrive * bpsX100 + 1_000_000n - 1n) / 1_000_000n + 1n;
  return { burn: arrive + maxFee, maxFee };
}

type EvmProvider = { request: (a: { method: string; params?: unknown[] }) => Promise<unknown> };
function injected(): EvmProvider {
  const eth = (window as unknown as { ethereum?: EvmProvider }).ethereum;
  if (!eth) throw new Error("No EVM wallet found. Install MetaMask (or another browser wallet) to send from another chain.");
  return eth;
}
export const hasEvmWallet = () => !!(window as unknown as { ethereum?: unknown }).ethereum;

async function viemChain(c: SourceChain) {
  const chains = await import("viem/chains");
  return c.key === "base" ? chains.baseSepolia : c.key === "ethereum" ? chains.sepolia : chains.arbitrumSepolia;
}

async function clients(c: SourceChain) {
  const { createPublicClient, createWalletClient, custom, http } = await import("viem");
  const chain = await viemChain(c);
  const eth = injected();
  const wallet = createWalletClient({ chain, transport: custom(eth) });
  const pub = createPublicClient({ chain, transport: http() });
  return { wallet, pub, chain };
}

/** Asks the EVM wallet for an account and switches it to `c`. */
export async function connectEvm(c: SourceChain): Promise<`0x${string}`> {
  const { wallet, chain } = await clients(c);
  const [account] = await wallet.requestAddresses();
  try {
    await wallet.switchChain({ id: chain.id });
  } catch {
    await wallet.addChain({ chain });
    await wallet.switchChain({ id: chain.id });
  }
  return account;
}

export async function evmUsdcBalance(c: SourceChain, account: `0x${string}`): Promise<bigint> {
  const { pub } = await clients(c);
  return (await pub.readContract({ address: c.usdc, abi: ERC20, functionName: "balanceOf", args: [account] })) as bigint;
}

/**
 * Burns USDC on `c` for `recipient` on Stellar. Approves first if needed (a
 * second wallet prompt). Returns the burn transaction hash.
 */
export async function burnToStellar(opts: {
  chain: SourceChain;
  account: `0x${string}`;
  recipient: string;
  burn: bigint;
  maxFee: bigint;
  onStep?: (s: string) => void;
}): Promise<`0x${string}`> {
  const { chain: c, account, recipient, burn, maxFee, onStep } = opts;
  const forwarder = DEPLOYMENT.cctp?.forwarder;
  if (!forwarder) throw new Error("Cross-chain deposits aren't set up for this deployment.");
  const { wallet, pub, chain } = await clients(c);
  await wallet.switchChain({ id: chain.id });

  const allowance = (await pub.readContract({
    address: c.usdc,
    abi: ERC20,
    functionName: "allowance",
    args: [account, TOKEN_MESSENGER],
  })) as bigint;
  if (allowance < burn) {
    onStep?.(`Approve USDC in your wallet (1 of 2)…`);
    const h = await wallet.writeContract({
      account,
      chain,
      address: c.usdc,
      abi: ERC20,
      functionName: "approve",
      args: [TOKEN_MESSENGER, burn],
    });
    onStep?.("Waiting for the approval to confirm…");
    await pub.waitForTransactionReceipt({ hash: h });
  }

  const fw = contractBytes32(forwarder);
  onStep?.(allowance < burn ? "Confirm the transfer in your wallet (2 of 2)…" : "Confirm the transfer in your wallet…");
  const hash = await wallet.writeContract({
    account,
    chain,
    address: TOKEN_MESSENGER,
    abi: TOKEN_MESSENGER_ABI,
    functionName: "depositForBurnWithHook",
    args: [burn, STELLAR_DOMAIN, fw, c.usdc, fw, maxFee, FAST, forwardHookData(recipient)],
  });
  onStep?.(`Waiting for ${c.name} to confirm…`);
  const receipt = await pub.waitForTransactionReceipt({ hash });
  if (receipt.status !== "success") throw new Error(`The transfer failed on ${c.name}.`);
  return hash;
}

export interface Attested {
  message: string;
  attestation: string;
}

/** Polls Circle until the burn is attested (fast transfers: seconds to a minute). */
export async function waitForAttestation(
  domain: number,
  txHash: string,
  opts: { signal?: AbortSignal; timeoutMs?: number } = {},
): Promise<Attested> {
  const end = Date.now() + (opts.timeoutMs ?? 30 * 60 * 1000);
  while (Date.now() < end) {
    if (opts.signal?.aborted) throw new Error("Cancelled");
    try {
      const r = await fetch(`${IRIS}/v2/messages/${domain}?transactionHash=${txHash}`);
      if (r.ok) {
        const j = (await r.json()) as { messages?: { status: string; message: string; attestation: string }[] };
        const m = j.messages?.[0];
        if (m?.status === "complete" && m.attestation && m.attestation !== "PENDING") {
          return { message: m.message, attestation: m.attestation };
        }
      }
    } catch {
      // network hiccup: keep polling
    }
    await new Promise((res) => setTimeout(res, 4000));
  }
  throw new Error("Circle hasn't attested the transfer yet. It will still arrive; try again later.");
}

/**
 * Completes the transfer on Stellar: CctpForwarder.mint_and_forward, submitted
 * by our relayer (fee sponsored). It needs no signature from the user.
 */
export async function mintOnStellar(a: Attested): Promise<string> {
  const forwarder = DEPLOYMENT.cctp?.forwarder;
  if (!forwarder) throw new Error("Cross-chain deposits aren't set up for this deployment.");
  const func = xdr.HostFunction.hostFunctionTypeInvokeContract(
    new xdr.InvokeContractArgs({
      contractAddress: Address.fromString(forwarder).toScAddress(),
      functionName: "mint_and_forward",
      args: [xdr.ScVal.scvBytes(Buffer.from(unhex(a.message))), xdr.ScVal.scvBytes(Buffer.from(unhex(a.attestation)))],
    }),
  );
  const r = await fetch("/api/relay", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ func: func.toXDR("base64"), auth: [] }),
  });
  const j = (await r.json().catch(() => ({}))) as { success?: boolean; data?: { hash?: string }; error?: string };
  if (!r.ok || !j.success) throw new Error(j.error ?? "Could not complete the transfer on Stellar");
  return j.data?.hash ?? "";
}

// A transfer in flight survives a page reload: we remember it per recipient.
interface Pending {
  domain: number;
  txHash: string;
  chainKey: SourceChain["key"];
}
const pendingKey = (recipient: string) => `mallow.cctp.${recipient}`;
export function savePending(recipient: string, p: Pending) {
  localStorage.setItem(pendingKey(recipient), JSON.stringify(p));
}
export function loadPending(recipient: string): Pending | null {
  try {
    return JSON.parse(localStorage.getItem(pendingKey(recipient)) ?? "null");
  } catch {
    return null;
  }
}
export function clearPending(recipient: string) {
  localStorage.removeItem(pendingKey(recipient));
}
