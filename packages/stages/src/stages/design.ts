import {
  PageDesignOutputSchema,
  createBundle,
  eq,
  getBundle,
  getConcept,
  getOpportunity,
  latestBundle,
  notify,
  schema,
  type AssetBundle,
  type Concept,
  type DistributionKit,
  type PageDesignOutput,
} from "@oe/core";
import type { StageContext, StageModule } from "../types";
import { requestAudit } from "./audit";
import { opportunityBrief } from "./concept";
import { checksOf, pagePolicy, pagePromptVars, validatePage, writeFilesInto } from "./page-common";

/**
 * Design: a new page for an existing landing page's product, designed again from scratch (`site/`), keeping what the
 * page says and its distribution kit. The current page's files are in the workdir for reference (read-only); pages
 * from before agent-written pages give their copy instead. The result is a new bundle version that gets the code
 * checks, the audit and its own approval, like an Assets run.
 */

export const CURRENT_DIR = "current";

function targets(ctx: StageContext): { concept: Concept; bundle: AssetBundle } {
  const concept = getConcept(ctx.db, Number(ctx.job.payload?.conceptId));
  const bundle = getBundle(ctx.db, Number(ctx.job.payload?.bundleId));
  if (!concept || !bundle || bundle.conceptId !== concept.id) throw new Error(`design job #${ctx.job.id} has no landing page to redesign`);
  return { concept, bundle };
}

/** How the prompt describes the page being redesigned. */
function currentPageSection(bundle: AssetBundle): string {
  if (bundle.site) {
    return [
      `The current page's files are in \`${CURRENT_DIR}/\` (read-only), for its words and facts; don't copy its design.`,
      "What it says about itself:",
      "",
      "```json",
      JSON.stringify(bundle.landing, null, 2),
      "```",
    ].join("\n");
  }
  const { design: _old, ...copy } = bundle.landing as Record<string, unknown>;
  return ["The current page was made with an older template, so only its words exist:", "", "```json", JSON.stringify(copy, null, 2), "```"].join("\n");
}

export const designStage: StageModule<PageDesignOutput> = {
  stage: "design",
  promptName: "design",
  schema: PageDesignOutputSchema,
  writesPage: true,
  policy: (outputFile) => pagePolicy("design", outputFile),

  setupWorkdir(ctx, workdir) {
    const { bundle } = targets(ctx);
    if (bundle.site) writeFilesInto(workdir, CURRENT_DIR, bundle.site, true);
  },

  promptVars(ctx) {
    const { concept, bundle } = targets(ctx);
    const opp = getOpportunity(ctx.db, concept.opportunityId)!;
    return {
      ...pagePromptVars(ctx.settings, opp),
      today: ctx.today,
      current_page: currentPageSection(bundle),
      concept_json: JSON.stringify({ ...concept.data, test_plan: undefined }, null, 2),
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
    };
  },

  async validate(ctx, output, { files }) {
    const { concept } = targets(ctx);
    return validatePage(ctx, getOpportunity(ctx.db, concept.opportunityId), output.landing, files);
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.assetBundles.id }).from(schema.assetBundles).where(eq(schema.assetBundles.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", bundleId: existing.id };
    const concept = getConcept(tx, Number(ctx.job.payload?.conceptId));
    const bundle = getBundle(tx, Number(ctx.job.payload?.bundleId));
    if (!concept || !bundle) throw new Error("concept or landing page disappeared");
    if (concept.status !== "active") return { skipped: `concept is ${concept.status}` };
    // A newer version (another Assets or Design run) wins: redesigning an older one would bring back its words.
    if (latestBundle(tx, concept.id)?.id !== bundle.id) return { skipped: "a newer landing page version exists; run the design again on it" };

    const checks = checksOf(run.extra);
    const created = createBundle(tx, {
      concept,
      output: { landing: output.landing, distribution: bundle.kit as unknown as DistributionKit },
      site: run.files,
      checks: checks as unknown as Record<string, unknown>,
      lint: { errors: [], warnings: checks?.warnings ?? [] },
      jobId: ctx.job.id,
      runId: run.runId,
    });
    const opp = getOpportunity(tx, concept.opportunityId)!;
    notify(tx, {
      kind: "info",
      title: "A redesigned landing page is being audited",
      body: `"${output.landing.product_name}" v${created.bundle.version} passed its code checks; the audit runs next, then it waits for your approval.`,
      link: `/opportunities/${opp.id}?tab=assets`,
    });
    const audit = requestAudit(tx, created.bundle.id, "after the code checks");
    return { bundleId: created.bundle.id, version: created.bundle.version, approvalId: created.approval.id, auditJobId: audit.job.id, warnings: checks?.warnings ?? [] };
  },
};
