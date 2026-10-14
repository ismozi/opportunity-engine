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

/** The film's prompt keeps the stakes, the sale, the waitlist and the honesty rules extended to generated media. */
describe("film prompt", () => {
  it("keeps the showreel stakes, the sale and the rules for generated media", () => {
    const video = read("video");
    const honesty = section(video, "## Honesty rules");
    expect(honesty).toContain("No testimonials");
    expect(honesty).toContain("in the product's name, an image or a sound");
    expect(video).toContain("And it must sell, with a story.");
    expect(video).toContain("**Tell a story in three movements**");
    expect(video).toContain("**Words carry the story.**");
    expect(video).toContain("**It sounds how it looks.**");
    expect(video).toContain("**End inside the film, on the name.**");
    expect(video).toContain("Never\n  end on an app-ad end card");
    expect(video).toContain("this pipeline's own house look");
    expect(video).toContain("No page files or design are provided.");
    expect(video).toContain("{product_card}");
    expect(video).not.toMatch(/\{(landing_json|page_dir)\}/);
    expect(video).toContain("**How to work is yours to decide**");
    for (const gone of ["film-treatment", "film-production", "film-review"]) expect(() => read(gone)).toThrow();
  });

  it("shares the bar, the material, the film's job and the honesty rules with the film brief's prompt, word for word", () => {
    const [video, brief, edit] = [read("video"), read("film-brief"), read("video-edit")];
    for (const heading of ["## The bar", "## The material", "## What the film must do", "## Honesty rules"]) {
      expect(section(video, heading), heading).not.toBe("");
      expect(section(brief, heading), `film-brief.md ${heading}`).toBe(section(video, heading));
      expect(section(edit, heading), `video-edit.md ${heading}`).toBe(section(video, heading));
    }
    expect(brief).toContain("**The swap test**");
    expect(brief).toContain("**The repost test**");
    expect(brief).toContain("{wild_cards}");
    expect(brief).toContain("**Name the traps.**");
    expect(brief).toContain("What makes a film look machine-made, so avoid it");
    expect(section(video, "## Finding the film").trim()).toBe("## Finding the film\n\n{direction}");
  });
});
