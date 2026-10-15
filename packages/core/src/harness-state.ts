import { and, eq, isNotNull } from "drizzle-orm";
import type { Billing, DetectResult, RateLimitInfo } from "@oe/runner";
import { PLANNED_HARNESSES } from "@oe/runner";
import { nowIso, type Tx } from "./db/client";
import { harnessState, jobs, type HarnessStateRow } from "./db/schema";
import { checkGlobalSpend, checkHarnessCaps, usageToday, type Usage } from "./budget";
import type { HarnessSettings, Settings } from "./settings";

export type HarnessStatusKind =
  | "available"
  | "disabled"
  | "not_installed"
  | "not_authenticated"
  | "cooling_down"
  | "capped"
  | "no_adapter"
  | "not_detected";

export interface HarnessStatus {
  id: string;
  label: string;
  status: HarnessStatusKind;
  /** When it becomes available again (cooling_down / capped). */
  until?: string;
  reason?: string;
  billing: Billing;
  version?: string | null;
  detail?: string | null;
  detectedAt?: string | null;
  usage: Usage;
  settings?: HarnessSettings;
  rateLimit?: RateLimitInfo;
  busy: number;
}

export function getHarnessState(db: Tx, id: string): HarnessStateRow | undefined {
  return db.select().from(harnessState).where(eq(harnessState.harnessId, id)).get();
}

function upsert(db: Tx, id: string, set: Partial<typeof harnessState.$inferInsert>): void {
  const updatedAt = nowIso();
  db.insert(harnessState)
    .values({ harnessId: id, updatedAt, ...set })
    .onConflictDoUpdate({ target: harnessState.harnessId, set: { ...set, updatedAt } })
    .run();
}

export function recordDetect(db: Tx, id: string, d: DetectResult): void {
  const state = getHarnessState(db, id);
  upsert(db, id, {
    installed: d.installed,
    authenticated: d.authenticated,
    version: d.version ?? null,
    billing: d.billing ?? null,
    detail: d.detail ?? null,
    detectedAt: nowIso(),
    // A successful re-detect clears an auth cooldown (the user logged in again).
    ...(d.authenticated && state?.cooldownKind === "auth" ? { cooldownUntil: null, cooldownKind: null, cooldownReason: null } : {}),
  });
}

export function setCooldown(db: Tx, id: string, until: string, kind: string, reason: string): void {
  upsert(db, id, { cooldownUntil: until, cooldownKind: kind, cooldownReason: reason, ...(kind === "auth" ? { authenticated: false } : {}) });
}

export function clearCooldown(db: Tx, id: string): void {
  upsert(db, id, { cooldownUntil: null, cooldownKind: null, cooldownReason: null });
}

export function recordRateLimit(db: Tx, id: string, info: RateLimitInfo): void {
  upsert(db, id, { rateLimit: info as Record<string, unknown> });
}

export function busyCount(db: Tx, id: string): number {
  return db.select({ id: jobs.id }).from(jobs).where(and(eq(jobs.status, "running"), eq(jobs.currentHarness, id))).all().length;
}

export function effectiveBilling(h: HarnessSettings | undefined, state: HarnessStateRow | undefined): Billing {
  if (h && h.billing !== "auto") return h.billing;
  if (h?.definition.adapter === "fake") return h.definition.fake?.billing ?? "api";
  const b = state?.billing;
  return b === "subscription" || b === "api" ? b : "unknown";
}

/** Everything the dashboard and the selector need to know about one harness right now. */
export function harnessStatus(db: Tx, s: Settings, id: string, now: Date = new Date()): HarnessStatus {
  const h = s.harnesses[id];
  const state = getHarnessState(db, id);
  const usage = usageToday(db, id, now);
  const billing = effectiveBilling(h, state);
  const base = {
    id,
    label: h?.definition.label ?? id,
    billing,
    version: state?.version,
    detail: state?.detail,
    detectedAt: state?.detectedAt,
    usage,
    settings: h,
    rateLimit: state?.rateLimit as RateLimitInfo | undefined,
    busy: busyCount(db, id),
  };
  if (!h) return { ...base, status: "no_adapter", reason: PLANNED_HARNESSES[id] ?? "no adapter configured" };
  if (!h.enabled) return { ...base, status: "disabled", reason: "disabled in the dashboard" };
  if (!state?.detectedAt) return { ...base, status: "not_detected", reason: "waiting for the worker to detect it" };
  if (!state.installed) return { ...base, status: "not_installed", reason: state.detail ?? "CLI not found" };
  if (state.cooldownUntil && Date.parse(state.cooldownUntil) > now.getTime()) {
    return { ...base, status: "cooling_down", until: state.cooldownUntil, reason: state.cooldownReason ?? state.cooldownKind ?? "cooling down" };
  }
  if (!state.authenticated) return { ...base, status: "not_authenticated", reason: state.detail ?? "not logged in" };
  const caps = checkHarnessCaps(h, usage, now);
  if (!caps.ok) return { ...base, status: "capped", until: caps.until, reason: caps.reason };
  if (billing !== "subscription" || s.applyUsdCapsToSubscription) {
    const spend = checkGlobalSpend(db, s, now);
    if (!spend.ok) return { ...base, status: "capped", until: spend.until, reason: spend.reason };
  }
  return { ...base, status: "available" };
}

/** Ids shown in the harness panel: priority order first, then any other configured or planned harness. */
export function allHarnessIds(s: Settings): string[] {
  const ids = [...s.harnessPriority];
  for (const id of Object.keys(s.harnesses)) if (!ids.includes(id)) ids.push(id);
  return ids;
}

export function allHarnessStatuses(db: Tx, s: Settings, now: Date = new Date()): HarnessStatus[] {
  return allHarnessIds(s).map((id) => harnessStatus(db, s, id, now));
}

/** Earliest time any currently-unavailable harness in `ids` becomes available again (for blocked jobs). */
export function earliestAvailability(statuses: HarnessStatus[]): string | null {
  const times = statuses.filter((h) => h.until).map((h) => h.until!) ;
  return times.length ? times.sort()[0]! : null;
}

export function harnessesCoolingDown(db: Tx): HarnessStateRow[] {
  return db.select().from(harnessState).where(isNotNull(harnessState.cooldownUntil)).all();
}
