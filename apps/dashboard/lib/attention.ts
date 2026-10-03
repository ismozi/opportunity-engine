import "server-only";
import { allHarnessStatuses, getSettings, listJobs, listOpportunities, pendingApprovals, verifyCalibration, type DB, type Settings } from "@oe/core";
import { awaitsVerifyDecision, edgeFromEnv, firstLookQueue, operatorMissing, scoreBarPreview } from "@oe/stages";
import { until } from "./format";
import { stageLabel } from "./meta";

export interface AttentionItem {
  id: string;
  kind: "approval" | "pitches" | "scorebar" | "review" | "calibration" | "operator" | "edge" | "blocked" | "failed" | "harness";
  tone: "warn" | "crit" | "info";
  title: string;
  desc: string;
  href: string;
  action: string;
  /** For "scorebar": what applying the bar does to each one. */
  lines?: string[];
}

const FAILED_WINDOW_MS = 3 * 86_400_000;

/** Everything that is waiting on you, most actionable first. */
export function attentionItems(db: DB, s: Settings = getSettings(db), now = Date.now()): AttentionItem[] {
  const opps = new Map(listOpportunities(db).map((o) => [o.id, o]));
  const items: AttentionItem[] = [];

  const approvals = pendingApprovals(db);
  for (const a of approvals) {
    const product = /"([^"]+)"/.exec(a.summary)?.[1];
    const opp = a.opportunityId ? opps.get(a.opportunityId) : undefined;
    items.push({
      id: `approval-${a.id}`,
      kind: "approval",
      tone: "warn",
      title: product ? `Approve the “${product}” landing page?` : a.summary,
      desc: opp ? `${opp.title} · read the preview, then publish or reject` : "Read the preview, then publish or reject",
      href: a.opportunityId ? `/opportunities/${a.opportunityId}?tab=assets` : "/",
      action: "Review",
    });
  }
  // Pitches waiting for your first look: one item for the whole queue (the Pitches page walks through them).
  const queue = firstLookQueue(db);
  if (queue.length) {
    const names = queue.slice(0, 3).map((i) => `“${(i.pitch.landing as { product_name?: string }).product_name ?? i.opp.title}”`);
    items.push({
      id: "pitches",
      kind: "pitches",
      tone: "info",
      title: queue.length === 1 ? `A pitch waits for your first look: ${names[0]}` : `${queue.length} pitches wait for your first look`,
      desc: queue.length === 1 ? "Read the page the way its customers would, then go deeper or pass." : `${names.join(", ")}${queue.length > 3 ? ` and ${queue.length - 3} more` : ""}. Read each page first; the research is one click away.`,
      href: `/pitches/${queue[0]!.opp.id}`,
      action: "Look",
    });
  }
  const pitched = new Set(queue.map((i) => i.opp.id));
  // Judged "borderline" before the score bar existed: one item, decided from the scores Verify already gave.
  const legacy = [...opps.values()].flatMap((o) => {
    const bar = o.state === "DISCOVERED" ? scoreBarPreview(db, o.id) : null;
    return bar ? [{ o, bar }] : [];
  });
  if (legacy.length) {
    const killed = legacy.filter((x) => !x.bar.pass).length;
    items.push({
      id: "scorebar",
      kind: "scorebar",
      tone: "warn",
      title: `${legacy.length === 1 ? "1 idea was" : `${legacy.length} ideas were`} judged before the score bar`,
      desc: `Verify called ${legacy.length === 1 ? "it" : "them"} borderline. The bar (${s.verifyBar.toFixed(1)}) decides from the scores it gave: ${legacy.length - killed} verified, ${killed} killed, revivable. No agent runs.`,
      href: legacy.length === 1 ? `/opportunities/${legacy[0]!.o.id}` : "/",
      action: "Apply the bar",
      lines: legacy.map((x) => `${x.o.title}: ${x.bar.score.toFixed(1)} → ${x.bar.pass ? "verified" : "killed"}`),
    });
  }
  for (const o of opps.values()) {
    // A your-call idea with a pitch is decided from the pitch (it's in the first-look queue).
    if (o.state !== "DISCOVERED" || !awaitsVerifyDecision(db, o.id) || legacy.some((x) => x.o.id === o.id) || pitched.has(o.id)) continue;
    const v = (o.verification ?? {}) as { review?: string[]; summary?: string };
    items.push({
      id: `review-${o.id}`,
      kind: "review",
      tone: "warn",
      title: `Your call: “${o.title}”`,
      desc: v.review?.[0] ?? v.summary ?? "Read Verify's case for and against, then decide.",
      href: `/opportunities/${o.id}`,
      action: "Decide",
    });
  }
  for (const r of verifyCalibration(db, s).filter((x) => x.alert)) {
    items.push({
      id: `calibration-${r.harness}-${r.model}`,
      kind: "calibration",
      tone: "warn",
      title: `Verify may be too harsh on ${r.harness} · ${r.model}`,
      desc: `It killed ${r.killed + r.belowBar} of its last ${r.judged} judgments${r.belowBar ? ` (${r.belowBar} below the score bar)` : ""}. Read a few kills and revive the ones it got wrong.`,
      href: "/coverage#verify",
      action: "Review",
    });
  }
  if (approvals.length && operatorMissing(s.operator).length) {
    items.push({
      id: "operator",
      kind: "operator",
      tone: "warn",
      title: "Add your operator identity before publishing",
      desc: "CASL requires your name, a contact email and a mailing address on every consent request.",
      href: "/settings#identity",
      action: "Add",
    });
  }
  if (approvals.length && s.publish.target === "cloudflare" && !edgeFromEnv()) {
    items.push({
      id: "edge",
      kind: "edge",
      tone: "warn",
      title: "Connect Cloudflare before publishing",
      desc: "Run pnpm edge:setup once (it needs your Cloudflare token in .env), then restart pnpm dev.",
      href: "/settings#publishing",
      action: "Details",
    });
  }
  for (const j of listJobs(db, { statuses: ["blocked_no_harness"] })) {
    items.push({
      id: `blocked-${j.id}`,
      kind: "blocked",
      tone: "warn",
      title: `${stageLabel(j.stage)} is waiting for a harness`,
      desc: `${j.blockedReason ?? "No harness is available"}${j.availableAt ? ` · retries ${until(j.availableAt, now)}` : ""}`,
      href: `/jobs/${j.id}`,
      action: "View",
    });
  }
  for (const j of listJobs(db, { statuses: ["failed"], limit: 20 })) {
    if (now - Date.parse(j.updatedAt) > FAILED_WINDOW_MS) continue;
    const opp = j.opportunityId ? opps.get(j.opportunityId) : undefined;
    items.push({
      id: `failed-${j.id}`,
      kind: "failed",
      tone: "crit",
      title: `${stageLabel(j.stage)} failed${opp ? ` for “${opp.title}”` : ""}`,
      desc: (j.lastError ?? "Failed after its retries").split("\n")[0]!.slice(0, 180),
      href: `/jobs/${j.id}`,
      action: "Open",
    });
  }
  for (const h of allHarnessStatuses(db, s)) {
    if (!s.harnessPriority.includes(h.id) || (h.status !== "not_installed" && h.status !== "not_authenticated")) continue;
    items.push({
      id: `harness-${h.id}`,
      kind: "harness",
      tone: "crit",
      title: `${h.label} ${h.status === "not_installed" ? "isn't installed" : "isn't logged in"}`,
      desc: h.reason ?? h.detail ?? "Jobs skip it until it's fixed.",
      href: "/harnesses",
      action: "Fix",
    });
  }
  return items;
}
