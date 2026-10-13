import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "./db/client";
import { jobs, opportunities } from "./db/schema";

/**
 * Scout's memory of what it already rejected (2026-10-12). Every Scout writes its whole shortlist with a kill reason
 * for each idea it dropped; before this, only the survivors were kept (as opportunities), so a retry or the next Scout
 * researched the same rejected ideas again (job 373: five attempts re-killed the same parking-sign reader, cloned-voice
 * bedtime stories and jigsaw solver). Rejections of a finished job are read from its result (`result.shortlist`), those
 * of an invalid attempt from the job's payload (`payload.rejected`, `rememberRejections()`). No table of its own.
 */
export const RejectedIdeaSchema = z.object({
  title: z.string().min(1),
  mechanism_family: z.string().catch(""),
  product_shape: z.string().catch(""),
  status: z.literal("killed"),
  reason: z.string().catch(""),
});
export type RejectedIdea = Omit<z.infer<typeof RejectedIdeaSchema>, "status">;

/** At most this many rejections go into a Scout prompt: the current job's first, then the most recent. */
export const REJECTED_PROMPT_LIMIT = 100;
/** Each reason is cut to this length in the prompt. */
export const REJECTED_REASON_CHARS = 180;

const titleKey = (t: string) => t.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** The killed items of a shortlist, read leniently: an output that failed validation is still worth remembering. */
export function rejectedFrom(shortlist: unknown): RejectedIdea[] {
  if (!Array.isArray(shortlist)) return [];
  const out: RejectedIdea[] = [];
  for (const item of shortlist) {
    const parsed = RejectedIdeaSchema.safeParse(item);
    if (parsed.success) {
      const { status: _status, ...idea } = parsed.data;
      out.push(idea);
    }
  }
  return out;
}

/** Adds an invalid attempt's rejections to its job (deduped by title), so the job's next attempt starts from them. */
export function rememberRejections(db: Tx, jobId: number, ideas: RejectedIdea[]): number {
  if (!ideas.length) return 0;
  const job = db.select({ payload: jobs.payload }).from(jobs).where(eq(jobs.id, jobId)).get();
  if (!job) return 0;
  const payload = { ...(job.payload ?? {}) };
  const kept = rejectedFrom((payload.rejected as unknown[] | undefined)?.map((r) => ({ ...(r as object), status: "killed" })));
  const seen = new Set(kept.map((r) => titleKey(r.title)));
  let added = 0;
  for (const idea of ideas) {
    const key = titleKey(idea.title);
    if (!key || seen.has(key)) continue;
    seen.add(key);
    kept.push(idea);
    added++;
  }
  payload.rejected = kept;
  db.update(jobs).set({ payload }).where(eq(jobs.id, jobId)).run();
  return added;
}

/**
 * Ideas earlier Scouts researched and rejected: the given job's own earlier attempts first, then other Scout jobs,
 * newest first. Titles that became opportunities are left out (they are in the prior-opportunities list already).
 */
export function scoutRejections(db: Tx, opts: { jobId?: number; limit?: number } = {}): RejectedIdea[] {
  const limit = opts.limit ?? REJECTED_PROMPT_LIMIT;
  const rows = db
    .select({ id: jobs.id, payload: jobs.payload, result: jobs.result })
    .from(jobs)
    .where(eq(jobs.stage, "scout"))
    .orderBy(desc(jobs.id))
    .all();
  if (opts.jobId !== undefined) rows.sort((a, b) => Number(b.id === opts.jobId) - Number(a.id === opts.jobId));
  const seen = new Set(db.select({ title: opportunities.title }).from(opportunities).all().map((o) => titleKey(o.title)));
  const out: RejectedIdea[] = [];
  for (const row of rows) {
    const stored = (row.payload?.rejected as unknown[] | undefined)?.map((r) => ({ ...(r as object), status: "killed" }));
    for (const idea of [...rejectedFrom(stored), ...rejectedFrom(row.result?.shortlist)]) {
      const key = titleKey(idea.title);
      if (!key || seen.has(key)) continue;
      seen.add(key);
      out.push(idea);
      if (out.length >= limit) return out;
    }
  }
  return out;
}

/** The `{rejected_ideas}` lines of the Scout prompt. */
export function rejectedIdeasSection(ideas: RejectedIdea[]): string {
  if (!ideas.length) return "  (none yet)";
  const clip = (s: string) => {
    const t = s.replace(/\s+/g, " ").trim();
    return t.length > REJECTED_REASON_CHARS ? `${t.slice(0, REJECTED_REASON_CHARS)}…` : t;
  };
  return ideas
    .map((r) => {
      const tags = [r.mechanism_family, r.product_shape].filter(Boolean).join("; ");
      return `  - ${r.title}${tags ? ` [${tags}]` : ""}: ${clip(r.reason) || "no reason given"}`;
    })
    .join("\n");
}
