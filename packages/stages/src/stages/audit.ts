import { chmodSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  AuditOutputSchema,
  CONCEPT_NOTICE,
  and,
  auditFor,
  checkAuditQuotes,
  createAudit,
  eq,
  getBundle,
  getConcept,
  getOpportunity,
  getSettings,
  highAuditIssues,
  inArray,
  notify,
  nowIso,
  schema,
  systemEvent,
  trademarkTermsFor,
  enqueueJob,
  type AssetBundle,
  type AuditOutput,
  type Job,
  type Tx,
} from "@oe/core";
import { PAGE_CONTRACT } from "../landing/page";
import { FAKE_DOOR_DISCLOSURE, consentText } from "../landing/render";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { opportunityBrief } from "./concept";

/**
 * Audit: before you approve a test page, a second agent reads its files (copied read-only into its workdir, no web
 * access) and reports what the code checks can't judge: honesty, trademarks, whether the disclosures are clear rather
 * than just present, anything odd in the code, and whether the design fits the product. Advisory: the result sits
 * next to the approve button, and approving a page with a high-severity issue needs your explicit confirmation.
 */

export const AUDIT_DIR = "page";
const ACTIVE = ["queued", "running", "paused", "blocked_no_harness"];

function bundleFor(ctx: StageContext): AssetBundle & { site: Record<string, string> } {
  const b = getBundle(ctx.db, Number(ctx.job.payload?.bundleId));
  if (!b?.site) throw new Error(`audit job #${ctx.job.id} has no agent-written page to read`);
  return b as AssetBundle & { site: Record<string, string> };
}

interface CheckSummary {
  items?: Array<{ label: string; status: string; detail?: string }>;
  visibleText?: string;
}

/** The page's visible text for the prompt, without the consent text (ours, and it names you). */
function visibleTextFor(b: AssetBundle, product: string, operator: ReturnType<typeof getSettings>["operator"]): string {
  let text = ((b.checks as CheckSummary | null)?.visibleText ?? "").split(consentText(product, operator)).join("[the CASL consent text, written into the page by the pipeline]");
  for (const part of [operator.mailingAddress, operator.email, operator.brand, operator.name].map((x) => x.trim()).filter((x) => x.length >= 3)) {
    text = text.split(part).join("[the developer]");
  }
  return text.slice(0, 12_000);
}

export const auditStage: StageModule<AuditOutput> = {
  stage: "audit",
  promptName: "audit",
  schema: AuditOutputSchema,
  // No web, no shell: it reads the files in its workdir and writes only its output file.
  policy: (outputFile) => defaultPolicy("audit", outputFile),

  setupWorkdir(ctx, workdir) {
    const b = bundleFor(ctx);
    for (const [rel, body] of Object.entries(b.site)) {
      const file = path.join(workdir, AUDIT_DIR, rel);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, body);
      chmodSync(file, 0o444);
    }
  },

  promptVars(ctx) {
    const b = bundleFor(ctx);
    const concept = getConcept(ctx.db, b.conceptId);
    const opp = getOpportunity(ctx.db, b.opportunityId)!;
    const landing = b.landing as { product_name?: string };
    const checks = (b.checks as CheckSummary | null)?.items ?? [];
    return {
      today: ctx.today,
      page_dir: AUDIT_DIR,
      files: Object.entries(b.site)
        .map(([p, body]) => `- ${AUDIT_DIR}/${p} (${Math.max(1, Math.round(Buffer.byteLength(body) / 1000))} KB)`)
        .join("\n"),
      landing_json: JSON.stringify(b.landing, null, 2),
      concept_json: JSON.stringify(concept ? { name: concept.name, ...concept.data, test_plan: undefined } : {}, null, 2),
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      contract: PAGE_CONTRACT,
      notice: CONCEPT_NOTICE,
      fake_door: FAKE_DOOR_DISCLOSURE,
      checks: checks.length ? checks.map((i) => `- ${i.status.toUpperCase()} ${i.label}${i.detail ? `: ${i.detail}` : ""}`).join("\n") : "(the code checks have not run on this page)",
      visible_text: visibleTextFor(b, String(landing.product_name ?? ""), ctx.settings.operator) || "(not available)",
    };
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.audits.id }).from(schema.audits).where(eq(schema.audits.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", auditId: existing.id };
    const b = getBundle(tx, Number(ctx.job.payload?.bundleId));
    if (!b?.site) return { skipped: "the page disappeared" };
    const { audit, warnings } = checkAuditQuotes(output, b.site, (b.checks as CheckSummary | null)?.visibleText ?? "");
    const row = createAudit(tx, { bundle: b, audit, jobId: ctx.job.id, runId: run.runId, harnessId: run.harnessId, model: run.model });
    const high = audit.issues.filter((i) => i.severity === "high").length;
    const product = String((b.landing as { product_name?: string }).product_name ?? "the page");
    notify(tx, {
      kind: "approval_waiting",
      title: high ? `The audit flagged ${high} serious issue${high === 1 ? "" : "s"} on “${product}”` : `“${product}” is audited and waiting for your approval`,
      body: audit.summary,
      link: `/opportunities/${b.opportunityId}?tab=assets`,
    });
    return { auditId: row.id, issues: audit.issues.length, high, designFit: audit.design_fit.verdict, warnings };
  },
};

/** The audit job of a bundle that is queued or running, if any. */
export function activeAudit(db: Tx, bundleId: number): Job | undefined {
  return db
    .select()
    .from(schema.jobs)
    .where(and(eq(schema.jobs.stage, "audit"), inArray(schema.jobs.status, ACTIVE)))
    .all()
    .find((j) => Number(j.payload?.bundleId) === bundleId);
}

/**
 * Queues the audit of a test page (automatically after its code checks, or again on request). Template bundles and
 * pitches are never audited.
 */
export function requestAudit(db: Tx, bundleId: number, why = "requested"): { job: Job; created: boolean } {
  const b = getBundle(db, bundleId);
  if (!b) throw new Error(`landing page ${bundleId} not found`);
  if (!b.site) throw new Error("only agent-written pages are audited");
  const running = activeAudit(db, bundleId);
  if (running) return { job: running, created: false };
  const res = enqueueJob(db, {
    stage: "audit",
    idempotencyKey: `audit:bundle:${bundleId}:${b.hash.slice(0, 12)}:${nowIso()}`,
    opportunityId: b.opportunityId,
    payload: { bundleId },
    priority: 2,
    maxFailures: getSettings(db).worker.maxFailures,
  });
  systemEvent(db, res.job.id, `Audit of landing page v${b.version} (${why}).`);
  return res;
}

/**
 * Whether a bundle may be approved as far as the audit goes: template bundles always; a page once its audit is done,
 * and with high-severity issues only when you confirm them.
 */
export function auditGate(db: Tx, bundle: AssetBundle): { ok: true; high: number } | { ok: false; reason: string; needsConfirm?: boolean; high?: number } {
  if (!bundle.site) return { ok: true, high: 0 };
  const audit = auditFor(db, bundle);
  if (!audit) {
    const running = activeAudit(db, bundle.id);
    return { ok: false, reason: running ? "the audit of this page is still running" : "this page has no audit yet: run the audit first" };
  }
  const high = highAuditIssues(audit).length;
  return high ? { ok: false, reason: `the audit flagged ${high} high-severity issue${high === 1 ? "" : "s"}`, needsConfirm: true, high } : { ok: true, high: 0 };
}
