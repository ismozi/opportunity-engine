import { desc, eq } from "drizzle-orm";
import { nowIso, type Tx } from "./db/client";
import { audits, type AssetBundle, type Audit } from "./db/schema";
import type { AuditOutput, StoredAudit } from "./schemas/audit";
import type { PageFiles } from "./schemas/page";

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();

/**
 * Marks each issue whose quote can't be found in the page (its files or its visible text). Such issues are kept, with
 * a flag: an audit point is worth reading even when the model paraphrased, but you should know it did.
 */
export function checkAuditQuotes(out: AuditOutput, files: PageFiles, visibleText: string): { audit: StoredAudit; warnings: string[] } {
  const haystack = squash([...Object.values(files), visibleText].join("\n"));
  const warnings: string[] = [];
  const issues = out.issues.map((i) => {
    const quoteFound = haystack.includes(squash(i.quote));
    if (!quoteFound) warnings.push(`audit: the quote "${i.quote.slice(0, 80)}" is not in the page`);
    return { ...i, quoteFound };
  });
  const order = { high: 0, medium: 1, low: 2 } as const;
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  return { audit: { ...out, issues }, warnings };
}

export function createAudit(
  tx: Tx,
  input: { bundle: AssetBundle; audit: StoredAudit; jobId?: number | null; runId?: number | null; harnessId?: string | null; model?: string | null },
): Audit {
  return tx
    .insert(audits)
    .values({
      bundleId: input.bundle.id,
      bundleHash: input.bundle.hash,
      opportunityId: input.bundle.opportunityId,
      jobId: input.jobId ?? null,
      runId: input.runId ?? null,
      harnessId: input.harnessId ?? null,
      model: input.model ?? null,
      result: input.audit as unknown as Record<string, unknown>,
      createdAt: nowIso(),
    })
    .returning()
    .get();
}

/** The latest audit of exactly this bundle content (an audit of an older hash doesn't count). */
export function auditFor(db: Tx, bundle: Pick<AssetBundle, "id" | "hash">): (Audit & { result: StoredAudit }) | undefined {
  const row = db.select().from(audits).where(eq(audits.bundleId, bundle.id)).orderBy(desc(audits.id)).all().find((a) => a.bundleHash === bundle.hash);
  return row as (Audit & { result: StoredAudit }) | undefined;
}

export const highAuditIssues = (a: { result: StoredAudit } | undefined) => (a ? a.result.issues.filter((i) => i.severity === "high") : []);
