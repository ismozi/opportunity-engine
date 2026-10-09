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
      expect(text).toContain("In development. Coming soon.");
      expect(text).toContain("Not available yet. Join the waitlist and get launch pricing.");
      expect(text).toContain("at most 20 files");
      expect(text).toContain("Content Security Policy");
      expect(text).toContain("- Bricolage Grotesque (sans;");
      expect(text).not.toMatch(/\{(fonts|page_contract|page_limits|notice|fake_door|trademarks)\}/);
    }
  });

  it("derive every page's design from its own product, not from a house style", () => {
    const design = section(read("pitch"), "## Design it for these people");
    // The tailoring test and the per-product steps that drive it.
    expect(design).toContain("someone who read the research should still guess which product the page is for");
    expect(design).toContain("Consider three clearly different directions for this product");
    expect(design).toContain("Set the page's energy to match");
    expect(design).toContain("the form the product really has");
    // The look real runs converged on is named as a default to avoid, never prescribed.
    expect(design).toContain("the quiet\n\"tasteful\" default");
    expect(design).not.toMatch(/route card|seed packet|tech blue/);
    expect(section(read("pitch"), "## What the page must say")).toContain("not a soft compound that could name any app");
  });
});

/**
 * A film's prompts: the single-run film (video) and the production run hold the film to the same honesty rules word
 * for word; the treatment adds generated media to them. The treatment keeps the stakes and the waitlist.
 */
describe("film prompts", () => {
  it("share the film's honesty rules, and the treatment extends them to generated media", () => {
    expect(section(read("film-production"), "## Honesty rules")).toBe(section(read("video"), "## Honesty rules"));
    const treatment = section(read("film-treatment"), "## Honesty rules");
    expect(treatment).toContain("No testimonials");
    expect(treatment).toContain("in the product's name, an image or a sound");
    expect(read("film-treatment")).toContain("Never words, letters, logos, screens with text or brand marks");
    expect(read("film-treatment")).toContain("And it must sell.");
    expect(read("film-production")).toContain("Look at every image before you plan a shot");
    expect(read("film-production")).toContain("The name and the call to action must be the most legible things in the film");
  });
});
