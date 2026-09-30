import "server-only";
import { recordDetect, recordingsDir, type DB, type Settings } from "@oe/core";
import { CAPABILITY_LABELS, createRunner, type AgentRunner, type Capabilities, type PolicyReport } from "@oe/runner";
import { defaultPolicy } from "@oe/stages";

/** Runner instances for read-only questions (capabilities, policy checks, detect). Agent runs happen in the worker. */
export function runnersFor(s: Settings): Map<string, AgentRunner> {
  const out = new Map<string, AgentRunner>();
  for (const [id, h] of Object.entries(s.harnesses)) {
    try {
      out.set(id, createRunner({ ...h.definition, id }, { recordingsDir: recordingsDir(), parentEnv: process.env }));
    } catch {
      // skip broken definitions; the harness panel shows them as unavailable
    }
  }
  return out;
}

export const CAPABILITY_ROWS = Object.entries(CAPABILITY_LABELS) as Array<[keyof Capabilities, string]>;

export const POLICY_STAGES = ["scout", "verify", "build", "deploy"] as const;

export function policyMatrix(runners: Map<string, AgentRunner>): Record<string, Record<string, PolicyReport>> {
  const out: Record<string, Record<string, PolicyReport>> = {};
  for (const [id, r] of runners) {
    out[id] = Object.fromEntries(POLICY_STAGES.map((st) => [st, r.checkPolicy(defaultPolicy(st))]));
  }
  return out;
}

export async function detectAll(db: DB, s: Settings): Promise<void> {
  for (const [id, r] of runnersFor(s)) {
    try {
      recordDetect(db, id, await r.detect());
    } catch (err) {
      recordDetect(db, id, { installed: false, authenticated: false, detail: (err as Error).message });
    }
  }
}
