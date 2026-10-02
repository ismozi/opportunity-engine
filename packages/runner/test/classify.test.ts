import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { CLAUDE_CODE_ERROR_PATTERNS, CODEX_ERROR_PATTERNS, OPENCODE_ERROR_PATTERNS, matchErrorKind, parseRetryAt, zonedTimeToUtc, type ErrorPattern } from "../src";

const fixtures = JSON.parse(readFileSync(path.join(__dirname, "fixtures/errors.json"), "utf8")) as Array<{
  adapter: "claude-code" | "codex" | "opencode";
  kind: string;
  source: string;
  text: string;
}>;

const PATTERNS: Record<string, ErrorPattern[]> = { "claude-code": CLAUDE_CODE_ERROR_PATTERNS, codex: CODEX_ERROR_PATTERNS, opencode: OPENCODE_ERROR_PATTERNS };

describe("error classification against real error texts", () => {
  it.each(fixtures)("$adapter: $kind ← $source", (f) => {
    expect(matchErrorKind(f.text, PATTERNS[f.adapter]!)).toBe(f.kind);
  });

  it("does not classify normal output", () => {
    expect(matchErrorKind("Created output.json with 3 candidates.", CLAUDE_CODE_ERROR_PATTERNS)).toBeUndefined();
    expect(matchErrorKind("Created output.json.", CODEX_ERROR_PATTERNS)).toBeUndefined();
    expect(matchErrorKind("Created file successfully: output.json", OPENCODE_ERROR_PATTERNS)).toBeUndefined();
  });

  it("skips invalid user-edited patterns instead of throwing", () => {
    expect(matchErrorKind("quota!", [{ kind: "auth", pattern: "([" }, { kind: "quota", pattern: "quota" }])).toBe("quota");
  });
});

describe("parseRetryAt", () => {
  const now = new Date("2026-09-30T20:00:00Z"); // 16:00 in Montreal (EDT)
  const tz = "America/Montreal";

  it("uses rate_limit_event epochs", () => {
    expect(parseRetryAt('"resetsAt":1778193600', now, tz)).toBe(new Date(1778193600 * 1000).toISOString());
    // anthropics/claude-code#57096: resetsAt 1778193600 == "resets 6:40pm (America/New_York)" on 2026-05-07
    expect(new Date(1778193600 * 1000).toISOString()).toBe("2026-05-07T22:40:00.000Z");
    expect(parseRetryAt("Claude AI usage limit reached|1712345678", now, tz)).toBe(new Date(1712345678 * 1000).toISOString());
  });

  it("parses time-of-day with an explicit zone", () => {
    // 13:00 in Vancouver now → 6pm today there
    expect(parseRetryAt("You've hit your session limit · resets 6pm (America/Vancouver)", now, tz)).toBe("2026-10-01T01:00:00.000Z");
    // 23:00 in Kyiv now → 4:50pm has passed → tomorrow
    expect(parseRetryAt("You've hit your session limit · resets 4:50pm (Europe/Kiev) · progress saved", now, tz)).toBe(
      "2026-10-01T13:50:00.000Z",
    );
    expect(parseRetryAt("resets 12am (America/Vancouver)", now, tz)).toBe("2026-10-01T07:00:00.000Z");
  });

  it("parses month-day dates (with and without year)", () => {
    const sep22 = new Date("2026-09-22T12:00:00Z");
    expect(parseRetryAt("You've hit your weekly limit · resets Sep 23, 1 pm (Asia/Tokyo)", sep22, tz)).toBe("2026-09-23T04:00:00.000Z");
    expect(
      parseRetryAt("You've hit your usage limit. Upgrade to Plus to continue using Codex (https://chatgpt.com/explore/plus), or try again at Jul 12th, 2026 2:04 PM.", now, tz),
    ).toBe("2026-07-12T18:04:00.000Z");
  });

  it("parses Codex time-only in the local zone", () => {
    expect(parseRetryAt("ERROR: You've hit your usage limit. ... try again at 7:58 PM.", now, tz)).toBe("2026-09-30T23:58:00.000Z");
  });

  it("parses relative durations", () => {
    expect(parseRetryAt("You've hit your weekly limit · resets in 6d", now, tz)).toBe("2026-10-06T20:00:00.000Z");
    expect(parseRetryAt("try again in 2 days 3 hours 4 minutes", now, tz)).toBe("2026-10-02T23:04:00.000Z");
    expect(parseRetryAt("Please try again in 1.5s.", now, tz)).toBe("2026-09-30T20:00:01.500Z");
    expect(parseRetryAt("Retry-After: 30", now, tz)).toBe("2026-09-30T20:00:30.000Z");
  });

  it("parses ISO timestamps", () => {
    expect(parseRetryAt("rate limited until 2026-10-01T02:00:00Z", now, tz)).toBe("2026-10-01T02:00:00.000Z");
  });

  it("returns undefined when there is nothing to parse", () => {
    expect(parseRetryAt("API Error: Rate limit reached", now, tz)).toBeUndefined();
    expect(parseRetryAt("Quota exceeded. Check your plan and billing details.", now, tz)).toBeUndefined();
  });

  it("converts zoned wall time across DST correctly", () => {
    expect(new Date(zonedTimeToUtc(2026, 1, 15, 9, 0, "America/Montreal")).toISOString()).toBe("2026-01-15T14:00:00.000Z");
    expect(new Date(zonedTimeToUtc(2026, 7, 15, 9, 0, "America/Montreal")).toISOString()).toBe("2026-07-15T13:00:00.000Z");
  });
});
