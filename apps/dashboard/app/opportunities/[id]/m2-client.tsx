"use client";

import { useState, useTransition } from "react";
import { Check, ExternalLink, Laptop, LoaderCircle, Lock, PenLine, Rocket, Smartphone } from "lucide-react";
import type { TestPlan } from "@oe/core"; // type-only: erased, so no server code reaches the browser
import type { ActionResult } from "../../actions";
import { Dialog, toast } from "../../components/client";
import { PREVIEW_SANDBOX } from "../../../lib/sandbox";

type FormAction = (prev: ActionResult | null, form: FormData) => Promise<ActionResult>;

/** The landing page exactly as it will be published, in a browser frame with a desktop / phone toggle. */
export function PreviewFrame({ src, displayUrl, title, tall }: { src: string; displayUrl: string; title: string; tall?: boolean }) {
  const [device, setDevice] = useState<"desktop" | "mobile">("desktop");
  return (
    <div className={`frame${tall ? " tall" : ""}`}>
      <div className="frame-bar">
        <span className="frame-dots" aria-hidden>
          <i />
          <i />
          <i />
        </span>
        <span className="frame-url truncate">
          <Lock size={11} aria-hidden />
          {displayUrl}
        </span>
        <div className="segmented" role="group" aria-label="Preview size">
          <button type="button" aria-pressed={device === "desktop"} onClick={() => setDevice("desktop")} title="Desktop">
            <Laptop aria-hidden />
          </button>
          <button type="button" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")} title="Phone">
            <Smartphone aria-hidden />
          </button>
        </div>
        <a href={src} target="_blank" rel="noreferrer" className="btn ghost sm icon" title="Open the preview in a new tab" aria-label="Open the preview in a new tab">
          <ExternalLink aria-hidden />
        </a>
      </div>
      <div className={`frame-body ${device === "mobile" ? "mobile" : ""}`}>
        <iframe title={title} src={src} loading="lazy" sandbox={PREVIEW_SANDBOX} />
      </div>
    </div>
  );
}

const NAME = /^[a-z0-9](?:[a-z0-9-]{0,56}[a-z0-9])?$/;

/**
 * Project name (= subdomain) + the approval click. On success the publish job's live log opens. When the audit found
 * high-severity issues (`highIssues`), the click first asks you to confirm that you read them.
 */
export function PublishForm({
  approve,
  defaultName,
  target,
  blocked,
  highIssues = 0,
}: {
  approve: FormAction;
  defaultName: string;
  target: "cloudflare" | "local";
  blocked: boolean;
  highIssues?: number;
}) {
  const [name, setName] = useState(defaultName);
  const [error, setError] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [pending, start] = useTransition();
  const valid = NAME.test(name);
  const submit = (confirmed = false) => {
    if (!valid) {
      setError("Use lowercase letters, digits and dashes (1–58 characters), not starting or ending with a dash.");
      return;
    }
    if (highIssues > 0 && !confirmed) {
      setConfirming(true);
      return;
    }
    setConfirming(false);
    const fd = new FormData();
    fd.set("projectName", name);
    if (confirmed) fd.set("acceptHighAuditIssues", "yes");
    start(async () => {
      try {
        const res = await approve(null, fd);
        if (res && !res.ok) setError(res.error);
      } catch (err) {
        const digest = (err as { digest?: string }).digest;
        if (typeof digest === "string" && digest.startsWith("NEXT_REDIRECT")) throw err;
        setError((err as Error).message);
      }
    });
  };
  return (
    <div className="stack-sm">
      <label className="field">
        <span className="field-label">Project name</span>
        <div className="input-group">
          <input
            className="input"
            value={name}
            onChange={(e) => {
              setName(e.target.value.toLowerCase().replace(/[^a-z0-9-]/g, ""));
              setError(null);
            }}
            disabled={blocked || pending}
            spellCheck={false}
            aria-invalid={!valid}
          />
          {target === "cloudflare" && <span className="addon">.pages.dev</span>}
        </div>
        <span className="field-help">
          {target === "cloudflare" ? (
            <>
              Goes live at <strong className="mono">https://{name || "…"}.pages.dev</strong>. No third-party names.
            </>
          ) : (
            "Local target: the dashboard serves the page (for testing)."
          )}
        </span>
        {error && <span className="field-error">{error}</span>}
      </label>
      <button type="button" className="btn primary block lg" onClick={() => submit()} disabled={blocked || pending || !name}>
        {pending ? <LoaderCircle className="spin" aria-hidden /> : <Rocket aria-hidden />}
        Approve and publish
      </button>
      <Dialog
        open={confirming}
        onClose={() => setConfirming(false)}
        title={`Publish despite ${highIssues === 1 ? "a serious issue" : `${highIssues} serious issues`}?`}
        description="The audit says this page shouldn't go out as it is. Publishing makes it public under your name. Read the audit's notes first; a new version fixes them."
        footer={
          <>
            <button type="button" className="btn" onClick={() => setConfirming(false)} autoFocus>
              Go back
            </button>
            <button type="button" className="btn danger" onClick={() => submit(true)} disabled={pending}>
              {pending ? <LoaderCircle className="spin" aria-hidden /> : <Rocket aria-hidden />}
              Publish anyway
            </button>
          </>
        }
      />
    </div>
  );
}

/** Logs "I posted this reply now". */
export function MarkPostedButton({ action, posted }: { action: () => Promise<void>; posted: boolean }) {
  const [pending, start] = useTransition();
  if (posted) {
    return (
      <span className="status good">
        <Check aria-hidden />
        Posted
      </span>
    );
  }
  return (
    <button
      type="button"
      className="btn sm"
      disabled={pending}
      title="Log that you posted this reply now (the system never posts for you)"
      onClick={() =>
        start(async () => {
          await action();
          toast({ title: "Logged as posted", description: "Paste the replies people write on the Test tab." });
        })
      }
    >
      {pending ? <LoaderCircle className="spin" aria-hidden /> : <Check aria-hidden />}
      Mark as posted
    </button>
  );
}

const pctIn = (v: number) => String(Math.round(v * 1000) / 10);

/** Structured editor for the pre-registered test plan. After the test starts, changes need a reason (logged as an amendment). */
export function PlanEditor({ plan, locked, save }: { plan: TestPlan; locked: boolean; save: FormAction }) {
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({
    min_visitors: String(plan.min_visitors),
    duration_days: String(plan.duration_days),
    success_rate: pctIn(plan.success.signup_rate),
    preorders: String(plan.success.preorders),
    kill_rate: pctIn(plan.kill.signup_rate_below),
    kill_after: String(plan.kill.after_visitors),
    channels: plan.channels.join("\n"),
    reason: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const set = (k: keyof typeof v) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setV((x) => ({ ...x, [k]: e.target.value }));
    setError(null);
  };
  const submit = () => {
    const next: TestPlan = {
      channels: v.channels.split("\n").map((s) => s.trim()).filter(Boolean),
      min_visitors: Number(v.min_visitors),
      duration_days: Number(v.duration_days),
      success: { signup_rate: Number(v.success_rate) / 100, preorders: Number(v.preorders) },
      kill: { signup_rate_below: Number(v.kill_rate) / 100, after_visitors: Number(v.kill_after) },
    };
    if (locked && !v.reason.trim()) {
      setError("The test has started: say why the plan changes (it is logged as an amendment).");
      return;
    }
    const fd = new FormData();
    fd.set("plan", JSON.stringify(next));
    fd.set("reason", v.reason.trim());
    start(async () => {
      const res = await save(null, fd);
      if (res.ok) {
        setOpen(false);
        toast({ title: res.message ?? "Plan saved" });
      } else setError(res.error);
    });
  };
  const num = (k: keyof typeof v, label: string, unit?: string, help?: string) => (
    <label className="field">
      <span className="field-label">{label}</span>
      <div className="input-group">
        <input className="input" inputMode="decimal" value={v[k]} onChange={set(k)} />
        {unit && <span className="addon">{unit}</span>}
      </div>
      {help && <span className="field-help">{help}</span>}
    </label>
  );
  return (
    <>
      <button type="button" className="btn sm" onClick={() => setOpen(true)}>
        <PenLine aria-hidden />
        {locked ? "Amend plan" : "Edit plan"}
      </button>
      <Dialog
        open={open}
        onClose={() => !pending && setOpen(false)}
        wide
        title={locked ? "Amend the pre-registered plan" : "Edit the test plan"}
        description={locked ? "The test has started, so the plan is locked. An amendment is allowed but recorded with your reason and shown as “amended”." : "These thresholds lock when the test starts. Decide them now, before you see any data."}
        footer={
          <>
            <button type="button" className="btn" onClick={() => setOpen(false)} disabled={pending}>
              Cancel
            </button>
            <button type="button" className="btn primary" onClick={submit} disabled={pending}>
              {pending && <LoaderCircle className="spin" aria-hidden />}
              {locked ? "Save amendment" : "Save plan"}
            </button>
          </>
        }
      >
        <div className="field-row">
          {num("min_visitors", "Sample size", "visitors", "Targeted visitors before deciding")}
          {num("duration_days", "Duration", "days", "Whichever comes first")}
        </div>
        <div className="field-row">
          {num("success_rate", "Promising at", "% signups")}
          {num("preorders", "…or pre-orders", "orders")}
        </div>
        <div className="field-row">
          {num("kill_rate", "Kill below", "% signups")}
          {num("kill_after", "…after", "visitors")}
        </div>
        <label className="field">
          <span className="field-label">Channels</span>
          <textarea className="textarea" rows={4} value={v.channels} onChange={set("channels")} />
          <span className="field-help">One per line: where you will post by hand, plus search and marketplaces.</span>
        </label>
        {locked && (
          <label className="field">
            <span className="field-label">Why change it now?</span>
            <input className="input" value={v.reason} onChange={set("reason")} placeholder="e.g. Forum traffic is higher than expected" />
          </label>
        )}
        {error && <p className="form-message err">{error}</p>}
      </Dialog>
    </>
  );
}
