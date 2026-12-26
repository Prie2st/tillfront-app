// A Mallow deployment is a single CreateContractV2 paid for by our sponsor.
// This lookup only locates a public receipt. Smart Account Kit must independently
// verify it against Stellar and obtain fresh proof from the selected passkey.
import { Buffer } from "buffer";
import { Address, hash, Horizon, StrKey, TransactionBuilder, xdr } from "@stellar/stellar-sdk";
import { getCredentialIdFromSigner, parseSignerScVal, type StoredCredential } from "smart-account-kit";

import { PasskeyStorage } from "./passkeySession";
import type { Role } from "./wallet";

type Receipt = Pick<Horizon.ServerApi.TransactionRecord,
  "successful" | "source_account" | "envelope_xdr" | "hash" | "ledger_attr" | "created_at">;

function contractAddress(contractIdPreimage: xdr.ContractIdPreimage, network: string) {
  const id = xdr.HashIdPreimage.envelopeTypeContractId(new xdr.HashIdPreimageContractId({
    networkId: hash(new TextEncoder().encode(network)),
    contractIdPreimage,
  }));
  return StrKey.encodeContract(hash(id.toXdr()));
}

// Match the SDK's deterministic primary wallet address for this passkey.
export function passkeyAddress(credentialId: string, deployer: string, network: string) {
  const preimage = xdr.ContractIdPreimage.contractIdPreimageFromAddress(
    new xdr.ContractIdPreimageFromAddress({
      address: Address.fromString(deployer).toScAddress(),
      salt: hash(Buffer.from(credentialId, "base64")),
    }),
  );
  return contractAddress(preimage, network);
}

export function walletReceipt(row: Receipt, sponsor: string, contractId: string, network: string): StoredCredential | null {
  if (!row.successful || row.source_account !== sponsor) return null;
  const tx = TransactionBuilder.fromXDR(row.envelope_xdr, network);
  if (!("source" in tx) || tx.source !== sponsor || tx.operations.length !== 1) return null;
  if (xdr.encodeBytes(tx.hash(), "hex") !== row.hash) return null;
  const op = tx.operations[0];
  if (op.type !== "invokeHostFunction" || op.func.type !== "hostFunctionTypeCreateContractV2") return null;
  const { contractIdPreimage, executable, constructorArgs } = op.func.createContractV2;
  if (executable.type !== "contractExecutableWasm" || contractIdPreimage.type !== "contractIdPreimageFromAddress") return null;
  if (contractAddress(contractIdPreimage, network) !== contractId) return null;

  const signers = constructorArgs[0];
  if (signers?.type !== "scvVec" || signers.vec?.length !== 1) return null;
  const signer = parseSignerScVal(signers.vec[0]);
  const credentialId = getCredentialIdFromSigner(signer);
  if (!credentialId || signer.tag !== "External") return null;
  // Never supply local approval flags or a trusted constructor hash here.
  return {
    contractId,
    credentialId,
    publicKey: signer.values[1].slice(0, 65),
    createdAt: Date.parse(row.created_at),
    creationTransactionHash: row.hash,
    creationLedger: row.ledger_attr,
    birthWasmHash: xdr.encodeBytes(executable.wasmHash.toBytes(), "hex"),
  };
}

export async function findWalletReceipt(credentialId: string, deployer: string, network: string, horizonUrl: string) {
  const contractId = passkeyAddress(credentialId, deployer, network);
  const response = await fetch("/api/health", { signal: AbortSignal.timeout(8000) });
  if (!response.ok) return null;
  const { sponsor } = await response.json();
  if (!sponsor || !StrKey.isValidEd25519PublicKey(sponsor)) return null;
  const history = new Horizon.Server(horizonUrl);
  // Bound downloads even if the testnet sponsor has a very long history.
  const pageSize = 50;
  let query = history.transactions().forAccount(sponsor).order("desc").limit(pageSize);
  for (let i = 0; i < 4; i++) {
    const page = await query.call();
    for (const row of page.records) {
      const receipt = walletReceipt(row, sponsor, contractId, network);
      if (receipt?.credentialId === credentialId) return receipt;
    }
    if (page.records.length < pageSize) break;
    query = query.cursor(page.records[pageSize - 1].paging_token);
  }
  return null;
}

// Only the first credential read after the passkey picker may discover a wallet.
// Later reads (including the SDK's update on RPC failure) see persisted data only.
export class SignInStorage extends PasskeyStorage {
  private pending?: Pick<StoredCredential, "credentialId" | "contractId">;

  constructor(
    private discover: ((id: string) => Promise<StoredCredential | null>) | undefined,
    private onVerifying?: () => void,
    role: Role = "merchant",
    remember = true,
  ) {
    super(role, remember);
  }

  override async get(id: string) {
    const discover = this.discover;
    this.discover = undefined;
    this.onVerifying?.();
    this.onVerifying = undefined;
    const saved = await super.get(id);
    if (saved || !discover) return saved;
    // Let the SDK try its usual indexer if Horizon is unavailable. Never
    // retry a failed ownership, code or signer check.
    const receipt = await discover(id).catch(() => null);
    if (!receipt || receipt.credentialId !== id) return null;
    this.pending = { credentialId: id, contractId: receipt.contractId };
    return receipt;
  }

  override async save(credential: StoredCredential) {
    if (this.pending) {
      const { credentialId, contractId } = this.pending;
      if (
        credential.credentialId !== credentialId || credential.contractId !== contractId ||
        !credential.birthConstructorArgsHash || credential.deploymentStatus !== "deployed"
      ) {
        throw new Error("Couldn’t verify this wallet.");
      }
      // Another tab may have linked the passkey while Stellar was responding.
      const previous = await super.get(credentialId);
      if (previous && previous.contractId !== contractId) throw new Error("This passkey is linked to another wallet.");
    }
    await super.save(credential);
    this.pending = undefined;
  }
}
