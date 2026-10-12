import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it } from "vitest";
import {
  HUMAN,
  blockJob,
  claimJob,
  createOpportunity,
  enqueueJob,
  getJob,
  openTestDb,
  reviveTarget,
  pauseAll,
  recoverStaleJobs,
  requeueJob,
  resumePaused,
  runnableJobs,
  schema,
  setSetting,
  transition,
  transitionsFor,
  unblockDueJobs,
  DEFAULT_SETTINGS,
  type DB,
  type State,
} from "../src";

const agent = { type: "agent" as const, name: "claude-code/claude-sonnet-5" };
const system = { type: "system" as const, name: "system:test" };

let db: DB;
beforeEach(() => {
  db = openTestDb();
});

function opp(state: State = "DISCOVERED", title = `Opp ${Math.random()}`) {
  return createOpportunity(db, { title, oneLiner: "x", mechanismFamily: "abandoned_tool", state }, { actor: system, reason: "test" });
}

describe("state machine", () => {
  it("logs creation and every transition with actor, timestamp and reason", () => {
    const o = opp();
    transition(db, { opportunityId: o.id, to: "VERIFIED", actor: agent, reason: "2 verified sources", jobId: 7 });
    const log = transitionsFor(db, o.id);
    expect(log.map((t) => [t.fromState, t.toState, t.actorType, t.actor, t.reason, t.jobId])).toEqual([
      [null, "DISCOVERED", "system", "system:test", "test", null],
      ["DISCOVERED", "VERIFIED", "agent", "claude-code/claude-sonnet-5", "2 verified sources", 7],
    ]);
    expect(log[1]!.createdAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it("rejects transitions that skip stages", () => {
    const o = opp();
    expect(() => transition(db, { opportunityId: o.id, to: "TESTING", actor: HUMAN, reason: "skip" })).toThrow(/not an allowed transition/);
  });

  it.each([
    ["ASSETS_READY", "TESTING", "publish"],
    ["AWAITING_APPROVAL", "BUILDING", "build"],
    ["STAGED", "LIVE", "deploy"],
  ] as const)("%s → %s is behind the %s gate: agents and the system cannot pass it", (from, to, gate) => {
    const o = opp(from);
    expect(() => transition(db, { opportunityId: o.id, to, actor: agent, reason: "auto" })).toThrow(new RegExp(`"${gate}" gate`));
    expect(() => transition(db, { opportunityId: o.id, to, actor: system, reason: "auto" })).toThrow(/gate/);
    expect(transition(db, { opportunityId: o.id, to, actor: HUMAN, reason: "approved" }).state).toBe(to);
  });

  it("allows KILLED from any state but requires a reason; only you can revive, and only back where it was", () => {
    for (const s of ["DISCOVERED", "VERIFIED", "TESTING", "LIVE"] as const) {
      const o = opp(s);
      expect(() => transition(db, { opportunityId: o.id, to: "KILLED", actor: agent, reason: " " })).toThrow(/requires a reason/);
      const killed = transition(db, { opportunityId: o.id, to: "KILLED", actor: agent, reason: "fails constraint" });
      expect(killed.killReason).toBe("fails constraint");
      expect(() => transition(db, { opportunityId: o.id, to: s, actor: agent, reason: "revive" })).toThrow(/only a human can revive/);
      expect(() => transition(db, { opportunityId: o.id, to: s, actor: HUMAN, reason: " " })).toThrow(/requires a reason/);
      expect(() => transition(db, { opportunityId: o.id, to: s === "VERIFIED" ? "DISCOVERED" : "VERIFIED", actor: HUMAN, reason: "revive" })).toThrow(/returns it to/);
      const revived = transition(db, { opportunityId: o.id, to: s, actor: HUMAN, reason: "the verifier was wrong" });
      expect(revived).toMatchObject({ state: s, killReason: null });
    }
  });

  it("keeps rule kills final: the evidence rule is a guardrail", () => {
    const o = opp("DISCOVERED");
    transition(db, { opportunityId: o.id, to: "KILLED", actor: { type: "system", name: "system:evidence-rule" }, reason: "Evidence rule: 0 verified sources" });
    expect(reviveTarget(db, o.id)).toMatchObject({ ok: false });
    expect(() => transition(db, { opportunityId: o.id, to: "DISCOVERED", actor: HUMAN, reason: "please" })).toThrow(/killed by a rule/);
  });

  it("parks and only a human can unpark, back to the previous state", () => {
    const o = opp("VERIFIED");
    const parked = transition(db, { opportunityId: o.id, to: "PARKED", actor: HUMAN, reason: "later" });
    expect(parked.parkedFrom).toBe("VERIFIED");
    expect(() => transition(db, { opportunityId: o.id, to: "VERIFIED", actor: agent, reason: "resume" })).toThrow(/only a human/);
    expect(() => transition(db, { opportunityId: o.id, to: "CONCEPTED", actor: HUMAN, reason: "resume" })).toThrow(/unpark returns to VERIFIED/);
    expect(transition(db, { opportunityId: o.id, to: "VERIFIED", actor: HUMAN, reason: "resume" }).state).toBe("VERIFIED");
  });

  it("enforces the max-concurrent TESTING limit (default 3, configurable)", () => {
    for (let i = 0; i < 3; i++) transition(db, { opportunityId: opp("ASSETS_READY").id, to: "TESTING", actor: HUMAN, reason: "go" });
    const fourth = opp("ASSETS_READY");
    expect(() => transition(db, { opportunityId: fourth.id, to: "TESTING", actor: HUMAN, reason: "go" })).toThrow(/at most 3/);
    setSetting(db, "maxConcurrentTests", 4);
    expect(transition(db, { opportunityId: fourth.id, to: "TESTING", actor: HUMAN, reason: "go" }).state).toBe("TESTING");
  });

  it("runs inside a transaction: a failed step rolls everything back", () => {
    const o = opp();
    expect(() =>
      db.transaction((tx) => {
        transition(tx, { opportunityId: o.id, to: "VERIFIED", actor: agent, reason: "ok" });
        throw new Error("boom");
      }),
    ).toThrow("boom");
    expect(db.select().from(schema.opportunities).where(eq(schema.opportunities.id, o.id)).get()!.state).toBe("DISCOVERED");
    expect(transitionsFor(db, o.id)).toHaveLength(1);
  });
});

describe("job queue", () => {
  it("is idempotent by key", () => {
    const a = enqueueJob(db, { stage: "verify", idempotencyKey: "verify:opp:1", opportunityId: 1 });
    const b = enqueueJob(db, { stage: "verify", idempotencyKey: "verify:opp:1", opportunityId: 1 });
    expect(a.created).toBe(true);
    expect(b.created).toBe(false);
    expect(b.job.id).toBe(a.job.id);
  });

  it("claims atomically and counts attempts", () => {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "scout:1" });
    const claimed = claimJob(db, job.id, "w1", "claude-code");
    expect(claimed).toMatchObject({ status: "running", attempts: 1, currentHarness: "claude-code", lockedBy: "w1" });
    expect(claimJob(db, job.id, "w2", "codex")).toBeUndefined();
  });

  it("requeues for failover without counting a failure unless asked", () => {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "scout:2" });
    claimJob(db, job.id, "w1", "claude-code");
    expect(requeueJob(db, job.id, { error: "quota" })).toMatchObject({ status: "queued", failures: 0, currentHarness: null });
    claimJob(db, job.id, "w1", "codex");
    expect(requeueJob(db, job.id, { error: "crash", countFailure: true })).toMatchObject({ failures: 1 });
    expect(getJob(db, job.id)!.attempts).toBe(2);
  });

  it("blocks until a harness is available, then unblocks when due", () => {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "scout:3" });
    blockJob(db, job.id, "all harnesses cooling down", "2026-10-01T02:00:00.000Z");
    expect(runnableJobs(db)).toHaveLength(0);
    expect(unblockDueJobs(db, new Date("2026-10-01T01:59:00Z"))).toBe(0);
    expect(unblockDueJobs(db, new Date("2026-10-01T02:00:00Z"))).toBe(1);
    expect(runnableJobs(db).map((j) => j.id)).toEqual([job.id]);
  });

  it("kill switch pauses queued/blocked jobs and resumes them", () => {
    enqueueJob(db, { stage: "scout", idempotencyKey: "a" });
    const { job: b } = enqueueJob(db, { stage: "scout", idempotencyKey: "b" });
    blockJob(db, b.id, "x", null);
    expect(pauseAll(db)).toBe(2);
    expect(runnableJobs(db)).toHaveLength(0);
    expect(resumePaused(db)).toBe(2);
    expect(runnableJobs(db)).toHaveLength(2);
  });

  it("recovers jobs left running by a dead worker and marks their runs interrupted", () => {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "scout:4" });
    claimJob(db, job.id, "w1", "claude-code");
    db.insert(schema.runs)
      .values({ jobId: job.id, stage: "scout", attempt: 1, harnessId: "claude-code", adapter: "claude-code", promptVersion: "scout@x", workdir: "/w", outputPath: "/w/o", status: "running", pid: 4242, startedAt: new Date().toISOString() })
      .run();
    const res = recoverStaleJobs(db, { staleBefore: new Date(Date.now() + 1000) });
    expect(res).toEqual({ jobIds: [job.id], pids: [4242] });
    expect(getJob(db, job.id)!.status).toBe("queued");
    expect(db.select().from(schema.runs).get()!.status).toBe("interrupted");
  });

  it("does not touch jobs with a fresh heartbeat", () => {
    const { job } = enqueueJob(db, { stage: "scout", idempotencyKey: "scout:5" });
    claimJob(db, job.id, "w1", "claude-code");
    expect(recoverStaleJobs(db, { staleBefore: new Date(Date.now() - 60_000) }).jobIds).toEqual([]);
  });
});

describe("default settings match SPEC section 7", () => {
  it("has the documented defaults", () => {
    expect(DEFAULT_SETTINGS.harnessPriority).toEqual(["claude-code", "codex", "opencode-go", "gemini-cli"]);
    expect(DEFAULT_SETTINGS.stageOverrides.verify).toBeUndefined();
    expect(DEFAULT_SETTINGS.stageLimits.verify).toBeUndefined();
    expect(DEFAULT_SETTINGS.spendCaps).toEqual({ perRunUsd: 2, perDayUsd: 10, perMonthUsd: 60 });
    expect(DEFAULT_SETTINGS.adBudgetMonthlyUsd).toBe(0);
    expect(DEFAULT_SETTINGS.maxConcurrentTests).toBe(3);
    expect(DEFAULT_SETTINGS.scoutSchedule.enabled).toBe(false);
    expect(DEFAULT_SETTINGS.killList).toEqual(["Weebly migration"]);
    expect(DEFAULT_SETTINGS.testThresholds).toEqual({ minVisitors: 100, promisingSignupRate: 0.1, promisingPreorders: 5, killSignupRate: 0.03, killAfterVisitors: 150 });
    expect(DEFAULT_SETTINGS.evidence).toEqual({ minSources: 2, maxAgeDays: 90 });
  });
});
