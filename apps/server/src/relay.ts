// Fee-sponsoring relayer for passkey (smart-account) wallets.
//
// Smart Account Kit signs the authorization entries with the user's passkey and
// POSTs { func, auth } (base64 XDR). A smart-account wallet is a contract and
// cannot pay network fees, so this endpoint wraps the call in a transaction
// whose source is the SPONSOR account, pays the fee and submits it.
//
// To keep the sponsor from paying for arbitrary transactions it only accepts:
//   * calls to the deployment's token, Capital vault or Factory, and (if set up)
//     Circle's CCTP forwarder on Stellar and the testnet USDC swap,
//   * calls to a till running our Till code (checked by on-chain wasm hash),
//   * creating a smart account from the allowed account wasm.
// Response shape follows what Smart Account Kit's RelayerClient expects.
import { createHash } from "node:crypto";
import { Address, Keypair, Operation, StrKey, TransactionBuilder, rpc, xdr } from "@stellar/stellar-sdk";

/** Highest inclusion bid (0.01 test XLM), so busy ledgers don't drop our transactions. */
export const MAX_FEE = "100000";

export interface RelayConfig {
  server: rpc.Server;
  passphrase: string;
  sponsor: Keypair;
  allowedContracts: string[];
  /** Code hashes of our Till contract (current and older versions). */
  tillWasmHashes: string[];
  accountWasmHashes: string[];
}

const wasmHashCache = new Map<string, string>();

async function wasmHashOf(server: rpc.Server, contractId: string): Promise<string | null> {
  if (wasmHashCache.has(contractId)) return wasmHashCache.get(contractId)!;
  try {
    const wasm = await server.getContractWasmByContractId(contractId);
    const h = createHash("sha256").update(wasm).digest("hex");
    wasmHashCache.set(contractId, h);
    return h;
  } catch {
    return null;
  }
}

async function check(cfg: RelayConfig, func: xdr.HostFunction): Promise<string | null> {
  // SDK 17 XDR values are discriminated unions keyed by `type`.
  if (func.type === "hostFunctionTypeInvokeContract") {
    const target = Address.fromScAddress(func.invokeContract.contractAddress).toString();
    if (!StrKey.isValidContract(target)) return "Only contract calls are sponsored";
    if (cfg.allowedContracts.includes(target)) return null;
    const h = await wasmHashOf(cfg.server, target);
    if (h && cfg.tillWasmHashes.includes(h)) return null;
    return `Calls to ${target} are not sponsored`;
  }
  if (func.type === "hostFunctionTypeCreateContractV2") {
    const exe = func.createContractV2.executable;
    if (exe.type !== "contractExecutableWasm") return "Only wasm deployments are sponsored";
    const h = Buffer.from(exe.wasmHash.toBytes()).toString("hex");
    return cfg.accountWasmHashes.includes(h) ? null : "Only smart-account wallets can be created";
  }
  return "Unsupported host function";
}

let queue: Promise<unknown> = Promise.resolve();

/**
 * Runs `fn` after every earlier job. Everything the API submits goes through
 * here, so one account (e.g. the demo's shared faucet/sponsor key) never has
 * two transactions racing for the same sequence number.
 */
export function enqueue<T>(fn: () => Promise<T>): Promise<T> {
  const job = queue.then(fn);
  queue = job.catch(() => undefined);
  return job;
}

export async function relay(cfg: RelayConfig, body: { func?: string; auth?: string[] }) {
  if (typeof body.func !== "string" || !Array.isArray(body.auth)) {
    return { status: 400, json: { success: false, error: "Expected { func, auth }" } };
  }
  let func: xdr.HostFunction;
  let auth: xdr.SorobanAuthorizationEntry[];
  try {
    func = xdr.HostFunction.fromXDR(body.func, "base64");
    auth = body.auth.map((a) => xdr.SorobanAuthorizationEntry.fromXDR(a, "base64"));
  } catch {
    return { status: 400, json: { success: false, error: "Invalid XDR" } };
  }
  const denied = await check(cfg, func);
  if (denied) return { status: 403, json: { success: false, error: denied } };

  const job = enqueue(async () => {
    const source = await cfg.server.getAccount(cfg.sponsor.publicKey());
    const tx = new TransactionBuilder(source, { fee: MAX_FEE, networkPassphrase: cfg.passphrase })
      .addOperation(Operation.invokeHostFunction({ func, auth }))
      .setTimeout(60)
      .build();
    // Simulation fills in resources; existing (passkey-signed) auth entries are kept.
    const prepared = await cfg.server.prepareTransaction(tx);
    prepared.sign(cfg.sponsor);
    const sent = await cfg.server.sendTransaction(prepared);
    if (sent.status === "ERROR") throw new Error("Transaction rejected by the network");
    const res = await cfg.server.pollTransaction(sent.hash, { attempts: 30 });
    if (res.status !== "SUCCESS") throw new Error(`Transaction ${res.status}`);
    return sent.hash;
  });
  try {
    const hash = await job;
    return { status: 200, json: { success: true, data: { hash, status: "SUCCESS" } } };
  } catch (e) {
    const msg = (e as Error).message ?? String(e);
    console.error("relay error:", msg.slice(0, 300));
    return { status: 502, json: { success: false, error: msg.slice(0, 300) } };
  }
}
