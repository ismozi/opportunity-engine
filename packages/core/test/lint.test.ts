import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { AssetsOutputSchema, ConceptOutputSchema, DEFAULT_SETTINGS, lintAssets, lintConcepts, testPlanWarnings, timelinePromise, trademarkTermsFor, type AssetsOutput } from "../src";

// Real outputs from the one approved M2 run (claude-code 2.1.282, claude-haiku-4-5, seeded BaseCamp opportunity,
// 2026-09-30). Both passed schema validation and the M2 linter as it was then; reading them showed what it missed.
const fixture = (name: string) => JSON.parse(readFileSync(path.join(__dirname, "fixtures", name), "utf8")) as unknown;
// The capture predates art direction (landing.design); a neutral design is added so it parses with today's schema.
type Captured = { landing: { benefits: unknown[] } & Record<string, unknown> } & Record<string, unknown>;
const withDesign = (o: Captured) => ({ ...o, landing: { ...o.landing, design: neutralDesign(o.landing.benefits.length) } });
const neutralDesign = (benefits: number) => ({
  brief: { audience: "Mac users with a BaseCamp library.", feeling: "Calm.", concept: "A plain page." },
  direction: "swiss",
  scheme: "light",
  accent: "#1f5f4a",
  texture: "none",
  logo_icon: "map",
  kicker: "For BaseCamp users",
  section_titles: { problem: "The problem", benefits: "What it will do", how: "How it will work", faq: "Questions" },
  benefit_icons: Array.from({ length: benefits }, () => "circle-check"),
  hero_visual: { frame: "card", title: "Library", blocks: [{ type: "note", text: "Folders kept." }] },
});
const realAssets = AssetsOutputSchema.parse(withDesign(fixture("haiku-assets-routevault.json") as Captured));
const realConcepts = ConceptOutputSchema.parse(fixture("haiku-concept-basecamp.json"));
const TRADEMARKS = ["Garmin", "BaseCamp", "Apple"];
const clone = (o: AssetsOutput): AssetsOutput => structuredClone(o);

describe("release timeframes (the product is not built and may never be)", () => {
  it.each([
    "I expect to have a public release available within the next 1-2 months.",
    "Launching in March.",
    "It ships in 6 weeks.",
    "Public beta next month.",
    "Available by Q1 2027.",
    "In two months, it will launch.",
    "Early access in a few weeks for waitlist members.",
  ])("flags %j", (text) => expect(timelinePromise(text)).toBeTruthy());

  it.each([
    "There is no release date yet.",
    "Garmin released BaseCamp 4.7 in 2019.",
    "Join the waitlist to hear when it's ready. In 3 weeks I'll decide whether to build it.",
    "I'll decide within 3 weeks whether to build it, and the waitlist hears first if it launches.",
    "Not available yet. Join the waitlist and get launch pricing.",
    "Apple has said macOS 27 is the last release to support Rosetta.",
    "Coming soon for Apple Silicon Macs.",
  ])("does not flag %j", (text) => expect(timelinePromise(text)).toBeUndefined());
});

describe("lintAssets on the real Haiku output", () => {
  const { errors, warnings } = lintAssets(realAssets, TRADEMARKS);

  it("catches the FAQ's release window", () => {
    expect(errors).toContainEqual(expect.stringMatching(/^landing: release timeframe "[^"]*available within the next 1-2 months"/));
  });

  it("catches the SEO article recommending its own product without a disclosure", () => {
    expect(errors).toContainEqual(expect.stringMatching(/seo_article\.markdown: names RouteVault without disclosing/));
    expect(errors).toContainEqual(expect.stringMatching(/seo_article\.markdown: "Wait for RouteVault"/));
  });

  it("finds nothing else: the reply drafts disclose and make no promises", () => {
    expect(errors).toHaveLength(3);
    expect(errors.filter((e) => e.includes("threads"))).toEqual([]);
    expect(warnings).toEqual([]);
  });

  it("accepts the same copy once fixed the way the prompt now asks", () => {
    const fixed = clone(realAssets);
    fixed.landing.faq[0]!.a = "It is in development and not available yet. People on the waitlist hear first when it launches.";
    fixed.distribution.seo_article.markdown = fixed.distribution.seo_article.markdown
      .replace("There's a new tool in development", "Disclosure: I'm building RouteVault, a tool")
      .replace("- **Wait for RouteVault** (or keep using Rosetta for now while maintaining it as a backup).", "- Keep using BaseCamp under Rosetta for now, with a full export as a backup.");
    expect(lintAssets(fixed, TRADEMARKS).errors).toEqual([]);
  });

  it("applies the timeframe and wait-for rules to reply drafts too", () => {
    const out = clone(realAssets);
    out.distribution.threads[0]!.reply_draft = "Export everything first.\n\nDisclosure: I'm building a tool for this, launching in March. Wait for RouteVault: {link}";
    const r = lintAssets(out, TRADEMARKS);
    expect(r.errors).toContainEqual(expect.stringMatching(/threads\.0\.reply_draft: release timeframe "launching in March"/));
    expect(r.errors).toContainEqual(expect.stringMatching(/threads\.0\.reply_draft: "Wait for RouteVault"/));
  });

  it("does not require a disclosure in an article that never names the product", () => {
    const out = clone(realAssets);
    out.landing.faq[0]!.a = "Not built yet.";
    out.distribution.seo_article.markdown = "# Options\n\nExport your library first, then pick a free GPX editor.";
    expect(lintAssets(out, TRADEMARKS).errors).toEqual([]);
  });
});

describe("test-plan channel warnings", () => {
  it("flags the real concepts' cold outreach and nonexistent trial/demo offers", () => {
    const [routeVault, trailBackup] = realConcepts.concepts;
    expect(testPlanWarnings(routeVault!.test_plan.channels, 0)).toEqual([expect.stringMatching(/^“Direct outreach to 20-30 users.*CASL/)]);
    const tb = testPlanWarnings(trailBackup!.test_plan.channels, 0);
    expect(tb).toHaveLength(2);
    expect(tb.every((w) => w.includes("does not exist yet"))).toBe(true);
  });

  it("flags paid ads only while the ad budget is $0", () => {
    expect(testPlanWarnings(["Reddit ads targeting r/Garmin"], 0)).toEqual([expect.stringMatching(/ad budget is \$0/)]);
    expect(testPlanWarnings(["Reddit ads targeting r/Garmin"], 50)).toEqual([]);
  });

  it("leaves public posts and organic search alone", () => {
    expect(testPlanWarnings(["Reply in the Garmin forum threads with a disclosure", "Organic search for 'BaseCamp replacement Mac'"], 0)).toEqual([]);
  });

  it("does not block the real concepts (names are original)", () => {
    expect(lintConcepts(realConcepts, TRADEMARKS).errors).toEqual([]);
  });
});

describe("trademark terms", () => {
  const opp = { candidate: { competition: [{ name: "Board Bots" }, { name: "Garmin Explore" }, { name: "KDC Solo" }] } } as unknown as Parameters<typeof trademarkTermsFor>[1];
  it("block a competitor's leading brand word in names, but not in generation prompts", () => {
    const s = { ...DEFAULT_SETTINGS, trademarks: [] };
    expect(trademarkTermsFor(s, opp)).toEqual(["Board Bots", "Board", "Garmin Explore", "Garmin", "KDC Solo"]);
    expect(trademarkTermsFor(s, opp, { leadingWords: false })).toEqual(["Board Bots", "Garmin Explore", "KDC Solo"]);
  });
});
