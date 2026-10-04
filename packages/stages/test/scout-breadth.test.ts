import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeCandidate, makeScoutOutput } from "@oe/core/testing";
import { FIRST_REVENUE_DAYS, ScoutOutputSchema, createOpportunity, enqueueJob, getSettings, openTestDb, repoRoot } from "./helpers";
import { scoutBreadthErrors, scoutStage } from "../src";

const parse = (o: unknown) => ScoutOutputSchema.parse(o);

describe("a Scout run's candidates are spread out", () => {
  it("accepts different communities and at most two of one shape", () => {
    expect(scoutBreadthErrors(parse(makeScoutOutput(["Alpha", "Beta", "Gamma"])))).toEqual([]);
  });

  it("rejects two candidates for the same community (three Affinity scripts in one real run)", () => {
    const out = makeScoutOutput(["Data merge", "Indic text", "GREP styles"]);
    out.candidates[0]!.community = "Affinity";
    out.candidates[2]!.community = "Affinity 3 users on the Affinity forum";
    const errors = scoutBreadthErrors(parse(out));
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/"Data merge" and "GREP styles" serve the same community/);
  });

  it("lets several candidates come from general search", () => {
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma"]);
    for (const c of out.candidates) c.community = "general search";
    expect(scoutBreadthErrors(parse(out))).toEqual([]);
  });

  it("rejects more than two candidates of one product shape", () => {
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma", "Delta"]);
    for (const c of out.candidates.slice(0, 3)) c.product_shape = "file_conversion";
    expect(scoutBreadthErrors(parse(out))).toEqual([expect.stringMatching(/^3 candidates have product_shape "file_conversion" \(at most 2\)/)]);
  });
});

describe("the Scout prompt's context", () => {
  it("lists prior opportunities with their shape (guessed for older ones) and community, and counts shapes", () => {
    const db = openTestDb();
    const actor = { actor: { type: "system" as const, name: "t" }, reason: "t" };
    createOpportunity(db, { title: "Lace-chart importer", oneLiner: "Import a chart image, export row instructions", mechanismFamily: "language_format_barrier", state: "KILLED" }, actor);
    const c = makeCandidate("Affinity data merge", { product_shape: "app_addon", community: "Affinity" });
    createOpportunity(db, { title: c.title, oneLiner: c.one_liner, mechanismFamily: "new_data_or_api", state: "VERIFIED", candidate: c as unknown as Record<string, unknown> }, actor);
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job;
    const vars = scoutStage.promptVars({ db, job, settings: getSettings(db), now: new Date(), today: "2026-10-04" });
    expect(vars.prior_opportunities).toContain("[language_format_barrier; file_conversion (guessed); KILLED]");
    expect(vars.prior_opportunities).toContain("[new_data_or_api; app_addon; community: Affinity; VERIFIED]");
    expect(vars.shapes_tested).toBe("app_addon: 1, file_conversion: 1");
    expect(vars.shape_keys).toContain("recurring_service");
  });
});

describe("the first-revenue window", () => {
  it("is the same in every prompt that states the constraints", () => {
    const dir = path.join(repoRoot(), "prompts");
    for (const file of readdirSync(dir).filter((f) => f.endsWith(".md"))) {
      const text = readFileSync(path.join(dir, file), "utf8").replace(/\s+/g, " ");
      expect(text, file).not.toMatch(/(first revenue|first sale)[^.]{0,30}within 30 days/i);
      if (/first revenue within/i.test(text)) expect(text, file).toMatch(new RegExp(`first revenue within ${FIRST_REVENUE_DAYS} days`, "i"));
    }
  });
});
