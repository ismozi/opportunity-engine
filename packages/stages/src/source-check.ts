import {
  nowIso,
  schema,
  sourcesFor,
  type Tx,
  eq,
} from "@oe/core";

/**
 * The worker's own check of every source URL, independent of any agent (guardrail 7: "re-fetches every source").
 * A 404/410 or a DNS failure proves a source does not exist; 401/403/429/5xx/timeouts are inconclusive (many
 * forums block non-browser clients), so the verifier's own fetch decides those.
 */

export interface HttpCheck {
  status?: number;
  error?: string;
  finalUrl?: string;
  pagePublishedAt?: string;
}

const USER_AGENT = "Mozilla/5.0 (compatible; OpportunityEngine/0.1; local research tool; checks that cited sources exist)";
const MAX_BYTES = 1_500_000;

function toYmd(value: string): string | undefined {
  const m = /^(\d{4}-\d{2}-\d{2})/.exec(value.trim());
  if (m) return m[1];
  const t = Date.parse(value);
  return Number.isNaN(t) ? undefined : new Date(t).toISOString().slice(0, 10);
}

/** Publication date from common metadata: Open Graph/article meta, schema.org JSON-LD, <time datetime>. */
export function extractPublishedDate(html: string): string | undefined {
  const head = html.slice(0, 400_000);
  const metaNames = /^(article:published_time|og:published_time|datepublished|date|pubdate|publish-date|publish_date|dc\.date\.issued|dcterms\.created|sailthru\.date|parsely-pub-date)$/i;
  for (const tag of head.match(/<meta\b[^>]*>/gi) ?? []) {
    const key = /\b(?:property|name|itemprop)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    const content = /\bcontent\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (key && content && metaNames.test(key)) {
      const d = toYmd(content);
      if (d) return d;
    }
  }
  const ld = /"datePublished"\s*:\s*"([^"]+)"/i.exec(head)?.[1];
  if (ld && toYmd(ld)) return toYmd(ld);
  const time = /<time\b[^>]*\bdatetime\s*=\s*["']([^"']+)["']/i.exec(head)?.[1];
  if (time && toYmd(time)) return toYmd(time);
  return undefined;
}

async function readLimited(res: Response): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done || !value) break;
    chunks.push(value);
    total += value.byteLength;
    if (total >= MAX_BYTES) {
      await reader.cancel().catch(() => undefined);
      break;
    }
  }
  return Buffer.concat(chunks).toString("utf8");
}

export async function checkUrl(url: string, opts: { fetch?: typeof fetch; timeoutMs?: number } = {}): Promise<HttpCheck> {
  const f = opts.fetch ?? fetch;
  let parsed: URL;
  try {
    parsed = new URL(url);
    if (!/^https?:$/.test(parsed.protocol)) return { error: "invalid url (not http/https)" };
  } catch {
    return { error: "invalid url" };
  }
  try {
    const res = await f(parsed, {
      redirect: "follow",
      headers: { "user-agent": USER_AGENT, accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.5" },
      signal: AbortSignal.timeout(opts.timeoutMs ?? 12_000),
    });
    const out: HttpCheck = { status: res.status, finalUrl: res.url || url };
    const type = res.headers.get("content-type") ?? "";
    if (res.ok && /html/i.test(type)) out.pagePublishedAt = extractPublishedDate(await readLimited(res));
    else await res.body?.cancel().catch(() => undefined);
    return out;
  } catch (err) {
    const e = err as Error & { cause?: { code?: string; message?: string } };
    return { error: [e.cause?.code, e.cause?.message ?? e.message].filter(Boolean).join(": ") || "fetch failed" };
  }
}

/** Checks every source of an opportunity that hasn't been checked in the last `freshHours` hours. */
export async function checkSources(db: Tx, opportunityId: number, opts: { fetch?: typeof fetch; freshHours?: number; concurrency?: number } = {}): Promise<number> {
  const freshMs = (opts.freshHours ?? 6) * 3_600_000;
  const todo = sourcesFor(db, opportunityId).filter((s) => !s.httpCheckedAt || Date.now() - Date.parse(s.httpCheckedAt) > freshMs);
  const queue = [...todo];
  const workers = Array.from({ length: Math.min(opts.concurrency ?? 4, queue.length) }, async () => {
    for (let s = queue.shift(); s; s = queue.shift()) {
      const r = await checkUrl(s.url, { fetch: opts.fetch });
      db.update(schema.sources)
        .set({
          httpStatus: r.status ?? null,
          httpError: r.error ?? null,
          httpFinalUrl: r.finalUrl ?? null,
          pagePublishedAt: r.pagePublishedAt ?? null,
          httpCheckedAt: nowIso(),
        })
        .where(eq(schema.sources.id, s.id))
        .run();
    }
  });
  await Promise.all(workers);
  return todo.length;
}
