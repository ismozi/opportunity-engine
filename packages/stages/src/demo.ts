import { demoHarnesses, hasStoredSetting, seedOpportunity, setSetting, type DB } from "@oe/core";

/**
 * Demo mode (`pnpm dev:demo`, `pnpm demo:m1`): two fake harnesses replaying recordings, no tokens, no network.
 */
export function applyDemoSettings(db: DB, speed = 1): void {
  if (!hasStoredSetting(db, "harnessPriority")) setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  if (!hasStoredSetting(db, "harnesses")) setSetting(db, "harnesses", demoHarnesses(speed));
  seedOpportunity(db);
}

/** Source checks in demo mode: every example.* URL "exists" unless its path contains /gone/. No network. */
export const demoFetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const html = '<html><head><meta property="article:published_time" content="2026-09-01"></head><body>demo</body></html>';
  return new Response(html, { status: url.includes("/gone/") ? 404 : 200, headers: { "content-type": "text/html" } });
}) as typeof fetch;
