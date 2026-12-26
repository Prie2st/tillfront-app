import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { DEPLOYMENT } from "../lib/config";
import { guideKey, openTill, placeCard, topics, tours, type Stop, type Topic } from "../lib/guide";
import type { WorkspaceName } from "../lib/workspaces";
import { Icon } from "./Icon";
import { Dialog } from "./Workspace";

const cfg = DEPLOYMENT.capitalConfig;
const terms = {
  fee: cfg.fee_bps / 100 + "%",
  share: cfg.repay_bps / 100 + "%",
  periods: `${cfg.min_active_periods} of the last ${cfg.window_periods}`,
  press: typeof matchMedia !== "undefined" && matchMedia("(pointer: coarse)").matches ? "Tap" : "Click",
};

function seen(workspace: WorkspaceName) {
  try {
    return localStorage.getItem(guideKey(workspace)) !== null;
  } catch {
    return true;
  }
}

const dialogOpen = () => !!document.querySelector("dialog[open]");

type Walk = { stops: Stop[]; at: number; /** The person is trying what they were just shown. */ away?: boolean };

/** The tour and the how-to list for one workspace. The tour opens by itself the first time. */
export function useGuide(workspace: WorkspaceName) {
  const nav = useNavigate();
  const { pathname, search } = useLocation();
  const here = pathname.replace(/\/+$/, "") + search;
  const [list, setList] = useState(false);
  const [walk, setWalk] = useState<Walk | null>(null);
  const [wanted, want] = useState(() => !seen(workspace));
  const opening = useRef(false);
  // Each workspace has its own tour.
  useEffect(() => {
    setWalk(null);
    setList(false);
    want(!seen(workspace));
    opening.current = false;
  }, [workspace]);

  function settle() {
    want(false);
    try {
      localStorage.setItem(guideKey(workspace), "1");
    } catch {
      /* It will open again next time. */
    }
  }

  // Waits for something to point at: first the button that opens a till, then the workspace itself.
  useEffect(() => {
    if (!wanted || walk || list) return;
    const timer = setInterval(() => {
      if (dialogOpen()) return;
      const stops = tours(terms)[workspace];
      if (findTarget(stops[0].at) && here === stops[0].to) {
        settle();
        setWalk({ stops, at: 0 });
      } else if (!opening.current && findTarget("open-till")) setWalk({ stops: [openTill(terms)], at: 0 });
    }, 250);
    return () => clearInterval(timer);
  });

  // Picks the tour up again once they have closed what they opened and come back.
  useEffect(() => {
    if (!walk?.away) return;
    let clear = 0;
    const timer = setInterval(() => {
      clear = !dialogOpen() && here === walk.stops[walk.at].to ? clear + 1 : 0;
      if (clear > 2) setWalk({ ...walk, away: false });
    }, 250);
    return () => clearInterval(timer);
  }, [walk, here]);

  function visit(stops: Stop[]) {
    setList(false);
    // Nothing else exists before the till does.
    if (findTarget("open-till")) {
      opening.current = false;
      want(true);
      return setWalk({ stops: [openTill(terms)], at: 0 });
    }
    settle();
    if (here !== stops[0].to) nav(stops[0].to);
    setWalk({ stops, at: 0 });
  }
  const tour = () => visit(tours(terms)[workspace]);
  const show = ({ question, steps, show }: Topic) =>
    visit([{ ...show, title: question, text: steps.slice(0, 2).join(" ") }]);
  const go = (at: number, away = false) =>
    setWalk((w) => (w && at < w.stops.length ? { stops: w.stops, at, away } : null));

  return {
    button: (
      <button className="plain side-tool" data-guide="guide" aria-label="Guide" title="Guide" onClick={() => setList(true)}>
        <Icon name="help" />
        <span className="desktop-label">Guide</span>
      </button>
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
        {walk && !walk.away && (
          <Spotlight
            stop={walk.stops[walk.at]}
            at={walk.at}
            count={walk.stops.length}
            go={go}
            used={() => {
              if (walk.stops[walk.at].must) opening.current = true;
              go(walk.at + 1, true);
            }}
            close={() => {
              settle();
              setWalk(null);
            }}
          />
        )}
      </>
    ),
  };
}

function findTarget(name: string) {
  return [...document.querySelectorAll<HTMLElement>(`[data-guide="${name}"]`)].find((e) => e.getClientRects().length);
}

function Spotlight({ stop, at, count, go, used, close }: {
  stop: Stop;
  at: number;
  count: number;
  go: (at: number) => void;
  /** They pressed the real thing. */
  used: () => void;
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

  // Only the card and the thing it points at respond, so a stray press can't end the tour.
  const act = useRef({ used, close, at: stop.at });
  act.current = { used, close, at: stop.at };
  useEffect(() => {
    const press = (e: MouseEvent) => {
      const on = e.target as Node;
      if (card.current?.contains(on)) return;
      if (findTarget(act.current.at)?.contains(on)) return act.current.used();
      e.preventDefault();
      e.stopPropagation();
    };
    const key = (e: KeyboardEvent) => {
      if (e.key === "Escape") act.current.close();
    };
    document.addEventListener("click", press, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("click", press, true);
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
            {(!last || stop.must) && (
              <button className="plain" onClick={close}>
                Skip tour
              </button>
            )}
            {!stop.must && (
              <button className="primary" onClick={() => go(at + 1)}>
                {last ? "Got it" : "Next"}
              </button>
            )}
          </span>
        </div>
      </div>
    </>
  );
}
