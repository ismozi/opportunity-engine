import { describe, expect, it } from "vitest";
import { jobModelOverride } from "../src/engine";

describe("a model pinned on one job", () => {
  it("applies on its harness only, and only the fields it names", () => {
    const job = { payload: { modelOverride: { harness: "claude-code", model: "claude-sonnet-5-5", effort: "medium", advisor: "claude-opus-5-5" } } };
    expect(jobModelOverride(job, "claude-code")).toEqual({ model: "claude-sonnet-5-5", effort: "medium", advisor: "claude-opus-5-5" });
    expect(jobModelOverride(job, "codex")).toEqual({});
    expect(jobModelOverride({ payload: { modelOverride: { harness: "claude-code", effort: "low" } } }, "claude-code")).toEqual({ effort: "low" });
    expect(jobModelOverride({ payload: null }, "claude-code")).toEqual({});
  });
});
