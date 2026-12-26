import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Keypair,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
  scValToNative,
  xdr,
} from "@stellar/stellar-sdk";
import type { StoredEvent } from "../indexer.js";

export interface Payment {
  amount: string;
  tip: string;
  refunded: string;
  timestamp: number;
  /** When the last of the payment went back, once all of it has. */
  refundedAt?: number;
}

export interface Ledger {
  owns(address: string, till: string): Promise<boolean>;
  verify(address: string, challenge: string, signature: string): Promise<boolean>;
  payment(till: string, id: string): Promise<Payment | null>;
  history(till: string): Promise<StoredEvent[]>;
}

// Sequence zero makes this login envelope unusable as a ledger transaction.
export function loginEnvelope(address: string, nonce: string, name = "Mallow store login") {
  return new TransactionBuilder(new Account(address, "-1"), {
    fee: BASE_FEE,
    networkPassphrase: Networks.TESTNET,
    timebounds: { minTime: 0, maxTime: 0 },
  })
    .addOperation(Operation.manageData({ name, value: Buffer.from(nonce, "hex") }))
    .build();
}

export function commerceLedger(
  server: rpc.Server,
  deployment: { admin: string; token: string; factory: string },
  history: Ledger["history"],
): Ledger {
  function build(op: xdr.Operation) {
    return new TransactionBuilder(new Account(deployment.admin, "0"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(op)
      .setTimeout(30)
      .build();
  }
  async function read(id: string, method: string, arg: xdr.ScVal) {
    const sim = await server.simulateTransaction(build(new Contract(id).call(method, arg)));
    if (rpc.Api.isSimulationError(sim) || !sim.result) throw new Error("Contract unavailable");
    return scValToNative(sim.result.retval);
  }
  return {
    history,
    async owns(address, till) {
      return (await read(deployment.factory, "till_of", new Address(address).toScVal())) === till;
    },
    async verify(address, nonce, signed) {
      if (StrKey.isValidEd25519PublicKey(address)) {
        const tx = TransactionBuilder.fromXDR(signed, Networks.TESTNET);
        // Pages opened before the rename still sign the old name.
        return ["Mallow store login", "Tillfront store login"].some((name) => {
          const hash = loginEnvelope(address, nonce, name).hash();
          return (
            Buffer.from(hash).equals(tx.hash()) &&
            tx.signatures.some((s) => Keypair.fromPublicKey(address).verify(hash, s.signature))
          );
        });
      }
      // A smart account authenticates a zero allowance for a one-time address.
      // Reconstruct the invocation here and require the RPC to enforce its auth.
      // Never submit the simulation or accept a client-supplied transaction.
      const result = await server.simulateTransaction(
        build(
          Operation.invokeContractFunction({
            contract: deployment.token,
            function: "approve",
            args: [
              new Address(address).toScVal(),
              new Address(StrKey.encodeEd25519PublicKey(Buffer.from(nonce, "hex"))).toScVal(),
              nativeToScVal(0n, { type: "i128" }),
              nativeToScVal(0, { type: "u32" }),
            ],
            auth: [xdr.SorobanAuthorizationEntry.fromXDR(signed, "base64")],
          }),
        ),
        undefined,
        "enforce",
      );
      return rpc.Api.isSimulationSuccess(result) && !!result.result;
    },
    async payment(till, id) {
      const p = await read(till, "order", nativeToScVal(BigInt(id), { type: "u64" }));
      if (!p) return null;
      return {
        amount: String(p.amount),
        tip: String(p.tip ?? 0),
        refunded: String(p.refunded ?? 0),
        timestamp: Number(p.timestamp) * 1000,
      };
    },
  };
}
