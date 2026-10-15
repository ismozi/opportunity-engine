import { index, integer, real, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

/**
 * Timestamps are ISO-8601 UTC strings (`new Date().toISOString()`); publication dates are `YYYY-MM-DD`.
 * JSON columns hold zod-validated values (see src/schemas).
 */

export const opportunities = sqliteTable(
  "opportunities",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    slug: text("slug").notNull(),
    title: text("title").notNull(),
    oneLiner: text("one_liner").notNull(),
    mechanismFamily: text("mechanism_family").notNull(),
    state: text("state").notNull(),
    stateChangedAt: text("state_changed_at").notNull(),
    /** State before PARKED, to unpark. */
    parkedFrom: text("parked_from"),
    killReason: text("kill_reason"),
    /** Job that discovered it (scout) and who ran it — Verify prefers a different harness. */
    scoutJobId: integer("scout_job_id"),
    scoutHarness: text("scout_harness"),
    scoutModel: text("scout_model"),
    /** Full Scout candidate (Appendix B). */
    candidate: text("candidate_json", { mode: "json" }).$type<Record<string, unknown>>(),
    /** Full Verify output. */
    verification: text("verify_json", { mode: "json" }).$type<Record<string, unknown>>(),
    scoutScores: text("scout_scores_json", { mode: "json" }).$type<Record<string, number>>(),
    verifiedScores: text("verified_scores_json", { mode: "json" }).$type<Record<string, number>>(),
    overallScore: real("overall_score"),
    honestVerdict: text("honest_verdict"),
    /** false = Verify ran on the same harness+model as Scout (no cross-model check). */
    crossCheck: integer("cross_check", { mode: "boolean" }),
    duplicateOf: integer("duplicate_of"),
    seeded: integer("seeded", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("opportunities_slug").on(t.slug), index("opportunities_state").on(t.state)],
);

export const sources = sqliteTable(
  "sources",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    /** scout | verify | seed */
    origin: text("origin").notNull(),
    url: text("url").notNull(),
    title: text("title").notNull().default(""),
    kind: text("kind").notNull(), // trigger | demand
    claim: text("claim").notNull().default(""),
    quote: text("quote"),
    claimedPublishedAt: text("claimed_published_at"),
    /** day | month | year — seed data has approximate dates. */
    datePrecision: text("date_precision").notNull().default("day"),
    // Worker-side HTTP check (independent of any agent)
    httpStatus: integer("http_status"),
    httpError: text("http_error"),
    httpFinalUrl: text("http_final_url"),
    pagePublishedAt: text("page_published_at"),
    httpCheckedAt: text("http_checked_at"),
    // Verify agent's findings
    agentExists: integer("agent_exists", { mode: "boolean" }),
    agentSupportsClaim: integer("agent_supports_claim", { mode: "boolean" }),
    agentPublishedAt: text("agent_published_at"),
    agentNote: text("agent_note"),
    agentQuote: text("agent_quote"),
    /** Counts toward the evidence rule. */
    verified: integer("verified", { mode: "boolean" }),
    verifiedReason: text("verified_reason"),
    verifiedAt: text("verified_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("sources_opportunity").on(t.opportunityId)],
);

export const transitions = sqliteTable(
  "transitions",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    fromState: text("from_state"),
    toState: text("to_state").notNull(),
    /** human | agent | system */
    actorType: text("actor_type").notNull(),
    /** "me", "claude-code/claude-sonnet-5", "system:evidence-rule", ... */
    actor: text("actor").notNull(),
    reason: text("reason").notNull(),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("transitions_opportunity").on(t.opportunityId)],
);

export const jobs = sqliteTable(
  "jobs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    stage: text("stage").notNull(),
    /** queued | running | blocked_no_harness | paused | done | failed | cancelled */
    status: text("status").notNull(),
    opportunityId: integer("opportunity_id"),
    payload: text("payload_json", { mode: "json" }).$type<Record<string, unknown>>(),
    idempotencyKey: text("idempotency_key").notNull(),
    priority: integer("priority").notNull().default(0),
    attempts: integer("attempts").notNull().default(0),
    failures: integer("failures").notNull().default(0),
    maxFailures: integer("max_failures").notNull().default(3),
    /** Forces a specific harness (test connection). */
    pinnedHarness: text("pinned_harness"),
    currentHarness: text("current_harness"),
    /** For blocked jobs: earliest time a harness may be available again. */
    availableAt: text("available_at"),
    blockedReason: text("blocked_reason"),
    heartbeatAt: text("heartbeat_at"),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    result: text("result_json", { mode: "json" }).$type<Record<string, unknown>>(),
    notifiedBlocked: integer("notified_blocked", { mode: "boolean" }).notNull().default(false),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
    startedAt: text("started_at"),
    finishedAt: text("finished_at"),
  },
  (t) => [uniqueIndex("jobs_idempotency").on(t.idempotencyKey), index("jobs_status").on(t.status)],
);

export const runs = sqliteTable(
  "runs",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id").notNull(),
    stage: text("stage").notNull(),
    attempt: integer("attempt").notNull(),
    isRepair: integer("is_repair", { mode: "boolean" }).notNull().default(false),
    harnessId: text("harness_id").notNull(),
    adapter: text("adapter").notNull(),
    harnessVersion: text("harness_version"),
    model: text("model"),
    /** Reasoning level requested for this run (adapter vocabulary), null = CLI default. */
    effort: text("effort"),
    promptVersion: text("prompt_version").notNull(),
    workdir: text("workdir").notNull(),
    outputPath: text("output_path").notNull(),
    /** running | ok | error | aborted | invalid_output | interrupted */
    status: text("status").notNull(),
    errorKind: text("error_kind"),
    errorCode: text("error_code"),
    errorRaw: text("error_raw"),
    retryAt: text("retry_at"),
    policy: text("policy_json", { mode: "json" }).$type<Record<string, unknown>>(),
    policyGaps: text("policy_gaps_json", { mode: "json" }).$type<string[]>(),
    enforced: integer("enforced", { mode: "boolean" }),
    crossCheck: integer("cross_check", { mode: "boolean" }),
    /** subscription | api | unknown — decides whether usd counts toward spend caps. */
    billing: text("billing").notNull().default("unknown"),
    inputTokens: integer("input_tokens"),
    outputTokens: integer("output_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    usd: real("usd"),
    turns: integer("turns"),
    durationMs: integer("duration_ms"),
    pid: integer("pid"),
    outputValid: integer("output_valid", { mode: "boolean" }),
    startedAt: text("started_at").notNull(),
    endedAt: text("ended_at"),
  },
  (t) => [index("runs_job").on(t.jobId), index("runs_harness_started").on(t.harnessId, t.startedAt)],
);

export const events = sqliteTable(
  "events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    jobId: integer("job_id").notNull(),
    runId: integer("run_id"),
    ts: text("ts").notNull(),
    /** message | tool | usage | error | result | meta | system */
    type: text("type").notNull(),
    /** info | warn | error */
    level: text("level").notNull().default("info"),
    text: text("text").notNull(),
    data: text("data_json", { mode: "json" }).$type<Record<string, unknown>>(),
  },
  (t) => [index("events_job").on(t.jobId, t.id)],
);

export const harnessState = sqliteTable("harness_state", {
  harnessId: text("harness_id").primaryKey(),
  installed: integer("installed", { mode: "boolean" }),
  authenticated: integer("authenticated", { mode: "boolean" }),
  version: text("version"),
  billing: text("billing"),
  detail: text("detail"),
  detectedAt: text("detected_at"),
  cooldownUntil: text("cooldown_until"),
  cooldownKind: text("cooldown_kind"),
  cooldownReason: text("cooldown_reason"),
  rateLimit: text("rate_limit_json", { mode: "json" }).$type<Record<string, unknown>>(),
  updatedAt: text("updated_at").notNull(),
});

export const settings = sqliteTable("settings", {
  key: text("key").primaryKey(),
  value: text("value_json", { mode: "json" }).$type<unknown>().notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const promptVersions = sqliteTable("prompt_versions", {
  version: text("version").primaryKey(),
  name: text("name").notNull(),
  sha: text("sha").notNull(),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

export const notifications = sqliteTable(
  "notifications",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body").notNull().default(""),
    link: text("link"),
    dedupeKey: text("dedupe_key"),
    createdAt: text("created_at").notNull(),
    readAt: text("read_at"),
  },
  (t) => [index("notifications_dedupe").on(t.dedupeKey)],
);

export type Opportunity = typeof opportunities.$inferSelect;
export type Source = typeof sources.$inferSelect;
export type Transition = typeof transitions.$inferSelect;
export type Job = typeof jobs.$inferSelect;
export type Run = typeof runs.$inferSelect;
export type EventRow = typeof events.$inferSelect;
export type HarnessStateRow = typeof harnessState.$inferSelect;
export type Notification = typeof notifications.$inferSelect;

// ───────────────────────── M2: concepts, assets, approvals, tests ─────────────────────────

export const concepts = sqliteTable(
  "concepts",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    /** Position in the Concept output (1..3). */
    idx: integer("idx").notNull(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    promise: text("promise").notNull(),
    targetCustomer: text("target_customer").notNull(),
    /** Full concept (zod ConceptSchema). */
    data: text("data_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** Pre-registered test plan. Locked when the test starts; later edits are amendments with a reason. */
    testPlan: text("test_plan_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    planLockedAt: text("plan_locked_at"),
    planAmendments: text("plan_amendments_json", { mode: "json" }).$type<Array<Record<string, unknown>>>(),
    /** active | dropped */
    status: text("status").notNull().default("active"),
    /** The pitch this concept grew from (you liked its page and asked to go deeper); its Assets run starts from it. */
    pitchId: integer("pitch_id"),
    createdAt: text("created_at").notNull(),
    updatedAt: text("updated_at").notNull(),
  },
  (t) => [uniqueIndex("concepts_slug").on(t.slug), index("concepts_opportunity").on(t.opportunityId)],
);

/**
 * A pitch: the landing page an idea would have, written after human reel validation. Never published (it's a preview for your first look); going deeper turns it into
 * concept 1, whose test page starts from it.
 */
export const pitches = sqliteTable(
  "pitches",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    version: integer("version").notNull(),
    /** Landing copy + design (zod LandingCopySchema), rendered by the same honest template as test pages. */
    landing: text("landing_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** The research in five seconds (zod PitchDigestSchema): never on the page. */
    digest: text("digest_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** The agent-written page (path → text, zod PageFilesSchema); null for pitches rendered by the old template. */
    site: text("site_json", { mode: "json" }).$type<Record<string, string>>(),
    /** The latest code-check report on the page (PageCheckReport in @oe/stages); null before checks or for templates. */
    checks: text("checks_json", { mode: "json" }).$type<Record<string, unknown>>(),
    lint: text("lint_json", { mode: "json" }).$type<{ errors: string[]; warnings: string[] }>().notNull(),
    /** current | superseded */
    status: text("status").notNull(),
    /** Your first look: null (not decided) | interested | passed */
    decision: text("decision"),
    decisionNote: text("decision_note"),
    decidedAt: text("decided_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("pitches_opportunity").on(t.opportunityId)],
);

/**
 * A video: a short vertical motion film for a pitch, written by an agent as a composition (HTML/CSS/JS on oe/video.js)
 * and rendered to an MP4 without tokens (headless Chromium frames, a Web Audio score, ffmpeg). Like the pitch, a
 * preview for you; the file lives in the videos dir (OE_VIDEOS_DIR), the composition in the row.
 */
export const videos = sqliteTable(
  "videos",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
    /** Legacy page link; reel-first films are made before any pitch exists. */
    pitchId: integer("pitch_id"),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    /** The agent's output.json (zod VideoOutputSchema): title, storyboard, caption, brief. */
    meta: text("meta_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** The composition (path → text). */
    files: text("files_json", { mode: "json" }).$type<Record<string, string>>().notNull(),
    /** The render report (VideoReport in @oe/stages). */
    report: text("report_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** File names inside the videos dir. */
    file: text("file").notNull(),
    poster: text("poster"),
    durationSec: real("duration_sec").notNull(),
    /** current | superseded */
    status: text("status").notNull(),
    /** When you liked this version: at most one per brief (likeVideo), and it is the one shown first. */
    likedAt: text("liked_at"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("videos_pitch").on(t.pitchId), index("videos_opportunity").on(t.opportunityId)],
);

export const assetBundles = sqliteTable(
  "asset_bundles",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    conceptId: integer("concept_id").notNull().references(() => concepts.id, { onDelete: "cascade" }),
    opportunityId: integer("opportunity_id").notNull(),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    version: integer("version").notNull(),
    /** sha256 of the canonical landing + kit JSON: an approval is bound to exactly this content. */
    hash: text("hash").notNull(),
    landing: text("landing_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    kit: text("kit_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    /** The agent-written page (path → text, zod PageFilesSchema), part of the hash; null for template bundles. */
    site: text("site_json", { mode: "json" }).$type<Record<string, string>>(),
    /** The latest code-check report on the page (PageCheckReport in @oe/stages); not part of the hash. */
    checks: text("checks_json", { mode: "json" }).$type<Record<string, unknown>>(),
    /** Honesty / trademark lint findings: { errors: string[], warnings: string[] } */
    lint: text("lint_json", { mode: "json" }).$type<{ errors: string[]; warnings: string[] }>().notNull(),
    /** ready | approved | published | superseded | rejected */
    status: text("status").notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("asset_bundles_concept").on(t.conceptId)],
);

/** The agent audit of a test page's bundle (zod AuditOutputSchema + quoteFound per issue). One per audit run. */
export const audits = sqliteTable(
  "audits",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    bundleId: integer("bundle_id").notNull().references(() => assetBundles.id, { onDelete: "cascade" }),
    /** The bundle content the audit read: an audit of other content never counts for an approval. */
    bundleHash: text("bundle_hash").notNull(),
    opportunityId: integer("opportunity_id").notNull(),
    jobId: integer("job_id"),
    runId: integer("run_id"),
    harnessId: text("harness_id"),
    model: text("model"),
    result: text("result_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [index("audits_bundle").on(t.bundleId)],
);

export const approvals = sqliteTable(
  "approvals",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    /** publish | spend | build | deploy | email (SPEC guardrail 1) */
    gate: text("gate").notNull(),
    /** pending | approved | rejected | executed | failed | withdrawn */
    status: text("status").notNull(),
    opportunityId: integer("opportunity_id"),
    conceptId: integer("concept_id"),
    bundleId: integer("bundle_id"),
    bundleHash: text("bundle_hash"),
    summary: text("summary").notNull(),
    details: text("details_json", { mode: "json" }).$type<Record<string, unknown>>(),
    requestedAt: text("requested_at").notNull(),
    decidedAt: text("decided_at"),
    decidedBy: text("decided_by"),
    note: text("note"),
    jobId: integer("job_id"),
    result: text("result_json", { mode: "json" }).$type<Record<string, unknown>>(),
  },
  (t) => [index("approvals_status").on(t.status)],
);

export const tests = sqliteTable("tests", {
  /** Also the id used at the edge (e.g. t_3fa9c2…). */
  id: text("id").primaryKey(),
  opportunityId: integer("opportunity_id").notNull(),
  conceptId: integer("concept_id").notNull(),
  bundleId: integer("bundle_id").notNull(),
  approvalId: integer("approval_id").notNull(),
  projectName: text("project_name").notNull(),
  url: text("url"),
  /** cloudflare | local */
  target: text("target").notNull(),
  /** deploying | live | ended | failed */
  status: text("status").notNull(),
  /** The test plan as locked when the test started. */
  plan: text("plan_json", { mode: "json" }).$type<Record<string, unknown>>().notNull(),
  startedAt: text("started_at"),
  endedAt: text("ended_at"),
  lastSyncedAt: text("last_synced_at"),
  createdAt: text("created_at").notNull(),
});

/** Visitor events synced from the edge (no IPs, no cookies; visitor_hash rotates daily). */
export const testEvents = sqliteTable(
  "test_events",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    edgeId: integer("edge_id").notNull(),
    testId: text("test_id").notNull(),
    variant: text("variant"),
    type: text("type").notNull(),
    path: text("path"),
    referrerHost: text("referrer_host"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    utmContent: text("utm_content"),
    utmTerm: text("utm_term"),
    value: text("value"),
    visitorHash: text("visitor_hash"),
    country: text("country"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("test_events_edge").on(t.edgeId), index("test_events_test").on(t.testId, t.type)],
);

/** Waitlist signups (personal information: stays on this machine and the edge; never sent to an agent). */
export const signups = sqliteTable(
  "signups",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    edgeId: integer("edge_id").notNull(),
    testId: text("test_id").notNull(),
    variant: text("variant"),
    email: text("email").notNull(),
    consentedAt: text("consented_at").notNull(),
    consentTextHash: text("consent_text_hash"),
    unsubscribedAt: text("unsubscribed_at"),
    utmSource: text("utm_source"),
    utmMedium: text("utm_medium"),
    utmCampaign: text("utm_campaign"),
    referrerHost: text("referrer_host"),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("signups_edge").on(t.edgeId), index("signups_test").on(t.testId)],
);

export const surveyAnswers = sqliteTable(
  "survey_answers",
  {
    id: integer("id").primaryKey({ autoIncrement: true }),
    edgeId: integer("edge_id").notNull(),
    signupEdgeId: integer("signup_edge_id").notNull(),
    testId: text("test_id").notNull(),
    answers: text("answers_json", { mode: "json" }).$type<string[]>().notNull(),
    createdAt: text("created_at").notNull(),
  },
  (t) => [uniqueIndex("survey_answers_edge").on(t.edgeId)],
);

/** Manual log: "I posted in thread X at time Y", plus pasted replies (SPEC stage 5). */
export const posts = sqliteTable("posts", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  conceptId: integer("concept_id").notNull(),
  testId: text("test_id"),
  threadUrl: text("thread_url").notNull(),
  platform: text("platform"),
  postedAt: text("posted_at").notNull(),
  note: text("note"),
  replies: text("replies"),
  createdAt: text("created_at").notNull(),
});

/** Sync cursors for each edge stream (events, signups, survey, unsubscribes, deletions). */
export const edgeCursors = sqliteTable("edge_cursors", {
  stream: text("stream").primaryKey(),
  cursor: integer("cursor").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/**
 * Your taste: one like or dislike per idea, given on its pitch, its video or in Reels. It's about the kind of
 * opportunity, not the page or the film, and it steers Scout (`tasteSection()` in taste.ts). Clearing it deletes the row.
 */
export const ideaFeedback = sqliteTable("idea_feedback", {
  opportunityId: integer("opportunity_id").primaryKey().references(() => opportunities.id, { onDelete: "cascade" }),
  /** like | dislike */
  verdict: text("verdict").notNull(),
  /** Where you gave it: pitch | video | reel */
  source: text("source").notNull(),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

/** The human pipeline decision, separate from Scout taste and favourite film versions. */
export const ideaReviews = sqliteTable("idea_reviews", {
  opportunityId: integer("opportunity_id").primaryKey().references(() => opportunities.id, { onDelete: "cascade" }),
  /** validated | passed */
  decision: text("decision").notNull(),
  videoId: integer("video_id"),
  note: text("note").notNull(),
  decidedAt: text("decided_at").notNull(),
});

export type Concept = typeof concepts.$inferSelect;
export type AssetBundle = typeof assetBundles.$inferSelect;
export type Audit = typeof audits.$inferSelect;
export type Pitch = typeof pitches.$inferSelect;
export type Video = typeof videos.$inferSelect;
export type Approval = typeof approvals.$inferSelect;
export type TestRow = typeof tests.$inferSelect;
export type TestEvent = typeof testEvents.$inferSelect;
export type Signup = typeof signups.$inferSelect;
export type SurveyAnswer = typeof surveyAnswers.$inferSelect;
export type Post = typeof posts.$inferSelect;
export type IdeaFeedback = typeof ideaFeedback.$inferSelect;

// Private idea discussions. No pipeline decision is made by a chat.
export const ideaChats = sqliteTable("idea_chats", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  opportunityId: integer("opportunity_id").notNull().references(() => opportunities.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  harness: text("harness").notNull(),
  model: text("model"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
}, (t) => [index("idea_chats_opportunity").on(t.opportunityId)]);

export const ideaChatMessages = sqliteTable("idea_chat_messages", {
  id: integer("id").primaryKey({ autoIncrement: true }),
  chatId: integer("chat_id").notNull().references(() => ideaChats.id, { onDelete: "cascade" }),
  role: text("role").notNull(),
  content: text("content").notNull(),
  jobId: integer("job_id"),
  harness: text("harness"),
  model: text("model"),
  createdAt: text("created_at").notNull(),
}, (t) => [index("idea_chat_messages_chat").on(t.chatId), uniqueIndex("idea_chat_messages_job_role").on(t.jobId, t.role)]);

/** Private references, deliberately not consumed by the film pipeline yet. No OAuth credentials here. */
export const inspirationItems = sqliteTable("inspiration_items", {
  postId: text("post_id").primaryKey(),
  text: text("text").notNull(),
  author: text("author").notNull(),
  username: text("username").notNull(),
  postedAt: text("posted_at"),
  media: text("media", { mode: "json" }).$type<import("../inspiration").InspirationMedia[]>().notNull(),
  importedAt: text("imported_at").notNull(),
  savedAt: text("saved_at"),
  notes: text("notes").notNull().default(""),
}, (t) => [index("inspiration_saved").on(t.savedAt)]);
