import {
  PageAssetsOutputSchema,
  createBundle,
  eq,
  getConcept,
  getPitch,
  getOpportunity,
  lintKit,
  schema,
  transition,
  type Concept,
  type PageAssetsOutput,
  type Pitch,
  type Tx,
} from "@oe/core";
import type { StageContext, StageModule } from "../types";
import { requestAudit } from "./audit";
import { opportunityBrief } from "./concept";
import { SITE_DIR, checksOf, pagePolicy, pagePromptVars, validatePage, writeFilesInto } from "./page-common";

/**
 * Assets: the test page, designed and written by the agent from scratch for this product (`site/`), and the
 * distribution kit. The code checks run on the page (repair run on failure), then the bundle waits for its audit and
 * your approval. Nothing is published by this stage.
 */

function conceptFor(ctx: StageContext): Concept {
  const id = Number(ctx.job.payload?.conceptId);
  const c = Number.isInteger(id) ? getConcept(ctx.db, id) : undefined;
  if (!c) throw new Error(`assets job #${ctx.job.id} has no concept`);
  return c;
}

const pitchOf = (db: Tx, c: Concept): Pitch | undefined => (c.pitchId ? getPitch(db, c.pitchId) : undefined);

/** The pitch page a concept grew from, as the starting point of its test page (empty when it has none). */
export function pitchPageSection(db: Tx, c: Concept): string {
  const p = pitchOf(db, c);
  if (!p) return "";
  const intro = [
    "## The page the developer liked",
    "",
    "This concept grew from a pitch: a landing page draft the developer looked at and asked to go deeper on. Start",
    "from it. Keep its design, its voice and its strongest lines; change what the concept changed (the name, the",
    "price, the scope, the answers about what it will and won't do). The rules below still apply.",
    "",
  ];
  if (p.site) {
    return [
      ...intro,
      `Its files are already in \`${SITE_DIR}/\`: edit them in place. What it said about itself:`,
      "",
      "```json",
      JSON.stringify(p.landing, null, 2),
      "```",
      "",
      "",
    ].join("\n");
  }
  return [
    ...intro,
    "It was made with an older template, so only its words and its art direction exist; build the page from them:",
    "",
    "```json",
    JSON.stringify(p.landing, null, 2),
    "```",
    "",
    "",
  ].join("\n");
}

export const assetsStage: StageModule<PageAssetsOutput> = {
  stage: "assets",
  promptName: "assets",
  schema: PageAssetsOutputSchema,
  writesPage: true,
  policy: (outputFile) => pagePolicy("assets", outputFile),

  setupWorkdir(ctx, workdir) {
    const p = pitchOf(ctx.db, conceptFor(ctx));
    if (p?.site) writeFilesInto(workdir, SITE_DIR, p.site, false);
  },

  promptVars(ctx) {
    const c = conceptFor(ctx);
    const opp = getOpportunity(ctx.db, c.opportunityId)!;
    const pricing = (c.data.pricing ?? {}) as { price_usd?: number; model?: string };
    return {
      ...pagePromptVars(ctx.settings, opp),
      today: ctx.today,
      concept_json: JSON.stringify({ ...c.data, test_plan: c.testPlan }, null, 2),
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      price_hint: pricing.price_usd ? `the concept proposes $${pricing.price_usd} (${(pricing.model ?? "").replace(/_/g, " ")})` : "from the concept",
      pitch_page: pitchPageSection(ctx.db, c),
    };
  },

  async validate(ctx, output, { files }) {
    const c = conceptFor(ctx);
    const page = await validatePage(ctx, getOpportunity(ctx.db, c.opportunityId), output.landing, files);
    const kit = lintKit(output.distribution, output.landing.product_name);
    return { errors: [...page.errors, ...kit.errors], warnings: [...page.warnings, ...kit.warnings], extra: page.extra };
  },

  apply(tx, ctx, output, run) {
    const c = getConcept(tx, Number(ctx.job.payload?.conceptId));
    if (!c) throw new Error("concept disappeared");
    const existing = tx.select({ id: schema.assetBundles.id }).from(schema.assetBundles).where(eq(schema.assetBundles.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", bundleId: existing.id };
    if (c.status !== "active") return { skipped: `concept is ${c.status}` };

    const opp = getOpportunity(tx, c.opportunityId)!;
    const checks = checksOf(run.extra);
    const kit = lintKit(output.distribution, output.landing.product_name);
    const { bundle, approval } = createBundle(tx, {
      concept: c,
      output,
      site: run.files,
      checks: checks as unknown as Record<string, unknown>,
      lint: { errors: [], warnings: [...(checks?.warnings ?? []), ...kit.warnings] },
      jobId: ctx.job.id,
      runId: run.runId,
    });
    if (opp.state === "CONCEPTED") {
      transition(tx, {
        opportunityId: opp.id,
        to: "ASSETS_READY",
        actor: { type: "agent", name: `${run.harnessId}/${run.model ?? "default model"}` },
        reason: `Landing page and distribution kit ready for "${output.landing.product_name}" (bundle v${bundle.version}); passed the code checks, audit next`,
        jobId: ctx.job.id,
        runId: run.runId,
      });
    }
    // The audit reads the page next; its result (and a notification) brings the page to your approval.
    const audit = requestAudit(tx, bundle.id, "after the code checks");
    return { bundleId: bundle.id, version: bundle.version, approvalId: approval.id, auditJobId: audit.job.id, warnings: checks?.warnings ?? [] };
  },
};
