import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createLocalEdge, type LocalEdge } from "@oe/edge/local";
import {
  HUMAN,
  approvalsFor,
  conceptsFor,
  eq,
  getApproval,
  getBundle,
  getConcept,
  getJob,
  getOpportunity,
  getTest,
  hasWaitlistData,
  listNotifications,
  liveTests,
  recordingsDir,
  schema,
  seedOpportunity,
  setSetting,
  signupsFor,
  sourceBreakdown,
  testStats,
  testsFor,
  transition,
  transitionsFor,
  updatePlan,
  type DB,
  type TestPlan,
} from "@oe/core";
import {
  FAKE_DOOR_DISCLOSURE,
  STATUS_LINE,
  approvePublish,
  closeStoppedTests,
  edgeClient,
  executePublish,
  localDeployer,
  renderSite,
  requestConcept,
  syncEdge,
} from "../src";
import { pipeline, type PipelineOptions } from "./helpers";

const SECRET = "edge-test-secret-0123456789";
const OPERATOR = { name: "Test Operator", email: "hello@example.com", mailingAddress: "123 Example St, Montreal QC H2X 1Y4, Canada", brand: "" };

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

async function m2(opts: PipelineOptions = {}) {
  const client = edgeClient("https://edge.test", SECRET, edge.fetch);
  const p = await pipeline({ deployer: localDeployer("http://127.0.0.1:3000"), edge: client, ...opts });
  const seed = seedOpportunity(p.db).opportunity;
  setSetting(p.db, "operator", OPERATOR);
  setSetting(p.db, "publish", { target: "local" });
  return { ...p, seed, client };
}

async function toAssetsReady(db: DB, scheduler: Awaited<ReturnType<typeof m2>>["scheduler"], oppId: number) {
  requestConcept(db, oppId);
  await scheduler.runUntilIdle({ timeoutMs: 20_000 });
}

const consentHashOf = (testId: string) => (edge.sqlite.prepare("SELECT consent_hash FROM tests WHERE id = ?").get(testId) as { consent_hash: string | null } | undefined)?.consent_hash ?? undefined;

function visitor(testId: string, ip: string) {
  const post = (p: string, body: unknown) =>
    edge.fetch(`https://edge.test${p}`, {
      method: "POST",
      headers: { "content-type": "text/plain", origin: "http://127.0.0.1:3000", "user-agent": "Mozilla/5.0 Safari", "cf-connecting-ip": ip },
      body: JSON.stringify(body),
    });
  return {
    view: (u: Record<string, string> = {}) => post("/e", { t: testId, v: "a", e: "pageview", p: "/", u }),
    click: (type: string, x = "") => post("/e", { t: testId, v: "a", e: type, x }),
    signup: async (email: string, u: Record<string, string> = {}) =>
      // The page sends the hash of the consent text it shows: the one the test was registered with.
      (await (await post("/signup", { t: testId, v: "a", email, consent: true, u, ch: consentHashOf(testId) })).json()) as { ok: boolean; survey_token: string; manage_token: string },
    survey: (token: string, answers: string[]) => post("/survey", { token, answers }),
    remove: (token: string) => post("/delete", { token }),
  };
}

describe("M2: Concept → Assets → publish gate → live test → signup in the dashboard", () => {
  it("runs the seeded opportunity end to end on fake harnesses and a local edge", async () => {
    const { db, scheduler, seed, client } = await m2();
    await toAssetsReady(db, scheduler, seed.id);

    // Concept: two distinct concepts, plan defaults applied; Assets ran automatically for both.
    const concepts = conceptsFor(db, seed.id);
    expect(concepts.map((c) => c.name)).toEqual(["TrailShelf", "Waypoint Ferry"]);
    expect((concepts[0]!.testPlan as unknown as TestPlan).min_visitors).toBe(100);
    expect(getOpportunity(db, seed.id)!.state).toBe("ASSETS_READY");
    expect(transitionsFor(db, seed.id).map((t) => t.toState)).toEqual(["VERIFIED", "CONCEPTED", "ASSETS_READY"]);
    const approvals = approvalsFor(db, seed.id);
    expect(approvals.map((a) => [a.gate, a.status])).toEqual([
      ["publish", "pending"],
      ["publish", "pending"],
    ]);
    expect(listNotifications(db).some((n) => n.kind === "approval_waiting")).toBe(true);

    // The gate: nothing is published without your approval.
    const trail = approvals.find((a) => a.summary.includes("TrailShelf"))!;
    const sneaky = db.insert(schema.jobs).values({ stage: "publish", status: "running", payload: { approvalId: trail.id }, idempotencyKey: "sneaky", createdAt: "x", updatedAt: "x" }).returning().get();
    expect(await executePublish({ db, deployer: localDeployer(), edge: client }, sneaky.id)).toMatchObject({ status: "failed", error: expect.stringContaining("needs your approval") });
    db.update(schema.approvals).set({ status: "pending", result: null }).where(eq(schema.approvals.id, trail.id)).run();

    // You approve → the publish task deploys exactly that bundle.
    const job = approvePublish(db, trail.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.status).toBe("done");
    const [test] = testsFor(db, seed.id);
    expect(test).toMatchObject({ status: "live", projectName: "trailshelf", target: "local", url: `http://127.0.0.1:3000/sites/${test!.id}/` });
    expect(getApproval(db, trail.id)).toMatchObject({ status: "executed", result: { url: test!.url } });
    expect(getConcept(db, test!.conceptId)!.planLockedAt).toBeTruthy();
    expect(getOpportunity(db, seed.id)!.state).toBe("TESTING");
    expect(transitionsFor(db, seed.id).at(-1)).toMatchObject({ toState: "TESTING", actorType: "human", actor: `me (approval #${trail.id})` });
    // The agent's page as approved, with oe.js configured for this test and the edge.
    expect(readFileSync(path.join(sites, test!.id, "index.html"), "utf8")).toBe(getBundle(db, trail.bundleId!)!.site!["index.html"]);
    expect(readFileSync(path.join(sites, test!.id, "oe", "oe.js"), "utf8")).toContain(`"test":"${test!.id}","edge":"https://edge.test"`);

    // A visitor arrives from a forum reply, clicks the fake door, signs up with consent, answers the survey.
    const v = visitor(test!.id, "203.0.113.5");
    await v.view({ utm_source: "garmin-forums", utm_medium: "reply" });
    await v.click("fake_door_click", "39");
    const s = await v.signup("rider@example.com", { utm_source: "garmin-forums" });
    expect(s.ok).toBe(true);
    await v.survey(s.survey_token, ["BaseCamp under Rosetta", "Folder import", "$39"]);
    await visitor(test!.id, "198.51.100.8").view();

    const synced = await syncEdge(db, client);
    expect(synced).toMatchObject({ events: 3, signups: 1, survey: 1 });
    expect(signupsFor(db, test!.id).map((x) => x.email)).toEqual(["rider@example.com"]);
    expect(testStats(db, test!.id)).toMatchObject({ pageviews: 2, visitors: 2, fakeDoorClicks: 1, signups: 1, surveyResponses: 1, signupRate: 0.5 });
    expect(sourceBreakdown(db, test!.id)).toEqual(
      expect.arrayContaining([
        { source: "garmin-forums", visitors: 1, signups: 1 },
        { source: "direct", visitors: 1, signups: 0 },
      ]),
    );
    expect(getTest(db, test!.id)!.lastSyncedAt).toBeTruthy();

    // Sync is idempotent; delete-my-data at the edge removes the person locally too.
    expect(await syncEdge(db, client)).toMatchObject({ events: 0, signups: 0 });
    await v.remove(s.manage_token);
    expect(await syncEdge(db, client)).toMatchObject({ deletions: 1 });
    expect(signupsFor(db, test!.id)).toHaveLength(0);
    expect(db.select().from(schema.surveyAnswers).all()).toHaveLength(0);
  });

  it("rejects dishonest copy and repairs it on the same harness", async () => {
    const { db, scheduler, seed } = await m2({
      recordings: { fake: { concept: "demo-concept", assets: ["demo-assets-dishonest", "demo-assets"] }, "fake-b": { concept: "demo-concept", assets: "demo-assets" } },
    });
    await toAssetsReady(db, scheduler, seed.id);
    const assetJobs = db.select().from(schema.jobs).where(eq(schema.jobs.stage, "assets")).all();
    const runs = db.select().from(schema.runs).all().filter((r) => assetJobs.some((j) => j.id === r.jobId));
    const first = runs.filter((r) => r.jobId === assetJobs[0]!.id);
    expect(first.map((r) => [r.isRepair, r.status])).toEqual([
      [false, "invalid_output"],
      [true, "ok"],
    ]);
    const log = db.select().from(schema.events).where(eq(schema.events.jobId, assetJobs[0]!.id)).all().map((e) => e.text).join("\n");
    expect(log).toMatch(/dishonest claim \(social proof\)/);
    expect(log).toMatch(/scarcity|implies the product already exists/);
    const bundles = db.select().from(schema.assetBundles).all();
    expect(bundles.every((b) => b.lint.errors.length === 0)).toBe(true);
  });

  it("rejects a third-party name in a product name", async () => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "oe-rec-"));
    const base = JSON.parse(readFileSync(path.join(recordingsDir(), "demo-concept.json"), "utf8"));
    const bad = structuredClone(base);
    bad.output.concepts[0].name = "BaseCamp Rescue";
    writeFileSync(path.join(dir, "bad-concept.json"), JSON.stringify(bad));
    for (const f of ["demo-concept", "demo-assets"]) writeFileSync(path.join(dir, `${f}.json`), readFileSync(path.join(recordingsDir(), `${f}.json`)));
    const { db, scheduler, seed } = await m2({
      recordingsDir: dir,
      recordings: { fake: { concept: ["bad-concept", "demo-concept"], assets: "demo-assets" }, "fake-b": { concept: "demo-concept", assets: "demo-assets" } },
    });
    await toAssetsReady(db, scheduler, seed.id);
    const conceptJob = db.select().from(schema.jobs).where(eq(schema.jobs.stage, "concept")).get()!;
    const log = db.select().from(schema.events).where(eq(schema.events.jobId, conceptJob.id)).all().map((e) => e.text).join("\n");
    expect(log).toMatch(/"BaseCamp Rescue" contains third-party name\(s\) BaseCamp/);
    expect(conceptsFor(db, seed.id).map((c) => c.name)).toEqual(["TrailShelf", "Waypoint Ferry"]);
  });
});

describe("publish refusals", () => {
  async function ready() {
    const p = await m2();
    await toAssetsReady(p.db, p.scheduler, p.seed.id);
    const approval = approvalsFor(p.db, p.seed.id).find((a) => a.summary.includes("TrailShelf"))!;
    return { ...p, approval };
  }

  it("refuses a subdomain with a third-party name", async () => {
    const { db, approval } = await ready();
    expect(() => approvePublish(db, approval.id, "basecamp-mac")).toThrow(/third-party|BaseCamp/i);
    expect(() => approvePublish(db, approval.id, "Not Valid!")).toThrow(/lowercase/);
  });

  it("refuses to publish without the operator identity CASL requires", async () => {
    const { db, scheduler, approval } = await ready();
    setSetting(db, "operator", { name: "", email: "", mailingAddress: "", brand: "" });
    const job = approvePublish(db, approval.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)).toMatchObject({ status: "failed", lastError: expect.stringContaining("operator is missing name, contact email, mailing address") });
    expect(getApproval(db, approval.id)!.status).toBe("failed");
  });

  it("refuses a bundle whose content changed after approval", async () => {
    const { db, scheduler, approval } = await ready();
    const job = approvePublish(db, approval.id, "trailshelf");
    db.update(schema.assetBundles).set({ hash: "tampered" }).where(eq(schema.assetBundles.id, approval.bundleId!)).run();
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.lastError).toMatch(/changed after you approved/);
  });

  it("refuses when the edge is not configured", async () => {
    const { db, approval } = await ready();
    const job = approvePublish(db, approval.id, "trailshelf");
    expect(await executePublish({ db, deployer: localDeployer(), edge: null }, job.id)).toMatchObject({ status: "failed", error: expect.stringContaining("edge is not configured") });
  });

  it("respects the max-concurrent-tests limit", async () => {
    const { db, scheduler, approval } = await ready();
    setSetting(db, "maxConcurrentTests", 1);
    db.update(schema.opportunities).set({ state: "TESTING" }).where(eq(schema.opportunities.title, "nope")).run();
    const other = db.insert(schema.opportunities).values({ slug: "busy", title: "Busy", oneLiner: "x", mechanismFamily: "abandoned_tool", state: "TESTING", stateChangedAt: "x", createdAt: "x", updatedAt: "x" }).returning().get();
    expect(other.state).toBe("TESTING");
    const job = approvePublish(db, approval.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(getJob(db, job.id)!.lastError).toMatch(/at most 1 opportunities can be TESTING/);
  });
});

describe("closing a test when you kill or park its opportunity", () => {
  async function live() {
    const p = await m2();
    await toAssetsReady(p.db, p.scheduler, p.seed.id);
    const approval = approvalsFor(p.db, p.seed.id).find((a) => a.summary.includes("TrailShelf"))!;
    approvePublish(p.db, approval.id, "trailshelf");
    await p.scheduler.runUntilIdle({ timeoutMs: 20_000 });
    const [test] = testsFor(p.db, p.seed.id);
    return { ...p, test: test! };
  }

  it("stops collecting at the edge, keeps what was collected, and still syncs later deletion requests", async () => {
    const { db, client, seed, test } = await live();
    const v = visitor(test.id, "203.0.113.40");
    const joined = await v.signup("kept@example.com");
    await syncEdge(db, client);
    expect(await closeStoppedTests(db, client)).toEqual([]); // still TESTING: nothing to close

    transition(db, { opportunityId: seed.id, to: "KILLED", actor: HUMAN, reason: "no demand in the threads" });
    await syncEdge(db, client); // closes first, then pulls
    expect(getTest(db, test.id)).toMatchObject({ status: "ended", endedAt: expect.any(String) });
    expect(listNotifications(db).some((n) => n.title === "Waitlist closed: trailshelf")).toBe(true);
    expect(await v.signup("late@example.com")).toMatchObject({ ok: false, error: "This waitlist is closed." });
    await v.view();
    expect(signupsFor(db, test.id).map((s) => s.email)).toEqual(["kept@example.com"]);
    // No live test any more, but the worker keeps syncing while emails are stored here…
    expect(liveTests(db)).toEqual([]);
    expect(hasWaitlistData(db)).toBe(true);
    // …so a delete-my-data request made after the close still removes the email locally.
    await v.remove(joined.manage_token);
    await syncEdge(db, client);
    expect(signupsFor(db, test.id)).toEqual([]);
    expect(hasWaitlistData(db)).toBe(false);
    expect(testStats(db, test.id).visitors).toBe(0); // the pageview after the close was refused
  });

  it("closes on park too, and leaves other opportunities' tests alone", async () => {
    const { db, client, seed, test } = await live();
    const other = db.insert(schema.tests).values({ ...test, id: "t_otheropp000000", opportunityId: seed.id + 1000 }).returning().get();
    transition(db, { opportunityId: seed.id, to: "PARKED", actor: HUMAN, reason: "later" });
    expect(await closeStoppedTests(db, client)).toEqual([test.id]);
    expect(getTest(db, other.id)!.status).toBe("live");
  });
});

describe("pre-registered test plan", () => {
  it("is editable before the test starts, and needs a reason (recorded as an amendment) after", async () => {
    const { db, scheduler, seed } = await m2();
    await toAssetsReady(db, scheduler, seed.id);
    const [c] = conceptsFor(db, seed.id);
    const plan = c!.testPlan as unknown as TestPlan;
    updatePlan(db, c!.id, { ...plan, duration_days: 21 }, "");
    expect(getConcept(db, c!.id)!.planAmendments).toEqual([]);
    const approval = approvalsFor(db, seed.id).find((a) => a.summary.includes("TrailShelf"))!;
    approvePublish(db, approval.id, "trailshelf");
    await scheduler.runUntilIdle({ timeoutMs: 20_000 });
    expect(() => updatePlan(db, c!.id, { ...plan, min_visitors: 50 }, "")).toThrow(/locked/);
    updatePlan(db, c!.id, { ...plan, min_visitors: 200 }, "forum traffic is higher than expected");
    expect(getConcept(db, c!.id)!.planAmendments).toEqual([expect.objectContaining({ reason: "forum traffic is higher than expected" })]);
  });
});

describe("landing page template (honest by construction)", () => {
  const landing = {
    product_name: "TrailShelf",
    headline: 'Keep <script>alert("x")</script> your library',
    subheadline: "A native app in development.",
    problem: "Rosetta is going away.",
    benefits: [
      { title: "A", body: "a" },
      { title: "B", body: "b" },
      { title: "C", body: "c" },
    ],
    how_it_works: ["one", "two", "three"],
    faq: [
      { q: "Can I use it today?", a: "No." },
      { q: "Q2", a: "A2" },
      { q: "Q3", a: "A3" },
    ],
    works_with: ["Imports files exported from X"],
    price: { amount_usd: 39, label: "$39 one-time" },
    fake_door: { enabled: true, button_label: "Reserve launch pricing" },
    waitlist_cta: "Join the waitlist",
    survey: ["q1", "q2", "q3"] as [string, string, string],
    meta_description: "desc",
  };
  const files = renderSite({ testId: "t_abcdef123456", edgeUrl: "https://oe-edge.example.workers.dev", landing, operator: OPERATOR });

  it("escapes every piece of agent copy", () => {
    expect(files["index.html"]).not.toContain("<script>alert");
    expect(files["index.html"]).toContain("&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;");
    expect(String(files["index.html"]).match(/<script/g)).toHaveLength(1); // only our own app.js
  });

  it("always shows the status line, an unticked consent box with the sender's identity, and the fake-door disclosure", () => {
    const html = files["index.html"]!;
    expect(html).toContain(STATUS_LINE);
    expect(html).toMatch(/<input type="checkbox" name="consent" value="yes">/);
    expect(html).not.toMatch(/name="consent"[^>]*checked/);
    expect(html).toContain("Sent by Test Operator, 123 Example St, Montreal QC H2X 1Y4, Canada, hello@example.com. I can unsubscribe at any time.");
    expect(html).toContain(FAKE_DOOR_DISCLOSURE);
    expect(files["assets/app.js"]).toContain('"Not available yet. Join the waitlist and get launch pricing."');
    expect(html).not.toMatch(/testimonial/i);
  });

  it("ships a privacy page, unsubscribe/delete page, strict CSP and no cookies", () => {
    expect(files["privacy.html"]).toContain("person in charge of the protection of personal information");
    expect(files["privacy.html"]).toContain("This site sets no cookies");
    expect(files["your-data.html"]).toContain("delete-by-email");
    expect(files._headers).toContain("connect-src https://oe-edge.example.workers.dev");
    expect(files._headers).toContain("frame-ancestors 'none'");
    expect(files["assets/app.js"]).not.toMatch(/document\.cookie|(local|session)Storage\s*[.[]|indexedDB/);
  });

  it("renders a preview that sends nothing", () => {
    const preview = renderSite({ testId: "preview", edgeUrl: null, landing, operator: OPERATOR, preview: true });
    expect(preview["index.html"]).toContain('data-edge=""');
    expect(preview["index.html"]).toContain("Preview — not published");
    expect(preview["index.html"]).toContain("connect-src &#39;none&#39;");
  });

  it("keeps the published file list small and static", () => {
    // A bundle from before art direction renders with the plain Swiss direction: one bundled font, no texture.
    expect(Object.keys(files).sort()).toEqual([
      "_headers",
      "assets/app.js",
      "assets/fonts/instrument-sans-latin-standard-normal.woff2",
      "assets/icon.svg",
      "assets/style.css",
      "index.html",
      "privacy.html",
      "robots.txt",
      "your-data.html",
    ]);
    expect(existsSync(sites)).toBe(true);
  });
});
