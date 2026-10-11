import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { makeCandidate, makeScoutOutput } from "@oe/core/testing";
import { REVENUE_CEILING_SCALE, ScoutOutputSchema, createOpportunity, enqueueJob, getSettings, openTestDb, repoRoot, setTaste } from "./helpers";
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
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    for (const c of out.candidates.slice(2)) c.product_shape = "file_conversion";
    expect(scoutBreadthErrors(parse(out))).toEqual([
      expect.stringMatching(/^3 candidates have product_shape "file_conversion" \(at most 2\)/),
      expect.stringMatching(/^only 2 of 5 candidates are full consumer products/),
    ]);
  });

  it("wants at least half of the candidates to be full consumer products, with no cap on them", () => {
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma"]);
    expect(out.candidates.map((c) => c.product_shape)).toEqual(["consumer_app", "consumer_app", "file_conversion"]);
    out.candidates[1]!.product_shape = "app_addon";
    expect(scoutBreadthErrors(parse(out))).toEqual([expect.stringMatching(/^only 1 of 3 candidates are full consumer products \(product_shape "consumer_app"\), at least 2 must be/)]);
    for (const c of out.candidates) c.product_shape = "consumer_app";
    expect(scoutBreadthErrors(parse(out))).toEqual([]);
  });
});

describe("a Scout run starts from capabilities too, not only from gaps", () => {
  it("wants at least a third of the candidates to start from a capability", () => {
    const out = makeScoutOutput(["Alpha", "Beta", "Gamma", "Delta", "Epsilon"]);
    expect(out.candidates.map((c) => c.lens)).toEqual(["capability", "capability", "need", "need", "need"]);
    expect(scoutBreadthErrors(parse(out))).toEqual([]);
    out.candidates[1]!.lens = "need";
    expect(scoutBreadthErrors(parse(out))).toEqual([expect.stringMatching(/^only 1 of 5 candidates start from a capability \(lens "capability"\), at least 2 must/)]);
  });

  it("requires a lens and a wedge on every candidate", () => {
    const { lens: _l, wedge: _w, ...bare } = makeCandidate("Alpha");
    const issues = ScoutOutputSchema.safeParse({ shortlist: [], candidates: [bare, makeCandidate("Beta"), makeCandidate("Gamma")] }).error?.issues ?? [];
    expect(issues.map((i) => i.path.join("."))).toEqual(expect.arrayContaining(["candidates.0.lens", "candidates.0.wedge"]));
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

  it("carries your likes and dislikes as {taste}", () => {
    const db = openTestDb();
    const actor = { actor: { type: "system" as const, name: "t" }, reason: "t" };
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job;
    const vars = () => scoutStage.promptVars({ db, job, settings: getSettings(db), now: new Date(), today: "2026-10-11" });
    expect(vars().taste).toMatch(/no likes or dislikes yet/);
    const opp = createOpportunity(db, { title: "Camera plant doctor", oneLiner: "Diagnose a plant from a photo", mechanismFamily: "capability_cost_collapse", state: "VERIFIED" }, actor);
    setTaste(db, opp.id, "like", "reel");
    expect(vars().taste).toMatch(/1 so far: 1 liked, 0 disliked[\s\S]*Camera plant doctor/);
    const prompt = readFileSync(path.join(repoRoot(), "prompts", "scout.md"), "utf8");
    expect(prompt).toContain("{taste}");
    expect(prompt).toContain("My taste (in the context above) comes first");
  });
});

describe("ambition", () => {
  const prompts = () => {
    const dir = path.join(repoRoot(), "prompts");
    return readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .map((file) => [file, readFileSync(path.join(dir, file), "utf8").replace(/\s+/g, " ")] as const);
  };

  it("no prompt sets a deadline for first revenue (dropped 2026-10-05) or the old 10-day build", () => {
    for (const [file, text] of prompts()) {
      expect(text, file).not.toMatch(/(first revenue|first sale)[^.]{0,30}within \d+ days/i);
      expect(text, file).not.toMatch(/\b10 (developer-)?days\b/i);
    }
  });

  it("no prompt asks for a global market (replaced by a market that can be tested, 2026-10-07)", () => {
    for (const [file, text] of prompts()) expect(text, file).not.toMatch(/global market/i);
    const byName = Object.fromEntries(prompts());
    for (const file of ["scout.md", "verify.md", "concept.md"]) expect(byName[file], file).toMatch(/local is fine/);
  });

  it("asks Scout for a wedge and a capability lens, and Verify to test the wedge and look for duplicates", () => {
    const byName = Object.fromEntries(prompts());
    expect(byName["scout.md"]).toContain("From a capability:");
    expect(byName["scout.md"]).toContain("`lens` \"capability\"");
    expect(byName["scout.md"]).toContain("Every candidate states its `wedge`");
    for (const v of ["{similar_opportunities}", "{min_gap}", "{no_wedge_gap}", "`wedge_check`", "`duplicate`"]) expect(byName["verify.md"], v).toContain(v);
    // Competition alone still isn't a kill reason: the wedge is a score the rules act on.
    expect(byName["verify.md"]).toContain("Competition alone is not a reason to kill");
  });

  it("Scout and Verify score the revenue ceiling on the same scale, from the schema", () => {
    const db = openTestDb();
    const job = enqueueJob(db, { stage: "scout", idempotencyKey: "s" }).job;
    const vars = scoutStage.promptVars({ db, job, settings: getSettings(db), now: new Date(), today: "2026-10-05" });
    expect(vars.revenue_scale).toBe(REVENUE_CEILING_SCALE);
    expect(vars.consumer_shape).toBe("consumer_app");
    const byName = Object.fromEntries(prompts());
    for (const file of ["scout.md", "verify.md"]) {
      expect(byName[file], file).toContain("{revenue_scale}");
      expect(byName[file], file).not.toMatch(/\$15k/);
    }
    expect(byName["scout.md"]).toContain("{consumer_shape}");
  });
});
