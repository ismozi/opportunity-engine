import { and, eq, gte, sql } from "drizzle-orm";
import type { Tx } from "./db/client";
import { runs } from "./db/schema";
import type { HarnessSettings, Settings } from "./settings";

/** Local-time day/month boundaries ("per day" caps follow the machine's clock). */
export function startOfLocalDay(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate());
}
export function startOfNextLocalDay(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
}
export function startOfLocalMonth(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth(), 1);
}
export function startOfNextLocalMonth(now: Date = new Date()): Date {
  return new Date(now.getFullYear(), now.getMonth() + 1, 1);
}

export interface Usage {
  runs: number;
  minutes: number;
  inputTokens: number;
  outputTokens: number;
  /** USD from API-billed runs: real money. */
  usdReal: number;
  /** USD reported by subscription harnesses: not money spent (SPEC 4.6). */
  usdNotional: number;
  /** Runs where the harness reported no USD. */
  usdUnknownRuns: number;
}

const EMPTY: Usage = { runs: 0, minutes: 0, inputTokens: 0, outputTokens: 0, usdReal: 0, usdNotional: 0, usdUnknownRuns: 0 };

export function usageSince(db: Tx, since: Date, opts: { harnessId?: string; now?: Date } = {}): Usage {
  const now = (opts.now ?? new Date()).getTime();
  const where = opts.harnessId
    ? and(eq(runs.harnessId, opts.harnessId), gte(runs.startedAt, since.toISOString()))
    : gte(runs.startedAt, since.toISOString());
  const rows = db
    .select({
      billing: runs.billing,
      status: runs.status,
      startedAt: runs.startedAt,
      durationMs: runs.durationMs,
      inputTokens: runs.inputTokens,
      outputTokens: runs.outputTokens,
      usd: runs.usd,
    })
    .from(runs)
    .where(where)
    .all();
  const u = { ...EMPTY };
  for (const r of rows) {
    u.runs++;
    const ms = r.durationMs ?? (r.status === "running" ? now - Date.parse(r.startedAt) : 0);
    u.minutes += ms / 60_000;
    u.inputTokens += r.inputTokens ?? 0;
    u.outputTokens += r.outputTokens ?? 0;
    if (r.usd == null) u.usdUnknownRuns++;
    else if (r.billing === "subscription") u.usdNotional += r.usd;
    else u.usdReal += r.usd;
  }
  return u;
}

export const usageToday = (db: Tx, harnessId?: string, now: Date = new Date()) => usageSince(db, startOfLocalDay(now), { harnessId, now });

export interface CapCheck {
  ok: boolean;
  reason?: string;
  /** When the cap resets. */
  until?: string;
}

export function checkHarnessCaps(h: HarnessSettings, usage: Usage, now: Date = new Date()): CapCheck {
  const until = startOfNextLocalDay(now).toISOString();
  const c = h.caps;
  if (usage.runs >= c.runsPerDay) return { ok: false, reason: `daily run cap reached (${usage.runs}/${c.runsPerDay})`, until };
  if (usage.minutes >= c.minutesPerDay) return { ok: false, reason: `daily time cap reached (${Math.round(usage.minutes)}/${c.minutesPerDay} min)`, until };
  if (c.usdPerDay !== undefined && usage.usdReal >= c.usdPerDay) return { ok: false, reason: `daily USD cap reached ($${usage.usdReal.toFixed(2)}/$${c.usdPerDay})`, until };
  if (c.tokensPerDay !== undefined && usage.inputTokens + usage.outputTokens >= c.tokensPerDay) {
    return { ok: false, reason: `daily token cap reached (${usage.inputTokens + usage.outputTokens}/${c.tokensPerDay})`, until };
  }
  return { ok: true };
}

/** Global real-USD caps (per day / per month). Applies to API-billed harnesses only, unless configured otherwise. */
export function checkGlobalSpend(db: Tx, s: Settings, now: Date = new Date()): CapCheck & { dayUsd: number; monthUsd: number } {
  const day = usageSince(db, startOfLocalDay(now), { now });
  const month = usageSince(db, startOfLocalMonth(now), { now });
  const dayUsd = day.usdReal + (s.applyUsdCapsToSubscription ? day.usdNotional : 0);
  const monthUsd = month.usdReal + (s.applyUsdCapsToSubscription ? month.usdNotional : 0);
  if (monthUsd >= s.spendCaps.perMonthUsd) {
    return { ok: false, reason: `monthly agent spend cap reached ($${monthUsd.toFixed(2)}/$${s.spendCaps.perMonthUsd})`, until: startOfNextLocalMonth(now).toISOString(), dayUsd, monthUsd };
  }
  if (dayUsd >= s.spendCaps.perDayUsd) {
    return { ok: false, reason: `daily agent spend cap reached ($${dayUsd.toFixed(2)}/$${s.spendCaps.perDayUsd})`, until: startOfNextLocalDay(now).toISOString(), dayUsd, monthUsd };
  }
  return { ok: true, dayUsd, monthUsd };
}

/**
 * Per-run USD limit passed to the harness: min(stage cap, global per-run cap, what's left today/this month).
 * Subscription harnesses get none by default (their USD is notional); turns and time still apply.
 */
export function runUsdLimit(s: Settings, stageMaxUsd: number | undefined, billing: string, spend: { dayUsd: number; monthUsd: number }): number | undefined {
  if (billing === "subscription" && !s.applyUsdCapsToSubscription) return undefined;
  const left = Math.min(s.spendCaps.perDayUsd - spend.dayUsd, s.spendCaps.perMonthUsd - spend.monthUsd);
  const limit = Math.min(stageMaxUsd ?? Infinity, s.spendCaps.perRunUsd, left);
  return Number.isFinite(limit) ? Math.max(0.01, Math.round(limit * 100) / 100) : undefined;
}

export interface SpendRow {
  key: string;
  runs: number;
  minutes: number;
  tokens: number;
  usdReal: number;
  usdNotional: number;
}

/** Spend grouped by harness, stage, or local day (budget panel). */
export function spendBreakdown(db: Tx, by: "harness" | "stage" | "day", since: Date): SpendRow[] {
  const keyExpr =
    by === "harness" ? runs.harnessId : by === "stage" ? runs.stage : sql<string>`date(${runs.startedAt}, 'localtime')`;
  return db
    .select({
      key: sql<string>`${keyExpr}`,
      runs: sql<number>`count(*)`,
      minutes: sql<number>`coalesce(sum(${runs.durationMs}), 0) / 60000.0`,
      tokens: sql<number>`coalesce(sum(coalesce(${runs.inputTokens}, 0) + coalesce(${runs.outputTokens}, 0)), 0)`,
      usdReal: sql<number>`coalesce(sum(case when ${runs.billing} != 'subscription' then ${runs.usd} end), 0)`,
      usdNotional: sql<number>`coalesce(sum(case when ${runs.billing} = 'subscription' then ${runs.usd} end), 0)`,
    })
    .from(runs)
    .where(gte(runs.startedAt, since.toISOString()))
    .groupBy(keyExpr)
    .orderBy(sql`1`)
    .all();
}
