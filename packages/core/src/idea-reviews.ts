import { eq } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { ideaReviews } from "./db/schema";
import { redact } from "./redaction";

export const ideaReview = (db: Tx, opportunityId: number) => db.select().from(ideaReviews).where(eq(ideaReviews.opportunityId, opportunityId)).get();

export function recordIdeaReview(db: Tx, opportunityId: number, decision: "validated" | "passed", note: string, videoId?: number | null): void {
  const values = { opportunityId, decision, note: redact(note.trim()), videoId: videoId ?? null, decidedAt: nowIso() };
  db.insert(ideaReviews).values(values).onConflictDoUpdate({ target: ideaReviews.opportunityId, set: values }).run();
}
