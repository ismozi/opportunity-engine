import { and, desc, eq, inArray, max } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { pitches, type Pitch } from "./db/schema";
import { normalizeUrl } from "./evidence";
import type { LintResult } from "./lint";
import type { PageFiles, PageLanding } from "./schemas/page";
import type { PitchDigest, PitchOutput } from "./schemas/pitch";

/**
 * Pitches: the landing page each judged idea would have, so your first look at an idea is the page its customers
 * would see. They are previews for you, never published; a test page is still a concept's bundle behind the publish
 * gate. Your first-look decision (go deeper / not for me) is recorded on the version you looked at.
 */

export type PitchDecision = "interested" | "passed";

/** Keeps the digest's signals that cite one of the opportunity's sources; the others are dropped with a warning. */
export function checkDigest(digest: PitchDigest, sourceUrls: readonly string[]): { digest: PitchDigest; warnings: string[] } {
  const known = new Set(sourceUrls.map(normalizeUrl));
  const kept = digest.signals.filter((s) => known.has(normalizeUrl(s.source_url)));
  const dropped = digest.signals.filter((s) => !kept.includes(s));
  return {
    digest: { ...digest, signals: kept },
    warnings: dropped.map((s) => `digest: dropped a signal citing ${s.source_url}, which is not one of this idea's sources`),
  };
}

export function createPitch(
  tx: Tx,
  input: {
    opportunityId: number;
    output: PitchOutput | { landing: PageLanding; digest: PitchDigest };
    site?: PageFiles | null;
    checks?: Record<string, unknown> | null;
    lint: LintResult;
    jobId?: number | null;
    runId?: number | null;
  },
): Pitch {
  const at = nowIso();
  const version = (tx.select({ v: max(pitches.version) }).from(pitches).where(eq(pitches.opportunityId, input.opportunityId)).get()?.v ?? 0) + 1;
  const older = tx
    .select({ id: pitches.id })
    .from(pitches)
    .where(and(eq(pitches.opportunityId, input.opportunityId), eq(pitches.status, "current")))
    .all()
    .map((p) => p.id);
  if (older.length) tx.update(pitches).set({ status: "superseded" }).where(inArray(pitches.id, older)).run();
  return tx
    .insert(pitches)
    .values({
      opportunityId: input.opportunityId,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      version,
      landing: input.output.landing as unknown as Record<string, unknown>,
      digest: input.output.digest as unknown as Record<string, unknown>,
      site: input.site ?? null,
      checks: input.checks ?? null,
      lint: input.lint,
      status: "current",
      createdAt: at,
    })
    .returning()
    .get();
}

export const getPitch = (db: Tx, id: number) => db.select().from(pitches).where(eq(pitches.id, id)).get();
export const pitchesFor = (db: Tx, opportunityId: number) =>
  db.select().from(pitches).where(eq(pitches.opportunityId, opportunityId)).orderBy(desc(pitches.version)).all();
export const latestPitch = (db: Tx, opportunityId: number) => pitchesFor(db, opportunityId)[0];

/** The current pitch of every opportunity that has one, by opportunity id. */
export function currentPitches(db: Tx): Map<number, Pitch> {
  const out = new Map<number, Pitch>();
  for (const p of db.select().from(pitches).where(eq(pitches.status, "current")).orderBy(desc(pitches.id)).all()) {
    if (!out.has(p.opportunityId)) out.set(p.opportunityId, p);
  }
  return out;
}

export function setPitchDecision(tx: Tx, pitchId: number, decision: PitchDecision, note: string): void {
  tx.update(pitches).set({ decision, decisionNote: note.trim() || null, decidedAt: nowIso() }).where(eq(pitches.id, pitchId)).run();
}
