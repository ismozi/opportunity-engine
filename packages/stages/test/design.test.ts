import { readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { approvalsFor, auditFor, bundlesForConcept, conceptsFor, createBundle, getJob, getSettings, localYmd, schema, eq, seedOpportunity, setSetting, type DistributionKit, type PageLanding } from "@oe/core";
import { designStage, requestConcept, requestDesign, type StageContext } from "../src";
import { badPageFixture, pageFixture, pipeline, quickCheckPage } from "./helpers";

/** Design: a concept's page designed again from scratch, as a new version with its own checks, audit and approval. */

const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };

async function withPages() {
  const p = await pipeline();
  const seed = seedOpportunity(p.db).opportunity;
  setSetting(p.db, "operator", OPERATOR);
  requestConcept(p.db, seed.id);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const trail = conceptsFor(p.db, seed.id).find((c) => c.name === "TrailShelf")!;
  return { ...p, seed, trail };
}

describe("design runs", () => {
  it("make a new page for the same product, keep the kit, read the current page read-only, and go to the audit", async () => {
    const { db, scheduler, seed, trail } = await withPages();
    const v1 = bundlesForConcept(db, trail.id)[0]!;
    expect(v1.site!["style.css"]).toBe(pageFixture("trailshelf").files["style.css"]);

    const { job, created } = requestDesign(db, trail.id);
    expect(created).toBe(true);
    expect(requestDesign(db, trail.id).job.id).toBe(job.id); // one at a time per concept
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");

    const [v2, old] = bundlesForConcept(db, trail.id);
    expect(v2!.version).toBe(2);
    expect(old!.status).toBe("superseded");
    expect(v2!.site).toEqual(pageFixture("trailshelf-night").files);
    expect((v2!.landing as unknown as PageLanding).brief.concept).toContain("night-mode planning desk");
    expect(v2!.kit).toEqual(v1.kit);
    expect(v2!.checks).toMatchObject({ errors: [] });
    expect(auditFor(db, v2!)).toBeTruthy(); // the audit ran next
    expect(approvalsFor(db, seed.id).filter((a) => a.conceptId === trail.id).map((a) => [a.bundleId, a.status])).toEqual([
      [v2!.id, "pending"],
      [v1.id, "withdrawn"],
    ]);

    // The run saw the current page under current/, read-only, and wrote its own into site/.
    const run = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).get()!;
    const current = path.join(run.workdir, "current", "index.html");
    expect(readFileSync(current, "utf8")).toBe(v1.site!["index.html"]);
    expect(statSync(current).mode & 0o222).toBe(0);
    expect(run.policy).toMatchObject({ web: "none", writePaths: ["output.json", "site/**"] });
  });

  it("don't bring back an older page when a newer version appeared meanwhile", async () => {
    const { db, scheduler, trail } = await withPages();
    const v1 = bundlesForConcept(db, trail.id)[0]!;
    const { job } = requestDesign(db, trail.id);
    const { landing, files } = pageFixture("trailshelf");
    db.transaction((tx) => createBundle(tx, { concept: trail, output: { landing, distribution: v1.kit as unknown as DistributionKit }, site: files, lint: { errors: [], warnings: [] } }));
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.result).toMatchObject({ skipped: expect.stringContaining("newer landing page version") });
    expect(bundlesForConcept(db, trail.id)).toHaveLength(2);
  });

  it("hold the new page to the code checks and the honesty rules", async () => {
    const { db, trail } = await withPages();
    const { job } = requestDesign(db, trail.id);
    const ctx: StageContext = { db, job: getJob(db, job.id)!, settings: getSettings(db), now: new Date(), today: localYmd(new Date()), checkPage: quickCheckPage };
    const good = pageFixture("trailshelf-night");
    expect((await designStage.validate!(ctx, { landing: good.landing }, { files: good.files })).errors).toEqual([]);
    const bad = badPageFixture("fake-social-proof");
    expect((await designStage.validate!(ctx, { landing: bad.landing }, { files: bad.files })).errors).toContainEqual(expect.stringContaining("social proof"));
    expect((await designStage.validate!(ctx, { landing: good.landing }, { files: undefined })).errors).toEqual([expect.stringContaining("site/ is missing")]);
  });
});
