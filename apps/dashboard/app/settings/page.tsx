import { getSettings, type Settings, type SettingsKey } from "@oe/core";
import { saveSetting } from "../actions";
import { ActionForm } from "../components/client";
import { db } from "../../lib/db";

/**
 * Every setting is one JSON value validated by the same zod schema the worker uses. JSON editing keeps this page
 * honest and small; each section explains what the value controls.
 */
const SECTIONS: Array<{ key: SettingsKey; title: string; help: string; rows?: number }> = [
  {
    key: "operator",
    title: "Operator identity (required to publish)",
    help: "CASL: every consent request must name who is asking, a mailing address, and a way to reach you. Shown on each landing page, in the consent text and on the privacy page. brand is optional.",
    rows: 6,
  },
  { key: "publish", title: "Publish target", help: '"cloudflare" deploys approved pages to Cloudflare Pages (*.pages.dev); "local" serves them from this dashboard (for testing).', rows: 3 },
  { key: "trademarks", title: "Third-party names", help: "Never allowed in a product name or subdomain (nominative use only). Each opportunity's competitor names are added automatically.", rows: 6 },
  { key: "autoChain", title: "Stage chaining", help: "verifyToConcept: start Concept automatically after Verify passes (default off). conceptToAssets: generate the landing page + kit right after Concept (default on).", rows: 4 },
  { key: "edgeSyncIntervalSec", title: "Edge sync interval (seconds)", help: "How often the worker pulls events and signups from the edge while a test is live.", rows: 1 },
  { key: "harnessPriority", title: "Harness priority", help: "Global order (also drag-and-drop on the Harnesses page). Default claude-code → codex → gemini-cli.", rows: 4 },
  {
    key: "stageOverrides",
    title: "Per-stage overrides",
    help: 'Per stage: {"priority": [...]} to use a different order, and/or {"preferDifferentFromStage": "scout"} for the Verify cross-model check.',
    rows: 5,
  },
  {
    key: "harnesses",
    title: "Harnesses",
    help: "Per harness: enabled, billing (auto | subscription | api), daily caps (runsPerDay, minutesPerDay, usdPerDay, tokensPerDay), cooldowns in minutes, and the adapter definition (model, command, errorPatterns regexes, harnessEnv auth variable names).",
    rows: 24,
  },
  {
    key: "spendCaps",
    title: "Global agent spend caps (USD)",
    help: "Applied where USD is known and real (API billing). Defaults: $2 per run, $10 per day, $60 per month.",
    rows: 4,
  },
  {
    key: "applyUsdCapsToSubscription",
    title: "Count subscription USD toward spend caps",
    help: "Subscription harnesses report a notional USD that is not money spent. Default false: they are capped by runs and minutes per day instead.",
    rows: 1,
  },
  { key: "stageLimits", title: "Per-stage run limits", help: "maxTurns, timeoutSec and maxUsd for each stage's runs.", rows: 8 },
  { key: "evidence", title: "Evidence rule", help: "Minimum verified sources and their maximum age in days (SPEC guardrail 7: 2 sources, 90 days).", rows: 3 },
  { key: "killList", title: "Kill list", help: "Ideas Scout must never propose; candidates matching an entry are killed automatically.", rows: 4 },
  { key: "dedupeThreshold", title: "Dedupe threshold", help: "Title/one-liner similarity (0–1) above which a new candidate is killed as a duplicate.", rows: 1 },
  { key: "scoutSchedule", title: "Scout schedule", help: "Off by default. When enabled, Scout runs every intervalDays days.", rows: 3 },
  { key: "worker", title: "Worker", help: "Concurrent jobs, concurrent jobs per harness, and failures before a job is marked failed.", rows: 4 },
  { key: "maxConcurrentTests", title: "Max concurrent tests", help: "At most this many opportunities in TESTING at once (default 3).", rows: 1 },
  { key: "testThresholds", title: "Default test thresholds", help: "Used by Concept test plans (M2+): 100 visitors, 10% signups or 5 pre-orders promising, <3% after 150 visitors kills.", rows: 6 },
  { key: "adBudgetMonthlyUsd", title: "Ad budget per month (USD)", help: "Default 0. Any campaign needs explicit approval with a hard cap (M4+).", rows: 1 },
  { key: "notifications", title: "Notifications", help: "Desktop notifications when a job is blocked or every harness is cooling down (email arrives in M3).", rows: 2 },
];

function Section({ s, section }: { s: Settings; section: (typeof SECTIONS)[number] }) {
  const action = saveSetting.bind(null, section.key);
  const value = JSON.stringify(s[section.key], null, 2);
  return (
    <div className="panel panel-body" id={section.key}>
      <h2 style={{ marginTop: 0 }}>{section.title}</h2>
      <p className="small muted">{section.help}</p>
      <ActionForm action={action}>
        <textarea name="value" defaultValue={value} rows={Math.max(section.rows ?? 4, Math.min(value.split("\n").length + 1, 30))} spellCheck={false} />
      </ActionForm>
    </div>
  );
}

export default async function SettingsPage() {
  const database = await db();
  const s = getSettings(database);
  return (
    <>
      <div className="page-head">
        <div>
          <h1>Settings</h1>
          <div className="subtitle">Stored in the database and read by the worker on every tick. Invalid values are rejected with the reason.</div>
        </div>
      </div>
      <div className="grid-2">
        {SECTIONS.map((section) => (
          <Section key={section.key} s={s} section={section} />
        ))}
      </div>
    </>
  );
}
