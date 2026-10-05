import { existsSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  approvalsFor,
  auditFor,
  conceptsFor,
  createAudit,
  createBundle,
  eq,
  getBundle,
  getJob,
  listNotifications,
  localYmd,
  schema,
  seedOpportunity,
  setSetting,
  type DistributionKit,
} from "@oe/core";
import { approvePublish, auditGate, auditStage, requestAudit, requestConcept, type StageContext } from "../src";
import { pageFixture, pipeline } from "./helpers";

const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };

/** The seeded opportunity's concepts, plus a page bundle for TrailShelf (what Assets writes from now on). */
async function withPageBundle() {
  const p = await pipeline();
  const seed = seedOpportunity(p.db).opportunity;
  setSetting(p.db, "operator", OPERATOR);
  requestConcept(p.db, seed.id);
  await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
  const concept = conceptsFor(p.db, seed.id).find((c) => c.name === "TrailShelf")!;
  const { landing, files } = pageFixture("trailshelf");
  const kit = getBundle(p.db, approvalsFor(p.db, seed.id).find((a) => a.conceptId === concept.id)!.bundleId!)!.kit as unknown as DistributionKit;
  const checks = { version: 1, errors: [], warnings: [], items: [{ id: "notice", label: "Concept notice", status: "pass" }], visibleText: `This is a concept test. The product is not built yet.\nYes, email me about TrailShelf: launch news … Sent by Test Operator, 123 Example St` };
  const created = p.db.transaction((tx) => createBundle(tx, { concept, output: { landing, distribution: kit }, site: files, checks, lint: { errors: [], warnings: [] } }));
  return { ...p, seed, concept, ...created };
}

describe("audit stage", () => {
  it("reads the page files read-only, with no web access, and stores one result per issue", async () => {
    const { db, scheduler, bundle, runsDir } = await withPageBundle();
    const { job } = requestAudit(db, bundle.id);
    expect(requestAudit(db, bundle.id).created).toBe(false); // one at a time
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");

    const audit = auditFor(db, bundle)!;
    expect(audit.result.design_fit.verdict).toBe("made_for_it");
    expect(audit.result.issues.map((i) => [i.severity, i.quoteFound])).toEqual([
      ["medium", true],
      ["low", true],
    ]);
    expect(listNotifications(db).some((n) => n.title.includes("“TrailShelf” is audited"))).toBe(true);

    // The run: no web, writes only its output; the page files sat read-only under page/.
    const run = db.select().from(schema.runs).where(eq(schema.runs.jobId, job.id)).get()!;
    expect(run.policy).toMatchObject({ web: "none", network: "none", shell: false, writePaths: ["output.json"] });
    const copied = path.join(run.workdir, "page", "index.html");
    expect(existsSync(copied)).toBe(true);
    expect(readFileSync(copied, "utf8")).toBe(getBundle(db, bundle.id)!.site!["index.html"]);
    expect(statSync(copied).mode & 0o222).toBe(0);
    expect(run.workdir.startsWith(runsDir)).toBe(true);
  });

  it("builds a prompt with the files, the contract and the checks, but without your identity", async () => {
    const { db, bundle } = await withPageBundle();
    const { job } = requestAudit(db, bundle.id);
    const ctx: StageContext = { db, job, settings: (await import("@oe/core")).getSettings(db), now: new Date(), today: localYmd(new Date()) };
    const vars = auditStage.promptVars(ctx);
    expect(vars.files).toContain("- page/index.html (");
    expect(vars.files).toContain("- page/shelf.js (");
    expect(vars.contract).toContain('data-oe="signup"');
    expect(vars.checks).toContain("PASS Concept notice");
    expect(vars.visible_text).toContain("This is a concept test.");
    expect(vars.visible_text).not.toContain("Test Operator");
    expect(auditStage.policy("output.json")).toMatchObject({ web: "none", network: "none", shell: false, writePaths: ["output.json"] });
  });

  it("flags quotes that aren't in the page, without dropping the issue", async () => {
    const { db, bundle, scheduler } = await withPageBundle();
    requestAudit(db, bundle.id);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const { checkAuditQuotes } = await import("@oe/core");
    const { audit, warnings } = checkAuditQuotes(
      { summary: "x", design_fit: { verdict: "generic", notes: "x" }, issues: [{ severity: "low", area: "honesty", quote: "Used by 10,000 riders", problem: "x", notes: "x" }] },
      getBundle(db, bundle.id)!.site!,
      "",
    );
    expect(audit.issues[0]!.quoteFound).toBe(false);
    expect(warnings).toEqual([expect.stringContaining("is not in the page")]);
  });
});

describe("approving an agent-written page", () => {
  it("waits for the audit, and needs your confirmation for high-severity issues", async () => {
    const { db, scheduler, bundle, approval } = await withPageBundle();
    expect(() => approvePublish(db, approval.id, "trailshelf")).toThrow(/no audit yet/);
    requestAudit(db, bundle.id);
    expect(() => approvePublish(db, approval.id, "trailshelf")).toThrow(/still running/);
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(auditGate(db, getBundle(db, bundle.id)!)).toEqual({ ok: true, high: 0 });

    // A later audit with a serious finding: approving needs your explicit confirmation.
    db.transaction((tx) =>
      createAudit(tx, {
        bundle: getBundle(tx, bundle.id)!,
        audit: { summary: "No.", design_fit: { verdict: "generic", notes: "x" }, issues: [{ severity: "high", area: "honesty", quote: "Keep your BaseCamp library", problem: "x", notes: "x", quoteFound: true }] },
      }),
    );
    expect(() => approvePublish(db, approval.id, "trailshelf")).toThrow(/1 high-severity issue/);
    const job = approvePublish(db, approval.id, "trailshelf", { acceptHighAuditIssues: true });
    expect(job.stage).toBe("publish");
    expect(db.select().from(schema.approvals).where(eq(schema.approvals.id, approval.id)).get()!.details).toMatchObject({ acceptedHighAuditIssues: true });
  });
});
