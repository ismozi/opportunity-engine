/**
 * pnpm demo:m2 — scripted M2 acceptance demo. No tokens, no network, no Cloudflare account:
 * fake harnesses replay recorded Concept/Assets runs, the edge Worker runs in-process on SQLite, and the page is
 * "published" with the local target.
 *
 * Seed opportunity → Run Concept → Assets (automatic) → publish gate (nothing goes live without approval) →
 * approve → live page → a visitor from a forum reply clicks the fake door, joins the waitlist with consent, answers
 * the survey → sync → the signup is in the dashboard's database → delete-my-data removes it.
 */
import { mkdtempSync, readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  approvalsFor,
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
import { createLocalEdge } from "@oe/edge/local";
import { FakeRunner, type AgentRunner } from "@oe/runner";
import { FAKE_DOOR_DISCLOSURE, STATUS_LINE, Scheduler, approvePublish, demoFetch, edgeClient, executePublish, localDeployer, requestConcept, syncEdge } from "@oe/stages";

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
const edge = createLocalEdge({ secret: SECRET });
const client = edgeClient("http://127.0.0.1:8788", SECRET, edge.fetch);
const recordings = { concept: "demo-concept", assets: "demo-assets", test_connection: "demo-test-connection" };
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
  "Assets: a landing page + distribution kit per concept, honest (no lint errors), each waiting at the publish gate",
  bundles.length === concepts.length && bundles.every((b) => b.lint.errors.length === 0) && approvals.every((a) => a.gate === "publish" && a.status === "pending"),
  `${bundles.length} bundles, ${approvals.length} pending approvals; opportunity is ${getOpportunity(db, seed.id)!.state}`,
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
const html = test ? readFileSync(path.join(process.env.OE_SITES_DIR!, test.id, "index.html"), "utf8") : "";
check(
  "Published: test live, plan locked, TESTING by you (the gate's human actor)",
  test?.status === "live" && !!getConcept(db, test.conceptId)?.planLockedAt && getOpportunity(db, seed.id)!.state === "TESTING" && transitionsFor(db, seed.id).at(-1)!.actorType === "human",
  `${test?.url} · ${transitionsFor(db, seed.id).at(-1)!.actor}: ${transitionsFor(db, seed.id).at(-1)!.reason}`,
);
check(
  "Honest page: status line, unticked consent with sender identity, fake-door disclosure",
  html.includes(STATUS_LINE) && /name="consent" value="yes">/.test(html) && !/name="consent"[^>]*checked/.test(html) && html.includes("Sent by Demo Operator") && html.includes(FAKE_DOOR_DISCLOSURE),
  "checked in the rendered index.html",
);

step("A visitor arrives from a forum reply, clicks the fake door, joins with consent, answers the survey");
const post = (p: string, body: unknown, ip = "203.0.113.20") =>
  edge.fetch(`http://127.0.0.1:8788${p}`, { method: "POST", headers: { "content-type": "text/plain", origin: "http://127.0.0.1:3000", "user-agent": "Mozilla/5.0 Safari", "cf-connecting-ip": ip }, body: JSON.stringify(body) });
await post("/e", { t: test!.id, v: "a", e: "pageview", p: "/", u: { utm_source: "garmin-forums", utm_medium: "reply", utm_campaign: "trailshelf" } });
await post("/e", { t: test!.id, v: "a", e: "fake_door_click", x: "39" });
const noConsent = await post("/signup", { t: test!.id, email: "visitor@example.com", consent: false });
const joined = (await (await post("/signup", { t: test!.id, v: "a", email: "visitor@example.com", consent: true, u: { utm_source: "garmin-forums" } })).json()) as { ok: boolean; survey_token: string; manage_token: string };
await post("/survey", { token: joined.survey_token, answers: ["BaseCamp under Rosetta", "Folder import", "$39"] });
console.log(`  signup without consent → HTTP ${noConsent.status}; with consent → ${joined.ok ? "ok" : "failed"}`);

step("Sync from the edge into the dashboard's database");
const synced = await syncEdge(db, client);
console.log(`  synced: ${Object.entries(synced).map(([k, v]) => `${v} ${k}`).join(", ")}`);
const signups = signupsFor(db, test!.id);
const stats = testStats(db, test!.id);
console.log(`  waitlist: ${signups.map((s) => `${s.email} (consented ${s.consentedAt}, via ${s.utmSource})`).join(", ")}`);
console.log(`  stats: ${stats.visitors} visitor, ${stats.signups} signup, ${stats.fakeDoorClicks} fake-door click, ${stats.surveyResponses} survey answer`);
check(
  "The test signup appears in the dashboard (with its consent time and source)",
  noConsent.status === 400 && signups.length === 1 && signups[0]!.email === "visitor@example.com" && !!signups[0]!.consentedAt && signups[0]!.utmSource === "garmin-forums",
  `${signups.length} signup synced; signup without consent was refused`,
);

step("The visitor uses delete-my-data");
await post("/delete", { token: joined.manage_token });
await syncEdge(db, client);
check("Delete-my-data removes the person's email and answers locally too", signupsFor(db, test!.id).length === 0 && db.select().from(schema.surveyAnswers).all().length === 0, "after the next sync");

console.log(`\n${bold("M2 acceptance checks")}`);
for (const ch of checks) console.log(`  ${ch.ok ? green("PASS") : red("FAIL")}  ${ch.name}\n        ${dim(ch.detail)}`);
const failed = checks.filter((x) => !x.ok).length;
console.log(failed ? red(`\n${failed} check(s) failed`) : green(`\nAll ${checks.length} checks passed`));
console.log(dim("In the UI: pnpm dev:demo → open the seeded opportunity → Run Concept → Assets → Approve & publish → open the page → join."));
edge.close();
process.exit(failed ? 1 : 0);
