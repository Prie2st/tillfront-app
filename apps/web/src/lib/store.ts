import {
  Account,
  Address,
  BASE_FEE,
  Contract,
  Networks,
  Operation,
  StrKey,
  TransactionBuilder,
  nativeToScVal,
  rpc,
} from "@stellar/stellar-sdk";
import { Buffer } from "buffer";
import { DEPLOYMENT } from "./config";
import { server } from "./chain";
import type { Wallet } from "./wallet";
import type { Order, Product, Shop } from "../../../server/src/commerce/model";
export type { Order, Product, Shop };

export const money = (cents: number) =>
  (cents / 100).toLocaleString("en-US", { style: "currency", currency: "USD" });
export const photoUrl = (photo: string) => "/api/commerce/photo/" + photo;
export const shopUrl = (slug: string) => "/s/" + encodeURIComponent(slug);
export const orderUrl = (till: string, key: string) => "/buy/" + till + "/" + key;
export const orderNumber = (order: Order) => "#" + order.id.slice(-6);
export const storeKey = (till: string) => "tillfront.cart." + till;
export function status(order: Order) {
  const p = order.payment;
  if (!p) return order.expires > Date.now() ? "Awaiting payment" : "Expired";
  if (BigInt(p.refunded) >= BigInt(p.amount) + BigInt(p.tip)) return "Refunded";
  if (BigInt(p.amount) !== BigInt(order.cents) * 100000n) return "Amount mismatch";
  if (order.fulfillment === "completed") return "Completed";
  if (order.fulfillment === "ready") return "Ready for pickup";
  return order.shortage ? "Check stock" : "Paid";
}
export class StoreError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function request<T>(path: string, method = "GET", data?: unknown, session?: string): Promise<T> {
  const res = await fetch("/api/commerce" + path, {
    method,
    headers: { "Content-Type": "application/json", ...(session ? { Authorization: "Bearer " + session } : {}) },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const result = await res.json().catch(() => null);
  if (!res.ok || !result)
    throw new StoreError(result?.error || "Store service unavailable. Please try again.", res.status);
  return result;
}

// In-memory only. A restored or disconnected wallet must authorize again.
const sessions = new WeakMap<Wallet, string>();
export function endSession(w: Wallet) {
  const session = sessions.get(w);
  sessions.delete(w);
  if (session) void request("/session", "DELETE", undefined, session).catch(() => {});
}
export const sessionFor = (wallet: Wallet) => sessions.get(wallet);
export async function authorize(wallet: Wallet, till: string) {
  const address = wallet.address;
  const { challenge } = await request<{ challenge: string }>("/challenge", "POST", { address, till });
  if (!/^\d{13}[a-f0-9]{64}$/.test(challenge)) throw new Error("Invalid store challenge");
  const nonce = Buffer.from(challenge.slice(13), "hex");
  let signature: string;
  if (wallet.signStoreAuth) {
    // Only sign a zero allowance to the challenge address. No funds move.
    const tx = new TransactionBuilder(new Account(DEPLOYMENT.admin, "0"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
    })
      .addOperation(
        new Contract(DEPLOYMENT.token).call(
          "approve",
          new Address(address).toScVal(),
          new Address(StrKey.encodeEd25519PublicKey(nonce)).toScVal(),
          nativeToScVal(0n, { type: "i128" }),
          nativeToScVal(0, { type: "u32" }),
        ),
      )
      .setTimeout(30)
      .build();
    const sim = await server.simulateTransaction(tx);
    if (!rpc.Api.isSimulationSuccess(sim) || sim.result?.auth.length !== 1)
      throw new Error("Could not prepare passkey verification.");
    signature = await wallet.signStoreAuth(sim.result.auth[0].toXDR("base64"));
  } else {
    const tx = new TransactionBuilder(new Account(address, "-1"), {
      fee: BASE_FEE,
      networkPassphrase: Networks.TESTNET,
      timebounds: { minTime: 0, maxTime: 0 },
    })
      .addOperation(Operation.manageData({ name: "Tillfront store login", value: nonce }))
      .build();
    signature = (await wallet.signTransaction(tx.toXDR(), { address, networkPassphrase: Networks.TESTNET }))
      .signedTxXdr;
  }
  const { session } = await request<{ session: string }>("/session", "POST", { challenge, signature });
  sessions.set(wallet, session);
  return session;
}

export async function encodePhoto(file: File) {
  if (file.size > 10_000_000 || !["image/jpeg", "image/webp", "image/png"].includes(file.type))
    throw new Error("Choose a JPEG, PNG or WebP under 10 MB.");
  const image = await createImageBitmap(file);
  try {
    const c = document.createElement("canvas");
    const scale = Math.min(1, 960 / Math.max(image.width, image.height));
    c.width = Math.max(1, Math.round(scale * image.width));
    c.height = Math.max(1, Math.round(scale * image.height));
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.drawImage(image, 0, 0, c.width, c.height);
    const result = c.toDataURL("image/jpeg", 0.82);
    if (result.length > 600000) throw new Error("Choose a smaller image.");
    return result;
  } finally {
    image.close();
  }
}
