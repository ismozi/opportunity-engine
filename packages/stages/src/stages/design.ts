import {
  DesignOutputSchema,
  LANDING_ICONS,
  createBundle,
  eq,
  getBundle,
  getConcept,
  getOpportunity,
  latestBundle,
  lintAssets,
  notify,
  schema,
  trademarkTermsFor,
  type AssetBundle,
  type AssetsOutput,
  type Concept,
  type DesignOutput,
  type DistributionKit,
  type LandingCopy,
  type LandingInput,
} from "@oe/core";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { directionGuide } from "./assets";
import { opportunityBrief } from "./concept";

/**
 * A design-only run on an existing landing page: new art direction (and, when the headlines are long, tighter ones)
 * for the same copy and distribution kit. The result is a new bundle version with its own pending approval, like a
 * new Assets run, but the agent only reads the page and writes the design.
 */

function targets(ctx: StageContext): { concept: Concept; bundle: AssetBundle } {
  const concept = getConcept(ctx.db, Number(ctx.job.payload?.conceptId));
  const bundle = getBundle(ctx.db, Number(ctx.job.payload?.bundleId));
  if (!concept || !bundle || bundle.conceptId !== concept.id) throw new Error(`design job #${ctx.job.id} has no landing page to restyle`);
  return { concept, bundle };
}

/** The bundle's copy with the run's headlines (if any) and design. */
export function restyled(landing: LandingInput, out: DesignOutput): LandingCopy {
  return {
    ...landing,
    ...(out.headline ? { headline: out.headline } : {}),
    ...(out.headline_b && landing.headline_b ? { headline_b: out.headline_b } : {}),
    design: out.design,
  } as LandingCopy;
}

function merged(bundle: AssetBundle, out: DesignOutput): AssetsOutput {
  return { landing: restyled(bundle.landing as unknown as LandingInput, out), distribution: bundle.kit as unknown as DistributionKit };
}

export const designStage: StageModule<DesignOutput> = {
  stage: "design",
  promptName: "design",
  schema: DesignOutputSchema,
  policy: (outputFile) => defaultPolicy("design", outputFile),

  promptVars(ctx) {
    const { concept, bundle } = targets(ctx);
    const opp = getOpportunity(ctx.db, concept.opportunityId)!;
    const { design: _old, ...copy } = bundle.landing as unknown as LandingInput;
    return {
      today: ctx.today,
      landing_json: JSON.stringify(copy, null, 2),
      concept_json: JSON.stringify({ ...concept.data, test_plan: undefined }, null, 2),
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      design_directions: directionGuide(),
      design_icons: LANDING_ICONS.join(", "),
    };
  },

  validate(ctx, output) {
    const { concept, bundle } = targets(ctx);
    return lintAssets(merged(bundle, output), trademarkTermsFor(ctx.settings, getOpportunity(ctx.db, concept.opportunityId)));
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.assetBundles.id }).from(schema.assetBundles).where(eq(schema.assetBundles.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", bundleId: existing.id };
    const concept = getConcept(tx, Number(ctx.job.payload?.conceptId));
    const bundle = getBundle(tx, Number(ctx.job.payload?.bundleId));
    if (!concept || !bundle) throw new Error("concept or landing page disappeared");
    if (concept.status !== "active") return { skipped: `concept is ${concept.status}` };
    // A newer version (another Assets or Design run) wins: restyling an older one would bring back its copy.
    if (latestBundle(tx, concept.id)?.id !== bundle.id) return { skipped: "a newer landing page version exists; run the design again on it" };

    const out = merged(bundle, output);
    const opp = getOpportunity(tx, concept.opportunityId)!;
    const lint = lintAssets(out, trademarkTermsFor(ctx.settings, opp));
    const created = createBundle(tx, { concept, output: out, lint, jobId: ctx.job.id, runId: run.runId });
    notify(tx, {
      kind: "approval_waiting",
      title: "A redesigned landing page is waiting for your approval",
      body: `"${out.landing.product_name}" v${created.bundle.version}: ${output.design.direction}, ${output.design.scheme}. Review it before anything is published.`,
      link: `/opportunities/${opp.id}?tab=assets`,
    });
    return { bundleId: created.bundle.id, version: created.bundle.version, approvalId: created.approval.id, direction: output.design.direction, warnings: lint.warnings };
  },
};
