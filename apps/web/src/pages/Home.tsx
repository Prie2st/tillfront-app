import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { Demo, TillTour } from "./TillTour";
import "./landing.css";
import { Features } from "./Features";
import { usePoll } from "../components/ui";
import { capital } from "../lib/contracts";
import { DEPLOYMENT, EXPLORER_CONTRACT } from "../lib/config";
import { usd } from "../lib/money";
import { pairedTill } from "./Terminal";

const periodText = (s: number) =>
  s >= 604800 ? "one week" : s >= 3600 ? `${s / 3600 === 1 ? "one hour" : `${s / 3600} hours`}` : s >= 120 ? `${s / 60} minutes` : `${s} seconds`;

function Arrow({ diagonal = false }) {
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden="true"
    stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path transform={diagonal ? "rotate(-45 12 12)" : undefined} d="M4 12h16m-7-7 7 7-7 7" />
  </svg>;
}

function Brand() {
  return <a href="#home" className="tf-brand"><img src="/mark.svg" alt="" />Tillfront</a>;
}

function Navigation({ play }: { play: () => void }) {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return (
    <header className="tf-header" onKeyDown={e => {
      if (open && e.key === "Escape") {
        setOpen(false);
        toggle.current?.focus();
      }
    }} onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) setOpen(false); }}>
      <Brand />
      <button ref={toggle} className="tf-menu-toggle" aria-label="Menu" aria-controls="tf-menu" aria-expanded={open}
        onClick={() => setOpen(!open)}><span /><span /></button>
      <nav aria-label="Main" id="tf-menu" className={open ? "is-open" : ""} onClick={() => setOpen(false)}>
        <a href="#how">How it works</a>
        <a href="#features">Features</a>
        <a href="#advances">Cash advances</a>
        <a href="#lenders">For lenders</a>
        <a href="#faq">FAQ</a>
      </nav>
      <button className="tf-button tf-light" onClick={play}>
        <svg width="14" height="14" viewBox="0 0 16 16" aria-hidden="true"><path fill="currentColor" d="M3 2.5Q3 .4 5 1.6L14 7Q15.6 8 14 9L5 14.4Q3 15.6 3 13.5Z" /></svg>
        Watch demo
      </button>
      <Link to="/merchant" className="tf-button">Open app <Arrow diagonal /></Link>
    </header>
  );
}

function UsdcMark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true">
      <circle cx="16" cy="16" r="16" fill="#2775ca" />
      <path d="M12 6a10.8 10.8 0 0 0 0 20M20 6a10.8 10.8 0 0 1 0 20M19.7 12.6c-.9-3.4-7.4-3.3-7.4.4 0 4.1 7.5 1.7 7.5 6 0 3.8-6.9 3.9-7.8.1M16 8.7v1.6M16 21.7v1.6" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" />
    </svg>
  );
}

function PaymentNetwork() {
  return (
    <div className="tf-network">
      <span>Powered by</span>
      <div>
        <svg viewBox="0 0 32 32" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.7">
          <path d="M5.3 18.6A11 11 0 0 1 23.8 8.1M26.7 13.4A11 11 0 0 1 8.2 23.9M1.5 20.6 30.5 5.9M1.5 26.1 30.5 11.4" />
        </svg>
        Stellar
      </div>
      <div>
        <UsdcMark />
        USDC
      </div>
    </div>
  );
}

function MerchantPreview() {
  return (
    <div className="tf-photo" role="img" aria-label="A merchant holding a phone with an example Tillfront balance and recent sales">
      <div className="tf-photo-scene">
        <img src="/landing/checkout.webp" alt="" fetchPriority="high" />
        <div className="tf-display" aria-hidden="true">
          <div className="tf-status">
            9:41
            <svg viewBox="0 0 64 14" fill="currentColor">
              <path d="M1 9h3v4H1zm5-3h3v7H6zm5-3h3v10h-3zm5-2h3v12h-3zM23 5q8-8 16 0l-2 2q-6-6-12 0zm3 3q5-5 10 0l-2 2q-3-3-6 0zm3 3q2-2 4 0l-2 2z"/>
              <rect x="43" y="2" width="19" height="10" rx="2" fill="none" stroke="currentColor"/>
              <rect x="45" y="4" width="15" height="6" rx="1"/>
            </svg>
          </div>
          <div className="tf-shop"><img src="/mark.svg" alt="" />Tillfront<span>JD</span></div>
          <div className="tf-balance">
            <span>Till balance</span>
            <strong>$12,480.50</strong>
            <svg viewBox="0 0 300 76" fill="none">
              <path d="M0 65L18 57 28 62 46 50 60 54 73 38 89 42 98 36 114 48 132 42 145 31 161 34 177 18 198 30 210 28 224 37 240 24 251 28 271 13 280 17 300 5" pathLength="1" stroke="currentColor" strokeWidth="2.2" strokeLinejoin="round" />
            </svg>
            <div><span>Last 7 days</span><b><Arrow diagonal /> 12.8%</b></div>
          </div>
          <div className="tf-new-sale">+ &nbsp; New sale</div>
          <strong>Recent payments</strong>
          {["8.50", "24.00", "12.75"].map((amount, i) => (
            <div className="tf-payment" key={amount}>
              <span><Arrow diagonal /></span> Sale #{318 - i} <b>+${amount}</b>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function Hero({ play }: { play: () => void }) {
  return (
    <>
      <section className="tf-hero">
        <Navigation play={play} />
        <div className="tf-intro">
          <div>
            <h1>Get paid faster and<br />put your cash to work.</h1>
            <p>Turn your phone into a point of sale. Accept digital dollars, earn on your balance, and get cash advances based on your sales.</p>
            <div className="tf-actions">
              <Link to="/merchant" className="tf-button">Open your till <Arrow /></Link>
              <span><span className="tf-dot" /> Stellar testnet</span>
            </div>
          </div>
          <PaymentNetwork />
        </div>
      </section>
      <MerchantPreview />
    </>
  );
}

export function Home() {
  const paired = pairedTill();
  const [paused, setPaused] = useState(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [demo, setDemo] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const media = matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => setPaused(media.matches);
    media.addEventListener("change", update);
    const observer = new IntersectionObserver(entries => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("tf-visible");
          observer.unobserve(entry.target);
        }
      }
    }, { rootMargin: "0px 0px -6%" });
    root.current!.querySelectorAll("[data-reveal]").forEach(el => observer.observe(el));
    return () => {
      media.removeEventListener("change", update);
      observer.disconnect();
      if (!root.current) window.scrollTo({ top: 0, behavior: "instant" });
    };
  }, []);

  return (
    <div className="landing" ref={root} id="home" data-paused={paused}>
      {paired && <Link className="tf-paired" to={`/terminal/${paired}`}>Staff terminal · Open the register <Arrow /></Link>}
      <Hero play={() => setDemo(true)} />
      {demo && <Demo paused={paused} close={() => setDemo(false)} />}
      <TillTour paused={paused} />
      <Features />
      <Calculator />
      <Lenders />
      <Faq />
      <footer className="tf-footer">
        <div className="tf-final" data-reveal="">
          <h2>Ready for your first sale?</h2>
          <Link to="/merchant" className="tf-button">Open your till <Arrow /></Link>
        </div>
        <div className="tf-width">
          <Brand />
          <a href="https://github.com/Prie2st/tillfront-app" title="View Tillfront on GitHub">GitHub <Arrow diagonal /></a>
          <a href="https://dorahacks.io/hackathon/stellar-hacks-full-orbit/detail">Stellar Hacks <Arrow diagonal /></a>
          <button onClick={() => setPaused(!paused)}>{paused ? "Enable motion" : "Pause motion"}</button>
          <small>Testnet only · Apache-2.0 · Built with AI assistance</small>
        </div>
      </footer>
    </div>
  );
}

function BalanceSummary({ label, amount, image, stats }: {
  label: string;
  amount: string;
  image: string;
  stats: { label: string; value: string }[];
}) {
  return (
    <>
      <div className="lp-live-scene">
        <div className="lp-live-balance">
          <span>{label}</span>
          <strong style={{ fontSize: `clamp(14px, ${72 / amount.length}cqw, 10cqw)` }}>{amount}</strong>
          <span><UsdcMark /> Test USDC</span>
        </div>
        <img src={image} width="800" height="800" loading="lazy" alt="" />
      </div>
      <dl className="lp-live-grid">
        {stats.map(({ label, value }) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd style={value.length > 9 ? { fontSize: `clamp(13px, ${64 / value.length}cqw, 4.9cqw)` } : undefined}>{value}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

/** Live numbers read from the testnet contracts (and the indexer, if the API runs). */
function LenderVault() {
  const { data, error } = usePoll(
    async () => {
      const c = capital();
      const [assets, receivable] = await Promise.all([
        c.total_assets().then((x) => BigInt(x.result)),
        c.receivable().then((x) => BigInt(x.result)),
      ]);
      let tills: number | null = null;
      let sales: bigint | null = null;
      try {
        const r = await fetch("/api/tills");
        if (r.ok) {
          const j = (await r.json()) as { tills: { sales: string }[] };
          tills = j.tills.length;
          sales = j.tills.reduce((a, t) => a + BigInt(t.sales), 0n);
        }
      } catch {
        /* no API: show the on-chain numbers only */
      }
      return { assets, receivable, tills, sales };
    },
    20000,
    [],
  );
  const cfg = DEPLOYMENT.capitalConfig;
  const termsOnly = !!error && !data;
  const amount = termsOnly ? usd(BigInt(cfg.max_advance)) : data ? usd(data.assets) : "…";
  const stats = [
    termsOnly
      ? { label: "Repaid per sale", value: `${cfg.repay_bps / 100}%` }
      : { label: "Lent to merchants", value: data ? usd(data.receivable) : "…" },
    { label: "Advance fee", value: `${cfg.fee_bps / 100}% flat` },
    ...(data?.tills != null ? [{ label: "Merchant tills", value: String(data.tills) }] : []),
    ...(data?.sales != null ? [{ label: "Sales through tills", value: usd(data.sales) }] : []),
  ];
  return (
    <section className="lp-live" aria-label="Lender vault">
      <BalanceSummary
        label={termsOnly ? "Advance limit" : "In the lender vault"}
        amount={amount}
        image="/landing/lender-shop.webp"
        stats={stats}
      />
      <div className="lp-live-status" data-offline={!!error}>
        <span><span className="tf-dot" /> {error ? "Live data unavailable" : "Stellar testnet"}</span>
        <a href={EXPLORER_CONTRACT + DEPLOYMENT.capital} target="_blank" rel="noreferrer">
          View contract <Arrow diagonal />
        </a>
      </div>
    </section>
  );
}

/** "What could I borrow?" from weekly sales, using the vault's real terms. */
function Calculator() {
  const cfg = DEPLOYMENT.capitalConfig;
  const [weekly, setWeekly] = useState(1500);
  const limitPct = cfg.limit_bps / 10000;
  const feePct = cfg.fee_bps / 10000;
  const repayPct = cfg.repay_bps / 10000;
  const max = Number(BigInt(cfg.max_advance) / 10_000_000n);
  const advance = Math.min(weekly * cfg.window_periods * limitPct, max);
  const fee = advance * feePct;
  const total = advance + fee;
  const weeklyRepayment = weekly * repayPct;
  const weeks = weekly > 0 ? total / weeklyRepayment : 0;
  const fmt = (n: number) => n.toLocaleString(undefined, { style: "currency", currency: "USD", maximumFractionDigits: 0 });
  return (
    <section className="lp-section" data-reveal="" id="advances">
      <div className="lp-calc">
        <div>
          <h2>What could your sales unlock?</h2>
          <p>
            Estimate an advance of up to {cfg.limit_bps / 100}% of sales over {cfg.window_periods} weeks, capped at {fmt(max)}.
            You need sales in at least {cfg.min_active_periods} weeks. Your till repays {cfg.repay_bps / 100}% of each sale.
          </p>
          <label htmlFor="weekly" className="lp-calc-label">
            Weekly sales <b>{fmt(weekly)}</b>
          </label>
          <input
            id="weekly"
            type="range"
            min={100}
            max={10000}
            step={100}
            aria-valuetext={fmt(weekly)}
            value={weekly}
            onChange={(e) => setWeekly(Number(e.target.value))}
          />
        </div>
        <section className="lp-live lp-calc-out" aria-label="Cash advance estimate" aria-live="polite" aria-atomic="true">
          <BalanceSummary
            label="You could draw"
            amount={fmt(advance)}
            image="/landing/advance-register.webp"
            stats={[
              { label: `Flat fee (${cfg.fee_bps / 100}%)`, value: fmt(fee) },
              { label: "Total repayment", value: fmt(total) },
              { label: "Weekly repayment", value: fmt(weeklyRepayment) },
              { label: "Est. payoff time", value: weeks < 1 ? "1 week" : `${Math.round(weeks)} weeks` },
            ]}
          />
          <p>Assumes steady weekly sales. Each testnet period lasts {periodText(DEPLOYMENT.periodSecs)}.</p>
        </section>
      </div>
    </section>
  );
}

function Lenders() {
  const cfg = DEPLOYMENT.capitalConfig;
  return (
    <section className="tf-lenders" id="lenders" data-reveal="">
      <div className="tf-width">
        <div>
          <h2>Fund a shop’s next step.</h2>
          <p>Deposit test USDC into a shared vault that funds merchant advances. The vault earns a {cfg.fee_bps / 100}% flat fee per advance and receives {cfg.repay_bps / 100}% of each sale until repayment.</p>
          <p>Withdrawals depend on available cash. Unpaid advances can cause losses.</p>
          <Link to="/lend" className="tf-button">Explore the vault <Arrow /></Link>
        </div>
        <LenderVault />
      </div>
    </section>
  );
}

function Faq() {
  const questions = [
    ["Can I use real money?", "Tillfront runs on Stellar testnet with test USDC. The contracts haven’t been audited. Use test funds only."],
    ["What does my customer need?", "A phone to scan the QR code. A passkey creates a wallet with Face ID, a fingerprint or Windows Hello. Customers can also use an existing Stellar wallet. Passkey network fees are sponsored."],
    ["Can my staff take payments?", "Pair a staff phone by QR to ring up sales. The phone holds no keys and can’t withdraw, refund or borrow. From your dashboard you can refund payments, print receipts and export sales as a CSV."],
    ["Can I show prices in local currency?", "Yes. Reflector exchange rates let you display prices in currencies including EUR, GBP, MXN and BRL. Payments settle in USDC on Stellar. Customers can also send test USDC from Base, Ethereum or Arbitrum through Circle CCTP."],
    ["What happens if sales slow down?", "A percentage of each sale repays your advance. Fewer sales mean smaller repayments, with no fixed schedule or late fees. A merchant who stops using the till may leave an unpaid balance. A write-off reduces the vault’s assets and blocks new advances for that till."],
    ["Is Tillfront open source?", "Yes. The Soroban contracts, web app, API, indexer and deployment scripts are available on GitHub under the Apache 2.0 license."],
  ];
  return (
    <section className="tf-faq tf-width" id="faq" data-reveal="">
      <h2>Frequently asked<br />questions</h2>
      <div>{questions.map(([q, a]) => (
        <details key={q}>
          <summary>{q}</summary>
          <p>{a}</p>
        </details>
      ))}</div>
    </section>
  );
}
