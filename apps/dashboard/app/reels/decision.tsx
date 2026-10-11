"use client";

import { useState, useTransition } from "react";
import { Check, LoaderCircle, X } from "lucide-react";
import type { Reel } from "../../lib/reels";
import { passAction, validateReelAction } from "../actions";
import { Dialog, toast } from "../components/client";
import { haptic } from "../components/feel";

const REASONS = ["I wouldn't buy it", "Too small a market", "Not a product I want to build", "Already solved well enough", "The idea didn't convince me"];

/** These decisions affect the pipeline. Taste thumbs and the version heart stay independent. */
export function ReelDecision({ reel, videoId, onModal }: { reel: Reel; videoId: number; onModal: (open: boolean) => void }) {
  const [dialog, setDialog] = useState<"validate" | "pass" | null>(null);
  const [reason, setReason] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const killed = reel.status === "killed";
  const close = () => { if (!pending) { setDialog(null); onModal(false); } };
  function run(kind: "validate" | "pass", text = reason) {
    start(async () => {
      setError("");
      try {
        const form = new FormData(); form.set("reason", text);
        const res = kind === "validate" ? await validateReelAction(videoId, text) : await passAction(reel.oppId, null, form);
        if (!res.ok) { setError(res.error); haptic("warn"); toast({ title: res.error, tone: "crit" }); return; }
        setDialog(null); onModal(false); setReason("");
        setDone(kind === "validate" ? "Validated · page next" : "Passed");
        haptic(kind === "validate" ? "success" : "heavy");
        toast({ title: res.message ?? "Done", tone: kind === "validate" ? "good" : undefined });
      } catch { setError("Couldn't save your decision. Try again."); haptic("warn"); toast({ title: "Couldn't save your decision. Try again.", tone: "crit" }); }
    });
  }
  if (done || reel.decided === "Validated") return <p className="reel-decision-result" role="status"><Check aria-hidden /> {done ?? "Validated"}</p>;
  if (!["verified", "your_call", "killed"].includes(reel.status)) return null;
  return <>
    <div className="reel-decisions" aria-label="Decide on this idea">
      <button type="button" onClick={() => {
        if (killed) { setError(""); setDialog("validate"); onModal(true); haptic("tap"); }
        else run("validate", "");
      }} disabled={pending} title="Make its pitch page, then continue to Concept and test assets"><Check aria-hidden /> Validate</button>
      <button type="button" onClick={() => { setError(""); setDialog("pass"); onModal(true); haptic("tap"); }} disabled={pending || reel.decided === "Passed"}><X aria-hidden /> {reel.decided === "Passed" ? "Passed" : "Pass"}</button>
      {pending && <LoaderCircle className="spin" aria-label="Saving decision" />}
    </div>
    <Dialog open={dialog !== null} onClose={close} title={dialog === "validate" ? `Validate ${reel.product}?` : `Pass on ${reel.product}?`} description={dialog === "validate" ? "This revives a judgment kill. Say what Verify missed; the evidence rule is checked again. Its page and Concept follow." : killed ? "Agree with Verify and let it go. Your reason is saved; you can revive it later." : "Kill it with your reason and skip its page. You can revive it later. Tap a reason, or write your own."} footer={<>
      <button type="button" className="btn" disabled={pending} onClick={close}>Cancel</button>
      <button type="button" className={`btn ${dialog === "pass" ? "danger" : "primary"}`} disabled={pending || (dialog === "validate" && !reason.trim())} onClick={() => run(dialog === "validate" ? "validate" : "pass")}>{pending ? <LoaderCircle className="spin" aria-hidden /> : <Check aria-hidden />}{dialog === "validate" ? "Revive and validate" : killed ? "Let it go" : "Pass on it"}</button>
    </>}>
      {dialog === "pass" && <div className="reason-chips" role="group" aria-label="Common reasons: one tap passes with it">{REASONS.map((r) => <button key={r} type="button" className="chip" disabled={pending} onClick={() => run("pass", r)}>{r}</button>)}</div>}
      <label className="field"><span className="field-label">{dialog === "validate" ? "What did Verify miss?" : "Or in your words (optional)"}</span><textarea className="textarea" rows={3} maxLength={2000} value={reason} onChange={(e) => setReason(e.target.value)} autoFocus={dialog === "validate"} /><span className="field-help">Saved in the history.</span></label>
      {error && <p className="form-message err" role="alert">{error}</p>}
    </Dialog>
  </>;
}
