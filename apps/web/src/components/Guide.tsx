import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DEPLOYMENT } from "../lib/config";
import { guideKey, placeCard, topics, tours, type Stop, type Topic } from "../lib/guide";
import type { WorkspaceName } from "../lib/workspaces";
import { Icon } from "./Icon";
import { Dialog } from "./Workspace";

const cfg = DEPLOYMENT.capitalConfig;
const terms = {
  fee: cfg.fee_bps / 100 + "%",
  share: cfg.repay_bps / 100 + "%",
  periods: `${cfg.min_active_periods} of the last ${cfg.window_periods}`,
};

function seen(workspace: WorkspaceName) {
  try {
    return localStorage.getItem(guideKey(workspace)) !== null;
  } catch {
    return true;
  }
}

/** The tour and the how-to list for one workspace. */
export function useGuide(workspace: WorkspaceName) {
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const [list, setList] = useState(false);
  const [walk, setWalk] = useState<{ stops: Stop[]; at: number } | null>(null);
  const [offered, setOffered] = useState(() => !seen(workspace));
  // Each workspace has its own tour.
  useEffect(() => {
    setWalk(null);
    setList(false);
    setOffered(!seen(workspace));
  }, [workspace]);

  function settle() {
    setOffered(false);
    try {
      localStorage.setItem(guideKey(workspace), "1");
    } catch {
      /* It will be offered again next time. */
    }
  }
  function visit(stops: Stop[]) {
    settle();
    setList(false);
    if (pathname + search !== stops[0].to) nav(stops[0].to);
    setWalk({ stops, at: 0 });
  }
  const tour = () => visit(tours(terms)[workspace]);
  const show = ({ question, steps, show }: Topic) =>
    visit([{ ...show, title: question, text: steps.slice(0, 2).join(" ") }]);

  return {
    button: (
      <button className="plain side-tool" data-guide="guide" aria-label="Guide" title="Guide" onClick={() => setList(true)}>
        <Icon name="help" />
        <span className="desktop-label">Guide</span>
      </button>
    ),
    offer: offered && !walk && (
      <section className="guide-offer" aria-label="Tour">
        <span>
          <b>New to {workspace === "lender" ? "lending" : "selling"} with Mallow?</b>
          <small>A one-minute tour shows you {workspace === "lender" ? "how to invest, earn and cash out" : "how to get paid, sell online and withdraw"}.</small>
        </span>
        <button className="primary" onClick={tour}>
          Take the tour
        </button>
        <button className="plain" onClick={settle}>
          Not now
        </button>
      </section>
    ),
    layer: (
      <>
        {list && (
          <Dialog title={workspace === "lender" ? "Lending guide" : "Selling guide"} close={() => setList(false)}>
            <div className="guide-list">
              <button className="primary big" onClick={tour}>
                Take the one-minute tour <Icon name="arrow" />
              </button>
              {topics(terms)[workspace].map((topic) => (
                <details key={topic.question} name="guide">
                  <summary>
                    {topic.question}
                    <Icon name="chevronDown" />
                  </summary>
                  <ol>
                    {topic.steps.map((step) => (
                      <li key={step}>{step}</li>
                    ))}
                  </ol>
                  {topic.note && <p className="small">{topic.note}</p>}
                  <button onClick={() => show(topic)}>
                    Show me where <Icon name="arrow" />
                  </button>
                </details>
              ))}
            </div>
          </Dialog>
        )}
        {walk && (
          <Spotlight
            stop={walk.stops[walk.at]}
            at={walk.at}
            count={walk.stops.length}
            go={(at) => setWalk(at < walk.stops.length ? { ...walk, at } : null)}
            close={() => setWalk(null)}
          />
        )}
      </>
    ),
  };
}

function findTarget(name: string) {
  return [...document.querySelectorAll<HTMLElement>(`[data-guide="${name}"]`)].find((e) => e.getClientRects().length);
}

function Spotlight({ stop, at, count, go, close }: {
  stop: Stop;
  at: number;
  count: number;
  go: (at: number) => void;
  close: () => void;
}) {
  const card = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState<{ top: number; left: number; width: number; height: number } | null>(null);
  const [spot, setSpot] = useState<{ left: number; top: number }>();

  // The page may still be loading or move under us, so keep looking.
  useLayoutEffect(() => {
    let shown: HTMLElement | undefined;
    function follow() {
      const target = findTarget(stop.at);
      if (target && target !== shown) target.scrollIntoView({ block: "center" });
      shown = target;
      const r = target?.getBoundingClientRect();
      const next = r ? { top: r.top, left: r.left, width: r.width, height: r.height } : null;
      setBox((old) => (JSON.stringify(old) === JSON.stringify(next) ? old : next));
      if (card.current) {
        const { offsetWidth: width, offsetHeight: height } = card.current;
        const place = placeCard(next, { width, height }, { width: document.documentElement.clientWidth, height: innerHeight });
        setSpot((old) => (old?.left === place.left && old.top === place.top ? old : place));
      }
    }
    follow();
    const timer = setInterval(follow, 120);
    addEventListener("scroll", follow, true);
    addEventListener("resize", follow);
    return () => {
      clearInterval(timer);
      removeEventListener("scroll", follow, true);
      removeEventListener("resize", follow);
    };
  }, [stop]);

  useEffect(() => card.current?.focus({ preventScroll: true }), [stop]);

  // The page underneath still works. Using it ends the tour.
  const done = useRef(close);
  done.current = close;
  useEffect(() => {
    const click = (e: MouseEvent) => {
      if (!card.current?.contains(e.target as Node)) done.current();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") done.current();
    };
    // Skip the click that opened this.
    const timer = setTimeout(() => document.addEventListener("click", click), 0);
    document.addEventListener("keydown", key);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("click", click);
      document.removeEventListener("keydown", key);
    };
  }, []);

  const last = at === count - 1;
  return (
    <>
      <div
        className="guide-spot"
        aria-hidden="true"
        style={box ? { top: box.top - 6, left: box.left - 6, width: box.width + 12, height: box.height + 12 } : { top: 0, left: 0, width: 0, height: 0 }}
      />
      <div
        ref={card}
        className="guide-card"
        role="dialog"
        aria-labelledby="guide-title"
        aria-describedby="guide-text"
        tabIndex={-1}
        style={spot ?? { visibility: "hidden" }}
      >
        <div key={at}>
          <b id="guide-title">{stop.title}</b>
          <p id="guide-text">{stop.text}</p>
        </div>
        <div className="spread">
          {count > 1 ? <small>{at + 1} of {count}</small> : <span />}
          <span className="row">
            {at > 0 && (
              <button className="plain" onClick={() => go(at - 1)}>
                Back
              </button>
            )}
            {!last && (
              <button className="plain" onClick={close}>
                Skip
              </button>
            )}
            <button className="primary" onClick={() => go(at + 1)}>
              {last ? "Got it" : "Next"}
            </button>
          </span>
        </div>
      </div>
    </>
  );
}
