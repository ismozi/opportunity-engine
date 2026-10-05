/**
 * pnpm demo:m2 — scripted M2 acceptance demo. No tokens, no network, no Cloudflare account:
 * fake harnesses replay recorded Concept/Assets/Audit runs (the pages are the handwritten samples in fixtures/landing),
 * the code checks run in headless Chromium, the edge Worker runs locally on SQLite, and the page is "published" with
 * the local target.
 *
 * Seed opportunity → Run Concept → Assets (automatic: the agent's page passes its code checks, then the audit) →
 * publish gate (nothing goes live without approval) → approve → the checks run again → live page → a visitor in a
 * real browser clicks the fake door, joins the waitlist with consent, answers the survey → sync → the signup is in
 * the dashboard's database → delete-my-data removes it.
 */
import { mkdtempSync, readFileSync, readdirSync, statSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  approvalsFor,
  auditFor,
  conceptsFor,
  demoHarnesses,
  eq,
  getConcept,
  getOpportunity,
  listEvents,
  openDb,
  recordingsDir,
  schema,
  seedOpportunity,
  setSetting,
  signupsFor,
  testStats,
  testsFor,
  transitionsFor,
  type DB,
} from "@oe/core";
import { serveLocalEdge } from "@oe/edge/local";
import { FakeRunner, type AgentRunner } from "@oe/runner";
import { FAKE_DOOR_DISCLOSURE, Scheduler, approvePublish, consentHash, consentText, demoFetch, edgeClient, executePublish, launchBrowser, localDeployer, requestConcept, serveSite, syncEdge, type PageCheckReport, type SiteFiles } from "@oe/stages";

const tty = process.stdout.isTTY;
const c = (code: string, s: string) => (tty ? `\x1b[${code}m${s}\x1b[0m` : s);
const [bold, dim, green, red, yellow] = ["1", "2", "32", "31", "33"].map((k) => (s: string) => c(k, s)) as [(s: string) => string, (s: string) => string, (s: string) => string, (s: string) => string, (s: string) => string];
const checks: Array<{ name: string; ok: boolean; detail: string }> = [];
const check = (name: string, ok: boolean, detail: string) => checks.push({ name, ok, detail });
const step = (s: string) => console.log(`\n${bold(`▸ ${s}`)}`);

function tail(db: DB) {
  const seen = new Map<number, number>();
  return () => {
    for (const job of db.select().from(schema.jobs).all()) {
      for (const e of listEvents(db, job.id, seen.get(job.id) ?? 0)) {
        seen.set(job.id, e.id);
        if (e.type === "usage" || e.type === "meta" || e.type === "result") continue;
        const line = `  ${dim(`#${job.id} ${job.stage}`.padEnd(13))} ${e.text.split("\n")[0]!.slice(0, 140)}`;
        console.log(e.level === "error" ? red(line) : e.level === "warn" ? yellow(line) : line);
      }
    }
  };
}

const SECRET = "demo-m2-secret-0123456789abcdef";
const dir = mkdtempSync(path.join(os.tmpdir(), "oe-demo-m2-"));
process.env.OE_SITES_DIR = path.join(dir, "sites");
const db = openDb(path.join(dir, "demo.sqlite"));
setSetting(db, "harnessPriority", ["fake", "fake-b"]);
setSetting(db, "harnesses", demoHarnesses(0.02));
setSetting(db, "publish", { target: "local" });
setSetting(db, "operator", { name: "Demo Operator", email: "demo@example.com", mailingAddress: "1 Demo Street, Montreal QC H0H 0H0, Canada", brand: "" });
const seed = seedOpportunity(db).opportunity;
const served = await serveLocalEdge({ port: 0, secret: SECRET });
const edge = served.edge;
const client = edgeClient(served.url, SECRET);
const recordings = { concept: "demo-concept", assets: "demo-assets", audit: "demo-audit", test_connection: "demo-test-connection" };
const runners = new Map<string, AgentRunner>(
  (["fake", "fake-b"] as const).map((id) => [id, new FakeRunner({ id, recordingsDir: recordingsDir(), recordings, speed: 0.02, model: `fake-model-${id === "fake" ? "a" : "b"}`, billing: "api" })]),
);
const scheduler = new Scheduler({ db, runners, runsDir: path.join(dir, "runs"), workerId: "demo-m2", fetch: demoFetch, deployer: localDeployer(), edge: client, heartbeatMs: 200 });
await scheduler.detectAll();
const t = tail(db);

step(`Seeded opportunity #${seed.id}: ${seed.title} (${seed.state})`);
step("Run Concept → Assets follow automatically");
requestConcept(db, seed.id);
await scheduler.runUntilIdle({ timeoutMs: 120_000, onTick: t, pollMs: 50 });
t();
const concepts = conceptsFor(db, seed.id);
console.log(`  concepts: ${concepts.map((x) => `${x.name} — ${x.promise}`).join("\n            ")}`);
const plan = concepts[0]?.testPlan as { min_visitors?: number; success?: { signup_rate?: number } } | undefined;
check("Concept: 1–3 concepts with a pre-registered test plan", concepts.length >= 1 && concepts.length <= 3 && plan?.min_visitors === 100 && plan.success?.signup_rate === 0.1, `${concepts.length} concepts; plan: ${plan?.min_visitors} visitors, ≥${(plan?.success?.signup_rate ?? 0) * 100}% signups`);

const bundles = db.select().from(schema.assetBundles).all();
const approvals = approvalsFor(db, seed.id);
check(
  "Assets: an agent-written page + distribution kit per concept, passing its code checks, audited, waiting at the publish gate",
  bundles.length === concepts.length &&
    bundles.every((b) => b.site && (b.checks as PageCheckReport | null)?.errors.length === 0 && !!auditFor(db, b)) &&
    approvals.every((a) => a.gate === "publish" && a.status === "pending"),
  `${bundles.length} bundles (${bundles.map((b) => `${Object.keys(b.site ?? {}).length} files, ${(b.checks as PageCheckReport | null)?.items.filter((i) => i.status === "pass").length ?? 0} checks passed`).join("; ")}), ${approvals.length} pending approvals; opportunity is ${getOpportunity(db, seed.id)!.state}`,
);

step("The gate: try to publish without approval");
const approval = approvals.find((a) => a.summary.includes("TrailShelf")) ?? approvals[0]!;
const sneaky = db.insert(schema.jobs).values({ stage: "publish", status: "running", payload: { approvalId: approval.id }, idempotencyKey: "demo-no-approval", createdAt: "x", updatedAt: "x" }).returning().get();
const refused = await executePublish({ db, deployer: localDeployer(), edge: client }, sneaky.id);
console.log(`  ${refused.status === "failed" ? green("refused") : red("published!")}: ${"error" in refused ? refused.error : ""}`);
// The refused attempt marked the approval "failed"; put it back to pending for the real click below.
db.update(schema.approvals).set({ status: "pending", result: null }).where(eq(schema.approvals.id, approval.id)).run();
check("Nothing is published without your approval", refused.status === "failed" && testsFor(db, seed.id).length === 0, "publish task refused a pending approval");

step('You click "Approve & publish" (project name: trailshelf)');
approvePublish(db, approval.id, "trailshelf");
await scheduler.runUntilIdle({ timeoutMs: 120_000, onTick: t, pollMs: 50 });
t();
const [test] = testsFor(db, seed.id);
const published = test ? db.select().from(schema.assetBundles).where(eq(schema.assetBundles.id, test.bundleId)).get() : undefined;
const report = published?.checks as PageCheckReport | null | undefined;
check(
  "Published: test live, plan locked, TESTING by you (the gate's human actor)",
  test?.status === "live" && !!getConcept(db, test.conceptId)?.planLockedAt && getOpportunity(db, seed.id)!.state === "TESTING" && transitionsFor(db, seed.id).at(-1)!.actorType === "human",
  `${test?.url} · ${transitionsFor(db, seed.id).at(-1)!.actor}: ${transitionsFor(db, seed.id).at(-1)!.reason}`,
);
const passed = (id: string) => report?.items.some((i) => i.id === id && i.status === "pass") && !report.items.some((i) => i.id === id && i.status === "fail");
check(
  "Honest page: concept notice, unticked consent with sender identity, fake-door disclosure (code checks before publishing)",
  !!report && report.errors.length === 0 && ["notice", "consent", "fake-door", "consent-flow", "privacy", "requests", "csp"].every(passed),
  report ? `re-checked in headless Chromium at publish: ${report.items.filter((i) => i.status === "pass").length} checks passed` : "no check report",
);

step("A visitor arrives from a forum reply, clicks the fake door, joins with consent, answers the survey (in a real browser)");
const siteDir = path.join(process.env.OE_SITES_DIR!, test!.id);
const files: SiteFiles = {};
const walk = (abs: string, rel: string) => {
  for (const name of readdirSync(abs)) {
    const a = path.join(abs, name);
    const r = rel ? `${rel}/${name}` : name;
    if (statSync(a).isDirectory()) walk(a, r);
    else files[r] = name.endsWith(".woff2") ? readFileSync(a) : readFileSync(a, "utf8");
  }
};
walk(siteDir, "");
const site = await serveSite(files);
const browser = await launchBrowser();
const page = await (await browser.newContext({ userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/537.36 Chrome/141 Safari/537.36" })).newPage();
await page.goto(`${site.url}?utm_source=garmin-forums&utm_medium=reply&utm_campaign=trailshelf`);
await page.locator('[data-oe="fake-door"]').first().click();
const disclosed = (await page.locator('[data-oe="fake-door-note"]:visible').first().textContent()) === FAKE_DOOR_DISCLOSURE;
await page.fill('form[data-oe="signup"] input[name="email"]', "visitor@example.com");
await page.check('form[data-oe="signup"] input[name="consent"]');
await page.click('form[data-oe="signup"] button[type="submit"]');
await page.locator('form[data-oe="survey"]').waitFor({ state: "visible" });
await page.fill('textarea[name="q1"]', "About 40 folders");
await page.fill('textarea[name="q2"]', "Open it before BaseCamp stops working");
await page.click('form[data-oe="survey"] button[type="submit"]');
await page.locator('[data-oe="joined-text"]').filter({ hasText: /answers/ }).waitFor();
await browser.close();
await site.close();
const noConsent = await fetch(`${served.url}/signup`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ t: test!.id, email: "someone@example.com", consent: false, ch: consentHash(consentText("TrailShelf", { name: "Demo Operator", email: "demo@example.com", mailingAddress: "1 Demo Street, Montreal QC H0H 0H0, Canada", brand: "" })) }) });
console.log(`  fake door disclosed: ${disclosed ? "yes" : "no"}; joined in the browser; a signup without consent → HTTP ${noConsent.status}`);

step("Sync from the edge into the dashboard's database");
const synced = await syncEdge(db, client);
console.log(`  synced: ${Object.entries(synced).map(([k, v]) => `${v} ${k}`).join(", ")}`);
const signups = signupsFor(db, test!.id);
const stats = testStats(db, test!.id);
console.log(`  waitlist: ${signups.map((s) => `${s.email} (consented ${s.consentedAt}, via ${s.utmSource})`).join(", ")}`);
console.log(`  stats: ${stats.visitors} visitor, ${stats.signups} signup, ${stats.fakeDoorClicks} fake-door click, ${stats.surveyResponses} survey answer`);
check(
  "The test signup appears in the dashboard (with its consent time and source)",
  disclosed && noConsent.status === 400 && signups.length === 1 && signups[0]!.email === "visitor@example.com" && !!signups[0]!.consentedAt && signups[0]!.utmSource === "garmin-forums",
  `${signups.length} signup synced; signup without consent was refused`,
);

step("The visitor uses delete-my-data");
await fetch(`${served.url}/delete`, { method: "POST", headers: { "content-type": "text/plain" }, body: JSON.stringify({ t: test!.id, email: "visitor@example.com" }) });
await syncEdge(db, client);
check("Delete-my-data removes the person's email and answers locally too", signupsFor(db, test!.id).length === 0 && db.select().from(schema.surveyAnswers).all().length === 0, "after the next sync");

console.log(`\n${bold("M2 acceptance checks")}`);
for (const ch of checks) console.log(`  ${ch.ok ? green("PASS") : red("FAIL")}  ${ch.name}\n        ${dim(ch.detail)}`);
const failed = checks.filter((x) => !x.ok).length;
console.log(failed ? red(`\n${failed} check(s) failed`) : green(`\nAll ${checks.length} checks passed`));
console.log(dim("In the UI: pnpm dev:demo → open the seeded opportunity → Run Concept → Assets → Approve & publish → open the page → join."));
await served.close();
process.exit(failed ? 1 : 0);
