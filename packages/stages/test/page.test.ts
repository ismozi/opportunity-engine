import { mkdirSync, mkdtempSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createLocalEdge, serveLocalEdge, type LocalEdge } from "@oe/edge/local";
import type { Browser } from "playwright-core";
import {
  CONCEPT_NOTICE,
  approvalsFor,
  bundleHash,
  conceptsFor,
  createBundle,
  getApproval,
  getBundle,
  pageFilesErrors,
  pagePathErrors,
  seedOpportunity,
  setSetting,
  testsFor,
  type DistributionKit,
} from "@oe/core";
import {
  FAKE_DOOR_DISCLOSURE,
  approvePublish,
  consentHash,
  consentText,
  edgeClient,
  launchBrowser,
  localDeployer,
  readSiteDir,
  renderPageSite,
  renderPreview,
  requestAudit,
  requestConcept,
  serveSite,
} from "../src";
import { badPageFixture, pageFixture, pipeline } from "./helpers";

const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };
const SECRET = "edge-test-secret-0123456789";

describe("the page bundle format", () => {
  it("allows index.html with CSS, JS and SVG files in at most two folders", () => {
    expect(pageFilesErrors({ "index.html": "<h1>x</h1>", "style.css": "", "js/app.js": "", "img/icons/a.svg": "<svg/>" })).toEqual([]);
  });

  it("refuses what Cloudflare Pages would treat as config or code, our generated files, other types and pages", () => {
    for (const p of ["_headers", "_redirects", "_worker.js", "_routes.json", "js/_worker.js", "functions/api.js", "oe/oe.js", "fonts/x.woff2", "privacy.html", "your-data.html", "robots.txt"]) {
      expect(pagePathErrors(p), p).toEqual([expect.stringContaining("reserved")]);
    }
    for (const p of ["about.html", "photo.png", "font.woff2", "data.json", "Index.HTML", "a/b/c/d.css", "../x.css", "a b.css", "noext"]) {
      expect(pagePathErrors(p).length, p).toBeGreaterThan(0);
    }
  });

  it("enforces the size limits, text only, and index.html", () => {
    expect(pageFilesErrors({ "style.css": "" })).toEqual([expect.stringContaining("index.html is missing")]);
    expect(pageFilesErrors({ "index.html": "x".repeat(200_001) })).toEqual([expect.stringContaining("at most 200 KB per file")]);
    const many = Object.fromEntries(Array.from({ length: 21 }, (_, i) => [i ? `f${i}.css` : "index.html", i ? "" : "<h1>x</h1>"]));
    expect(pageFilesErrors(many)).toEqual([expect.stringContaining("at most 20")]);
    const big = Object.fromEntries(["index.html", "a.css", "b.css", "c.css"].map((f) => [f, "x".repeat(190_000)]));
    expect(pageFilesErrors(big)).toEqual([expect.stringContaining("at most 600 KB")]);
    expect(pageFilesErrors({ "index.html": "a\u0000b" })).toEqual([expect.stringContaining("not UTF-8 text")]);
  });

  it("reads an agent's site/ folder without following links", () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "oe-site-"));
    mkdirSync(path.join(dir, "css"));
    writeFileSync(path.join(dir, "index.html"), "<h1>Hi</h1>");
    writeFileSync(path.join(dir, "css", "a.css"), "h1{}");
    const secret = path.join(mkdtempSync(path.join(os.tmpdir(), "oe-secret-")), "id_rsa");
    writeFileSync(secret, "PRIVATE KEY");
    symlinkSync(secret, path.join(dir, "leak.js"));
    const { files, errors } = readSiteDir(dir);
    expect(files).toEqual({ "index.html": "<h1>Hi</h1>", "css/a.css": "h1{}" });
    expect(errors).toEqual(["site/leak.js is a link; write real files only"]);
    expect(readSiteDir(path.join(dir, "nope")).errors).toEqual([expect.stringContaining("site/ is missing")]);
  });

  it("hashes the page files into the bundle; bundles without files hash as they always did", () => {
    const { landing, files } = pageFixture("trailshelf");
    const kit = {} as DistributionKit;
    const a = bundleHash(1, { landing, distribution: kit }, files);
    expect(bundleHash(1, { landing, distribution: kit }, { ...files, "style.css": `${files["style.css"]} ` })).not.toBe(a);
    expect(bundleHash(1, { landing, distribution: kit }, files)).toBe(a);
    // The pre-page formula, unchanged for old bundles (their approvals stay valid).
    expect(bundleHash(1, { landing, distribution: kit })).toBe(bundleHash(1, { landing, distribution: kit }, null));
  });
});

describe("rendering an agent-written site", () => {
  const { landing, files } = pageFixture("trailshelf");
  const site = renderPageSite({ testId: "t_abc12345", edgeUrl: "https://edge.example.workers.dev", landing, files, operator: OPERATOR }, new Date("2026-10-04T12:00:00Z"));

  it("publishes the agent's files byte for byte, next to the files the pipeline generates", () => {
    for (const [p, body] of Object.entries(files)) expect(site[p]).toBe(body);
    expect(Object.keys(site).filter((k) => !(k in files)).sort()).toEqual(
      [
        "_headers",
        "fonts/bricolage-grotesque-latin-wght-normal.woff2",
        "fonts/ibm-plex-mono-latin-400-italic.woff2",
        "fonts/ibm-plex-mono-latin-400-normal.woff2",
        "fonts/ibm-plex-mono-latin-600-normal.woff2",
        "oe/legal.css",
        "oe/oe.css",
        "oe/oe.js",
        "privacy.html",
        "robots.txt",
        "your-data.html",
      ].sort(),
    );
    expect(String(site["oe/oe.css"])).toContain('font-family: "Bricolage Grotesque"; src: url(../fonts/bricolage-grotesque-latin-wght-normal.woff2)');
  });

  it("configures oe.js with the test, the edge and the exact consent text and its hash", () => {
    const js = String(site["oe/oe.js"]);
    const text = consentText("TrailShelf", OPERATOR);
    expect(js).toContain(`/*OE_CONFIG*/ ${JSON.stringify({ test: "t_abc12345", edge: "https://edge.example.workers.dev", consentText: text, consentHash: consentHash(text), fakeDoorText: FAKE_DOOR_DISCLOSURE, preview: false })};`);
    expect(js.match(/OE_CONFIG/g)).toHaveLength(1);
  });

  it("sets the CSP from the server: own files, the edge only, nothing framed, no workers", () => {
    const headers = String(site._headers);
    expect(headers).toContain(
      "Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' data:; font-src 'self'; connect-src https://edge.example.workers.dev; form-action 'none'; base-uri 'none'; frame-src 'none'; worker-src 'none'; object-src 'none'; manifest-src 'none'; frame-ancestors 'none'",
    );
  });

  it("generates the privacy and your-data pages, which link back and repeat the notice", () => {
    expect(String(site["privacy.html"])).toContain("Last updated 2026-10-04. This page is about the waitlist test for TrailShelf.");
    expect(String(site["privacy.html"])).toContain(CONCEPT_NOTICE);
    expect(String(site["your-data.html"])).toContain('data-oe="delete-by-email"');
  });

  it("ignores fonts that aren't in the catalog and refuses invalid files", () => {
    const s = renderPageSite({ testId: "preview", edgeUrl: null, landing: { ...landing, fonts: ["Comic Sans MS"] }, files, operator: OPERATOR });
    expect(Object.keys(s).filter((k) => k.startsWith("fonts/"))).toEqual([]);
    expect(() => renderPageSite({ testId: "preview", edgeUrl: null, landing, files: { ...files, _worker: "x" }, operator: OPERATOR })).toThrow(/reserved/);
  });
});

describe("publishing an agent-written page", () => {
  let edge: LocalEdge;
  let sites: string;
  beforeEach(() => {
    edge = createLocalEdge({ secret: SECRET });
    sites = mkdtempSync(path.join(os.tmpdir(), "oe-sites-"));
    process.env.OE_SITES_DIR = sites;
  });
  afterEach(() => {
    edge.close();
    delete process.env.OE_SITES_DIR;
  });

  it("deploys the approved files and registers the consent text's hash at the edge", async () => {
    const client = edgeClient("https://edge.test", SECRET, edge.fetch);
    const { db, scheduler } = await pipeline({ deployer: localDeployer("http://127.0.0.1:3000"), edge: client, realChecks: true });
    const seed = seedOpportunity(db).opportunity;
    setSetting(db, "operator", OPERATOR);
    setSetting(db, "publish", { target: "local" });
    requestConcept(db, seed.id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });

    // A page version of TrailShelf's bundle (what the Assets stage will write from now on).
    const concept = conceptsFor(db, seed.id).find((c) => c.name === "TrailShelf")!;
    const { landing, files } = pageFixture("trailshelf");
    const kit = getBundle(db, approvalsFor(db, seed.id).find((a) => a.conceptId === concept.id)!.bundleId!)!.kit as unknown as DistributionKit;
    const { bundle, approval } = db.transaction((tx) => createBundle(tx, { concept, output: { landing, distribution: kit }, site: files, lint: { errors: [], warnings: [] } }));
    expect(getBundle(db, bundle.id)!.site).toEqual(files);
    expect(bundle.hash).toBe(bundleHash(concept.id, { landing, distribution: kit }, files));
    expect(Object.keys(renderPreview(db, bundle.id)!)).toContain("oe/oe.js");

    // Approval waits for the page's audit.
    expect(() => approvePublish(db, approval.id, "trailshelf")).toThrow(/no audit yet/);
    requestAudit(db, bundle.id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    approvePublish(db, approval.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const [test] = testsFor(db, seed.id);
    expect(test).toMatchObject({ status: "live", bundleId: bundle.id });
    for (const [p, body] of Object.entries(files)) expect(readFileSync(path.join(sites, test!.id, p), "utf8")).toBe(body);
    expect(readFileSync(path.join(sites, test!.id, "oe", "oe.js"), "utf8")).toContain(`"test":"${test!.id}","edge":"https://edge.test"`);
    expect(edge.sqlite.prepare("SELECT consent_hash FROM tests WHERE id = ?").get(test!.id)).toEqual({ consent_hash: consentHash(consentText("TrailShelf", OPERATOR)) });
    // The code checks ran again on the approved files and their report is on the bundle.
    expect(getBundle(db, bundle.id)!.checks).toMatchObject({ errors: [], version: 1 });
  }, 90_000);

  it("refuses to publish an approved page that fails the code checks", async () => {
    const client = edgeClient("https://edge.test", SECRET, edge.fetch);
    const { db, scheduler } = await pipeline({ deployer: localDeployer("http://127.0.0.1:3000"), edge: client, realChecks: true });
    const seed = seedOpportunity(db).opportunity;
    setSetting(db, "operator", OPERATOR);
    setSetting(db, "publish", { target: "local" });
    requestConcept(db, seed.id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const concept = conceptsFor(db, seed.id).find((c) => c.name === "TrailShelf")!;
    const { landing, files } = badPageFixture("tick-on-submit");
    const kit = getBundle(db, approvalsFor(db, seed.id).find((a) => a.conceptId === concept.id)!.bundleId!)!.kit as unknown as DistributionKit;
    const { bundle, approval } = db.transaction((tx) => createBundle(tx, { concept, output: { landing, distribution: kit }, site: files, lint: { errors: [], warnings: [] } }));
    requestAudit(db, bundle.id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    approvePublish(db, approval.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 60_000 });
    expect(getApproval(db, approval.id)).toMatchObject({ status: "failed", result: { error: expect.stringContaining("a signup was sent although the box was not ticked") } });
    expect(testsFor(db, seed.id).filter((t) => t.status === "live")).toEqual([]);
    expect((getBundle(db, bundle.id)!.checks as { errors: string[] }).errors.length).toBeGreaterThan(0);
    expect(edge.sqlite.prepare("SELECT count(*) AS n FROM tests WHERE status = 'live'").get()).toEqual({ n: 0 });
  }, 90_000);
});

describe("oe.js in a real browser, against the local edge", () => {
  let browser: Browser;
  let served: Awaited<ReturnType<typeof serveLocalEdge>>;
  let site: Awaited<ReturnType<typeof serveSite>>;
  const TEST = "t_oejs0001test";
  beforeAll(async () => {
    browser = await launchBrowser();
    served = await serveLocalEdge({ port: 0, secret: SECRET });
    const { landing, files } = pageFixture("trailshelf");
    await served.edge.fetch(`${served.url}/admin/tests`, {
      method: "POST",
      headers: { authorization: `Bearer ${SECRET}`, "content-type": "text/plain" },
      body: JSON.stringify({ id: TEST, status: "live", consent_hash: consentHash(consentText("TrailShelf", OPERATOR)) }),
    });
    site = await serveSite(renderPageSite({ testId: TEST, edgeUrl: served.url, landing, files, operator: OPERATOR }));
  }, 60_000);
  afterAll(async () => {
    await browser?.close();
    await site?.close();
    await served?.close();
  });

  it("writes the consent text, sends nothing without the ticked box, then stores the signup with the hash", async () => {
    // A desktop user agent: the edge ignores events from headless browsers (they're bots to it).
    const ctx = await browser.newContext({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_0) AppleWebKit/537.36 Chrome/141 Safari/537.36" });
    const page = await ctx.newPage();
    const posted: Array<{ url: string; body: string }> = [];
    page.on("request", (r) => {
      if (r.method() === "POST") posted.push({ url: r.url(), body: r.postData() ?? "" });
    });
    const csp: string[] = [];
    page.on("console", (m) => /Content Security Policy/.test(m.text()) && csp.push(m.text()));
    await page.goto(site.url);
    await page.locator("[data-oe=consent-text]").filter({ hasText: "Yes, email me" }).waitFor();
    expect((await page.textContent("[data-oe=consent-text]"))!.trim()).toBe(consentText("TrailShelf", OPERATOR));
    expect(await page.isChecked("input[name=consent]")).toBe(false);

    await page.fill("input[name=email]", "rider@example.com");
    await page.click("form[data-oe=signup] button[type=submit]");
    await page.waitForTimeout(300);
    expect(posted.filter((p) => p.url.endsWith("/signup"))).toEqual([]);
    expect(await page.textContent("[data-oe=message]")).toContain("tick the box");

    await page.click("[data-oe=fake-door]");
    expect(await page.isVisible("[data-oe=fake-door-note] >> nth=0")).toBe(true);
    expect(await page.textContent("[data-oe=fake-door-note] >> nth=0")).toBe(FAKE_DOOR_DISCLOSURE);

    await page.check("input[name=consent]");
    await page.click("form[data-oe=signup] button[type=submit]");
    await page.waitForSelector("[data-oe=joined]:not([hidden])");
    expect(await page.textContent("[data-oe=joined-text]")).toBe("Thank you! You are on the waitlist.");
    expect(await page.isVisible("form[data-oe=survey]")).toBe(true);
    await page.fill("textarea[name=q1]", "About 40 folders");
    await page.click("form[data-oe=survey] button[type=submit]");
    await page.locator("[data-oe=joined-text]").filter({ hasText: /^Thank you for the answers/ }).waitFor();

    const rows = served.edge.sqlite.prepare("SELECT email, consent_text_hash FROM signups WHERE test_id = ?").all(TEST);
    expect(rows).toEqual([{ email: "rider@example.com", consent_text_hash: consentHash(consentText("TrailShelf", OPERATOR)) }]);
    expect(served.edge.sqlite.prepare("SELECT answers FROM survey_answers WHERE test_id = ?").all(TEST)).toEqual([{ answers: JSON.stringify(["About 40 folders", "", ""]) }]);
    const events = (served.edge.sqlite.prepare("SELECT type FROM events WHERE test_id = ?").all(TEST) as Array<{ type: string }>).map((e) => e.type);
    expect(events).toEqual(expect.arrayContaining(["pageview", "fake_door_click", "cta_click"]));
    expect(await ctx.cookies()).toEqual([]);
    expect(csp).toEqual([]);
    await ctx.close();
  }, 30_000);
});
