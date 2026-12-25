import { useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import { StrKey } from "@stellar/stellar-sdk";
import { Register } from "./Sale";
import { usePoll } from "../components/ui";
import { saveCurrency, isCurrency } from "../lib/fx";
import { shortAddr } from "../lib/money";
import { tillInfo } from "../lib/tillinfo";

const PAIRED = "tillfront.terminal";

/** The till a staff phone was paired with, if any. */
export const pairedTill = () => localStorage.getItem(PAIRED);

/**
 * Staff terminal: a phone paired to a merchant's till by scanning a QR code
 * from the dashboard. It rings up sales and shows the payment QR, nothing
 * else: there is no wallet on it, so it can't withdraw, refund or borrow.
 * Payments always go to the merchant's till.
 */
export function Terminal() {
  const { till: tillId = "" } = useParams();
  const nav = useNavigate();
  const ok = StrKey.isValidContract(tillId);
  const { data: info } = usePoll(async () => (ok ? tillInfo(tillId) : null), 60000, [tillId]);

  // Remember the pairing (and the shop's display currency) before the register reads it.
  useState(() => {
    if (!ok) return;
    localStorage.setItem(PAIRED, tillId);
    const cur = new URLSearchParams(window.location.search).get("cur");
    if (isCurrency(cur)) saveCurrency(tillId, cur);
  });

  if (!ok)
    return (
      <div className="welcome center">
        This pairing link isn't valid. Scan the code on the seller’s dashboard again.
      </div>
    );

  return (
    <section className="till terminal">
      <div className="spread">
        <span>
          Staff terminal · <b>{info?.name ?? `Till ${shortAddr(tillId)}`}</b>
        </span>
        <button
          className="link"
          onClick={() => {
            localStorage.removeItem(PAIRED);
            nav("/");
          }}
        >
          Unpair phone
        </button>
      </div>
      <h1 className="center">New sale</h1>
      <Register tillId={tillId} />
      <p className="muted small" style={{ textAlign: "center" }}>
        This phone can take payments for the shop. It holds no keys and can't move money.{" "}
        <Link to="/">About Tillfront</Link>
      </p>
    </section>
  );
}
