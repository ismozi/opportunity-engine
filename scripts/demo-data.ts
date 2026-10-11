/**
 * pnpm demo:data — fills data/demo.sqlite with a realistic pipeline, so `pnpm dev:demo` opens on a dashboard with
 * something in every state. No tokens, no network. Replaces the existing demo database (stop `pnpm dev:demo` first).
 *
 * Scout on the fake harnesses (the first one hits a quota error and cools down; the job finishes on the second) →
 * Verify (one verified, one below the score bar, others killed; one run crashes and is retried) → a pitch page for every
 * idea Verify judged (three wait for your first look) → the seeded opportunity's pitch, and Go deeper from it (Concept +
 * Assets) →
 * one landing page published locally with six days of visitors, signups and survey answers → the other landing page
 * left waiting for your approval.
 */
import { existsSync, rmSync } from "node:fs";
import net from "node:net";
import path from "node:path";
import {
  addPost,
  approvalsFor,
  demoHarnesses,
  eq,
  listOpportunities,
  openDb,
  recordingsDir,
  resolveFromRoot,
  schema,
  seedOpportunity,
  currentOpportunityVideo,
  setPostReplies,
  setSetting,
  testsFor,
  type DB,
} from "@oe/core";
import { createLocalEdge } from "@oe/edge/local";
import { FakeRunner, type AgentRunner, type FakeFault } from "@oe/runner";
import { Scheduler, approvePublish, demoFetch, edgeClient, reelReviewQueue, validateIdea, localDeployer, requestFilm, requestScout } from "@oe/stages";

const SPEED = 0.02; // replay 50× faster than the recorded pacing; the stored settings keep normal speed for dev:demo
const EDGE_SECRET = "demo-edge-secret-0123456789"; // same as `pnpm dev:demo`
const DAY = 86_400_000;

function portInUse(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ host: "127.0.0.1", port });
    socket.once("connect", () => (socket.destroy(), resolve(true)));
    socket.once("error", () => resolve(false));
  });
}

/** Deterministic pseudo-random numbers, so every run produces the same demo. */
function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

async function main(): Promise<void> {
  if (await portInUse(8788)) {
    console.error("pnpm dev:demo seems to be running (port 8788 is busy). Stop it first, then rerun pnpm demo:data.");
    process.exit(1);
  }
  const dbFile = resolveFromRoot("data/demo.sqlite");
  const edgeFile = resolveFromRoot("data/demo-edge.sqlite");
  for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`, edgeFile]) if (existsSync(f)) rmSync(f);

  const db = openDb(dbFile);
  setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  setSetting(db, "harnesses", demoHarnesses(1));
  setSetting(db, "publish", { target: "local" });
  setSetting(db, "operator", { name: "Demo Operator", email: "demo@example.com", mailingAddress: "1 Demo Street, Montreal QC H0H 0H0, Canada", brand: "" });
  const seed = seedOpportunity(db).opportunity;

  const recordings = { scout: "demo-scout", verify: "demo-verify", pitch: "demo-pitch", concept: "demo-concept", assets: "demo-assets", design: "demo-design", audit: "demo-audit", test_connection: "demo-test-connection" };
  const faults: Record<string, FakeFault[]> = {
    fake: [{ stage: "scout", afterEvents: 6, kind: "quota", raw: "You've hit your usage limit. Your limit resets in 45 minutes.", retryAt: "+45m" }],
    "fake-b": [{ stage: "verify", afterEvents: 3, kind: "crash", raw: "agent process exited with code 134 (SIGABRT)", times: 1 }],
  };
  const runners = new Map<string, AgentRunner>(
    (["fake", "fake-b"] as const).map((id) => [
      id,
      new FakeRunner({ id, recordingsDir: recordingsDir(), recordings, speed: SPEED, faults: faults[id], model: `fake-model-${id === "fake" ? "a" : "b"}`, billing: "api" }),
    ]),
  );
  const edge = createLocalEdge({ secret: EDGE_SECRET, file: edgeFile });
  const client = edgeClient("http://127.0.0.1:8788", EDGE_SECRET, edge.fetch);
  const scheduler = new Scheduler({
    db,
    runners,
    runsDir: path.join(resolveFromRoot("data"), "demo-runs"),
    workerId: "demo-data",
    fetch: demoFetch,
    deployer: localDeployer(),
    edge: client,
    heartbeatMs: 200,
  });
  await scheduler.detectAll();
  const step = (s: string) => console.log(`▸ ${s}`);

  step("Scout (the first fake harness hits a quota error; the job continues on the second)");
  requestScout(db, "manual");
  await scheduler.runUntilIdle({ timeoutMs: 180_000, pollMs: 50 });

  step("A film for the seeded opportunity; validate its reel (Pitch + Concept + Assets follow)");
  requestFilm(db, seed.id);
  await scheduler.runUntilIdle({ timeoutMs: 180_000, pollMs: 50 });
  validateIdea(db, currentOpportunityVideo(db, seed.id)!.id, "The film makes the product worth testing");
  await scheduler.runUntilIdle({ timeoutMs: 180_000, pollMs: 50 });

  step("Publish one landing page locally (the other stays waiting for your approval)");
  const approval = approvalsFor(db, seed.id).find((a) => a.status === "pending" && a.summary.includes("TrailShelf"));
  if (!approval) throw new Error("no pending TrailShelf approval");
  approvePublish(db, approval.id, "trailshelf");
  await scheduler.runUntilIdle({ timeoutMs: 120_000, pollMs: 50 });
  const [test] = testsFor(db, seed.id);
  if (!test || test.status !== "live") throw new Error("publishing failed");

  step("Six days of visitors, signups and survey answers");
  addTraffic(db, test.id, Date.now());
  backdate(db, seed.id, test.id);

  const kit = db.select().from(schema.assetBundles).where(eq(schema.assetBundles.conceptId, test.conceptId)).get()?.kit as
    | { threads?: Array<{ url: string; platform: string }> }
    | undefined;
  const threads = kit?.threads ?? [];
  if (threads[0]) {
    const post = addPost(db, { conceptId: test.conceptId, testId: test.id, threadUrl: threads[0].url, platform: threads[0].platform, postedAt: new Date(Date.now() - 5.6 * DAY).toISOString() });
    setPostReplies(db, post.id, "Two people replied asking whether it keeps waypoint symbols and colours. One said they'd pay if it also sends routes to a Montana 700.");
  }
  if (threads[1]) addPost(db, { conceptId: test.conceptId, testId: test.id, threadUrl: threads[1].url, platform: threads[1].platform, postedAt: new Date(Date.now() - 3.2 * DAY).toISOString() });

  edge.close();
  const opps = listOpportunities(db);
  const by = (s: string) => opps.filter((o) => o.state === s).length;
  console.log(
    `\nDone: ${opps.length} opportunities (${by("VERIFIED")} verified, ${opps.filter((o) => o.state === "DISCOVERED" && o.verification).length} waiting for your call, ${by("ASSETS_READY") + by("TESTING")} in test, ${by("KILLED")} killed), ${reelReviewQueue(db).length} reels waiting for validation, one live test, one approval waiting.`,
  );
  console.log("Now run: pnpm dev:demo   (then open http://127.0.0.1:3000)");
  process.exit(0);
}

/** Synthetic landing-page traffic, written straight to the dashboard's tables (negative edge ids never collide with real syncs). */
function addTraffic(db: DB, testId: string, now: number): void {
  const rand = rng(42);
  const pick = <T,>(items: Array<[T, number]>): T => {
    let r = rand() * items.reduce((s, [, w]) => s + w, 0);
    for (const [v, w] of items) if ((r -= w) <= 0) return v;
    return items[0]![0];
  };
  const sources: Array<[{ utm: string | null; ref: string | null }, number]> = [
    [{ utm: "garmin-forums", ref: "forums.garmin.com" }, 52],
    [{ utm: "ukgser", ref: "www.ukgser.com" }, 21],
    [{ utm: null, ref: "www.google.com" }, 15],
    [{ utm: null, ref: null }, 12],
  ];
  const answers = [
    ["BaseCamp under Rosetta, and I'm nervous about it", "Keeping my folder structure (years of trips)", "$39 once is fine"],
    ["QMapShack, but the import loses my lists", "Sending routes to my Montana 700", "$25–40"],
    ["Still BaseCamp on an old Intel Mac", "Not having to keep that Mac alive", "Would pay $49 if it really keeps everything"],
    ["gpx.studio for planning, BaseCamp for storage", "One place for the whole library", "$30"],
    ["Garmin Explore (hate it)", "Offline, no account", "$39"],
    ["BaseCamp", "Waypoint symbols and colours preserved", "$20"],
    ["MyRoute-app, considering going back", "Folder import", "Depends — under $40"],
    ["BaseCamp in a Windows VM", "Native app, no VM", "$59 would still be worth it"],
  ];
  let eventId = -1;
  let signupId = -1;
  let surveyId = -1;
  let signupsLeft = 14;
  const visitors = 118;
  for (let v = 0; v < visitors; v++) {
    // More traffic right after the forum posts (days 5 and 3 before now), tapering off.
    const dayAgo = pick<number>([[5, 30], [4, 22], [3, 26], [2, 16], [1, 14], [0, 10]]);
    const t0 = now - dayAgo * DAY - Math.floor(rand() * 20) * 3_600_000 - Math.floor(rand() * 3_600_000);
    const at = (dt: number) => new Date(Math.min(now - 60_000, t0 + dt)).toISOString();
    const src = pick(sources);
    const variant = rand() < 0.5 ? "a" : "b";
    const hash = Math.floor(rand() * 2 ** 48).toString(16).padStart(12, "0");
    const event = (type: string, value: string | null, dt: number) =>
      db
        .insert(schema.testEvents)
        .values({ edgeId: eventId--, testId, variant, type, path: "/", referrerHost: src.ref, utmSource: src.utm, utmMedium: src.utm ? "reply" : null, utmCampaign: src.utm ? "trailshelf" : null, value, visitorHash: hash, country: pick([["CA", 4], ["US", 5], ["GB", 3], ["DE", 1]]), createdAt: at(dt) })
        .run();
    event("pageview", null, 0);
    const depth = rand();
    if (depth > 0.25) event("scroll", "25", 4_000);
    if (depth > 0.45) event("scroll", "50", 9_000);
    if (depth > 0.62) event("scroll", "75", 15_000);
    if (depth > 0.78) event("scroll", "100", 24_000);
    if (depth > 0.55 && rand() < 0.45) event("cta_click", "hero", 11_000);
    const clickedPrice = depth > 0.6 && rand() < 0.4;
    if (clickedPrice) event("fake_door_click", "39", 26_000);
    // Variant B converts a little better, forum readers much better than search.
    const p = (src.utm ? 0.16 : 0.05) * (variant === "b" ? 1.25 : 0.85) * (clickedPrice ? 1.6 : 1);
    if (signupsLeft > 0 && depth > 0.5 && rand() < p * 1.9) {
      signupsLeft--;
      const created = at(40_000);
      const sid = signupId--;
      db.insert(schema.signups)
        .values({
          edgeId: sid,
          testId,
          variant,
          email: `reader${-sid}@example.com`,
          consentedAt: created,
          consentTextHash: "demo",
          unsubscribedAt: -sid === 6 ? new Date(now - DAY).toISOString() : null,
          utmSource: src.utm,
          utmMedium: src.utm ? "reply" : null,
          utmCampaign: src.utm ? "trailshelf" : null,
          referrerHost: src.ref,
          createdAt: created,
        })
        .run();
      const a = answers[(-sid - 1) % answers.length]!;
      if (-sid <= 9) db.insert(schema.surveyAnswers).values({ edgeId: surveyId--, signupEdgeId: sid, testId, answers: a, createdAt: at(95_000) }).run();
    }
  }
}

/** Makes "days in stage" and the test timeline look like a week of real use. */
function backdate(db: DB, seedId: number, testId: string): void {
  const rand = rng(7);
  const now = Date.now();
  for (const o of listOpportunities(db)) {
    if (o.id === seedId) continue;
    const created = new Date(now - (6 + rand() * 2) * DAY).toISOString();
    const changed = new Date(now - (1 + rand() * 4.5) * DAY).toISOString();
    db.update(schema.opportunities).set({ createdAt: created, stateChangedAt: changed }).where(eq(schema.opportunities.id, o.id)).run();
  }
  const started = new Date(now - 5.8 * DAY).toISOString();
  db.update(schema.tests).set({ startedAt: started, lastSyncedAt: new Date(now - 40_000).toISOString() }).where(eq(schema.tests.id, testId)).run();
  db.update(schema.opportunities).set({ stateChangedAt: started }).where(eq(schema.opportunities.id, seedId)).run();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
