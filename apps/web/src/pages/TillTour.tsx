import { useEffect, useRef, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import { DEPLOYMENT } from "../lib/config";

const cfg = DEPLOYMENT.capitalConfig;
const steps = [
  {
    title: "Get paid in seconds.",
    copy: "Enter the amount on your phone. Your customer scans a QR code and pays in USDC on Stellar. You can use a passkey or a Stellar wallet.",
  },
  {
    title: "Earn on idle cash.",
    copy: "Set aside what you need for the day. You can lend the rest through Blend for variable yield. When you withdraw, your till pulls funds back automatically.",
  },
  {
    title: "Fund your next move.",
    copy: `Steady sales can unlock a cash advance for supplies or equipment. Your till sends ${cfg.repay_bps / 100}% of each new payment toward repayment until you’re done.`,
  },
];

function Phone({ step }: { step: number }) {
  return (
    <div className="tf-phone" aria-hidden="true">
      <div className="tf-screen">
        <strong><img src="/mark.svg" alt="" /> Corner Café</strong>
        <div className="tf-frame" key={step}>
          {step === 0 && <>
            <span>Order #018</span>
            <b>$8.50</b>
            <div className="tf-qr"><QRCodeSVG value="Mallow demo · Corner Café · $8.50" size={180} /></div>
            <span>Scan to pay</span>
            <div className="tf-paid"><i>✓</i> Payment received</div>
          </>}
          {step === 1 && <>
            <span>Till balance</span>
            <b>$1,508.50</b>
            <svg viewBox="0 0 200 94" className="tf-chart">
              <path pathLength="1" d="M3 87 Q18 82 28 68 T55 65 T95 46 T121 39 T155 27 T197 5" />
            </svg>
            <div>Ready to use <strong>$508.50</strong></div>
            <div>In Blend <strong>$1,000</strong></div>
          </>}
          {step === 2 && <>
            <span>Cash advance</span>
            <b>$1,000</b>
            <div className="tf-ring">
              <svg viewBox="0 0 100 100"><circle cx="50" cy="50" r="45" pathLength="100" /></svg>
              <strong>62%</strong>repaid
            </div>
            <div>Flat fee <strong>{cfg.fee_bps / 100}%</strong></div>
            <div>Per sale <strong>{cfg.repay_bps / 100}%</strong></div>
          </>}
        </div>
        <small>Illustration · Stellar testnet</small>
      </div>
    </div>
  );
}

const clamp = (n: number) => Math.min(1, Math.max(0, n));

export function TillTour({ paused }: { paused: boolean }) {
  const tour = useRef<HTMLElement>(null);
  const [step, setStep] = useState(0);

  useEffect(() => {
    const root = tour.current!;
    if (paused) return;
    // Ease the stage into view, then pin it for the three scenes.
    let frame = 0;
    function render() {
      frame = 0;
      const { top, height } = root.getBoundingClientRect();
      const viewport = root.firstElementChild!.clientHeight;
      // Short windows use the buttons only. Preserve the selection during scroll.
      if (height <= viewport + 1) return;
      const progress = clamp(-top / Math.max(height - viewport, 1));
      root.style.setProperty("--approach", String(clamp(top / viewport * 1.65)));
      root.style.setProperty("--progress", String(progress));
      setStep(Math.min(steps.length - 1, Math.floor(progress * steps.length)));
    }
    function schedule() {
      if (!frame) frame = requestAnimationFrame(render);
    }
    const view = new IntersectionObserver(([entry]) => {
      root.classList.toggle("tf-in-view", entry.intersectionRatio >= 0.45);
    }, { threshold: 0.45 });
    view.observe(root.querySelector(".tf-phone")!);
    render();
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", schedule);
    return () => {
      view.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener("scroll", schedule);
      window.removeEventListener("resize", schedule);
    };
  }, [paused]);

  function select(index: number) {
    const root = tour.current!;
    const distance = root.clientHeight - root.firstElementChild!.clientHeight;
    if (paused || distance <= 0) return setStep(index);
    const start = scrollY + root.getBoundingClientRect().top;
    window.scrollTo({ top: start + distance * ((index + 0.35) / steps.length), behavior: "smooth" });
  }

  return (
    <section className="tf-tour" id="how" ref={tour} aria-label="How Mallow works">
      <div className="tf-stage tf-width">
        <div className="tf-steps">
          {steps.map(({ title, copy }, index) => (
            <div className="tf-step" key={title}>
              <button aria-expanded={step === index} onClick={() => select(index)}>
                <span>0{index + 1}</span>{title}
              </button>
              <div aria-hidden={step !== index}><p>{copy}</p></div>
            </div>
          ))}
        </div>
        <div className="tf-device"><Phone step={step} /></div>
      </div>
    </section>
  );
}

export function Demo({ paused, close }: { paused: boolean; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(!paused);
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  useEffect(() => {
    if (!playing) return;
    const timer = setTimeout(() => {
      if (step < steps.length - 1) setStep(step + 1);
      else setPlaying(false);
    }, 5500);
    return () => clearTimeout(timer);
  }, [playing, step]);

  return (
    <dialog ref={dialog} aria-label="Mallow demo" className="tf-demo" onCancel={close}
      onClick={(e) => { if (e.target === dialog.current) close(); }}>
      <div>
        <button className="tf-close" onClick={close} aria-label="Close demo">×</button>
        <Phone step={step} />
        <div className="tf-caption" aria-live="polite">
          <div className="tf-label">Mallow demo · 0{step + 1} / 03</div>
          <h2>{steps[step].title}</h2>
          <p>{steps[step].copy}</p>
          <div className="tf-controls">
            {steps.map(({ title }, i) => <button key={title} aria-label={title} aria-pressed={i === step}
              onClick={() => { setStep(i); setPlaying(false); }}>0{i + 1}</button>)}
            {!paused && <button onClick={() => {
              if (!playing && step === steps.length - 1) setStep(0);
              setPlaying(!playing);
            }}>{playing ? "Pause" : step === steps.length - 1 ? "Replay" : "Play"}</button>}
          </div>
        </div>
      </div>
    </dialog>
  );
}
