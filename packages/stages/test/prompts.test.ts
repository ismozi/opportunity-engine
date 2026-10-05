import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { repoRoot } from "@oe/core";
import { pagePromptVars, renderPrompt } from "../src";
import { pipeline } from "./helpers";

/**
 * The three prompts that make a page (Assets, Pitch, Design) share their page sections word for word, so a page is
 * held to the same rules whichever stage writes it. Change them together.
 */

const PAGE_PROMPTS = ["assets", "pitch", "design"] as const;
const SHARED = ["## What the page must say", "## Honesty rules", "## Design it for these people", "## How the page is built"];
const read = (name: string) => readFileSync(path.join(repoRoot(), "prompts", `${name}.md`), "utf8");

function section(text: string, heading: string): string {
  const start = text.indexOf(`${heading}\n`);
  if (start < 0) return "";
  const next = text.indexOf("\n## ", start + heading.length);
  return text.slice(start, next < 0 ? undefined : next);
}

describe("page prompts", () => {
  it("share their page sections word for word", () => {
    for (const heading of SHARED) {
      const [first, ...rest] = PAGE_PROMPTS.map((p) => section(read(p), heading));
      expect(first, heading).not.toBe("");
      for (const [i, other] of rest.entries()) expect(other, `${PAGE_PROMPTS[i + 1]}.md ${heading}`).toBe(first);
    }
  });

  it("keep the honesty rules and give the edge contract, the required texts, the bundle rules and the CSP limits", async () => {
    const { db } = await pipeline();
    const vars = pagePromptVars((await import("@oe/core")).getSettings(db), undefined);
    for (const p of PAGE_PROMPTS) {
      const text = renderPrompt(read(p), vars);
      expect(text).toContain("No testimonials");
      expect(text).toContain("No scarcity or urgency");
      expect(text).toContain("No release dates or timeframes");
      expect(text).toContain('<form data-oe="signup">');
      expect(text).toContain("This is a concept test. The product is not built yet.");
      expect(text).toContain("Not available yet. Join the waitlist and get launch pricing.");
      expect(text).toContain("at most 20 files");
      expect(text).toContain("Content Security Policy");
      expect(text).toContain("- Bricolage Grotesque (sans;");
      expect(text).not.toMatch(/\{(fonts|page_contract|page_limits|notice|fake_door|trademarks)\}/);
    }
  });
});
