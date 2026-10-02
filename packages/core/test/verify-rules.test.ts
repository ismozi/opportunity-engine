import { describe, expect, it } from "vitest";
import { assessKillReasons, verifyContractErrors, type VerifyOutput } from "../src";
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
      kill_reasons: [{ criterion: "constraint", constraint: "global", reason: "It is local by design.", evidence: [{ from: "opportunity", quote: "exports palm os   memos to modern formats" }] }],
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
  it("wants reasons with a kill, and none with a pass or borderline", () => {
    expect(verifyContractErrors(base({ kill_reasons: [] }))).toEqual([expect.stringMatching(/kill_reasons is empty/)]);
    expect(verifyContractErrors(base({ verdict: "borderline" }))).toEqual([expect.stringMatching(/move soft points to concerns/)]);
    expect(verifyContractErrors(base({}))).toEqual([]);
  });
});
