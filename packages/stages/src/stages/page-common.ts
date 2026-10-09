import { chmodSync, existsSync, mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { CONCEPT_NOTICE, PAGE_LIMITS, trademarkTermsFor, type Opportunity, type PageFiles, type PageLanding, type Settings } from "@oe/core";
import type { PermissionPolicy } from "@oe/runner";
import { checkPage, type PageCheckReport } from "../landing/checks";
import { fontCatalog } from "../landing/fonts";
import { PAGE_CONTRACT } from "../landing/page";
import { FAKE_DOOR_DISCLOSURE } from "../landing/render";
import { defaultPolicy } from "../prompt";
import type { StageContext, ValidateResult } from "../types";

/**
 * What the stages that write a page share (Assets, Pitch, Design): the policy that lets the agent write `site/`, the
 * prompt variables of the shared prompt sections, and validation by the code checks.
 */

export const SITE_DIR = "site";

/** The stage's own policy, plus writing the page into `site/`. */
export function pagePolicy(stage: string, outputFile: string): PermissionPolicy {
  const base = defaultPolicy(stage, outputFile);
  return { ...base, writePaths: [...base.writePaths, `${SITE_DIR}/**`] };
}

export const PAGE_LIMITS_TEXT = `index.html plus .css, .js and .svg files; at most ${PAGE_LIMITS.maxFiles} files, ${PAGE_LIMITS.maxFileBytes / 1000} KB each and ${PAGE_LIMITS.maxTotalBytes / 1000} KB in total, at most ${PAGE_LIMITS.maxDepth} folders deep, lowercase names, nothing starting with "_"`;

/** The placeholders of the shared prompt sections. */
export function pagePromptVars(settings: Settings, opp: Opportunity | undefined): Record<string, string> {
  return {
    fonts: fontCatalog(),
    page_contract: PAGE_CONTRACT,
    page_limits: PAGE_LIMITS_TEXT,
    notice: CONCEPT_NOTICE,
    fake_door: FAKE_DOOR_DISCLOSURE,
    trademarks: trademarkTermsFor(settings, opp).join(", "),
  };
}

/** Writes files into the workdir (a starting point the agent may edit, or read-only reference material). */
export function writeFilesInto(workdir: string, dir: string, files: PageFiles, readOnly: boolean): void {
  for (const [rel, body] of Object.entries(files)) {
    const file = path.join(workdir, dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    // Written again on a second run in the same workdir (a stage with a prelude): a read-only file can't be overwritten.
    if (existsSync(file)) chmodSync(file, 0o644);
    writeFileSync(file, body);
    if (readOnly) chmodSync(file, 0o444);
  }
}

/** The code checks as stage validation: their errors drive the repair run; the report goes on to `apply`. */
export async function validatePage(ctx: StageContext, opp: Opportunity | undefined, landing: PageLanding, files: PageFiles | undefined): Promise<ValidateResult & { report?: PageCheckReport }> {
  if (!files) return { errors: ["site/ is missing: write the page into site/"], warnings: [] };
  const settings = ctx.settings;
  const report = await (ctx.checkPage ?? checkPage)({ landing, files, operator: settings.operator, trademarks: trademarkTermsFor(settings, opp) });
  return { errors: report.errors, warnings: report.warnings, extra: { checks: report }, report };
}

/** The check report `validate` handed on (stored with the page). */
export const checksOf = (extra: Record<string, unknown> | undefined): PageCheckReport | undefined => extra?.checks as PageCheckReport | undefined;
