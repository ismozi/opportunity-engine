import { describe, expect, it } from "vitest";
import { assessKillReasons, assessScoreBar, belowBarReason, MIN_COMPETITION_GAP, verifyContractErrors, type Scores, type VerifyOutput } from "../src";
import { makeCandidate, makeVerifyOutput } from "../src/testing";

const candidate = makeCandidate("Palm memo exporter", { one_liner: "Exports Palm OS memos to modern formats for long-time PDA users." });
const base = (over: Partial<VerifyOutput>) => ({ ...makeVerifyOutput(candidate, { verdict: "kill" }), ...over }) as VerifyOutput;

describe("a kill must stand on quotes that can be pointed at", () => {
  it("accepts a quote from a page the verifier reported (here: a competitor it listed)", () => {
    const r = assessKillReasons(base({}), candidate);
    expect(r.supported).toHaveLength(1);
    expect(r.unsupported).toEqual([]);
  });

  it("accepts a quote that is literally in the opportunity, ignoring case, quotes and spacing", () => {
    const out = base({
      kill_reasons: [{ criterion: "constraint", constraint: "testable_market", reason: "It can only be sold in person.", evidence: [{ from: "opportunity", quote: "exports palm os   memos to modern formats" }] }],
    });
    expect(assessKillReasons(out, candidate).supported).toHaveLength(1);
  });

  it("rejects a quote the opportunity doesn't contain, a page it never reported, and a constraint kill that names no constraint", () => {
    const out = base({
      kill_reasons: [
        { criterion: "constraint", constraint: "no_sales", reason: "Needs enterprise sales.", evidence: [{ from: "opportunity", quote: "requires an enterprise sales team" }] },
        { criterion: "already_served", reason: "Someone already does this.", evidence: [{ from: "page", url: "https://never-reported.example.com", quote: "We export every PDA format." }] },
        { criterion: "constraint", reason: "It fails a constraint.", evidence: [{ from: "opportunity", quote: "Exports Palm OS memos" }] },
      ],
    });
    const r = assessKillReasons(out, candidate);
    expect(r.supported).toEqual([]);
    expect(r.unsupported.map((u) => u.why[0])).toEqual([
      expect.stringMatching(/is not in the opportunity/),
      expect.stringMatching(/is not among the pages it reported/),
      "it names no constraint",
    ]);
  });

  it("needs a competitor's own page for 'already served'", () => {
    const out = base({ kill_reasons: [{ criterion: "already_served", reason: "Already solved.", evidence: [{ from: "opportunity", quote: "Exports Palm OS memos" }] }] });
    expect(assessKillReasons(out, candidate).unsupported[0]!.why).toContain("a competitor has to be shown on a page, with its URL");
  });

  it("flags constraints marked failing without a backed reason", () => {
    const failing = { ...candidate.constraint_check, revenue_30d: { pass: false, note: "audience may be small" } };
    const r = assessKillReasons(base({ verdict: "pass", kill_reasons: [], constraint_check: failing }), candidate);
    expect(r.unbackedConstraints).toEqual(["revenue_30d"]);
  });
});

describe("the output contract (worth one repair run)", () => {
  it("wants reasons with a kill, and none with a pass", () => {
    expect(verifyContractErrors(base({ kill_reasons: [] }))).toEqual([expect.stringMatching(/kill_reasons is empty/)]);
    expect(verifyContractErrors(base({ verdict: "pass" }))).toEqual([expect.stringMatching(/move soft points to concerns/)]);
    expect(verifyContractErrors(base({}))).toEqual([]);
  });
});

describe("the score bar decides weak-but-not-fatal ideas", () => {
  const scout: Scores = { demand_visibility: 4, structural_reason: 4, why_now_strength: 3, competition_gap: 2, solo_feasibility: 4, revenue_ceiling: 4 };
  const weak: Scores = { demand_visibility: 2, structural_reason: 3, why_now_strength: 2, competition_gap: 1, solo_feasibility: 3, revenue_ceiling: 3 };
  const why = (score: keyof Scores) => ({ score, why: `evidence for the ${score} change` });

  it("compares the overall of the corrected scores with the bar", () => {
    const all = (Object.keys(weak) as Array<keyof Scores>).map(why);
    const r = assessScoreBar(weak, scout, all, 3);
    expect(r).toMatchObject({ score: 2.3, bar: 3, pass: false, counted: weak });
    expect(r.changes.map((c) => [c.key, c.from, c.to, c.counted])).toContainEqual(["competition_gap", 2, 1, true]);
    expect(assessScoreBar(scout, scout, [], 3)).toMatchObject({ score: 3.5, pass: true, changes: [] });
    expect(assessScoreBar({ ...scout, demand_visibility: 1 }, scout, [why("demand_visibility")], 3)).toMatchObject({ score: 3, pass: true }); // at the bar passes
  });

  it("ignores a score change the verifier gave no reason for", () => {
    const r = assessScoreBar(weak, scout, [why("competition_gap")], 3);
    expect(r.counted).toEqual({ ...scout, competition_gap: 1 });
    expect(r.changes.filter((c) => !c.counted).map((c) => c.key)).toEqual(["demand_visibility", "structural_reason", "why_now_strength", "solo_feasibility", "revenue_ceiling"]);
    expect(r.pass).toBe(true);
  });

  it("counts every change in an output from before score_changes existed, and uses the scores as given without Scout's", () => {
    expect(assessScoreBar(weak, scout, undefined, 3)).toMatchObject({ score: 2.3, pass: false });
    expect(assessScoreBar(weak, null, [], 3)).toMatchObject({ score: 2.3, changes: [] });
  });

  it("explains a below-bar kill with the changes that hurt most", () => {
    const r = assessScoreBar(weak, scout, [why("demand_visibility"), why("competition_gap"), why("revenue_ceiling")], 3);
    expect(belowBarReason(r)).toBe(
      "Below the bar: 2.8 after Verify (needs 3.0). Visible demand 4→2: evidence for the demand_visibility change; Competition gap 2→1: evidence for the competition_gap change; Revenue ceiling 4→3: evidence for the revenue_ceiling change",
    );
  });
});

describe("the gap gate: a wedge and a competition gap of 3, whatever the average", () => {
  // Strong everywhere but competition: an average of 4.2, the kind of idea that used to pass with a dozen competitors.
  const strong: Scores = { demand_visibility: 5, structural_reason: 5, why_now_strength: 5, competition_gap: 2, solo_feasibility: 4, revenue_ceiling: 4 };
  const holds = { holds: true, note: "Nothing found does it." };
  const taken = { holds: false, note: "Tell Mel already runs multilingual phone interviews for the same families." };

  it("drops a crowded idea however good its average", () => {
    const r = assessScoreBar(strong, strong, [], 3, holds);
    expect(r).toMatchObject({ score: 4.2, pass: false, gap: { floor: MIN_COMPETITION_GAP, value: 2, pass: false } });
    expect(belowBarReason(r)).toBe("Crowded: Nothing found does it (competition gap 2, needs 3; overall 4.2).");
  });

  it("caps the competition gap at 2 when the wedge doesn't hold, and leads the reason with what already does it", () => {
    const r = assessScoreBar({ ...strong, competition_gap: 4 }, { ...strong, competition_gap: 4 }, [], 3, taken);
    expect(r.counted.competition_gap).toBe(2);
    expect(r.pass).toBe(false);
    expect(belowBarReason(r)).toBe("No wedge: Tell Mel already runs multilingual phone interviews for the same families (competition gap 2, needs 3; overall 4.2).");
  });

  it("passes a wedge that holds with a gap of 3 or more", () => {
    expect(assessScoreBar({ ...strong, competition_gap: 3 }, { ...strong, competition_gap: 3 }, [], 3, holds)).toMatchObject({ pass: true, gap: { value: 3, pass: true } });
  });

  it("leaves outputs from before the wedge check to the average alone", () => {
    const r = assessScoreBar(strong, strong, [], 3);
    expect(r).toMatchObject({ score: 4.2, pass: true });
    expect(r.gap).toBeUndefined();
  });
});

