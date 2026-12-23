import {
  Account, Address, Asset, Contract, Keypair, Networks,
  TransactionBuilder, nativeToScVal, rpc, xdr,
} from "@stellar/stellar-sdk";
import { MAX_FEE } from "./relay.js";

const UNIT = 10_000_000n;
const COLLATERAL = 3_000n * UNIT;
const BATCH = 200n * UNIT;
const XLM = Asset.native().contractId(Networks.TESTNET);
const USDC = new Asset("USDC", "GATALTGTWIOT6BUDBCZM3Q4OQ4BO2COLOAZ7IYSKPLC2PMSOPPGF5V56");

export interface FaucetDeployment {
  network: string;
  token: string;
  yield?: string;
  pool?: string;
}

export class FaucetUnavailable extends Error {}

// Read both balances and the account sequence from one ledger. Two cold starts
// observing the same low balance can only spend that sequence once.
async function snapshot(server: rpc.Server, faucet: Keypair) {
  const accountId = faucet.xdrAccountId();
  const { entries } = await server.getLedgerEntries(
    xdr.LedgerKey.account(new xdr.LedgerKeyAccount({ accountId })),
    xdr.LedgerKey.trustline(new xdr.LedgerKeyTrustLine({ accountId, asset: USDC.toTrustLineXdrObject() })),
  );
  const account = entries.find(e => e.val.type === "account")?.val;
  const line = entries.find(e => e.val.type === "trustline")?.val;
  if (account?.type !== "account" || line?.type !== "trustline") {
    throw new FaucetUnavailable("Faucet account or USDC trustline missing");
  }
  return {
    source: new Account(faucet.publicKey(), account.value.seqNum.toString()),
    xlm: BigInt(account.value.balance.toString()),
    usdc: BigInt(line.value.balance.toString()),
  };
}

function request(asset: string, amount: bigint, type: number) {
  return xdr.ScVal.scvMap([
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: new Address(asset).toScVal() }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(amount, { type: "i128" }) }),
    new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: nativeToScVal(type, { type: "u32" }) }),
  ]);
}

async function borrow(server: rpc.Server, faucet: Keypair, source: Account, pool: string, token: string) {
  const me = new Address(faucet.publicKey()).toScVal();
  // Same atomic supply-collateral (2) and borrow (4) as scripts/demo-setup.mjs.
  const requests = xdr.ScVal.scvVec([request(XLM, COLLATERAL, 2), request(token, BATCH, 4)]);
  const tx = new TransactionBuilder(source, { fee: MAX_FEE, networkPassphrase: Networks.TESTNET })
    .addOperation(new Contract(pool).call("submit", me, me, me, requests))
    .setTimeout(60)
    .build();
  const prepared = await server.prepareTransaction(tx);
  prepared.sign(faucet);
  const sent = await server.sendTransaction(prepared);
  if (sent.status !== "PENDING" && sent.status !== "DUPLICATE") throw new Error("Refill rejected");
  const result = await server.pollTransaction(sent.hash, { attempts: 12 });
  if (result.status !== "SUCCESS") throw new Error("Refill unconfirmed");
}

// Runs inside the existing signing queue, before building the user's transfer.
export async function faucetSource(
  server: rpc.Server, faucet: Keypair, deployment: FaucetDeployment, amount: bigint,
): Promise<Account> {
  if (deployment.network !== "testnet") throw new Error("Testnet only");
  const { pool, token } = deployment;
  if (!pool || deployment.yield !== "blend" || token !== USDC.contractId(Networks.TESTNET)) {
    return server.getAccount(faucet.publicKey());
  }

  let state = await snapshot(server, faucet);
  if (state.usdc > 2n * amount) return state.source;

  try {
    // Keep 100 XLM clear for fees and account reserves. Only the faucet's
    // public address goes to Friendbot. It can top up an existing account.
    const minimum = COLLATERAL + 100n * UNIT;
    if (state.xlm < minimum) {
      const response = await fetch("https://friendbot.stellar.org?addr=" + faucet.publicKey(), {
        signal: AbortSignal.timeout(12_000),
      });
      if (!response.ok) throw new Error("Friendbot unavailable");
      state = await snapshot(server, faucet);
      if (state.usdc > 2n * amount) return state.source;
      if (state.xlm < minimum) throw new Error("Insufficient collateral");
    }
    await borrow(server, faucet, state.source, pool, token);
  } catch {
    // A competing instance may already have replenished it. Never submit
    // a second borrow here, even on an ambiguous network timeout.
    console.warn("Faucet refill not confirmed. Checking available test USDC.");
  }
  // Re-read after both success and failure. A failed transaction can consume
  // a sequence, and a temporary pool outage shouldn't block remaining grants.
  const current = await snapshot(server, faucet);
  if (current.usdc < amount) throw new FaucetUnavailable("Waiting for test USDC");
  return current.source;
}
