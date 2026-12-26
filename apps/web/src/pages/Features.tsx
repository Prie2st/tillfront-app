import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { DEPLOYMENT } from "../lib/config";
import { CURRENCIES } from "../lib/fx";
import { Logo } from "../components/Logo";
import "./features.css";

const terms = DEPLOYMENT.capitalConfig;
const repay = terms.repay_bps / 100;
const fee = terms.fee_bps / 100;

const features = [
  {
    name: "QR payments", description: "from your phone",
    detail: "Enter the sale amount and show the QR code. Your customer can add a tip and pay in USDC. Pair a staff phone to take payments without giving it access to withdrawals.",
    Scene: Checkout,
  },
  {
    name: "Cash advances", description: "repaid with each sale",
    detail: `Your sales history sets your limit. Pay a flat ${fee}% fee, then ${repay}% of each sale goes toward repayment. On slower days you pay back less.`,
    Scene: Advance,
  },
  {
    name: "Sales history", description: "with receipts and refunds",
    detail: "Open a sale to see the payment, tip and receipt. Send a full or partial refund to the original wallet, or export your activity as a CSV for your books.",
    Scene: Sales,
  },
  {
    name: "Automatic yield", description: "on your idle USDC",
    detail: "Choose how much cash to keep ready. Mallow moves the rest into Blend, where it can earn a variable yield. Returns aren’t guaranteed. Withdrawals pull funds back into your till automatically.",
    Scene: Yield,
  },
  {
    name: "Local pricing", description: `in ${CURRENCIES.length} currencies`,
    detail: `Show an estimated total in ${CURRENCIES.map(c => c.code).join(", ")} using Reflector exchange rates. Customers see the local price at checkout and on their receipt. You receive USDC.`,
    Scene: Currencies,
  },
];

function Arrow() {
  return <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor"
    strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M4 12h16m-7-7 7 7-7 7" />
  </svg>;
}

export function Features() {
  const grid = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [selected, setSelected] = useState<(typeof features)[number] | null>(null);

  useEffect(() => {
    if (selected) dialog.current!.showModal();
  }, [selected]);

  useEffect(() => {
    // Start each illustration as it enters view, including on the single-column layout.
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) entry.target.classList.toggle("running", entry.intersectionRatio >= 0.12);
    }, { threshold: 0.12 });
    for (const tile of grid.current!.children) observer.observe(tile);
    return () => observer.disconnect();
  }, []);

  return (
    <section className="tf-features" id="features" aria-label="Mallow features">
      <div className="ft-grid tf-width" ref={grid}>
        {features.map(({ name, description, Scene }, index) => (
          <article key={name} className="ft-tile" data-reveal="">
            <h2>
              <button aria-haspopup="dialog" aria-label={`Learn about ${name.toLowerCase()} ${description}`} onClick={() => setSelected(features[index])}>
                <span><strong>{name}</strong> {description}</span>
                <i><Arrow /></i>
              </button>
            </h2>
            <div className="ft-art" aria-hidden="true"><Scene /></div>
          </article>
        ))}
      </div>
      <dialog ref={dialog} className="ft-detail" aria-labelledby="ft-title" onClose={() => setSelected(null)}
        onClick={e => { if (e.target === dialog.current) dialog.current.close(); }}>
        {selected && <div>
          <button className="tf-close" onClick={() => dialog.current!.close()} aria-label="Close feature">×</button>
          <div className="tf-label">Mallow · Stellar testnet</div>
          <h2 id="ft-title">{selected.name}</h2>
          <p>{selected.detail}</p>
          {selected.Scene === Advance
            ? <a className="tf-button" href="#advances" onClick={() => dialog.current!.close()}>Estimate an advance <Arrow /></a>
            : <Link className="tf-button" to="/merchant">Open your till <Arrow /></Link>}
        </div>}
      </dialog>
    </section>
  );
}

// Illustrative transactions only. No wallet or network requests are made by these previews.
function Checkout() {
  return <>
    <svg viewBox="0 0 500 360" className="ft-trails" fill="none" stroke="currentColor" strokeDasharray="1 6">
      {Array.from({ length: 10 }, (_, i) => <path key={i} d={`M${160 + i * 8} 280 Q${290 + i * 4} 4 ${445 + i * 15} -20`} />)}
    </svg>
    <div className="ft-wallet">
      <span><Logo /></span>
      <span className="ft-wallet-balance">Till balance<b>$1,248.50</b></span>
    </div>
    <div className="ft-toast ft-request">
      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1">
        <path d="M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zm11 1v-3h4m3 0v5h-5v3m-4-3v3m9-1v2" />
      </svg>
      <span>Scan to pay<small>Corner Café · $16.00</small></span>
    </div>
    <div className="ft-toast ft-confirm">
      <span className="ft-check">✓</span>
      <span>Payment received<small>$18.50 USDC · Includes $2.50 tip</small></span>
    </div>
  </>;
}

function Window({ children }: { children: ReactNode }) {
  return <div className="ft-window">
    <div className="ft-bar"><i /><i /><i /></div>
    <div className="ft-paper">{children}</div>
  </div>;
}

function Advance() {
  const total = 1000 * (1 + fee / 100);
  const paid = 600;
  const credited = 100 * repay / 100;
  return <Window>
    <div className="ft-loan">
      <div className="ft-loan-head"><img src="/mark.svg" alt="" />Cash advance</div>
      <small>Remaining balance</small>
      <div className="ft-change">
        <b>${(total - paid).toFixed(2)}</b>
        <b>${(total - paid - credited).toFixed(2)}</b>
      </div>
      <div className="ft-track"><i style={{ width: paid / total * 100 + "%" }} /><i style={{ width: credited / total * 100 + "%" }} /></div>
      <div className="ft-split"><span>Advance amount</span>$1,000.00</div>
      <div className="ft-split"><span>Flat fee</span>{fee}%</div>
    </div>
    <div className="ft-slip">
      <span className="ft-check">✓</span><b>Sale complete</b>
      <div className="ft-split">Sale <b>$100.00</b></div>
      <div className="ft-split">Repaid <b>${credited.toFixed(2)}</b></div>
      <div className="ft-split">To your till <b>${(100 - credited).toFixed(2)}</b></div>
    </div>
  </Window>;
}

const transactions = [
  ["Sale #318", "10:42 AM", "+$18.50"],
  ["Sale #317", "10:36 AM", "+$12.00"],
  ["Refund #312", "10:21 AM", "−$4.50"],
  ["Sale #316", "10:14 AM", "+$28.00"],
  ["Sale #315", "10:08 AM", "+$9.50"],
  ["Sale #314", "9:57 AM", "+$12.75"],
];

function Sales() {
  return <Window>
    <div className="ft-sales-head">Activity <small>Today</small></div>
    <div className="ft-ledger">
      {transactions.map(([name, time, amount]) => (
        <div className="ft-sale" key={name}>
          <i><Arrow /></i><span>{name}<small>{time}</small></span><b>{amount}</b>
        </div>
      ))}
    </div>
  </Window>;
}

function Yield() {
  const path = "M0 92L18 87 33 89 53 78 70 75 83 80 98 69 110 71 133 53 155 58 172 46 184 48 205 29 224 31 237 22 255 24 272 8";
  return <Window>
    <div className="ft-earn">
      <b>In Blend</b>
      <strong>$1,480.50</strong>
      <small>USDC earning yield</small>
      <svg viewBox="0 0 280 112" fill="none">
        <defs>
          <linearGradient id="ft-fill" x1="0" y1="0" x2="0" y2="1">
            <stop stopColor="#c4baff" /><stop offset="1" stopColor="#c4baff" stopOpacity="0" />
          </linearGradient>
        </defs>
        <path d={path + "V112H0Z"} fill="url(#ft-fill)" />
        <path d={path} stroke="#6053ab" strokeWidth="2" strokeLinejoin="round" />
        <circle cx="272" cy="8" r="5" fill="#6053ab" />
      </svg>
      <div className="ft-split"><span>Ready in till</span>$500.00</div>
    </div>
  </Window>;
}

function Currencies() {
  const symbols = { EUR: "€", GBP: "£", CHF: "Fr", CAD: "C$", MXN: "MX$", ARS: "AR$", BRL: "R$", THB: "฿" };
  const currencies = CURRENCIES.map(({ code }) => <span key={code} className={`ft-${code}`}>
    <b>{symbols[code]}</b><small>{code}</small>
  </span>);
  return <div className="ft-currencies">
    {currencies.slice(0, 4)}
    <span className="ft-usdc">
      <svg viewBox="0 0 32 32">
        <circle cx="16" cy="16" r="16" fill="#2775ca" />
        <path d="M12 6a10.8 10.8 0 0 0 0 20M20 6a10.8 10.8 0 0 1 0 20M19.7 12a4 4 0 0 0-3.7-2c-5 0-5 5.4 0 6s5 6 0 6a4 4 0 0 1-4-3M16 8v2m0 12v2" fill="none" stroke="white" strokeWidth="1.7" strokeLinecap="round" />
      </svg>
    </span>
    {currencies.slice(4)}
  </div>;
}
