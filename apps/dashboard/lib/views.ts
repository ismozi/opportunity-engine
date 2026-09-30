import type { Job, Run } from "@oe/core";

/** Plain, serializable shapes passed to client components (no DB rows with unexpected fields). */

export interface JobView {
  id: number;
  stage: string;
  status: string;
  opportunityId: number | null;
  currentHarness: string | null;
  pinnedHarness: string | null;
  attempts: number;
  failures: number;
  maxFailures: number;
  lastError: string | null;
  blockedReason: string | null;
  availableAt: string | null;
  createdAt: string;
  finishedAt: string | null;
  result: Record<string, unknown> | null;
}

export interface RunView {
  id: number;
  harnessId: string;
  harnessVersion: string | null;
  model: string | null;
  status: string;
  isRepair: boolean;
  attempt: number;
  promptVersion: string;
  billing: string;
  inputTokens: number | null;
  outputTokens: number | null;
  usd: number | null;
  turns: number | null;
  durationMs: number | null;
  startedAt: string;
  endedAt: string | null;
  errorKind: string | null;
  errorCode: string | null;
  enforced: boolean | null;
  policyGaps: string[] | null;
}

export interface EventView {
  id: number;
  runId: number | null;
  ts: string;
  type: string;
  level: string;
  text: string;
}

export function jobView(j: Job): JobView {
  return {
    id: j.id,
    stage: j.stage,
    status: j.status,
    opportunityId: j.opportunityId,
    currentHarness: j.currentHarness,
    pinnedHarness: j.pinnedHarness,
    attempts: j.attempts,
    failures: j.failures,
    maxFailures: j.maxFailures,
    lastError: j.lastError,
    blockedReason: j.blockedReason,
    availableAt: j.availableAt,
    createdAt: j.createdAt,
    finishedAt: j.finishedAt,
    result: j.result ?? null,
  };
}

export function runView(r: Run): RunView {
  return {
    id: r.id,
    harnessId: r.harnessId,
    harnessVersion: r.harnessVersion,
    model: r.model,
    status: r.status,
    isRepair: r.isRepair,
    attempt: r.attempt,
    promptVersion: r.promptVersion,
    billing: r.billing,
    inputTokens: r.inputTokens,
    outputTokens: r.outputTokens,
    usd: r.usd,
    turns: r.turns,
    durationMs: r.durationMs,
    startedAt: r.startedAt,
    endedAt: r.endedAt,
    errorKind: r.errorKind,
    errorCode: r.errorCode,
    enforced: r.enforced,
    policyGaps: r.policyGaps ?? null,
  };
}
