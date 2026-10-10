import { demoHarnesses, getSettings, hasStoredSetting, seedOpportunity, setSetting, type DB } from "@oe/core";

/**
 * Demo mode (`pnpm dev:demo`, `pnpm demo:m1`): two fake harnesses replaying recordings, no tokens, no network.
 */
export function applyDemoSettings(db: DB, speed = 1): void {
  if (!hasStoredSetting(db, "harnessPriority")) setSetting(db, "harnessPriority", ["fake", "fake-b"]);
  if (!hasStoredSetting(db, "harnesses")) setSetting(db, "harnesses", demoHarnesses(speed));
  // Demo DBs made before a stage existed: their fake harnesses get its recording (the Film brief, 2026-10-10).
  const harnesses = getSettings(db).harnesses;
  const recordings = demoHarnesses(speed).fake!.definition.fake!.recordings;
  let added = false;
  for (const h of Object.values(harnesses)) {
    const own = h.definition.fake?.recordings;
    if (!own) continue;
    for (const [stage, name] of Object.entries(recordings)) if (!own[stage]) ((own[stage] = name), (added = true));
  }
  if (added) setSetting(db, "harnesses", harnesses);
  // Demo landing pages are served by the dashboard and post to the embedded edge; identity is obviously fake.
  if (!hasStoredSetting(db, "publish")) setSetting(db, "publish", { target: "local" });
  // Films on local stand-ins (a synthetic track, placeholder images and sounds): the flow, at no cost.
  if (!hasStoredSetting(db, "videoMusic")) setSetting(db, "videoMusic", { ...getSettings(db).videoMusic, provider: "fake" });
  if (!hasStoredSetting(db, "videoMedia")) setSetting(db, "videoMedia", { ...getSettings(db).videoMedia, provider: "fake" });
  if (!hasStoredSetting(db, "operator")) {
    setSetting(db, "operator", { name: "Demo Operator", email: "demo@example.com", mailingAddress: "1 Demo Street, Montreal QC H0H 0H0, Canada", brand: "" });
  }
  seedOpportunity(db);
}

/** Source checks in demo mode: every example.* URL "exists" unless its path contains /gone/. No network. */
export const demoFetch = (async (input: string | URL | Request) => {
  const url = String(input instanceof Request ? input.url : input);
  const html = '<html><head><meta property="article:published_time" content="2026-09-01"></head><body>demo</body></html>';
  return new Response(html, { status: url.includes("/gone/") ? 404 : 200, headers: { "content-type": "text/html" } });
}) as typeof fetch;
