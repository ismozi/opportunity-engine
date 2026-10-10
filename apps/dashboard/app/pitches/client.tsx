"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createPortal } from "react-dom";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronLeft, ChevronRight, Flame, LoaderCircle, PartyPopper, X } from "lucide-react";
import type { ActionResult } from "../actions";
import { Dialog, toast } from "../components/client";
import { burst, haptic } from "../components/feel";
import { PREVIEW_SANDBOX } from "../../lib/sandbox";

type FormAction = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;

/** The top of a landing page, live and scaled down to the card (no interaction, not focusable). */
export function LiveThumb({ src, title }: { src: string; title: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  const [k, setK] = useState(0.25);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => setK((e?.contentRect.width ?? 360) / 1280));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return (
    <span ref={ref} className="thumb" aria-hidden>
      <iframe src={src} title={title} loading="lazy" tabIndex={-1} sandbox={PREVIEW_SANDBOX} style={{ transform: `scale(${k})` }} />
    </span>
  );
}

const typing = (t: EventTarget | null) => t instanceof HTMLElement && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName));

const PASS_REASONS = ["I wouldn't buy it", "Too small a market", "Not a product I want to build", "Already solved well enough", "The page didn't convince me"];

export interface DecideMomentum {
  today: number;
  streak: number;
  todayCounts: boolean;
}

/** How far a swipe must travel (px) before letting go decides. */
const SWIPE_DECIDE = 110;

/**
 * Go deeper / Not for me, with a reason where it matters, and fast ways through the queue:
 * - keys: J or → next, K or ← previous, D go deeper, X not for me;
 * - on a phone: a dock under your thumb, and swiping the screen right (deeper) or left (pass);
 * - after a decision: a stamp, a haptic, and the next pitch slides in. A swipe or a button does exactly what the
 *   button did before (go deeper still needs a reason on a judgment kill; pass still asks why, one tap on a reason).
 */
export function Decide({
  status,
  product,
  goDeeper,
  pass,
  prevHref,
  nextHref,
  doneHref,
  left,
  momentum,
}: {
  status: "verified" | "your_call" | "killed";
  product: string;
  goDeeper: FormAction;
  pass: FormAction;
  prevHref: string | null;
  nextHref: string | null;
  doneHref: string;
  /** Pitches still waiting, this one included. */
  left: number;
  momentum: DecideMomentum;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"deeper" | "pass" | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [stamp, setStamp] = useState<"deeper" | "pass" | null>(null);
  const deeperBtn = useRef<HTMLButtonElement>(null);
  const dockDeeper = useRef<HTMLButtonElement>(null);
  const deeperNeedsReason = status === "killed";

  const go = useCallback(
    (href: string, type: "nav-forward" | "nav-back") => {
      haptic("tick");
      router.push(href, { transitionTypes: [type] });
    },
    [router],
  );

  const run = (kind: "deeper" | "pass", reason: string) => {
    const action = kind === "deeper" ? goDeeper : pass;
    const fd = new FormData();
    fd.set("reason", reason.trim());
    start(async () => {
      try {
        const res = await action(null, fd);
        if (!res.ok) {
          haptic("warn");
          if (dialog) setError(res.error);
          else toast({ tone: "crit", title: "That didn't work", description: res.error });
          return;
        }
        setDialog(null);
        setText("");
        setStamp(kind);
        if (kind === "deeper") {
          haptic("success");
          const from = [dockDeeper.current, deeperBtn.current].find((b) => b && b.offsetParent !== null) ?? null;
          burst(from, { count: 34, spread: 170 });
        } else haptic("heavy");
        toast({ title: res.message ?? "Done" });
        await new Promise((r) => setTimeout(r, 520));
        router.push(nextHref ?? `${doneHref}?cleared=1`, { transitionTypes: ["nav-forward"] });
        router.refresh();
      } catch (err) {
        setError((err as Error).message);
      }
    });
  };
  const deeper = () => (deeperNeedsReason ? (haptic("tap"), setError(null), setDialog("deeper")) : run("deeper", ""));
  const askPass = () => {
    haptic("tap");
    setError(null);
    setDialog("pass");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || pending || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if ((k === "j" || e.key === "ArrowRight") && nextHref) go(nextHref, "nav-forward");
      else if ((k === "k" || e.key === "ArrowLeft") && prevHref) go(prevHref, "nav-back");
      else if (k === "d") deeper();
      else if (k === "x") askPass();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  // The phone's dock replaces the tab bar on this screen.
  useEffect(() => {
    document.documentElement.dataset.dock = "decide";
    return () => {
      delete document.documentElement.dataset.dock;
    };
  }, []);

  useSwipeDecide({ disabled: pending || dialog !== null || stamp !== null, onRight: deeper, onLeft: askPass });

  const submit = (reason = text) => {
    if (dialog === "deeper" && !reason.trim()) {
      setError("Verify killed it: say what it missed. It's logged with the revive.");
      return;
    }
    run(dialog === "deeper" ? "deeper" : "pass", reason);
  };

  return (
    <>
      <div className="decide">
        <button ref={deeperBtn} type="button" className="btn primary" onClick={deeper} disabled={pending} title="Design 1–3 products from this pitch, then their test pages and kits (D)">
          {pending && !dialog ? <LoaderCircle className="spin" aria-hidden /> : <ArrowRight aria-hidden />}
          {status === "killed" ? "Go deeper anyway" : "Go deeper"}
        </button>
        <button type="button" className="btn" onClick={askPass} disabled={pending} title={status === "killed" ? "Agree with Verify and move on (X)" : "Kill it with your reason; you can revive it (X)"}>
          <X aria-hidden />
          {status === "killed" ? "Let it go" : "Not for me"}
        </button>
      </div>
      <div className="decide-nav">
        <button type="button" className="btn ghost sm icon" disabled={!prevHref} onClick={() => prevHref && go(prevHref, "nav-back")} title="Previous pitch (K)" aria-label="Previous pitch">
          <ChevronLeft aria-hidden />
        </button>
        <span className="decide-keys faint xs" aria-hidden>
          <span className="kbd">D</span> deeper <span className="kbd">X</span> pass <span className="kbd">J</span> <span className="kbd">K</span> move
        </span>
        <button type="button" className="btn ghost sm" disabled={!nextHref} onClick={() => nextHref && go(nextHref, "nav-forward")} title="Skip for now (J)">
          Skip
          <ChevronRight aria-hidden />
        </button>
      </div>
      <Momentum left={left} momentum={momentum} />

      {/* Phone: the same three choices under your thumb (in <body>: the swipe moves the screen, not the dock). */}
      <BodyPortal>
      <div className="swipe-tint" aria-hidden />
      <div className="decide-dock" role="group" aria-label={`Decide on ${product}`}>
        <button type="button" className="dock-btn pass" onClick={askPass} disabled={pending} aria-label={status === "killed" ? "Let it go" : "Not for me"}>
          <X aria-hidden />
        </button>
        <div className="dock-mid">
          <button type="button" className="dock-skip" disabled={!nextHref || pending} onClick={() => nextHref && go(nextHref, "nav-forward")}>
            Skip
            <ChevronRight aria-hidden />
          </button>
          <span className="dock-left xs">
            {left} left
            {momentum.streak > 0 && (
              <span className={`dock-streak ${momentum.todayCounts ? "lit" : ""}`} title={momentum.todayCounts ? `${momentum.streak}-day streak` : `${momentum.streak}-day streak: decide one today to keep it`}>
                <Flame aria-hidden />
                {momentum.streak}
              </span>
            )}
          </span>
        </div>
        <button ref={dockDeeper} type="button" className="dock-btn deeper" onClick={deeper} disabled={pending} aria-label={status === "killed" ? "Go deeper anyway" : "Go deeper"}>
          {pending && !dialog ? <LoaderCircle className="spin" aria-hidden /> : <Check aria-hidden />}
        </button>
      </div>

      {stamp && (
        <div className={`verdict-stamp ${stamp}`} aria-hidden>
          <span>{stamp === "deeper" ? "Going deeper" : "Passed"}</span>
        </div>
      )}
      </BodyPortal>

      <Dialog
        open={dialog !== null}
        onClose={() => !pending && setDialog(null)}
        title={dialog === "deeper" ? `Go deeper on “${product}” anyway?` : status === "killed" ? `Let “${product}” go?` : `Not for you: “${product}”?`}
        description={
          dialog === "deeper"
            ? "Verify killed it. Going deeper revives it, checks the evidence rule again, and designs concepts from this pitch. Your reason is logged with the revive."
            : status === "killed"
              ? "It stays killed, and its pitch leaves your queue. Tap a reason, or write your own."
              : "It's killed with your reason and leaves your queue. You can revive it from its page. Tap a reason, or write your own."
        }
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDialog(null)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={`btn ${dialog === "pass" && status !== "killed" ? "danger" : "primary"}`} onClick={() => submit()} disabled={pending}>
              {pending ? <LoaderCircle className="spin" aria-hidden /> : dialog === "deeper" ? <ArrowRight aria-hidden /> : <Check aria-hidden />}
              {dialog === "deeper" ? "Revive and go deeper" : status === "killed" ? "Let it go" : "Pass on it"}
            </button>
          </>
        }
      >
        {dialog === "pass" && (
          <div className="reason-chips" role="group" aria-label="Common reasons: one tap passes with it">
            {PASS_REASONS.map((r) => (
              <button
                key={r}
                type="button"
                className={`chip ${text === r ? "on" : ""}`}
                aria-pressed={text === r}
                disabled={pending}
                onClick={() => {
                  setText(r);
                  submit(r);
                }}
              >
                {r}
              </button>
            ))}
          </div>
        )}
        <label className="field">
          <span className="field-label">
            {dialog === "deeper" ? "What did Verify miss?" : "Or in your words"} {dialog === "pass" && <span className="opt">(optional)</span>}
          </span>
          <textarea
            className="textarea"
            rows={3}
            value={text}
            placeholder={dialog === "deeper" ? "e.g. The competitor it cites can't handle card-heavy rulebooks" : "Why it's not for you"}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
            }}
            autoFocus={dialog === "deeper"}
          />
          {error ? <span className="field-error">{error}</span> : <span className="field-help">Saved in the history.<span className="keys-only"> ⌘↵ to submit.</span></span>}
        </label>
      </Dialog>
    </>
  );
}

function BodyPortal({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return ready ? createPortal(children, document.body) : null;
}

/** Today's count and the streak, under the buttons (desktop) — the dock shows them on a phone. */
function Momentum({ left, momentum }: { left: number; momentum: DecideMomentum }) {
  const goal = momentum.today + left;
  const pct = goal > 0 ? Math.round((momentum.today / goal) * 100) : 0;
  return (
    <div className="momentum" title={`${momentum.today} decided today, ${left} waiting`}>
      <span className="momentum-bar" aria-hidden>
        <span style={{ width: `${pct}%` }} />
      </span>
      <span className="xs faint tabular">
        {momentum.today} today · {left} left
      </span>
      {momentum.streak > 0 && (
        <span className={`momentum-streak xs ${momentum.todayCounts ? "lit" : ""}`}>
          <Flame aria-hidden />
          {momentum.streak}-day streak{momentum.todayCounts ? "" : " · decide one to keep it"}
        </span>
      )}
    </div>
  );
}

/**
 * Swipe the first-look screen right (go deeper) or left (pass) on a touch screen. The screen follows your finger with a
 * tilt and a tint; past the threshold it ticks, and letting go there decides. Starts on the page preview are left to
 * the preview (it scrolls), as are vertical drags.
 */
function useSwipeDecide({ disabled, onRight, onLeft }: { disabled: boolean; onRight: () => void; onLeft: () => void }) {
  const cb = useRef({ onRight, onLeft, disabled });
  cb.current = { onRight, onLeft, disabled };
  useEffect(() => {
    if (!matchMedia("(pointer: coarse)").matches) return;
    const card = document.querySelector<HTMLElement>(".first-look");
    if (!card) return;
    let s: { x0: number; y0: number; on: boolean; armed: 0 | 1 | -1 } | null = null;
    const root = document.documentElement;
    const set = (dx: number) => {
      card.style.transform = dx ? `translateX(${dx}px) rotate(${dx / 40}deg)` : "";
      root.style.setProperty("--swipe", String(Math.max(-1, Math.min(1, dx / SWIPE_DECIDE))));
      if (dx > 24) root.dataset.swipe = "right";
      else if (dx < -24) root.dataset.swipe = "left";
      else delete root.dataset.swipe;
    };
    const start = (e: TouchEvent) => {
      if (cb.current.disabled || e.touches.length !== 1 || document.querySelector("dialog[open]")) return;
      const t = e.target as Element | null;
      if (t?.closest("iframe, video, input, textarea, select, .decide-dock, [data-no-swipe]")) return;
      s = { x0: e.touches[0]!.clientX, y0: e.touches[0]!.clientY, on: false, armed: 0 };
    };
    const move = (e: TouchEvent) => {
      if (!s) return;
      const dx = e.touches[0]!.clientX - s.x0;
      const dy = e.touches[0]!.clientY - s.y0;
      if (!s.on) {
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) return void (s = null);
        if (Math.abs(dx) < 14 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
        s.on = true;
        card.classList.add("swiping");
      }
      if (e.cancelable) e.preventDefault();
      const armed = dx > SWIPE_DECIDE ? 1 : dx < -SWIPE_DECIDE ? -1 : 0;
      if (armed !== s.armed) {
        s.armed = armed;
        if (armed) haptic("tick");
      }
      set(dx);
    };
    const end = () => {
      if (!s) return;
      const armed = s.armed;
      const was = s.on;
      s = null;
      if (!was) return;
      card.classList.remove("swiping");
      set(0);
      if (armed === 1) cb.current.onRight();
      else if (armed === -1) cb.current.onLeft();
    };
    card.addEventListener("touchstart", start, { passive: true });
    card.addEventListener("touchmove", move, { passive: false });
    card.addEventListener("touchend", end);
    card.addEventListener("touchcancel", end);
    return () => {
      card.removeEventListener("touchstart", start);
      card.removeEventListener("touchmove", move);
      card.removeEventListener("touchend", end);
      card.removeEventListener("touchcancel", end);
      set(0);
    };
  }, []);
}

/** The empty queue, as a small win: confetti when you just cleared it, and your rhythm. */
export function AllCaughtUp({ momentum, celebrate, writing }: { momentum: DecideMomentum; celebrate: boolean; writing: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const router = useRouter();
  useEffect(() => {
    if (!celebrate) return;
    haptic("success");
    const t = setTimeout(() => burst(ref.current?.querySelector(".caught-up-icon") ?? null, { count: 48, spread: 220 }), 180);
    router.replace("/pitches", { scroll: false }); // a refresh doesn't celebrate twice
    return () => clearTimeout(t);
  }, [celebrate, router]);
  return (
    <div ref={ref} className={`caught-up card ${celebrate ? "celebrate" : ""}`}>
      <span className="caught-up-icon" aria-hidden>
        <PartyPopper />
      </span>
      <div>
        <h2 className="caught-up-title">{celebrate ? "Queue cleared" : "All caught up"}</h2>
        <p className="small muted">
          {momentum.today > 0 ? `${momentum.today} decided today.` : "Nothing waits for your first look."}{" "}
          {writing > 0 ? `${writing} more ${writing === 1 ? "is" : "are"} being written.` : "New pitches land here as Verify judges ideas."}
        </p>
      </div>
      {momentum.streak > 0 && (
        <span className={`caught-up-streak ${momentum.todayCounts ? "lit" : ""}`}>
          <Flame aria-hidden />
          <strong className="tabular">{momentum.streak}</strong>
          <span className="xs">day{momentum.streak === 1 ? "" : "s"}</span>
        </span>
      )}
    </div>
  );
}
