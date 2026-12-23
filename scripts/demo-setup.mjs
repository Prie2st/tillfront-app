// Called by scripts/demo.mjs. Checks the testnet deployment is live and sets up
// the two keys the API needs, then prints { faucet, sponsor } (secret keys) as
// the last line of stdout. Everything else goes to stderr.
//
// Keys come from (in order):
//   1. FAUCET_SECRET / SPONSOR_SECRET in the environment or in .env,
//   2. apps/server/data/demo-keys.json from an earlier run,
//   3. a new testnet account, funded by friendbot (10,000 test XLM). It pays
//      the fees of passkey wallets, and for the faucet it borrows Blend's test
//      USDC against some of its test XLM (Blend's test USDC can't be minted).
// The secret stays on this machine: apps/server/data/ is git-ignored.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  Account,
  Address,
  Asset,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const log = (s) => process.stderr.write(`\x1b[36m▸\x1b[0m ${s}\n`);
const fail = (s) => {
  process.stderr.write(`\x1b[31m✗ ${s}\x1b[0m\n`);
  process.exit(1);
};

const deployment = JSON.parse(readFileSync(join(root, "deployments", "testnet.json"), "utf8"));
const RPC_URL = process.env.RPC_URL ?? "https://soroban-testnet.stellar.org";
const server = new rpc.Server(RPC_URL);
const PASSPHRASE = Networks.TESTNET;
const USDC = 10_000_000n;

async function read(contractId, method, args = []) {
  const tx = new TransactionBuilder(new Account(deployment.admin, "0"), { fee: BASE_FEE, networkPassphrase: PASSPHRASE })
    .addOperation(new Contract(contractId).call(method, ...args))
    .setTimeout(30)
    .build();
  const sim = await server.simulateTransaction(tx);
  if (rpc.Api.isSimulationError(sim)) throw new Error(sim.error);
  return scValToNative(sim.result.retval);
}

// --- deployment is live? ------------------------------------------------------
log("Checking the testnet deployment…");
try {
  await read(deployment.factory, "config");
  await read(deployment.capital, "total_assets");
} catch (e) {
  fail(
    `The contracts in deployments/testnet.json aren't on testnet (${String(e.message ?? e).slice(0, 120)}).\n` +
      `  Testnet is reset from time to time. Redeploy with: YIELD=blend ./scripts/deploy.sh && ./scripts/deploy-cctp.sh`,
  );
}

// --- keys ----------------------------------------------------------------------
function dotenv() {
  const p = join(root, ".env");
  if (!existsSync(p)) return {};
  const out = {};
  for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z_]+)\s*=\s*(.*)\s*$/);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
  return out;
}
const env = { ...dotenv(), ...process.env };
if (env.FAUCET_SECRET && env.SPONSOR_SECRET) {
  log("Using FAUCET_SECRET and SPONSOR_SECRET from your environment.");
  process.stdout.write(JSON.stringify({ faucet: env.FAUCET_SECRET, sponsor: env.SPONSOR_SECRET }) + "\n");
  process.exit(0);
}

const keyFile = join(root, "apps", "server", "data", "demo-keys.json");
let kp;
if (existsSync(keyFile)) {
  kp = Keypair.fromSecret(JSON.parse(readFileSync(keyFile, "utf8")).secret);
  log(`Using this machine's demo account ${kp.publicKey().slice(0, 6)}… (${keyFile})`);
} else {
  kp = Keypair.random();
  mkdirSync(dirname(keyFile), { recursive: true });
  writeFileSync(keyFile, JSON.stringify({ secret: kp.secret(), note: "Testnet only. Created by npm run demo." }, null, 2));
  log(`Created a testnet account for this demo: ${kp.publicKey()}`);
}

async function exists(address) {
  try {
    await server.getAccount(address);
    return true;
  } catch {
    return false;
  }
}
if (!(await exists(kp.publicKey()))) {
  log("Funding it with test XLM from friendbot…");
  const r = await fetch(`https://friendbot.stellar.org?addr=${kp.publicKey()}`);
  if (!r.ok && !(await exists(kp.publicKey()))) fail("Friendbot didn't fund the account. Try again in a minute.");
}

/** Signs and submits one operation; contract calls are simulated first (`soroban`). */
async function submit(op, soroban = false, retries = 2) {
  const source = await server.getAccount(kp.publicKey());
  const tx = new TransactionBuilder(source, { fee: "100000", networkPassphrase: PASSPHRASE }).addOperation(op).setTimeout(60).build();
  const prepared = soroban ? await server.prepareTransaction(tx) : tx;
  prepared.sign(kp);
  const sent = await server.sendTransaction(prepared);
  if (sent.status === "ERROR") throw new Error("Transaction rejected");
  const res = await server.pollTransaction(sent.hash, { attempts: 30 });
  // The pool's state can move between simulation and execution. A failed
  // transaction changed nothing, so simulate again. Never resend an unconfirmed one.
  if (res.status === "FAILED" && soroban && retries > 0) return submit(op, soroban, retries - 1);
  if (res.status !== "SUCCESS") throw new Error(`Transaction ${res.status}`);
  return sent.hash;
}

// --- faucet funds ----------------------------------------------------------------
const balance = async () => {
  try {
    return BigInt(await read(deployment.token, "balance", [new Address(kp.publicKey()).toScVal()]));
  } catch {
    return 0n;
  }
};
let bal = await balance();
if (bal < 50n * USDC) {
  if (deployment.yield !== "blend") {
    log("This deployment uses its own test token; the faucet needs FAUCET_SECRET set to an account holding it.");
  } else {
    const name = String(await read(deployment.token, "name"));
    const [code, issuer] = name.split(":");
    const acct = await server.getAccount(kp.publicKey()).catch(() => null);
    const hasLine = acct
      ? (await (await fetch(`https://horizon-testnet.stellar.org/accounts/${kp.publicKey()}`)).json()).balances?.some(
          (b) => b.asset_code === code && b.asset_issuer === issuer,
        )
      : false;
    if (issuer && !hasLine) {
      log(`Adding a trustline to ${code}…`);
      await submit(Operation.changeTrust({ asset: new Asset(code, issuer) }));
    }
    // Supply test XLM as collateral and borrow Blend's test USDC.
    const xlm = Asset.native().contractId(PASSPHRASE);
    const req = (asset, amount, type) =>
      xdr.ScVal.scvMap([
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("address"), val: new Address(asset).toScVal() }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("amount"), val: nativeToScVal(amount, { type: "i128" }) }),
        new xdr.ScMapEntry({ key: xdr.ScVal.scvSymbol("request_type"), val: nativeToScVal(type, { type: "u32" }) }),
      ]);
    const me = new Address(kp.publicKey()).toScVal();
    log("Borrowing 200 test USDC from the Blend testnet pool against 3,000 test XLM (for the faucet)…");
    await submit(
      new Contract(deployment.pool).call(
        "submit",
        me,
        me,
        me,
        xdr.ScVal.scvVec([req(xlm, 3_000n * USDC, 2), req(deployment.token, 200n * USDC, 4)]),
      ),
      true,
    );
    bal = await balance();
  }
}
log(`Faucet balance: ${(Number(bal) / 1e7).toFixed(2)} test USDC. Fees for passkey wallets are paid by the same account.`);
process.stdout.write(JSON.stringify({ faucet: kp.secret(), sponsor: kp.secret() }) + "\n");
