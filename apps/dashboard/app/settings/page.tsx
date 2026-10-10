import Link from "next/link";
import { Download, Smartphone } from "lucide-react";
import { getSettings, type SettingsKey } from "@oe/core";
import { edgeFromEnv, operatorMissing } from "@oe/stages";
import { saveSetting } from "../actions";
import { Callout, PageHeader, Status } from "../components/ui";
import { apkInfo } from "../../lib/apk";
import { db } from "../../lib/db";
import { ago } from "../../lib/format";
import { SettingsCard, type FieldSpec } from "./form";

export const metadata = { title: "Settings" };

const NAV = [
  ["identity", "Identity and publishing"],
  ["pipeline", "Pipeline"],
  ["spending", "Spending and limits"],
  ["worker", "Worker and notifications"],
  ["phone", "Phone app"],
  ["advanced", "Advanced"],
] as const;

export default async function SettingsPage() {
  const database = await db();
  const s = getSettings(database);
  const act = (...keys: SettingsKey[]) => Object.fromEntries(keys.map((k) => [k, saveSetting.bind(null, k)]));
  const init = (...keys: SettingsKey[]) => Object.fromEntries(keys.map((k) => [k, s[k]]));
  const missing = operatorMissing(s.operator);
  const edge = edgeFromEnv();
  const apk = apkInfo();
  const lan = Boolean(process.env.OE_DASHBOARD_TOKEN);

  const card = (title: string, keys: SettingsKey[], fields: FieldSpec[], extra: { description?: React.ReactNode; footerNote?: React.ReactNode; id?: string } = {}) => (
    <SettingsCard title={title} fields={fields} initial={init(...keys)} actions={act(...keys)} {...extra} />
  );

  return (
    <div className="page">
      <PageHeader title="Settings" description="Stored in the local database and read by the worker on every tick. Each card saves on its own; invalid values are refused with the reason." />
      <div className="settings-layout">
        <nav className="settings-nav" aria-label="Settings sections">
          {NAV.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>
        <div>
          <section className="settings-group" id="identity">
            <header>
              <h2>Identity and publishing</h2>
              <p>Who is asking for consent on your landing pages, and where approved pages go.</p>
            </header>
            {missing.length > 0 && (
              <Callout tone="warn" title="Required before you can publish">
                CASL requires your name, a contact email and a mailing address on every consent request. Missing: {missing.join(", ")}.
              </Callout>
            )}
            {card(
              "Operator identity",
              ["operator"],
              [
                { key: "operator", path: ["name"], label: "Name", type: "text", placeholder: "Your name or company", row: "who" },
                { key: "operator", path: ["email"], label: "Contact email", type: "email", placeholder: "you@example.com", row: "who" },
                { key: "operator", path: ["mailingAddress"], label: "Mailing address", type: "textarea", rows: 2, placeholder: "Street, city, province, postal code, country" },
                { key: "operator", path: ["brand"], label: "Brand", type: "text", optional: true, help: "Shown instead of your name in page headers. The consent text always names you." },
              ],
              { description: "Shown on every landing page, in the consent text and on the privacy page." },
            )}
            <div id="publishing">
              {card(
                "Publish target",
                ["publish"],
                [
                  {
                    key: "publish",
                    path: ["target"],
                    label: "Where approved pages go",
                    type: "choice",
                    options: [
                      { value: "cloudflare", title: "Cloudflare Pages", desc: "Live at <name>.pages.dev; visits and signups go to your edge Worker." },
                      { value: "local", title: "This dashboard", desc: "For testing: served at /sites/… on this machine only." },
                    ],
                  },
                ],
                {
                  footerNote: edge ? (
                    <Status tone="good">Edge connected</Status>
                  ) : (
                    <span>
                      Cloudflare isn&apos;t connected yet: add your token to <code>.env</code>, run <code>pnpm edge:setup</code>, then restart <code>pnpm dev</code>.
                    </span>
                  ),
                },
              )}
            </div>
            {card(
              "Third-party names",
              ["trademarks"],
              [{ key: "trademarks", path: [], label: "Never in a product name or subdomain", type: "tags", placeholder: "Type a name and press Enter", help: "Nominative use only (“works with X”). Each opportunity's competitor names are added automatically." }],
            )}
          </section>

          <section className="settings-group" id="pipeline">
            <header>
              <h2>Pipeline</h2>
              <p>How opportunities move from one stage to the next, and when a test counts as promising.</p>
            </header>
            {card(
              "Stage chaining",
              ["autoChain"],
              [
                {
                  key: "autoChain",
                  path: ["pitch"],
                  label: "Write a pitch page after Verify for",
                  type: "choice",
                  options: [
                    { value: "judged", title: "Every idea it judged", desc: "Recommended. Its kills too, so your eyes get the last word. One short run per idea, no web access." },
                    { value: "survivors", title: "Ideas it didn't kill", desc: "Passed, or left for your call. Fewer runs; kills stay text only." },
                    { value: "off", title: "None", desc: "Ideas wait as research only. You can still write a pitch from an idea's page." },
                  ],
                  help: "Rule kills (evidence rule, kill list, duplicates) never get one.",
                },
                { key: "autoChain", path: ["verifyToConcept"], label: "Start Concept when Verify passes", type: "switch", help: "Off by default: Concept starts when you choose Go deeper on a pitch." },
                { key: "autoChain", path: ["conceptToAssets"], label: "Write landing pages right after Concept", type: "switch", help: "On by default. Pages still wait for your approval before anything is published." },
                { key: "autoChain", path: ["video"], label: "Make a video for every new pitch", type: "switch", help: "On by default. One agent run per pitch (no web access), then a local render with ffmpeg; never published." },
              ],
            )}
            {card(
              "Pitch film music",
              ["videoMusic"],
              [
                {
                  key: "videoMusic",
                  path: ["provider"],
                  label: "Music for pitch films",
                  type: "choice",
                  options: [
                    { value: "fal", title: "Lyria 3 Pro (fal.ai)", desc: "Google's music model composes a track for each film from the agent's timed brief; the picture syncs to it. Uses FAL_KEY, $0.08 a track." },
                    { value: "elevenlabs", title: "ElevenLabs", desc: "Holds each section of the brief to its length. Needs ELEVENLABS_API_KEY in .env and a paid ElevenLabs plan (the free plan has no music API)." },
                    { value: "off", title: "Synth kit only", desc: "The agent scores the film itself with the built-in sound kit. No API call." },
                    { value: "fake", title: "Synthetic track", desc: "A stand-in track made locally, for trying the flow without spending credits." },
                  ],
                  help: "Without a key, or once today's tracks are used, films fall back to the synth kit. Repair runs reuse the track.",
                },
                { key: "videoMusic", path: ["maxPerDay"], label: "Tracks per day", type: "int", unit: "max", help: "Paid tracks generated per day (local time); later films that day use the synth kit." },
                { key: "videoMusic", path: ["usdPerMinute"], label: "Cost of a minute of music", type: "currency", unit: "/ min", help: "ElevenLabs only: what your plan pays per minute ($0.15 on the API price list). fal is counted at its list price." },
                { key: "videoMusic", path: ["model"], label: "ElevenLabs model", type: "text", placeholder: "music_v2_5", help: "music_v2_5 by default; music_v1 uses the older plan format." },
              ],
            )}
            {card(
              "Pitch film media",
              ["videoMedia"],
              [
                {
                  key: "videoMedia",
                  path: ["provider"],
                  label: "Images and sound effects for pitch films",
                  type: "choice",
                  options: [
                    { value: "fal", title: "fal.ai", desc: "Krea 2 images (with cutouts and depth maps) and sound effects, which the agent orders from its studio while it makes the film. Needs FAL_KEY in .env." },
                    { value: "off", title: "None", desc: "Films are made in code: shapes, type, WebGL and the synth kit. No API call." },
                    { value: "fake", title: "Stand-ins", desc: "Local placeholder images and sounds, for trying the flow without spending anything." },
                  ],
                  help: "The studio checks every order against the film's budget before anything is made. Repair runs and failovers reuse what was made.",
                },
                { key: "videoMedia", path: ["budgetUsd"], label: "Budget per film", type: "currency", unit: "max", row: "m", help: "Everything generated for one film, music included. Never above $0.20." },
                { key: "videoMedia", path: ["maxUsdPerDay"], label: "Per day", type: "currency", unit: "max", row: "m", help: "Generation stops for the rest of the day (local time) once reached." },
              ],
            )}
            {card(
              "Pitch film studio",
              ["videoStudio"],
              [
                {
                  key: "videoStudio",
                  path: ["brief"],
                  label: "Find the film in its own run",
                  type: "switch",
                  help: "On by default. A Film brief run finds the film (the concept, its form, the hook, the turn) and the Video run builds it, so each can have its own model on the Harnesses page (a strong one for the brief, a cheaper one to build). Off: one session finds and builds the film.",
                },
                {
                  key: "videoStudio",
                  path: ["maxRenders"],
                  label: "Renders per film",
                  type: "int",
                  unit: "max",
                  help: "The agent renders its film whenever it wants to see it (frames of the real MP4) and refines it until it is done. Each render takes a minute or more of this machine; this caps them. The final render doesn't count.",
                },
              ],
            )}
            {card(
              "Default test plan",
              ["testThresholds", "maxConcurrentTests"],
              [
                { key: "testThresholds", path: ["minVisitors"], label: "Sample size", type: "int", unit: "visitors", row: "a" },
                { key: "maxConcurrentTests", path: [], label: "Tests at once", type: "int", unit: "max", row: "a" },
                { key: "testThresholds", path: ["promisingSignupRate"], label: "Promising at", type: "percent", row: "b" },
                { key: "testThresholds", path: ["promisingPreorders"], label: "…or pre-orders", type: "int", unit: "orders", row: "b" },
                { key: "testThresholds", path: ["killSignupRate"], label: "Kill below", type: "percent", row: "c" },
                { key: "testThresholds", path: ["killAfterVisitors"], label: "…after", type: "int", unit: "visitors", row: "c" },
              ],
              { description: "Concept uses these unless it has a reason to be stricter. Each plan locks when its test starts." },
            )}
            {card(
              "Evidence rule",
              ["evidence"],
              [
                { key: "evidence", path: ["minSources"], label: "Verified sources needed", type: "int", unit: "sources", row: "e" },
                { key: "evidence", path: ["maxAgeDays"], label: "Published within", type: "int", unit: "days", row: "e" },
              ],
              { description: "Guardrail 7: anything without enough recent, verified sources is killed with a logged reason." },
            )}
            {card(
              "Verify score bar",
              ["verifyBar"],
              [
                {
                  key: "verifyBar",
                  path: [],
                  label: "Verified at or above",
                  type: "number",
                  unit: "of 5",
                  help: "The overall of Verify's corrected scores, the score on each card. Below it, an opportunity is killed with its weakest scores as the reason; you can revive it.",
                },
              ],
              { description: "Ideas with no proven fatal flaw are decided by their corrected scores against this bar. A score change only counts with a reason." },
            )}
            {card(
              "Verify calibration",
              ["verifyCalibration"],
              [
                { key: "verifyCalibration", path: ["maxKillRate"], label: "Flag a harness that kills more than", type: "percent", row: "vc" },
                { key: "verifyCalibration", path: ["minSample"], label: "Once it has judged at least", type: "int", unit: "candidates", row: "vc" },
                { key: "verifyCalibration", path: ["window"], label: "Looking at its last", type: "int", unit: "judgments", help: "Evidence-rule kills are facts about the sources and don't count. See Coverage → How Verify judges." },
              ],
              { description: "A verifier that kills almost everything is miscalibrated. You get a notification and a “Needs you” item when one crosses the line." },
            )}
            {card(
              "Scouting",
              ["killList", "dedupeThreshold", "scoutSchedule"],
              [
                { key: "killList", path: [], label: "Kill list", type: "tags", placeholder: "An idea Scout must never propose", help: "Candidates matching an entry are killed automatically." },
                { key: "dedupeThreshold", path: [], label: "Duplicate when similarity reaches", type: "number", unit: "0–1", help: "Title and one-liner similarity above which a new candidate counts as a duplicate (default 0.6)." },
                { key: "scoutSchedule", path: ["enabled"], label: "Run Scout on a schedule", type: "switch" },
                { key: "scoutSchedule", path: ["intervalDays"], label: "Every", type: "int", unit: "days" },
              ],
            )}
          </section>

          <section className="settings-group" id="spending">
            <header>
              <h2>Spending and limits</h2>
              <p>Hard caps on agent spend and run size. Subscription harnesses are limited by their own quota.</p>
            </header>
            {card(
              "Agent spend caps",
              ["spendCaps", "applyUsdCapsToSubscription"],
              [
                { key: "spendCaps", path: ["perRunUsd"], label: "Per run", type: "currency", row: "caps" },
                { key: "spendCaps", path: ["perDayUsd"], label: "Per day", type: "currency", row: "caps" },
                { key: "spendCaps", path: ["perMonthUsd"], label: "Per month", type: "currency", row: "caps" },
                {
                  key: "applyUsdCapsToSubscription",
                  path: [],
                  label: "Count subscription (notional) USD toward these caps",
                  type: "switch",
                  help: "Off by default: a Pro or ChatGPT plan reports a notional price that isn't money you spend.",
                },
              ],
              { description: "Applied to real USD from API-billed harnesses. Reaching a cap pauses those harnesses until it resets." },
            )}
            {card(
              "Ad budget",
              ["adBudgetMonthlyUsd"],
              [{ key: "adBudgetMonthlyUsd", path: [], label: "Per month", type: "currency", help: "Paid ads are off at $0. Every campaign still needs your approval with a hard cap (M4)." }],
            )}
            {card(
              "Per-stage run limits",
              ["stageLimits"],
              [{ key: "stageLimits", path: [], label: "Limits for each agent run", type: "stage-limits", help: "A run that hits a limit stops; the job may fail over to another harness." }],
            )}
          </section>

          <section className="settings-group" id="worker">
            <header>
              <h2>Worker and notifications</h2>
            </header>
            {card(
              "Worker",
              ["worker", "edgeSyncIntervalSec"],
              [
                { key: "worker", path: ["concurrency"], label: "Jobs at once", type: "int", row: "w" },
                { key: "worker", path: ["perHarnessConcurrency"], label: "Per harness", type: "int", row: "w", help: "Default; each harness can have its own limit on the Harnesses page." },
                { key: "worker", path: ["maxFailures"], label: "Failures before giving up", type: "int", row: "w" },
                { key: "edgeSyncIntervalSec", path: [], label: "Edge sync while a test is live", type: "seconds", help: "How often the worker pulls visits and signups from the edge (minimum 10 s)." },
              ],
            )}
            {card(
              "Notifications",
              ["notifications"],
              [{ key: "notifications", path: ["desktop"], label: "macOS notifications", type: "switch", help: "When a job is blocked, every harness is cooling down, or an approval is waiting. Email arrives in M3." }],
            )}
          </section>

          <section className="settings-group" id="phone">
            <header>
              <h2>Phone app</h2>
              <p>Pitches, reels and decisions in your pocket: an Android app around this dashboard, with haptics, reached over Tailscale or your Wi-Fi.</p>
            </header>
            <div className="card phone-app">
              <span className="phone-app-icon" aria-hidden>
                <Smartphone />
              </span>
              <div className="stack-sm" style={{ minWidth: 0, flex: 1 }}>
                <div className="row" style={{ gap: 8 }}>
                  <strong>Android</strong>
                  {apk ? <Status tone="good">Built {ago(apk.builtAt)} · {Math.max(1, Math.round(apk.size / 1024))} KB</Status> : <Status tone="muted">Not built yet</Status>}
                  {!lan && <Status tone="warn">LAN access is off</Status>}
                </div>
                <ol className="small muted phone-steps">
                  <li>
                    On this computer: <code>pnpm android:build</code>{apk ? " (again after updates)" : ""}.
                  </li>
                  <li>
                    {lan ? "Your phone is paired: open this page on it and tap Download." : <>Set <code>OE_DASHBOARD_LAN=1</code> in <code>.env</code>, restart <code>pnpm start</code>, and pair your phone with the link it prints.</>}
                  </li>
                  <li>Install it (allow your browser to install apps once), open it, and paste the same pairing link, or open the app link <code>pnpm start</code> prints.</li>
                </ol>
              </div>
              {apk && (
                <a className="btn primary" href="/download/android" download>
                  <Download aria-hidden />
                  Download
                </a>
              )}
            </div>
          </section>

          <section className="settings-group" id="advanced">
            <header>
              <h2>Advanced</h2>
              <p>
                Raw JSON for the harness definitions and stage routing. The priority order and models are easier to change on the <Link href="/harnesses" className="link">Harnesses</Link> page.
              </p>
            </header>
            {card(
              "Stage routing",
              ["stageOverrides"],
              [{ key: "stageOverrides", path: [], label: "Per-stage priority and cross-checks", type: "json", rows: 6, help: 'Per stage: {"harness": "codex", "fallback": false} to choose its harness (easier on the Harnesses page), {"priority": [...]} for a different order, {"preferDifferentFromStage": "scout"} for the Verify cross-check.' }],
            )}
            {card(
              "Harness definitions",
              ["harnesses"],
              [{ key: "harnesses", path: [], label: "Every harness", type: "json", rows: 18, help: "enabled, billing (auto | subscription | api), optional daily USD and token caps, cooldowns, and the adapter definition (model, command, error patterns, auth variable names)." }],
            )}
          </section>
        </div>
      </div>
    </div>
  );
}
