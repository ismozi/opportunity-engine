import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import { nowIso, type DB, type Tx } from "./db/client";
import { edgeCursors, posts, signups, surveyAnswers, testEvents, tests, type Post, type Signup, type TestRow } from "./db/schema";

// ─────────────────────────── tests (live landing pages) ───────────────────────────

export const getTest = (db: Tx, id: string) => db.select().from(tests).where(eq(tests.id, id)).get();
export const testsFor = (db: Tx, opportunityId: number) =>
  db.select().from(tests).where(eq(tests.opportunityId, opportunityId)).orderBy(desc(tests.createdAt)).all();
export const liveTests = (db: Tx) => db.select().from(tests).where(eq(tests.status, "live")).all();
/** True while any waitlist email is stored locally: unsubscribe and delete requests for it must keep syncing. */
export const hasWaitlistData = (db: Tx) => !!db.select({ id: signups.id }).from(signups).limit(1).get();
export const testForApproval = (db: Tx, approvalId: number) => db.select().from(tests).where(eq(tests.approvalId, approvalId)).get();

export function newTestId(): string {
  return `t_${crypto.randomUUID().replace(/-/g, "").slice(0, 16)}`;
}

export function insertTest(tx: Tx, row: Omit<TestRow, "createdAt" | "lastSyncedAt" | "endedAt"> & { createdAt?: string }): TestRow {
  return tx
    .insert(tests)
    .values({ ...row, createdAt: row.createdAt ?? nowIso() })
    .returning()
    .get();
}

export function updateTest(tx: Tx, id: string, patch: Partial<TestRow>): void {
  tx.update(tests).set(patch).where(eq(tests.id, id)).run();
}

// ─────────────────────────── edge sync ───────────────────────────

export const SYNC_STREAMS = ["events", "signups", "survey", "unsubscribes", "deletions"] as const;
export type SyncStream = (typeof SYNC_STREAMS)[number];

export interface EdgeEvent {
  id: number;
  test_id: string;
  variant: string | null;
  type: string;
  path: string | null;
  referrer_host: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  utm_content: string | null;
  utm_term: string | null;
  value: string | null;
  visitor_hash: string | null;
  country: string | null;
  created_at: string;
}
export interface EdgeSignup {
  id: number;
  test_id: string;
  variant: string | null;
  email: string;
  consented_at: string;
  consent_text_hash: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  referrer_host: string | null;
  created_at: string;
}
export interface EdgeSurvey {
  id: number;
  signup_id: number;
  test_id: string;
  answers: string;
  created_at: string;
}
export interface EdgeUnsubscribe {
  id: number;
  signup_id: number;
  at: string;
}
export interface EdgeDeletion {
  id: number;
  signup_id: number;
  test_id: string;
  at: string;
}

export interface SyncPayload {
  events: EdgeEvent[];
  signups: EdgeSignup[];
  survey: EdgeSurvey[];
  unsubscribes: EdgeUnsubscribe[];
  deletions: EdgeDeletion[];
  more: boolean;
}

export function getCursors(db: Tx): Record<SyncStream, number> {
  const rows = db.select().from(edgeCursors).all();
  const out = Object.fromEntries(SYNC_STREAMS.map((s) => [s, 0])) as Record<SyncStream, number>;
  for (const r of rows) if ((SYNC_STREAMS as readonly string[]).includes(r.stream)) out[r.stream as SyncStream] = r.cursor;
  return out;
}

function setCursor(tx: Tx, stream: SyncStream, cursor: number): void {
  const at = nowIso();
  tx.insert(edgeCursors).values({ stream, cursor, updatedAt: at }).onConflictDoUpdate({ target: edgeCursors.stream, set: { cursor, updatedAt: at } }).run();
}

const maxId = (rows: Array<{ id: number }>, fallback: number) => rows.reduce((m, r) => Math.max(m, r.id), fallback);

function parseAnswers(raw: string): string[] {
  try {
    const v = JSON.parse(raw);
    return Array.isArray(v) ? v.map((x) => String(x ?? "")) : [];
  } catch {
    return [];
  }
}

/** Applies one sync batch from the edge, idempotently, in one transaction. Returns how many rows changed. */
export function applySync(db: DB, p: SyncPayload): Record<SyncStream, number> {
  return db.transaction((tx) => {
    const cursors = getCursors(tx);
    const counts = Object.fromEntries(SYNC_STREAMS.map((s) => [s, 0])) as Record<SyncStream, number>;
    for (const e of p.events) {
      const r = tx
        .insert(testEvents)
        .values({
          edgeId: e.id,
          testId: e.test_id,
          variant: e.variant,
          type: e.type,
          path: e.path,
          referrerHost: e.referrer_host,
          utmSource: e.utm_source,
          utmMedium: e.utm_medium,
          utmCampaign: e.utm_campaign,
          utmContent: e.utm_content,
          utmTerm: e.utm_term,
          value: e.value,
          visitorHash: e.visitor_hash,
          country: e.country,
          createdAt: e.created_at,
        })
        .onConflictDoNothing({ target: testEvents.edgeId })
        .run();
      counts.events += r.changes;
    }
    for (const s of p.signups) {
      const r = tx
        .insert(signups)
        .values({
          edgeId: s.id,
          testId: s.test_id,
          variant: s.variant,
          email: s.email,
          consentedAt: s.consented_at,
          consentTextHash: s.consent_text_hash,
          utmSource: s.utm_source,
          utmMedium: s.utm_medium,
          utmCampaign: s.utm_campaign,
          referrerHost: s.referrer_host,
          createdAt: s.created_at,
        })
        .onConflictDoNothing({ target: signups.edgeId })
        .run();
      counts.signups += r.changes;
    }
    for (const a of p.survey) {
      const r = tx
        .insert(surveyAnswers)
        .values({ edgeId: a.id, signupEdgeId: a.signup_id, testId: a.test_id, answers: parseAnswers(a.answers), createdAt: a.created_at })
        .onConflictDoNothing({ target: surveyAnswers.edgeId })
        .run();
      counts.survey += r.changes;
    }
    for (const u of p.unsubscribes) {
      counts.unsubscribes += tx.update(signups).set({ unsubscribedAt: u.at }).where(eq(signups.edgeId, u.signup_id)).run().changes;
    }
    for (const d of p.deletions) {
      // "Delete my data": remove the person's email and answers here too.
      counts.deletions += tx.delete(signups).where(eq(signups.edgeId, d.signup_id)).run().changes;
      tx.delete(surveyAnswers).where(eq(surveyAnswers.signupEdgeId, d.signup_id)).run();
    }
    setCursor(tx, "events", maxId(p.events, cursors.events));
    setCursor(tx, "signups", maxId(p.signups, cursors.signups));
    setCursor(tx, "survey", maxId(p.survey, cursors.survey));
    setCursor(tx, "unsubscribes", maxId(p.unsubscribes, cursors.unsubscribes));
    setCursor(tx, "deletions", maxId(p.deletions, cursors.deletions));
    const touched = new Set([...p.events, ...p.signups, ...p.survey].map((r) => r.test_id));
    const at = nowIso();
    if (touched.size) tx.update(tests).set({ lastSyncedAt: at }).where(inArray(tests.id, [...touched])).run();
    tx.update(tests).set({ lastSyncedAt: at }).where(eq(tests.status, "live")).run();
    return counts;
  });
}

// ─────────────────────────── stats ───────────────────────────

export interface TestStats {
  pageviews: number;
  /** Distinct (daily-rotating visitor hash, day) pairs — no cookies, so a visitor counts once per day. */
  visitors: number;
  ctaClicks: number;
  fakeDoorClicks: number;
  /** Visitors (same counting as `visitors`) who clicked the fake-door price button at least once. */
  fakeDoorVisitors: number;
  /** Visitors who read at least 75% of the page (counted once, even if they also reached 100%). */
  scroll75: number;
  signups: number;
  unsubscribed: number;
  surveyResponses: number;
  signupRate: number | null;
}

/** One visitor on one day (the edge's visitor hash rotates daily, so this is how visitors are counted). */
const VISITOR_DAY = sql`coalesce(${testEvents.visitorHash}, '') || substr(${testEvents.createdAt}, 1, 10)`;

export function testStats(db: Tx, testId: string): TestStats {
  const count = (type: string) =>
    db.select({ n: sql<number>`count(*)` }).from(testEvents).where(and(eq(testEvents.testId, testId), eq(testEvents.type, type))).get()?.n ?? 0;
  const visitors =
    db
      .select({ n: sql<number>`count(distinct coalesce(${testEvents.visitorHash}, '') || substr(${testEvents.createdAt}, 1, 10))` })
      .from(testEvents)
      .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "pageview")))
      .get()?.n ?? 0;
  const s = db.select().from(signups).where(eq(signups.testId, testId)).all();
  const survey = db.select({ n: sql<number>`count(*)` }).from(surveyAnswers).where(eq(surveyAnswers.testId, testId)).get()?.n ?? 0;
  const scroll75 =
    db
      .select({ n: sql<number>`count(distinct ${VISITOR_DAY})` })
      .from(testEvents)
      .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "scroll"), inArray(testEvents.value, ["75", "100"])))
      .get()?.n ?? 0;
  const fakeDoorVisitors =
    db
      .select({ n: sql<number>`count(distinct ${VISITOR_DAY})` })
      .from(testEvents)
      .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "fake_door_click")))
      .get()?.n ?? 0;
  return {
    pageviews: count("pageview"),
    visitors,
    ctaClicks: count("cta_click"),
    fakeDoorClicks: count("fake_door_click"),
    fakeDoorVisitors,
    scroll75,
    signups: s.length,
    unsubscribed: s.filter((x) => x.unsubscribedAt).length,
    surveyResponses: survey,
    signupRate: visitors > 0 ? s.length / visitors : null,
  };
}

export interface FunnelStep {
  key: "visitors" | "engaged" | "price" | "signups" | "survey";
  label: string;
  count: number;
}

/** Visitors → read 75% → clicked the price → joined the waitlist → answered the survey (each step counted once per visitor). */
export function testFunnel(db: Tx, testId: string): FunnelStep[] {
  const st = testStats(db, testId);
  return [
    { key: "visitors", label: "Visited", count: st.visitors },
    { key: "engaged", label: "Read 75% of the page", count: st.scroll75 },
    { key: "price", label: "Clicked the price", count: st.fakeDoorVisitors },
    { key: "signups", label: "Joined the waitlist", count: st.signups },
    { key: "survey", label: "Answered the survey", count: st.surveyResponses },
  ];
}

export interface DayCount {
  /** Local date, YYYY-MM-DD. */
  day: string;
  visitors: number;
  signups: number;
}

/** Visitors and signups per local day from `from` (a date or ISO time) to `to` (default today), gaps filled with 0. */
export function dailyTestCounts(db: Tx, testId: string, from: string, to: Date = new Date()): DayCount[] {
  const day = sql<string>`date(${testEvents.createdAt}, 'localtime')`;
  const visits = db
    .select({ day, n: sql<number>`count(distinct coalesce(${testEvents.visitorHash}, ''))` })
    .from(testEvents)
    .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "pageview")))
    .groupBy(day)
    .all();
  const signupDay = sql<string>`date(${signups.createdAt}, 'localtime')`;
  const joins = db.select({ day: signupDay, n: sql<number>`count(*)` }).from(signups).where(eq(signups.testId, testId)).groupBy(signupDay).all();
  const v = new Map(visits.map((r) => [r.day, r.n]));
  const j = new Map(joins.map((r) => [r.day, r.n]));
  const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  const start = new Date(/^\d{4}-\d{2}-\d{2}$/.test(from) ? `${from}T00:00:00` : from);
  const out: DayCount[] = [];
  for (const d = new Date(start.getFullYear(), start.getMonth(), start.getDate()); d <= to && out.length < 120; d.setDate(d.getDate() + 1)) {
    const key = localDay(d);
    out.push({ day: key, visitors: v.get(key) ?? 0, signups: j.get(key) ?? 0 });
  }
  return out;
}

export interface SourceRow {
  source: string;
  visitors: number;
  signups: number;
}

/** Visitors and signups by source (utm_source, else referrer host, else "direct"). */
export function sourceBreakdown(db: Tx, testId: string): SourceRow[] {
  const src = sql<string>`coalesce(nullif(${testEvents.utmSource}, ''), nullif(${testEvents.referrerHost}, ''), 'direct')`;
  const rows = db
    .select({ source: src, visitors: sql<number>`count(distinct coalesce(${testEvents.visitorHash}, '') || substr(${testEvents.createdAt}, 1, 10))` })
    .from(testEvents)
    .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "pageview")))
    .groupBy(src)
    .all();
  const out = new Map<string, SourceRow>(rows.map((r) => [r.source, { source: r.source, visitors: r.visitors, signups: 0 }]));
  for (const s of db.select().from(signups).where(eq(signups.testId, testId)).all()) {
    const key = s.utmSource || s.referrerHost || "direct";
    const row = out.get(key) ?? { source: key, visitors: 0, signups: 0 };
    row.signups++;
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => b.visitors - a.visitors || b.signups - a.signups);
}

export interface VariantRow {
  variant: string;
  visitors: number;
  signups: number;
}

export function variantBreakdown(db: Tx, testId: string): VariantRow[] {
  const v = sql<string>`coalesce(${testEvents.variant}, 'a')`;
  const rows = db
    .select({ variant: v, visitors: sql<number>`count(distinct coalesce(${testEvents.visitorHash}, '') || substr(${testEvents.createdAt}, 1, 10))` })
    .from(testEvents)
    .where(and(eq(testEvents.testId, testId), eq(testEvents.type, "pageview")))
    .groupBy(v)
    .all();
  const out = new Map<string, VariantRow>(rows.map((r) => [r.variant, { ...r, signups: 0 }]));
  for (const s of db.select().from(signups).where(eq(signups.testId, testId)).all()) {
    const key = s.variant ?? "a";
    const row = out.get(key) ?? { variant: key, visitors: 0, signups: 0 };
    row.signups++;
    out.set(key, row);
  }
  return [...out.values()].sort((a, b) => a.variant.localeCompare(b.variant));
}

export const signupsFor = (db: Tx, testId: string): Signup[] =>
  db.select().from(signups).where(eq(signups.testId, testId)).orderBy(desc(signups.createdAt)).all();

export const surveyFor = (db: Tx, testId: string) =>
  db.select().from(surveyAnswers).where(eq(surveyAnswers.testId, testId)).orderBy(desc(surveyAnswers.createdAt)).all();

// ─────────────────────────── manual posting log ───────────────────────────

export function addPost(db: Tx, input: { conceptId: number; testId?: string | null; threadUrl: string; platform?: string | null; postedAt?: string; note?: string | null }): Post {
  return db
    .insert(posts)
    .values({
      conceptId: input.conceptId,
      testId: input.testId ?? null,
      threadUrl: input.threadUrl,
      platform: input.platform ?? null,
      postedAt: input.postedAt ?? nowIso(),
      note: input.note ?? null,
      createdAt: nowIso(),
    })
    .returning()
    .get();
}

export function setPostReplies(db: Tx, id: number, replies: string): void {
  db.update(posts).set({ replies }).where(eq(posts.id, id)).run();
}

export const postsFor = (db: Tx, conceptId: number): Post[] =>
  db.select().from(posts).where(eq(posts.conceptId, conceptId)).orderBy(asc(posts.postedAt)).all();
