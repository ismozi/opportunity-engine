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
