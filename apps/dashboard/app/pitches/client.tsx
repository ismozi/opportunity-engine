"use client";

import { useEffect, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight, Check, ChevronLeft, ChevronRight, LoaderCircle, X } from "lucide-react";
import type { ActionResult } from "../actions";
import { Dialog, toast } from "../components/client";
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

/**
 * Go deeper / Not for me, with a reason where it matters, and keyboard shortcuts for going through the queue:
 * J or → next, K or ← previous, D go deeper, X not for me. After a decision it moves on to the next pitch.
 */
export function Decide({
  status,
  product,
  goDeeper,
  pass,
  prevHref,
  nextHref,
  doneHref,
}: {
  status: "verified" | "your_call" | "killed";
  product: string;
  goDeeper: FormAction;
  pass: FormAction;
  prevHref: string | null;
  nextHref: string | null;
  doneHref: string;
}) {
  const router = useRouter();
  const [dialog, setDialog] = useState<"deeper" | "pass" | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const deeperNeedsReason = status === "killed";

  const run = (action: FormAction, reason: string) => {
    const fd = new FormData();
    fd.set("reason", reason.trim());
    start(async () => {
      try {
        const res = await action(null, fd);
        if (!res.ok) {
          if (dialog) setError(res.error);
          else toast({ tone: "crit", title: "That didn't work", description: res.error });
          return;
        }
        setDialog(null);
        setText("");
        toast({ title: res.message ?? "Done" });
        router.push(nextHref ?? doneHref);
        router.refresh();
      } catch (err) {
        setError((err as Error).message);
      }
    });
  };
  const deeper = () => (deeperNeedsReason ? (setError(null), setDialog("deeper")) : run(goDeeper, ""));
  const askPass = () => {
    setError(null);
    setDialog("pass");
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (dialog || pending || typing(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if ((k === "j" || e.key === "ArrowRight") && nextHref) router.push(nextHref);
      else if ((k === "k" || e.key === "ArrowLeft") && prevHref) router.push(prevHref);
      else if (k === "d") deeper();
      else if (k === "x") askPass();
      else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const submit = () => {
    if (dialog === "deeper" && !text.trim()) {
      setError("Verify killed it: say what it missed. It's logged with the revive.");
      return;
    }
    run(dialog === "deeper" ? goDeeper : pass, text);
  };

  return (
    <>
      <div className="decide">
        <button type="button" className="btn primary" onClick={deeper} disabled={pending} title="Design 1–3 products from this pitch, then their test pages and kits (D)">
          {pending && !dialog ? <LoaderCircle className="spin" aria-hidden /> : <ArrowRight aria-hidden />}
          {status === "killed" ? "Go deeper anyway" : "Go deeper"}
        </button>
        <button type="button" className="btn" onClick={askPass} disabled={pending} title={status === "killed" ? "Agree with Verify and move on (X)" : "Kill it with your reason; you can revive it (X)"}>
          <X aria-hidden />
          {status === "killed" ? "Let it go" : "Not for me"}
        </button>
      </div>
      <div className="decide-nav">
        <button type="button" className="btn ghost sm icon" disabled={!prevHref} onClick={() => prevHref && router.push(prevHref)} title="Previous pitch (K)" aria-label="Previous pitch">
          <ChevronLeft aria-hidden />
        </button>
        <span className="decide-keys faint xs" aria-hidden>
          <span className="kbd">D</span> deeper <span className="kbd">X</span> pass <span className="kbd">J</span> <span className="kbd">K</span> move
        </span>
        <button type="button" className="btn ghost sm" disabled={!nextHref} onClick={() => nextHref && router.push(nextHref)} title="Skip for now (J)">
          Skip
          <ChevronRight aria-hidden />
        </button>
      </div>

      <Dialog
        open={dialog !== null}
        onClose={() => !pending && setDialog(null)}
        title={dialog === "deeper" ? `Go deeper on “${product}” anyway?` : status === "killed" ? `Let “${product}” go?` : `Not for you: “${product}”?`}
        description={
          dialog === "deeper"
            ? "Verify killed it. Going deeper revives it, checks the evidence rule again, and designs concepts from this pitch. Your reason is logged with the revive."
            : status === "killed"
              ? "It stays killed, and its pitch leaves your queue."
              : "It's killed with your reason and leaves your queue. You can revive it from its page."
        }
        footer={
          <>
            <button type="button" className="btn" onClick={() => setDialog(null)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className={`btn ${dialog === "pass" && status !== "killed" ? "danger" : "primary"}`} onClick={submit} disabled={pending}>
              {pending ? <LoaderCircle className="spin" aria-hidden /> : dialog === "deeper" ? <ArrowRight aria-hidden /> : <Check aria-hidden />}
              {dialog === "deeper" ? "Revive and go deeper" : status === "killed" ? "Let it go" : "Pass on it"}
            </button>
          </>
        }
      >
        {dialog === "pass" && (
          <div className="reason-chips" role="group" aria-label="Common reasons">
            {PASS_REASONS.map((r) => (
              <button key={r} type="button" className={`chip ${text === r ? "on" : ""}`} aria-pressed={text === r} onClick={() => setText(text === r ? "" : r)}>
                {r}
              </button>
            ))}
          </div>
        )}
        <label className="field">
          <span className="field-label">
            {dialog === "deeper" ? "What did Verify miss?" : "Why"} {dialog === "pass" && <span className="opt">(optional)</span>}
          </span>
          <textarea
            className="textarea"
            rows={3}
            value={text}
            placeholder={dialog === "deeper" ? "e.g. The competitor it cites can't handle card-heavy rulebooks" : "Pick one above or write your own"}
            onChange={(e) => {
              setText(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) submit();
            }}
            autoFocus
          />
          {error ? <span className="field-error">{error}</span> : <span className="field-help">Saved in the history. ⌘↵ to submit.</span>}
        </label>
      </Dialog>
    </>
  );
}
