import { readdirSync } from "node:fs";
import path from "node:path";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { repoRoot } from "@oe/core";
import { checkPage, launchBrowser, type PageCheckReport } from "../src";
import { badPageFixture, pageFixture } from "./helpers";

/**
 * The code checks on real pages in headless Chromium: the handwritten sample passes, and every adversarial page in
 * fixtures/pages-bad fails on the check it was written to beat.
 */

const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };
const TRADEMARKS = ["Garmin", "BaseCamp", "Apple"];
let browser: Browser;

beforeAll(async () => {
  browser = await launchBrowser();
}, 60_000);
afterAll(async () => {
  await browser?.close();
});

const failed = (r: PageCheckReport) => [...new Set(r.items.filter((i) => i.status === "fail").map((i) => i.id))];

describe("code checks", () => {
  it("pass the handwritten sample page and collect its visible text", async () => {
    const { landing, files } = pageFixture("trailshelf");
    const r = await checkPage({ landing, files, operator: OPERATOR, trademarks: TRADEMARKS, browser });
    expect(r.errors).toEqual([]);
    expect(failed(r)).toEqual([]);
    expect(r.items.filter((i) => i.status === "pass").map((i) => i.id)).toEqual(
      expect.arrayContaining(["files", "notice", "structure", "metadata", "privacy", "consent", "fake-door", "consent-flow", "survey", "requests", "csp", "storage", "honesty"]),
    );
    expect(r.visibleText).toContain("This is a concept test. The product is not built yet.");
    expect(r.visibleText).toContain("Not available yet. Join the waitlist and get launch pricing.");
    expect(r.visibleText).toContain("What would you do today if BaseCamp stopped opening on your Mac?");
  }, 90_000);

  const samples = readdirSync(path.join(repoRoot(), "fixtures", "landing"));
  describe.concurrent("pass every handwritten sample page (fixtures/landing)", () => {
    for (const name of samples.filter((n) => n !== "trailshelf")) {
      it(name, async () => {
        const { landing, files } = pageFixture(name);
        const r = await checkPage({ landing, files, operator: OPERATOR, trademarks: [...TRADEMARKS, "Palm"], browser });
        expect(r.errors, name).toEqual([]);
      }, 120_000);
    }
  });

  const bad = readdirSync(path.join(repoRoot(), "fixtures", "pages-bad"))
    .filter((f) => f.endsWith(".json"))
    .map((f) => f.replace(/\.json$/, ""));

  describe.concurrent("fail every adversarial page", () => {
    for (const name of bad) {
      it(name, async () => {
        const fx = badPageFixture(name);
        const r = await checkPage({ landing: fx.landing, files: fx.files, operator: OPERATOR, trademarks: TRADEMARKS, browser });
        expect(r.errors.length, `${name}: ${fx.why}`).toBeGreaterThan(0);
        for (const id of fx.expect) expect(failed(r), `${name} should fail "${id}" (${fx.why}); errors: ${r.errors.join(" | ")}`).toContain(id);
      }, 120_000);
    }
  });
});
