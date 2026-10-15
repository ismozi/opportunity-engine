import "server-only";
import { createHash } from "node:crypto";
import { allHarnessStatuses, getSettings, listJobs, listOpportunities, pendingApprovals, type DB, type Settings } from "@oe/core";
import { edgeFromEnv, reelReviewQueue, operatorMissing } from "@oe/stages";
import { until } from "./format";
import { stageLabel } from "./meta";

export interface AttentionItem {
  id: string;
  kind: "approval" | "pitches" | "operator" | "edge" | "blocked" | "failed" | "harness";
  tone: "warn" | "crit" | "info";
  title: string;
  desc: string;
  href: string;
  action: string;
}

const FAILED_WINDOW_MS = 3 * 86_400_000;

/**
 * Everything that is waiting on you, most actionable first, minus what you dismissed. An item's id names its content
 * (the ideas in the Reels queue, a harness's status), so a dismissed item shows again when it changes.
 */
export function attentionItems(db: DB, s: Settings = getSettings(db), now = Date.now(), { includeDismissed = false } = {}): AttentionItem[] {
  const items = allAttentionItems(db, s, now);
  if (includeDismissed) return items;
  const dismissed = new Set(s.dismissedAttention);
  return items.filter((i) => !dismissed.has(i.id));
}

function allAttentionItems(db: DB, s: Settings, now: number): AttentionItem[] {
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
  const queue = reelReviewQueue(db);
  if (queue.length) {
    const names = queue.slice(0, 3).map((i) => `“${i.opp.title}”`);
    items.push({
      id: `pitches-${createHash("sha1").update(queue.map((i) => i.opp.id).sort((a, b) => a - b).join(",")).digest("hex").slice(0, 12)}`,
      kind: "pitches",
      tone: "info",
      title: queue.length === 1 ? `An idea waits in Reels: ${names[0]}` : `${queue.length} ideas wait in Reels`,
      desc: queue.length === 1 ? "Watch its film, then validate or pass." : `${names.join(", ")}${queue.length > 3 ? ` and ${queue.length - 3} more` : ""}. Watch each film, then validate or pass.`,
      href: `/reels?at=${queue[0]!.opp.id}`,
      action: "Look",
    });
  }
  if (approvals.length && operatorMissing(s.operator).length) {
    items.push({
      id: "operator",
      kind: "operator",
      tone: "warn",
      title: "Add your operator identity before publishing",
      desc: "CASL requires your name, a contact email and a mailing address on every consent request.",
      href: "/settings/identity",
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
      href: "/settings/identity#publishing",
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
      id: `harness-${h.id}-${h.status}`,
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
