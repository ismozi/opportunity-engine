import { existsSync, mkdtempSync, readFileSync, readdirSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  DIRECTIONS,
  DIRECTION_KEYS,
  LANDING_ICONS,
  LandingCopySchema,
  LandingDesignSchema,
  TEXTURE_KEYS,
  approvalsFor,
  bundlesForConcept,
  conceptsFor,
  createBundle,
  getJob,
  lintAssets,
  repoRoot,
  seedOpportunity,
  setSetting,
  type AssetsOutput,
  type Direction,
  type DistributionKit,
  type LandingCopy,
  type LandingInput,
} from "@oe/core";
import { DIRECTION_SPECS, FAKE_DOOR_DISCLOSURE, STATUS_LINE, designStage, directionGuide, localDeployer, palette, renderSite, requestConcept, requestDesign, resolveDesign } from "../src";
import { contrast, fromOklch, mix, toOklch, withContrast } from "../src/landing/color";
import { ICON_SVG } from "../src/landing/icons";
import { TEXTURE_FILES } from "../src/landing/theme";
import { pipeline } from "./helpers";

const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };
const SAMPLES = path.join(repoRoot(), "fixtures", "landing");
const sample = (name: string): LandingCopy => LandingCopySchema.parse(JSON.parse(readFileSync(path.join(SAMPLES, `${name}.json`), "utf8")));
const text = (v: string | Buffer | undefined) => String(v ?? "");
const KIT: DistributionKit = {
  threads: [{ url: "https://example.com/t", title: "t", platform: "p", published_at: "2026-09-01", why_relevant: "w", reply_draft: "An answer first. Disclosure: I'm building a tool for this: {link}" }],
  seo_article: { title: "t", slug: "t", target_queries: ["q"], meta_description: "m", markdown: "x".repeat(200) },
};

describe("color math", () => {
  it("computes WCAG contrast", () => {
    expect(contrast("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrast("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("round-trips sRGB through OKLCH", () => {
    for (const hex of ["#1d3a8a", "#c62828", "#ffd43b", "#2d6a4f", "#000000", "#ffffff", "#8b1e2d"]) expect(fromOklch(toOklch(hex))).toBe(hex);
  });

  it("moves only the lightness, as far as the target needs", () => {
    const fixed = withContrast("#ffd43b", ["#ffffff"], 4.5);
    expect(contrast(fixed, "#ffffff")).toBeGreaterThanOrEqual(4.5);
    expect(Math.abs(toOklch(fixed).h - toOklch("#ffd43b").h)).toBeLessThan(6);
    expect(withContrast("#111111", ["#ffffff"], 4.5)).toBe("#111111");
    expect(mix("#000000", "#ffffff", 0)).toBe("#000000");
  });
});

describe("palettes stay readable whatever color the agent picks", () => {
  // A fixed pseudo-random sample of brand colors, from pastel to neon to near-black.
  let seed = 7;
  const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const colors = Array.from({ length: 60 }, () => `#${Math.floor(rand() * 0xffffff).toString(16).padStart(6, "0")}`).concat(["#ffff00", "#00ff00", "#ffffff", "#000000", "#808080"]);
  const combos = DIRECTION_KEYS.flatMap((d) => DIRECTIONS[d].schemes.map((s) => [d, s] as const));

  it.each(combos)("%s / %s", (direction, scheme) => {
    for (const accent of colors) {
      const p = palette(direction, scheme, accent, colors[(colors.indexOf(accent) + 7) % colors.length]);
      const surfaces = [p.paper!, p["paper-2"]!, p.card!];
      for (const s of surfaces) {
        expect(contrast(p.ink!, s), `ink on ${s} (${accent})`).toBeGreaterThanOrEqual(7);
        for (const k of ["ink-2", "accent-ink", "accent-2-ink", "good", "bad", "warn"]) expect(contrast(p[k]!, s), `${k} on ${s} (${accent})`).toBeGreaterThanOrEqual(4.5);
      }
      expect(contrast(p["on-accent"]!, p.accent!), `button text (${accent})`).toBeGreaterThanOrEqual(4.5);
      expect(contrast(p["on-accent-2"]!, p["accent-2"]!), `second accent text (${accent})`).toBeGreaterThanOrEqual(4.5);
      for (const s of [p.paper!, p.card!]) expect(contrast(p["line-strong"]!, s), `field border (${accent})`).toBeGreaterThanOrEqual(3);
    }
  });
});

describe("the design catalog", () => {
  it("has a stylesheet, a recipe and fonts on disk for every direction", () => {
    for (const d of DIRECTION_KEYS) {
      expect(existsSync(path.join(repoRoot(), "packages", "stages", "src", "landing", "static", "directions", `${d}.css`)), d).toBe(true);
      expect(DIRECTION_SPECS[d]).toBeDefined();
      const files = renderSite({ testId: "t", edgeUrl: null, landing: { ...sample("dent-docket"), design: { ...sample("dent-docket").design, direction: d } }, operator: OPERATOR });
      const fonts = Object.keys(files).filter((f) => f.startsWith("assets/fonts/"));
      expect(fonts.length, d).toBeGreaterThan(0);
      for (const f of fonts) expect(Buffer.isBuffer(files[f]) && (files[f] as Buffer).length > 10_000, f).toBe(true);
      for (const ref of text(files["assets/style.css"]).matchAll(/url\((fonts\/[^)]+)\)/g)) expect(files[`assets/${ref[1]}`], ref[1]).toBeDefined();
    }
  });

  it("has a file for every texture and an icon for every name agents can pick", () => {
    for (const t of TEXTURE_KEYS) {
      const file = TEXTURE_FILES[t].file;
      if (file) expect(existsSync(path.join(repoRoot(), "packages", "stages", "src", "landing", "static", "textures", file)), t).toBe(true);
    }
    for (const name of LANDING_ICONS) expect(ICON_SVG[name], name).toMatch(/^(<(path|circle|rect|line|polyline|polygon|ellipse) [^<>]*\/>)+$/);
  });

  it("puts every direction and the icon list in the Assets prompt", () => {
    const guide = directionGuide();
    for (const d of DIRECTION_KEYS) expect(guide).toContain(`- ${d} (`);
    const prompt = readFileSync(path.join(repoRoot(), "prompts", "assets.md"), "utf8");
    expect(prompt).toContain("{design_directions}");
    expect(prompt).toContain("{design_icons}");
  });
});

describe("sample landing pages (fixtures/landing)", () => {
  const names = readdirSync(SAMPLES)
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));

  it.each(names)("%s validates, passes the honesty lint and renders", (name) => {
    const landing = sample(name);
    const lint = lintAssets({ landing, distribution: KIT }, ["Garmin", "BaseCamp", "Apple", "Hertz"]);
    expect(lint.errors).toEqual([]);
    expect(lint.warnings.filter((w) => w.startsWith("design"))).toEqual([]);
    const html = text(renderSite({ testId: "t", edgeUrl: null, landing, operator: OPERATOR })["index.html"]);
    expect(html).toContain(`data-direction="${landing.design.direction}"`);
  });
});

describe("every direction is honest by construction", () => {
  const base = sample("dent-docket");
  const combos = DIRECTION_KEYS.flatMap((d) => DIRECTIONS[d].schemes.map((s) => [d, s] as const));

  it.each(combos)("%s / %s", (direction, scheme) => {
    const landing: LandingCopy = { ...base, design: { ...base.design, direction: direction as Direction, scheme } };
    const files = renderSite({ testId: "t_abcdef123456", edgeUrl: "https://oe-edge.example.workers.dev", landing, operator: OPERATOR });
    const html = text(files["index.html"]);
    expect(html).toContain(STATUS_LINE);
    expect(html).toContain("Concept sketch · example data");
    expect(html).toContain(FAKE_DOOR_DISCLOSURE);
    expect(html).toMatch(/<input type="checkbox" name="consent" value="yes">/);
    expect(html).not.toMatch(/name="consent"[^>]*checked/);
    expect(html).toContain('href="privacy.html"');
    expect(html).toContain("Nothing is for sale yet, and joining the waitlist is free.");
    expect(html.match(/<script/g)).toHaveLength(1);
    // The CSP allows no inline styles or handlers, and none are needed.
    for (const page of ["index.html", "privacy.html", "your-data.html"]) {
      expect(text(files[page])).not.toMatch(/\sstyle=|\son[a-z]+=|javascript:/i);
    }
    expect(text(files._headers)).toContain("font-src 'self'");
  });
});

describe("agent text never becomes markup, styles or scripts", () => {
  const evil = '<img src=x onerror=alert(1)></style><script>alert("x")</script>';
  const base = sample("dent-docket");
  const design = {
    ...base.design,
    kicker: evil.slice(0, 48),
    section_titles: { problem: evil.slice(0, 60), benefits: evil.slice(0, 60), how: evil.slice(0, 60), faq: evil.slice(0, 60) },
    highlight: "already there",
    hero_visual: {
      frame: "window" as const,
      title: evil.slice(0, 44),
      meta: evil.slice(0, 56),
      stamp: { text: evil.slice(0, 18), tone: "bad" as const },
      blocks: [
        { type: "fields" as const, rows: [{ label: evil.slice(0, 24), value: evil.slice(0, 36) }] },
        { type: "tree" as const, items: [{ label: evil.slice(0, 32), depth: 0, icon: '"><script>' }, { label: "x", depth: 1 }] },
        { type: "files" as const, from: [{ name: evil.slice(0, 32) }], to: [{ name: "out.gpx" }] },
      ],
      caption: evil.slice(0, 100),
    },
    logo_icon: '"/><script>alert(1)</script>',
  };
  const landing = { ...base, headline: `${evil} already there`.slice(0, 110), design };
  const files = renderSite({ testId: "t", edgeUrl: null, landing, operator: OPERATOR });
  const html = text(files["index.html"]);

  it("escapes every design field", () => {
    expect(html.match(/<script/g)).toHaveLength(1);
    expect(html).not.toContain("<img src=x");
    expect(html).toContain("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("keeps agent text out of the stylesheet and the favicon", () => {
    expect(text(files["assets/style.css"])).not.toMatch(/onerror|alert|<img/);
    expect(text(files["assets/icon.svg"])).not.toMatch(/script|alert/);
  });

  it("rejects anything but a hex color, so colors can't carry CSS", () => {
    for (const accent of ["red; } body { display: none", "#12345g", "url(x)", "#1234", "var(--x)"]) {
      expect(LandingDesignSchema.safeParse({ ...base.design, accent }).success, accent).toBe(false);
    }
    expect(LandingDesignSchema.parse({ ...base.design, accent: "#ABC" }).accent).toBe("#aabbcc");
  });
});

describe("headlines", () => {
  const base = sample("dent-docket");

  it("sets the highlighted phrase in both variants, and hides variant B until the script picks it", () => {
    const html = text(renderSite({ testId: "t", edgeUrl: null, landing: base, operator: OPERATOR })["index.html"]);
    expect(html).toContain('<span class="hv" data-variant="a">Was that dent <em class="hl">already there</em> at pickup?</span>');
    expect(html).toContain('<span class="hv" data-variant="b" hidden>Does your scanner bill even meet <em class="hl">their own size rule</em>?</span>');
  });

  it("ignores a highlight that isn't in the headline", () => {
    const landing = { ...base, design: { ...base.design, highlight: "not in it" } };
    const html = text(renderSite({ testId: "t", edgeUrl: null, landing, operator: OPERATOR })["index.html"]);
    expect(html).toContain('data-variant="a">Was that dent already there at pickup?</span>');
    expect(lintAssets({ landing, distribution: KIT }, []).warnings).toContainEqual(expect.stringContaining('design.highlight: "not in it" is not in the headline'));
  });

  it("sizes the headline by its length", () => {
    const short = text(renderSite({ testId: "t", edgeUrl: null, landing: { ...base, headline: "Check the dent", headline_b: undefined }, operator: OPERATOR })["index.html"]);
    expect(short).toContain('<h1 id="headline" class="len-s">');
  });
});

describe("model habits that shouldn't cost a repair run", () => {
  it("accepts null for every optional design field and renders it like an omitted one", () => {
    const base = sample("dent-docket");
    const design = LandingDesignSchema.parse({
      ...base.design,
      accent_2: null,
      highlight: null,
      highlight_b: null,
      hero_visual: {
        ...base.design.hero_visual,
        meta: null,
        stamp: null,
        caption: null,
        blocks: [
          { type: "compare", left: { label: "A", value: "B", note: null }, right: { label: "C", value: "D" }, verdict: null, tone: null },
          { type: "tree", items: [{ label: "x", depth: 0, icon: null, meta: null }, { label: "y", depth: 1 }] },
        ],
      },
    });
    const html = text(renderSite({ testId: "t", edgeUrl: null, landing: { ...base, design }, operator: OPERATOR })["index.html"]);
    expect(html).not.toContain("null");
    expect(html).not.toContain('class="hl"');
    expect(html).not.toContain("viz-stamp");
  });
});

describe("bundles written before art direction", () => {
  it("render with the plain Swiss direction and the planned features as open checkboxes", () => {
    const { design: _d, ...legacy } = sample("claim-clock");
    const d = resolveDesign(legacy as LandingInput);
    expect(d).toMatchObject({ legacy: true, direction: "swiss", scheme: "light", texture: "none" });
    const html = text(renderSite({ testId: "t", edgeUrl: null, landing: legacy as LandingInput, operator: OPERATOR })["index.html"]);
    expect(html).toContain('data-direction="swiss"');
    expect(html.match(/<li class="is-todo">/g)).toHaveLength(legacy.benefits.length);
    expect(html).toContain("<h2 id=\"problem-h\">The problem</h2>");
  });
});

describe("design-only runs (a new art direction for an existing page)", () => {
  let sites: string;
  beforeEach(() => {
    sites = mkdtempSync(path.join(os.tmpdir(), "oe-sites-"));
    process.env.OE_SITES_DIR = sites;
  });
  afterEach(() => delete process.env.OE_SITES_DIR);

  async function withPages() {
    const p = await pipeline({ deployer: localDeployer("http://127.0.0.1:3000"), edge: null });
    const seed = seedOpportunity(p.db).opportunity;
    setSetting(p.db, "operator", OPERATOR);
    requestConcept(p.db, seed.id);
    await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const trail = conceptsFor(p.db, seed.id).find((c) => c.name === "TrailShelf")!;
    return { ...p, seed, trail };
  }

  it("makes a new version with the new design, the same copy and kit, and a fresh approval", async () => {
    const { db, scheduler, seed, trail } = await withPages();
    const v1 = bundlesForConcept(db, trail.id)[0]!;
    expect((v1.landing as unknown as LandingCopy).design.direction).toBe("topo");

    const { job, created } = requestDesign(db, trail.id);
    expect(created).toBe(true);
    expect(requestDesign(db, trail.id).job.id).toBe(job.id); // one at a time per concept
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");

    const [v2, old] = bundlesForConcept(db, trail.id);
    expect(v2!.version).toBe(2);
    expect(old!.status).toBe("superseded");
    const l2 = v2!.landing as unknown as LandingCopy;
    const { design: d1, ...copy1 } = v1.landing as unknown as LandingCopy;
    const { design: d2, ...copy2 } = l2;
    expect(d2.direction).toBe("studio");
    expect(d1.direction).toBe("topo");
    expect(copy2).toEqual(copy1);
    expect(v2!.kit).toEqual(v1.kit);
    const approvals = approvalsFor(db, seed.id).filter((a) => a.conceptId === trail.id);
    expect(approvals.map((a) => [a.bundleId, a.status])).toEqual([
      [v2!.id, "pending"],
      [v1.id, "withdrawn"],
    ]);
  });

  it("doesn't bring back older copy when a newer version appeared meanwhile", async () => {
    const { db, scheduler, trail } = await withPages();
    const v1 = bundlesForConcept(db, trail.id)[0]!;
    const { job } = requestDesign(db, trail.id);
    const output: AssetsOutput = { landing: v1.landing as unknown as LandingCopy, distribution: v1.kit as unknown as DistributionKit };
    db.transaction((tx) => createBundle(tx, { concept: trail, output, lint: { errors: [], warnings: [] } }));
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.result).toMatchObject({ skipped: expect.stringContaining("newer landing page version") });
    expect(bundlesForConcept(db, trail.id)).toHaveLength(2);
  });

  it("holds the design's page text to the honesty rules, but not the private brief", async () => {
    const { db, trail } = await withPages();
    const { job } = requestDesign(db, trail.id);
    const ctx = { db, job: getJob(db, job.id)!, settings: (await import("@oe/core")).getSettings(db), now: new Date(), today: "2026-10-02" };
    const design = (bundlesForConcept(db, trail.id)[0]!.landing as unknown as LandingCopy).design;
    const honest = designStage.validate!(ctx, { design: { ...design, brief: { ...design.brief, audience: "They distrust testimonials and anything trusted by thousands." } } });
    expect(honest.errors).toEqual([]);
    const dishonest = designStage.validate!(ctx, { design: { ...design, kicker: "Trusted by 2,000 riders" } });
    expect(dishonest.errors).toContainEqual(expect.stringContaining("social proof"));
    const sketch = designStage.validate!(ctx, { design: { ...design, hero_visual: { ...design.hero_visual, blocks: [{ type: "note", text: "Available now, 5 stars" }] } } });
    expect(sketch.errors.join(" ")).toMatch(/implies the product already exists|ratings/);
  });
});
