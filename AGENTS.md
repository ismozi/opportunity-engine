# AGENTS.md — project instructions (single source of truth)

This file is the only place project instructions live. `CLAUDE.md` and `GEMINI.md` just import it.
Never put instructions in a tool-specific file only.

## Read first
1. `SPEC.md` — the product spec. Guardrails in section 2 are non-negotiable.
2. `PROGRESS.md` — the handoff log: current milestone, checklist, decisions, known issues, exact next steps.
3. `git log --oneline` — small commits, one per working step.

Work one milestone at a time (SPEC section 9). Stop after each milestone for human review.

## Commands (everything runs through pnpm; no harness-specific machinery)
| Command | What it does |
| --- | --- |
| `pnpm install` | Install deps (pnpm 12, Node >= 22.12) |
| `pnpm test` | All tests (vitest). Never spends tokens: agents are replaced by the `fake` adapter |
| `pnpm typecheck` | `tsc --noEmit` in every package |
| `pnpm start` | Build, then worker + production dashboard (http://127.0.0.1:3000) on `data/oe.sqlite`: the user's everyday stack and the one phones use |
| `pnpm start:demo` | Same on `data/demo.sqlite` with fake harnesses (what `pnpm android:check` should run against) |
| `pnpm dev` | Worker + dashboard dev server against `data/oe.sqlite` with real harnesses (recompiles; slow on a phone) |
| `pnpm dev:demo` | Same, but against `data/demo.sqlite` with two fake harnesses (no tokens) |
| `pnpm worker` / `pnpm dashboard` | Run one process only |
| `pnpm demo:m1`, `pnpm demo:m2`, `pnpm demo:reels` | Scripted, non-interactive acceptance demos on fakes; print PASS/FAIL per criterion |
| `pnpm demo:data` | Replace `data/demo.sqlite` with a realistic pipeline for `pnpm dev:demo` (stop it first) |
| `pnpm landing:gallery [--checks] [--legacy] [--serve]` | Render the sample agent pages (`fixtures/landing/`) into `data/landing-gallery/`; `--checks` runs the code checks, `--legacy` adds the old template samples, `--serve` on :3300 |
| `pnpm video:render <dir> [--stills t1,t2] [--check] [--pitch N] [--music elevenlabs\|fake\|<file>] [--media fal\|fake]` | Render a video composition folder (`fixtures/video/<name>/`: output.json + video/) to `data/videos/`; `--stills` PNGs, `--check` checks only, `--pitch` attaches it to a pitch as a hand-made Video job, `--music` the track for a film with a music brief (elevenlabs is a paid call), `--media` the images and sounds of a folder with a treatment.json (fal is paid, within the film budget) |
| `pnpm android:build [--debug]` | Build the Android app into `data/android/opportunity-engine.apk` (no Gradle; needs JDK 17 + SDK 35, see `apps/android/README.md`); `--debug` a debuggable `-debug.apk` whose WebView adb can inspect |
| `pnpm android:check [--url U] [--pair T] [--no-install] [--only light\|dark]` | Install the debug app on the emulator/phone and drive it with real touches: every screen fits with no errors (light, dark), tabs, back, first look, reels, offline recovery; frame times; screenshots in `data/android-check/` |
| `pnpm browser:install` | Download the headless Chromium the page checks use (once per machine; the user's call, ~100 MB) |
| `pnpm edge:dev` | The edge Worker in `wrangler dev` (workerd + local D1, port `OE_EDGE_PORT` or 8787) |
| `pnpm edge:setup [--dry-run]` | One-time Cloudflare setup on the **user's** account. Only the user runs it (it needs their token) |
| `pnpm db:migrate` / `pnpm db:seed` | Apply migrations / insert SPEC section 10 seed (idempotent) |
| `pnpm db:generate` | Regenerate SQL migrations after editing `packages/core/src/db/schema.ts` |
| `pnpm build` | Production build of the dashboard (type-checks it too) |
| `pnpm fixtures:capture <runId> [kind]` | Save a real run's (redacted) error output as a classifier test fixture |
| `pnpm record:run <name> <jobId…>` | Export real job(s) as a fake-adapter recording (`fixtures/recordings/<name>.json`) |

## Architecture
```
packages/runner   Harness abstraction (SPEC 4). AgentRunner interface + adapters (claude-code, codex, opencode, fake),
                  allow-listed subprocess env, error classification, redaction. No DB dependency.
packages/core     SQLite via Drizzle (schema, migrations), zod schemas for every stage's I/O,
                  pipeline state machine, table-backed job queue, settings, budget/caps, evidence rule,
                  Verify's kill rules and calibration, dedupe, notifications, seed.
packages/stages   One module per stage (scout, verify, pitch, video, concept, assets, design, audit, test-connection) + the
                  engine that selects a harness, runs it, streams events to the DB, validates output (zod + the
                  stage's `validate`: honesty lint, the code checks on pages), repairs once, fails over, and applies
                  the state transition atomically. Never imports a specific adapter. Also `src/landing/`: agent pages
                  (`page.ts` renderer + `PAGE_CONTRACT`, `static/oe.js`, `fonts.ts`, `csp.ts`, `checks.ts` code checks
                  in headless Chromium, `site-dir.ts`), the old template kept for older bundles (`render.ts`,
                  `theme.ts`, art directions), and the non-agent `publish` task, deployers and edge client
                  (`src/publish.ts`). `src/video/`: the motion-video runtime (`static/oe-video.js`) and renderer
                  (`render.ts`: headless Chromium frames + Web Audio score + ffmpeg → MP4), the film studio the agent works with
  (`studio.ts` + `static/film.cjs`, state in `film.ts`), the WebGL kit (`static/oe-fx.js` on
  three.js) and generated media (`media.ts`: fal.ai images and sounds, prices, cache, the per-film budget).
apps/worker       Polls jobs and runs them through the engine. Recovers stale jobs; pulls edge data (sync).
apps/dashboard    Next.js 16 (app router), localhost only. Reads/writes the same SQLite DB via @oe/core.
apps/android      The phone app: a WebView shell around the dashboard (Java, no AndroidX, built by build.sh).
infra/edge        Cloudflare Worker + D1: cookieless events, waitlist, survey, unsubscribe/delete, authenticated
                  sync. `src/app.ts` runs on workerd; `src/local.ts` serves the same code on SQLite for tests/demo.
prompts/*.md      Harness-neutral stage prompts (versioned by content hash).
fixtures/         Fake-adapter recordings, sample agent pages (`landing/<name>/`), pages that must fail the checks
                  (`pages-bad/`), the old template's samples (`landing-template/`), sample films (`video/<name>/`).
scripts/          demo, db, fixture and edge-setup tooling.
```
Dependency direction: `runner` ← `core` ← `stages` ← `worker`/`dashboard`. Stages get runners from a registry
passed in at runtime; only `packages/runner/src/registry.ts` and the apps know concrete adapters.

Runtime data:
- DB: `OE_DB_PATH` (default `data/oe.sqlite`, gitignored).
- Agent workdirs: `OE_RUNS_DIR` (default `~/.opportunity-engine/runs`). They are deliberately **outside this repo**,
  so agents never auto-load this file or `CLAUDE.md` during pipeline runs.
- Rendered sites: `OE_SITES_DIR` (default `data/sites/<testId>`). Rendered videos: `OE_VIDEOS_DIR` (default
  `data/videos/job-<id>.mp4` + `.jpg` poster); ffmpeg from `OE_FFMPEG_PATH` or the PATH. Edge: `OE_EDGE_URL` + `OE_EDGE_SECRET` in `.env`;
  `pnpm dev:demo` serves an in-process edge on 8788 (`data/demo-edge.sqlite`); `pnpm edge:dev` keeps its D1 state in
  `data/edge-local`.

## Conventions
- TypeScript strict, ESM, extensionless relative imports, `import type` for types (`verbatimModuleSyntax`).
- Packages export TS source directly (no build step). Apps run with `tsx`; Next uses `transpilePackages`.
- Validate every external input with zod: agent outputs, recordings, settings, form data.
- Prompts in `prompts/` must never name a specific tool or harness, and must end with the output contract
  ("Write exactly one JSON file to `{output_path}` matching this schema: …").
- Secrets live only in `.env`. Never put them in prompts, logs, DB rows, generated files, or the UI. Agent
  subprocesses get an allow-listed environment (`packages/runner/src/env.ts`). Persisted text goes through
  `redact()`.
- Separate Claude subscriptions (2026-10-14): `definition.claude` holds `configDir` + optional `proxyEnv` (env name only;
  the URL lives in `.env`). `buildClaudeEnv()` is shared by detection, runs and `pnpm claude:profile`; it requires
  a proxy if configured, removes inherited auth/endpoint/bypass overrides, and rejects conflicting profile `settings.json`
  env values. Normal connection is the default; `pnpm claude:setup --direct` removes staged proxy references.
  Setup stages the second harness disabled without changing mine; `--activate` requires two saved subscription
  logins before applying both, with no IP lookup or distinct-IP gate. `pnpm claude:profile mine|second` are the
  friendly launcher aliases (the historical `claude-gf` id remains for compatibility). Independent ids preserve
  separate quotas/cooldowns; never copy credentials between profiles or persist proxy URLs in settings.
- Claude pair activation orders primary → second → remaining harnesses and turns fallback on for active stages
  pinned to either Claude account; other stage choices stay unchanged. `recordDetect()` clears only auth cooldowns:
  login checks never erase quota/rate-limit reset times. The default ~/.claude profile omits `CLAUDE_CONFIG_DIR`
  to reuse the existing macOS Keychain entry; custom profiles set it explicitly (even explicitly selecting ~/.claude
  changes the Keychain scope in Claude 2.1.296).
- Harness routing: `stageHarnessOrder()` / `harnessConcurrency()` (`packages/core/src/settings.ts`) feed
  `selectHarness()`. A harness chosen for a stage (`stageOverrides[stage].harness`, set on the Harnesses page) wins
  over the priority order. "Run scout ×N" (`requestScouts()`) starts parallel Scouts, each
  steered to its own share of mechanism families (`{parallel_runs}`).
- Claude Code's advisor (`--advisor`): `advisor` sits next to `model`/`effort` (harness default and per stage,
  `modelFor()`); `"off"` sets `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1`. Pairings come from the docs' table
  (`CLAUDE_ADVISOR_CHOICES`, `ModelChoice.advisors`): keep it in step with https://code.claude.com/docs/en/advisor.
- Every state change goes through `transition()` in `packages/core/src/state-machine.ts` (it logs actor + reason).
- Scout discovers and checks the research in one session (2026-10-12). The human is the second opinion in Reels;
  never queue an independent Verify agent. `ResearchedScoutOutputSchema` requires `research` on each candidate:
  checked sources (actual dates, date evidence, claim support and exact quotes), case for, competition verdict,
  wedge check and concerns, with final scores on the candidate. Legacy `CandidateSchema`/`ScoutOutputSchema` and
  stored Verify results stay readable; the retired Verify module supports historical decision tests only.
- The worker re-fetches every distinct source in Scout validation, without tokens and outside the apply transaction;
  `run.extra.sourceChecks` carries the results into the atomic application. HTTP definitive misses override the
  agent; bot blocking stays inconclusive. The evidence rule still requires enough recent supporting sources.
  `assessScoreBar()` applies final Scout scores with the retained `settings.verifyBar`, and `MIN_COMPETITION_GAP` /
  `NO_WEDGE_GAP` enforce the wedge. Score/wedge kills are agent judgments and revivable; system rule kills stay final.
- Verify requests/retries are refused; the scheduler cancels pending queued/blocked/paused Verify jobs without an
  agent, and the engine rejects direct Verify execution. Historical results, source checks, jobs and decisions
  are preserved. Do not reintroduce Verify into routing, model, run-limit or review controls.
- The market constraint is `testable_market` (local is fine, but a landing page must reach its customers online);
  "global market" was dropped on 2026-10-07 (old checks show under `LEGACY_CONSTRAINT_KEYS`).
- `judge_it_myself` (2026-10-12): the user must be able to use or judge each idea themselves, with no expertise or
  specific situation (condition, trade, status, life event, device, hobby). Not a profile of the user's interests:
  they declined one to avoid biasing Scout. Required on new Scout research, optional on stored outputs.
- Scout aims for 3–5 researched survivors but accepts 1–2 honest survivors. Empty batches remain invalid, but an
  empty batch with a rejected shortlist skips the repair (`onInvalidOutput` in `stages/scout.ts`): the attempt counts
  as a failure and the job retries fresh. Scout's memory of rejections (`packages/core/src/scout-memory.ts`, 2026-10-12,
  the user's call: "retries should have the updated memory") is `payload.rejected` on invalid attempts plus the
  `result.shortlist` of finished jobs, fed to `{rejected_ideas}` (this job's first, then the most recent 100, minus
  titles that became opportunities). No table of its own. Other invalid outputs get the repair, which uses `prompts/scout-repair.md`, the full original task context and the Scout web-only policy to continue
  research, fetch missing evidence or find replacements. Keep the existing per-run limits and failure cap; other
  stages retain offline structural repair. Never pad a batch with rejected ideas.
- Scout starts from capabilities as well as needs: at least a third of a batch of 3–5 has `lens` "capability"
  (`MIN_CAPABILITY_SHARE`). Keep the prompt's list of repeated patterns (letter→appeal co-pilots, shutdown rescues,
  condition companions, rule navigators) as defaults to avoid; add to it when real runs converge on a new one.
- Scout looks for full consumer products (`consumer_app` shape), not small tools: at least half the candidates in a batch of 3–5
  are consumer apps (`MIN_CONSUMER_SHARE`), with no per-shape cap on them. It spreads out by community and by the other
  shapes (`packages/core/src/schemas/shapes.ts`, `scoutBreadthErrors()`): one candidate per community, at most two of
  any other shape. Size is scored (`revenue_ceiling` on `REVENUE_CEILING_SCALE`, under $1k to over $100k a month,
  injected into the Scout prompt (and retained legacy Verify prompt); `overallScore()` keeps old rows' overall). Keep the prompt's "don't skip
  the obvious; check it" ("avoid the obvious" pushed real runs into ever-smaller niches) and its paragraph on how much
  one developer with AI coding agents builds. There is no first-revenue deadline (dropped 2026-10-05; old checks show
  under `LEGACY_CONSTRAINT_KEYS`), and the MVP limit is `MVP_MAX_DEV_DAYS` (injected as `{mvp_days}`): a test keeps
  prompts free of both old limits.
- Your taste steers Scout (`packages/core/src/taste.ts`, table `idea_feedback`): one like/dislike per opportunity,
  given on its research details or in Reels (`TasteButtons` in client.tsx, `setTasteAction`). It is about the
  kind of opportunity, not the page or the film, and it's separate from Validate / Pass. Scout's `{taste}`
  (`tasteSection()`) lists the liked and disliked ideas (the 20 most recent of each) and where they lean, and pushes
  harder as verdicts add up (`TASTE_THRESHOLDS`: early, clear from 5, strong from 15; strong keeps at most one
  exploration). Taste comes before "prefer the least-tested families"; the breadth rules (`scoutBreadthErrors()`) still
  apply.
- Stages must be idempotent: outputs are applied in one DB transaction keyed by job id.
- Verify CLI flags against the installed CLI's `--help` before changing an adapter; record what you checked in
  PROGRESS.md.
- Dates: store ISO strings (UTC timestamps; `YYYY-MM-DD` for publication dates). "Per day" caps use local time.
- Dashboard = Next.js 16, newer than most agents' training data (params are Promises, `proxy.ts` replaced
  `middleware.ts`, synchronous SQLite reads need `await connection()` — use `db()` from `apps/dashboard/lib/db.ts`).
  Read the matching guide in `apps/dashboard/node_modules/next/dist/docs/` before changing dashboard code.
  `agentRules: false` in next.config stops Next from generating a nested AGENTS.md/CLAUDE.md; keep it that way.
- The dashboard is localhost-only unless the user opts in with `OE_DASHBOARD_LAN=1`: then `scripts/serve.ts` binds
  0.0.0.0 and `proxy.ts` lets in private-network hosts only with the pairing cookie (`lib/lan.ts`, tested in
  `apps/dashboard/test`). Private means RFC 1918 IP literals, Tailscale's 100.64.0.0/10 and `.local` names; never a
  domain name (`*.ts.net` included: DNS rebinding). Keep loopback the default, keep the token check, and never accept
  a non-private Host.
- Telemetry stays off (`NEXT_TELEMETRY_DISABLED=1` in `apps/dashboard/scripts/serve.ts` and the build script, `send_metrics: false` for wrangler).

### Dashboard UI
- One design system in `apps/dashboard/app/globals.css`: tokens on `:root` (light) with dark values under both the
  `prefers-color-scheme` query and `[data-theme="dark"]`. Components use the tokens, never raw hex colors.
- Building blocks: `app/components/ui.tsx` (server-safe presentational pieces), `client.tsx` (dialogs, menus,
  toasts, action buttons), `shell.tsx` (sidebar, ⌘K palette, notifications, kill switch), `charts.tsx` / `data.tsx`
  (charts), `markdown.tsx` (agent drafts rendered as React elements, never HTML). Labels and status semantics live in
  `lib/meta.ts`. Reuse these before writing new markup.
- Color carries meaning only: status colors (`--good/--warn/--crit/--info`) always come with an icon or a label;
  chart colors come only from the validated `--series-*`, `--ord-*` and `--seq-*` tokens. If you change them, re-run a
  palette validator (CVD separation, contrast against both surfaces) and record it in PROGRESS.md.
- Every screen answers "what do I do next?": empty states explain and offer the next action; destructive actions
  confirm in a dialog (Kill/Park ask for the logged reason); results surface as toasts.
- Pipeline (2026-10-12, the user's call): a board only (no table view), Running now first, then Needs you. Only
  verified ideas are on it (VERIFIED onward; the archive holds killed/parked ideas that once reached VERIFIED):
  DISCOVERED is old research and revived ideas, and lives on the Ideas page. No Verify-era items (score bar, "your
  call", same-harness check) on this screen. Needs you items are dismissable (`dismissAttentionAction`,
  `settings.dismissedAttention`, Undo in the toast; ids name their content so a changed item shows again, and the
  nav counts skip dismissed ones). Sections and board columns collapse (`Fold` in client.tsx, remembered per device).
- Client components ("use client") must not import runtime code from `@oe/core` (type-only imports are fine), and
  only receive serializable props: pass rendered icons (`icon={<RefreshCw />}`), never icon components. Server
  actions can be passed.
- Check UI changes in a browser in light and dark, at desktop width and at 375 px, before committing.
- Feel (`app/components/feel.tsx`): `haptic()`, `burst()`, `CountUp`, pull-to-refresh, system bars. Decisions and
  wins get a haptic and a visible answer; motion uses `--spring`/`--spring-soft` and stays off under reduced motion.
  Never make an action easier to trigger than its button: a swipe does exactly what its button does (same reason
  prompts, same confirmations).
- Phone chrome (≤ 900 px): five direct tabs (`TABS` in shell.tsx): Reels, Pipeline, Ideas, Jobs, Harnesses.
  The mobile header has an icon-only Run Scout action at top left (1–5 runs, then explicit confirmation) and a
  Settings gear at top right; no header on Reels, including its empty state. Settings is a grouped hub for Budget,
  Coverage, Prompts and `/settings/[section]` preferences. Harnesses has Connections, Stages, Parallel and Permissions
  views; unfinished forms stay mounted across them. Decisions sit inside the reel. Fixed bottom UI pads with `env(safe-area-inset-bottom)` and the page
  pads with `--tabbar-h` + `--dock-h`. Screen transitions: `app/template.tsx` (`nav-tab`, `nav-forward`, `nav-back`
  transition types on links and `router.push`).
  Phone navigation is icons only (`TabIcon`): outlines become solid when active, with no highlight pill, underline or
  visible labels; accessible names stay on every control. Jobs is a compact tappable list: stage, idea, status, time.
  Logs, models, harnesses and retry controls belong on its detail screen, with no horizontal table on the list.
- Tab caching: Next's `cacheComponents` preserves recent screens with Activity; SQLite remains request-bound inside
  the root Suspense, never a server `use cache`. `TabLink` remembers each tab's last query and `TabScroll` restores
  its window position (session memory only). Hidden screens keep state but clean up effects: pause media, close native
  dialogs, stop polling and release global styling (`data-reels`), so cached Reels cannot affect another screen.
- The Android app (`apps/android`) loads only the paired dashboard's origin and exposes `window.OEApp` (`haptic`,
  `bars`) to every frame, agent pages included: keep the bridge to harmless calls, never data or navigation.

### Reels first; Pitch pages after validation
- The main workflow is Scout (discovery + checked research) → Film brief + Video → human Validate/Pass in Reels → Pitch → Concept →
  Assets → test. Only research passes automatically get films (`autoChain.video`); rule kills and judgment kills get
  no new automatic film or page. Legacy judgment-kill reels remain revivable with a reason.
- Films and decisions belong to opportunities, without requiring a pitch (`videos.pitch_id` is nullable for new
  films; the old links remain). `idea_reviews` records the human pipeline decision separately from `idea_feedback`
  (Scout taste) and `videos.liked_at` (one favourite version per brief). Migration 0010 preserves old decisions.
- `validateIdea()` in `packages/stages/src/first-look.ts` rechecks the evidence rule, revives a judgment kill only
  with a reason, and queues one Pitch. Pitch uses the same agent, prompt, offline sandbox, checks and digest as
  before, then queues Concept only after a clean page. Concept 1 and its Assets start from that page. Legacy pages
  can be reused on validation. `cannotPitch()` and `requestConcept()` prevent bypasses; old `autoChain.pitch` and
  `verifyToConcept` settings are read for compatibility but ignored. `passOnIdea()` logs a human kill/reason and
  cancels pending page/concept work. Passed or stale page results never apply.
- A pitch is a preview: never published, no approval, no deployer path, no audit. It is an agent-written page like a
  test page (`site/` + `PageLandingSchema`, stored in `pitches.site_json`), held to the same code checks and lint, and
  shown sandboxed. Its policy has no web access. Don't add a way to publish a pitch: a test page is always a concept's
  bundle behind the publish gate.
- `prompts/assets.md`, `prompts/pitch.md` and `prompts/design.md` share four page sections word for word ("What the
  page must say", "Honesty rules", "Design it for these people", "How the page is built"); `prompts.test.ts` checks
  it. Change them together.
- Every page is designed from its own product and people (the shared "Design it for these people" section): no house
  style, no comparison with other pages. When real runs converge on a look, name it there as a default to avoid.
- The digest (`PitchDigestSchema`) is for the user, never on the page. Its signals must cite one of the idea's
  source URLs; `checkDigest()` drops any other with a warning (no repair run). The brief beside a pitch
  (`apps/dashboard/lib/first-look.ts`) is derived from stored data: viewing never runs an agent.
- Pitch detail pages show research and progress only, with a link to Reels; no film player or landing-page iframe.
  The checked page is stored for Concept/Assets and remains behind the existing preview/publish protections.

### Private idea chats
- Idea and Pitch details open `/opportunities/<id>/chat` (thread selected in `?thread=`). `idea_chats` and
  `idea_chat_messages` persist local conversations; migration 0011. The full-screen chat owns its history drawer,
  model picker, scroll and keyboard-safe composer; global tab chrome and pull-to-refresh are hidden on this route.
- `idea_chat` runs through the existing worker/engine with no web or shell, writing only output.json. Each question
  snapshots saved idea/research/source data and full bounded history, never visitor data, credentials or page code.
  All persisted text is redacted. Chat makes no pipeline transitions and stays out of the opportunity's next-step box.
- `payload.chatHarness` keeps the explicit agent selection while honoring caps, cooldowns and concurrency; unlike
  connection-test pinning, it never bypasses availability. `modelOverride` selects the model; explicit models use
  their own reasoning/advisor defaults. Model changes apply to the next send/retry. Demo chat accepts fake agents only.
- Client UUIDs dedupe uncertain sends; one pending reply per chat. Stop cancels/aborts the job. Retry creates a new
  job and rebinds the latest user message so a stopped process cannot overwrite it. Generic Jobs Retry refuses chats;
  their detail links back to the conversation. Engine cancellation checks preserve cancelled jobs before application.
- `pnpm demo:chat` is the fake-only acceptance suite. No live model validation is needed for UI checks.

### Idea films
- Inspiration (`/inspiration`, `packages/core/src/inspiration.ts`, migration 0012) is a private, manually curated
  reference library. The Chrome companion (`apps/bookmark-extension`) reads the rendered X Bookmarks page on
  explicit import clicks, scrolls in bounded passes and delivers it through same-window messages to the local
  dashboard. No paid API, cookies, hidden X state, background sync or agent call. Validate imported data with zod;
  only `pbs.twimg.com` / `video.twimg.com` HTTPS media URLs are allowed. Imports are additive and preserve saved
  selections and redacted notes. Blob videos link to X for picture/sound. The extension only accepts top-frame
  requests from loopback `/inspiration`; do not add access to private LAN origins or preview frames. The phone
  browses the shared DB via Settings → Inspiration. **Do not feed the library to film agents yet**: steering is
  a later user-reviewed milestone. `pnpm demo:inspiration` exercises the core/companion with no live X access.
- **Video Editing** (`video_edit`, `prompts/video-edit.md`): Reels' ⋯ → Edit this version mode pauses playback for notes,
  with optional circles. Every note has `at_sec` in the source video's time; its circle is a normalized ellipse
  bounding box, independent of player size. Apply binds the notes to that exact source version and queues one job
  per opportunity (shared with Film brief/Video). The job starts with its saved composition, metadata, generated media
  and track; `feedback/notes.json` and extracted source PNGs with circles are read-only. It uses the same studio
  and validation as Video, with its own harness/model on Harnesses, and replaces the current film only after a
  clean render; a newer current video or changed research wins. Feedback is redacted before persistence. The four shared film prompt
  sections below also stay word for word in `video-edit.md`.
- Every Scout research pass gets a short vertical motion film (`settings.autoChain.video`, on by default): Scout queues a
  film (`requestFilm()`, `packages/stages/src/videos.ts`; one active film job per opportunity). The agent
  (`prompts/video.md`, `stages/video.ts`) reads the product card (`product.json`, read-only) and writes a composition
  into `video/` (HTML/CSS/JS/SVG, same bundle limits as pages) plus `VideoOutputSchema` metadata (form, visual anchor,
  look, tempo, storyboard, caption, brief). No web access.
- **The Film brief finds the film; the Video job builds it** (`settings.videoStudio.brief`, on by default since
  2026-10-10; stage `film_brief`, `prompts/film-brief.md`, `stages/film-brief.ts`, `FilmBriefSchema`). The user found
  films made start to finish by a cheaper model generic, so the creative call is its own stage with its own harness
  and model on the Harnesses page: `requestVideo()` queues a `film_brief` job; it reads the product card, pitches three
  concepts (one from the dealt form, one from a wild card, one of its own; the swap/first-idea/world/repost/sale tests)
  and writes the brief (form, formal rule, anchor, hook, turn, signature shot, end card, look, sound, rough beats,
  material, `generic_traps`); its `apply` queues the `video` job with the brief in its
  payload (`requestFilmBuild()`). The build gets it as `{direction}` in "Finding the film" and in `plan/brief.json`
  (read-only): a direction, not a shot list; departures go in `brief.departures` (a changed form without one is a
  warning). It is not a return to the old treatment run: the brief commissions nothing and the build keeps the whole
  studio. `video.md` and `film-brief.md` share "The bar", "The material", "What the film must do" and "Honesty rules"
  word for word (`prompts.test.ts`): change them together. Without the setting, `{direction}` is the session's own
  finding (the dealt hand, recent films, the catalog), as before.
- **One agent session makes the whole film, with a studio** (since 2026-10-10; `src/video/studio.ts`, the user found
  the treatment → production → review runs "too structured, LLM calls stitched together"). The prompt gives the goal,
  the bar, the rules and the tools, never a sequence of steps ("how to work is yours to decide"): keep it that way. The
  agent runs `./film <command>` in its workdir whenever it wants: `render` (the real render and every check, then
  frames of the MP4 in `review/frames/`, a 9-frame strip across every cut in `review/cuts/`, the contact sheet and the
  loudness per second; `--at` adds moments; capped by `settings.videoStudio.maxRenders`), `stills` (quick looks, no
  sound or checks), `image`, `sound`, `music` (generated media, below), `status`, `wait`. It finishes when it is
  satisfied; the stage's validation then renders the film once more, or reuses the studio's last clean render when
  `renderKey()` (files, fonts, length, media) is unchanged. The repair run has the studio too.
- **The studio keeps the session cheap** (2026-10-11: an Opus film used ~20% of a 5-hour window, mostly context
  re-read over 80–130 turns). Every image the agent opens stays in its context for every later turn, so `stills` and
  `render` put their frames on one sheet (`writeSheet()`, `review/*/sheet.jpg`) and the singles are for details.
  `render` and `status` list what in output.json would fail the schema (`outputProblems()`), so lengths are fixed in
  the session, not in a repair run. Studio-side ffmpeg runs async (`ffmpegAsync()`): a blocking call stalls the
  heartbeat and every other job. The heartbeat is written atomically (temp + rename): a plain write empties the file
  first, and `./film`, another process, read it empty and said "not running" (12 bad reads in 3 s, tested). `./film`
  calls the studio stopped only after 5 s in a row of `alive` gone or 120 s stale.
- **How the studio works**: `./film` (`static/film.cjs`, installed read-only) holds no logic and no secrets: it writes
  the request into `.studio/requests/`, waits for `.studio/answers/` (100 s per call, then "run `./film wait <id>`":
  shells stop long commands) and prints it. The engine serves a stage's tools for exactly as long as each agent run
  (`StageModule.serveTools`), so it works in every harness's sandbox with no network, and paid calls, keys, prices
  and the renderer stay in the worker. The policy is a shell limited to `./film` (`allowedCommands`; Claude Code maps
  it to `Bash(./film *)` rules; OpenCode and Codex report it as a gap) plus writes to `video/**`, `plan/**` and
  `output.json`. Never add a command that runs agent-chosen programs or reaches the network from the agent's side.
  What the studio made is kept on the job (`payload.studio`, `StudioState` in `src/video/film.ts`): a failover's new
  workdir gets it back (`placeStudioFiles()`), so nothing is generated twice. A studio error is an answer to the
  agent, never a job failure.
- **New films run 12–25 s** (`VIDEO_DURATION`, since 2026-10-09; the studio's music brief and the validation hold
  them to it). Stored films, tracks made for older jobs and sample films may run to 45 s (`VIDEO_DURATION_ACCEPTED`,
  what the schemas and the renderer accept): never cut or reject an existing film for its length.
- **Films never see the page's design** (since 2026-10-10): both film runs get the product card (`video/product-card.ts`): a working name, promise, audience, price hypothesis,
  mechanism, wedge, why now, dated source claims and quotes, Verify's case for and concerns, alternatives and risks.
  The brief may choose a short product name. The card is saved on the job and follows builds and edits; no page's
  files, fonts, visible text or design notes reach new films. Real films copied their page's palette, type and layout even when told the page was
  not a style guide. Don't put the page back in the film's workdir.
- **The bar is the best code-made motion work, the structure stays a story** (the user's call, 2026-10-10, after
  sharing generative pieces from X as the level they want: one material pushed to its limit, a camera with real
  optics, transformation, "it sounds how it looks", restraint). The shared "The bar" section names qualities (one idea
  held, surprise, a feeling meant, sound, restraint), not techniques: on 2026-10-14 the named techniques had become a
  house look (dark macro of one material, chromatic fringes, focus racing, a glowing phone, an app-ad end card), now
  named in the machine-made list. Don't list techniques as the bar again, and don't drop picture ambition with them:
  without "every frame is a picture" and "transformation" the next films went flat (white overhead diagrams, small
  marks, one fixed camera; CallSync #398/#399, the user found them visually weaker). The brief has a richness test. The story arc (the moment they live, the
  turn, an ending) and on-screen words stay required: the references set the craft, not the structure. Don't make the
  arc or the words optional. Films are posted, but the ending is the film's own (the user's call, 2026-10-14): the
  name and the notice on the last frame, the waitlist call in the caption, no button or slogan end card.
- **Every film is made in a form, tailored to its product** (`src/video/forms.ts`, `FILM_FORMS`: continuous zoom, one
  shape never cut, typographic architecture, paper theatre, pixel sprite, sound machine…). The prompt has the whole
  catalog as a library (not a menu), one form dealt per job (`dealForms(…, 1)`, seeded by the job id, never a form
  the last four films used), two wild cards from outside product films (`WILD_CARDS`, `dealWildCards()`: an album
  cover, a scientific instrument's readout, a demoscene intro…) and the recent films (`recentVideos()`) to stay away
  from. Of its three concepts, one starts from the form, one from a wild card and one is its own (three dealt forms
  made every film a version of a catalog entry). It keeps one formal rule and one visual anchor to the end card. Keep the prompt's showreel stakes and its list of machine-made
  looks to avoid. When real runs converge on a look, add a form or name
  the look as one to avoid; don't tighten the forms into templates. A repeated form is a warning, not an error.
- Rendering is never an agent action and spends no tokens: `renderVideo()` (`src/video/render.ts`) serves the
  composition on 127.0.0.1 with a CSP that allows its own files only, seeks the timeline frame by frame in headless
  Chromium (1080×1920, 30 fps), renders the soundtrack from the composition's `OE.score()` in an OfflineAudioContext,
  and encodes H.264 + AAC with ffmpeg (measured gain to -14 LUFS + limiter: keep the film's dynamics). It runs as the
  stage's validation: errors (script errors, timers, outside requests, the honesty lint on every text shown, the
  concept notice on the last frame, a silent score, the wrong length) go to the repair run; a missing ffmpeg or
  browser fails the job with the install hint. Craft checks (`src/video/craft.ts`, sampled every 0.25 s) catch what a
  viewer sees at once: a held sentence off the frame, similar-size texts on top of each other, words under 20 px,
  dead time over 3.5 s (held beats and still openings are allowed since 2026-10-14). Keep them conservative (each one costs a repair run) and test new rules with
  a real film. The agent sees the same checks on every `./film render`; the repair run gets
  `review/contact-sheet.png` (one still per second). `OE.define({ motionBlur })`
  blends 2–4 sub-frames per frame (render time × n).
- The runtime contract (`VIDEO_CONTRACT`, `static/oe-video.js`: `OE.define/onFrame/score`, the motion helpers
  (springs, tween, grid, split, draw, steps, boil, shake…), the sound kit `S` (instruments, drums and `S.pattern`,
  effects, muffle/pump), seeded randomness, frozen clocks) is what agent compositions depend on: keep it stable, add to
  it rather than change it.
- A video is a preview like its pitch: never published, shown in the dashboard from `/videos/<job-id>.mp4` (only names
  matching `VIDEO_FILE_NAME`). Sample films in `fixtures/video/`, each in a different form: `told/` (kinetic type, 35 s:
  from before the 25 s limit), `capo-sheet/` (ink doodle with a key change; the demo's one-run film), `memo-lift/` (pixel sprite), and
  `capo-sheet-music/` (Capo Sheet re-cut onto a generated track: its cue sheet warped onto `OE.music`; tested with the
  fake provider), `memo-lift-lens/` (a camera films a flat world: a 2D canvas filmed through `shader()` with a tilted plane, depth of
  field, a pixel grid and chroma; the shader layer's sample), and `capo-sheet-depth/` (a film on generated media: `treatment.json` lists its images, sounds and
  music brief, + a composition on `oe/fx.js`, depth plane, particles, post, generated sounds; tested on fake media; the
  demo replays it as a studio session). Every change to
  the runtime must keep them all passing `video.test.ts`. Check a composition with `pnpm video:render <dir> --stills …`.
- **Generated media, ordered from the studio** (`settings.videoMusic`, `settings.videoMedia`): when a music model
  (Lyria 3 Pro on fal with `FAL_KEY`, or ElevenLabs with `ELEVENLABS_API_KEY`) or fal.ai (`FAL_KEY`: Krea 2 images,
  BiRefNet cutouts, Depth Anything depth maps, ElevenLabs sound effects) is available, the prompt says so with the
  prices (`filmMeans()`, `studioPrices()`) and the agent orders what it wants, when it wants: `./film image <name>
  --prompt … [--cutout] [--depth] [--style-of …]`, `./film sound`, `./film music <brief.json>` (or `--json '{…}'`).
  Files land read-only in `assets/` (and `review/music.json`, `review/music.png`); the agent looks at them and can
  order again. **Every film has a music track** (since 2026-10-10, the user's call after a run scored only with the
  kit): while the music model can make one within the film's budget and the daily cap, `./film music off` is refused
  and validation fails a film without one (`trackRequired()` in `studio.ts`). A refused brief (HTTP 400/422,
  `MusicBriefRefusedError`) never turns music off: the agent rewrites it. A service that fails for the film (key, plan,
  outage) hands over to the other paid one in the same call (`musicProviderFor(…, { failed })`, ElevenLabs ↔ fal,
  priced at its own rate); only when both have failed (`StudioState.down.music`) is the requirement lifted. Without
  either service the prompt says why and the film is made in code with the kit.
- **The budget is a hard cap: at most $0.20 per film, music included** (`videoMedia.budgetUsd`, schema max 0.2;
  `maxUsdPerDay` for all films). Prices live in the catalog in `media.ts` (`IMAGE_MODELS`, `CUTOUT`, `DEPTH`, `SFX`;
  music at `videoMusic.usdPerMinute`, the plan's rate); the studio checks every order against what the film has spent
  (read from the ledgers, `spentForJob()`) before any call (`produceImage()`/`produceSound()` skip an item that would
  go over) and answers with what is left. Every call is cached by its request hash in `data/videos/media/` (ledger
  rows with the cost) and `data/videos/music/`. Generation is never an agent action and the keys never reach an agent;
  a key or balance problem (`MediaServiceError`, `MusicServiceError`) is logged as a warning and closes that service
  for the rest of the film (`StudioState.down`): the agent is told and works without it. A refused item is skipped
  (`MediaItemError`).
  Generated images carry no words (the prompt forbids them and `NO_TEXT` is appended): every word is HTML, so the lint
  reads it. When you change prices or add a model, check fal's page for the endpoint and its input schema
  (`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=<id>`) and record it in PROGRESS.md.
- **Image edits** (2026-10-11, the user's call after a film pasted a dog cutout onto a photographed hallway):
  `./film image <name> --edit a,b --prompt …` makes an image from earlier ones (`edit_of`, up to `MAX_EDIT_REFS`) with
  an edit model (`FILM_EDIT_MODELS`; FLUX.3 Edit, `blackforestlabs/flux-3/edit-image`, 1K, $0.048, the default for an
  edit). The prompt offers it as a tool, not a rule: a subject inside a photographed or painted scene is made there
  with an edit; cutouts stay for graphic worlds (collage, sprites, particles). Don't make edits mandatory.
- **Figures come from the image model, never from code** (`FIGURES_*` in `stages/video.ts`, `{figures}` in the film
  prompt): code draws type, geometry and interfaces well and hands, faces, bodies, animals or detailed objects badly
  (a real film's hand-signing icon in SVG read as a scribble). With images, every figure is generated (a cutout to
  reuse as a sprite); without images the film is made to need none (pixel art and simple geometric characters are
  fine).
- **The WebGL kit** (`static/oe-fx.js`, served as `oe/fx.js` with three.js as `oe/three.module.js`): `stage`,
  `texture` (waits via `OE.ready`), `imagePlane` (depth displacement), `particles` (an image as points that scatter
  and re-form), `spectrumTerrain` (the track's spectrogram), `shader` (the whole picture as one Shadertoy-style
  fragment shader: `mainImage`, `iTime`, `iMusic`, `iChannel0..3` from images, 2D canvases or other stages, y-up;
  the way to the references' raymarched objects, refraction and lens-on-a-flat-world looks), `post` (bloom, chroma, grain, dither, halftone, glitch,
  grading). The runtime adds `OE.ready`, `OE.image`, `OE.freeze` (bullet time), `OE.assets`, `OE.sounds`,
  `S.sample(t, name)` (generated sounds) and the spectrum on `OE.music` (`spectrum`, `band`, `bass`/`mid`/`high`,
  `spectrogram`). Like `oe/video.js`, it is a contract agents depend on: add to it, don't change it. Film renders use
  the Mac's GPU (`launchBrowser({ gpu: true })`, Metal; `OE_RENDER_GPU=0` for software GL); page checks never do.
- **Music from a music model** (`settings.videoMusic`, `src/video/music.ts`): the agent writes a brief (sections with
  lengths adding up to the film's) and runs `./film music`; the track is generated (cached by request hash in
  `data/videos/music/`, a daily cap), analysed (beats, bars, sections, hits, quiet, loudness, a 24-band spectrum) and
  the composition syncs to the cues in `OE.music`; the track plays on the kit's music bus (mix moves apply) with kit
  effects and generated sounds on top, never the kit's notes or chords (`PITCHED` in oe-video.js; `pitchedOverTrack()` fails
  the render: the user found them cheap and off-mood over a produced track, 2026-10-11). Without a key, off or over the cap, the film is scored with the kit. Providers: `elevenlabs` (the default since 2026-10-09) holds each section to its length but needs a paid ElevenLabs plan with music (the free plan answers 402); `fal` (`fal-ai/lyria3/pro`, $0.08 a track, `FAL_MUSIC`)
  takes one prompt, so the brief becomes an instrumental prompt with timestamped sections (`[0:05 - 0:10] hush: …`,
  Lyria's documented way to hold a structure), the MP3 is fitted to the film's length (`fitToLength()`) and loose
  sections are placed where the loudness changes near the plan (MiniMax Music 3 was dropped on 2026-10-09: the user
  found it poor). `OE.music` is part of the runtime contract: add to it, don't change it.
- **Reels** (`/reels`, `app/reels/`, `lib/reels.ts`) is the landing screen (`/` redirects there) and first phone
  tab. Pipeline is `/pipeline`; Ideas (`/pitches`) holds research/progress. Stored films are shown newest first,
  one per screen, with versions swiped horizontally. Viewing never runs an agent. A switch at the top centre picks
  New (no decision yet), Validated or Passed (`Reel.bucket`, `REEL_BUCKETS` in meta.ts; `?show=`): New by default,
  Validated when nothing is new. A reel you decide on stays in place until you switch lists or leave.
- Validate/Pass sit below the caption. Pass uses the reason/confirmation dialog; validating a judgment kill asks
  what Verify missed. Decisions give a haptic and a visible answer. Thumbs remain Scout taste; the heart remains
  the favourite film per brief. Never merge these decisions without asking the user.
- All versions belong to an opportunity (`opportunityVideos()`), including older pitch-linked films. A brief's
  versions share `videoBriefKey()`; `likeVideo()` keeps one heart per brief and makes it current. New versions of
  that current liked brief stay superseded. Reels starts with the current version and tracks the selected id.
- ⋯ acts on the selected film: edit with timestamped notes/circles (drafts kept per source until leaving Reels,
  playback starts at its paused moment; Apply/Close stay visible), rebuild from its saved brief, or find a new film
  (Film brief + Video). They share the opportunity lock, retain old versions and use the existing models/caps.
  Reruns confirm their quota/budget use. Active work is shown in Reels and links to the job log.
- Keep the Instagram-like rail minimal: outline thumbs, heart, source count and ⋯; one caption, sound in the corner,
  version dots at the top. Cost, research, MP4 and Hide UI stay in ⋯. Hold to hide the UI; F/tap/Esc retain their
  existing meaning. Horizontal swipes change versions, never decisions. The system bar stays hidden on Reels.

### Landing pages, publishing and the edge (M2)
- **Agents write the page; the server sets the CSP; code checks and the audit run before the human approval.** The
  Assets, Pitch and Design agents design each page from scratch for its product: HTML, CSS, JavaScript, inline SVG,
  their own layout, form and disclosure wording, in `site/` in their workdir, plus `PageLandingSchema` metadata in
  output.json. Bundle format (`packages/core/src/schemas/page.ts`): index.html + .css/.js/.svg, at most 20 files,
  200 KB each, 600 KB total, two folders deep, text only; reserved: our generated files and anything starting with
  `_` (Cloudflare Pages would deploy `_worker.js` as code and `_headers` would replace the CSP) and `functions/`.
  `readSiteDir()` never follows links. The files are stored in `site_json` and are part of the bundle hash.
- The CSP comes from response headers only (`pageCsp()` in `packages/stages/src/landing/csp.ts`: the page's own
  files, `connect-src` the edge, no inline code, no frames or workers), in the Pages `_headers` and on every
  dashboard route that serves a page. A CSP meta tag in the page can only tighten it. Never relax it for a page.
- The page talks to the edge only through our `oe/oe.js` (`static/oe.js`, contract in `PAGE_CONTRACT`,
  `landing/page.ts`): `data-oe` attributes on the agent's elements; oe.js writes the exact consent text
  (`consentText()`) and the fake-door message, sends consent only when the visitor ticked the box, and carries the
  test id, edge URL and consent hash, which exist only at publish time (so the approved files never change). The
  edge stores the consent hash per test and refuses any other (`tests.consent_hash`). Keep the contract stable:
  pages written by agents depend on it.
- Required texts, checked word for word, visible, not covered, ≥ 12px, AA contrast: `CONCEPT_NOTICE` on the first
  screen (desktop and 375 px), the consent text in the checkbox's label next to an unticked box, the fake-door
  message after a click, a link to privacy.html. Privacy, your-data and the oe files are generated by us.
- Code checks (`checkPage()`, `landing/checks.ts`): headless Chromium (`playwright-core` 1.56.1), the page served as
  published against a throwaway local edge, 1440 and 375 px, light and dark; measurements in a CDP isolated world,
  contrast from pixels. Every CSP violation, request elsewhere, storage use or consent mistake is an error, and
  `lintPageText()` runs on the visible text. They run as stage validation (errors → the repair run) and again in the
  publish task. A missing browser fails the job with the install hint. When a real run shows a new trick, add an
  adversarial page to `fixtures/pages-bad/` (a patch over a sample) and make the checks fail it.
- The audit (`prompts/audit.md`, `stages/audit.ts`, table `audits`) reads a test page's files read-only with no web
  access and reports issues (severity, exact quote, what's wrong, notes) and design fit. Approving a page bundle
  waits for an audit of exactly its hash; high-severity findings need explicit confirmation (`approvePublish(…,
  { acceptHighAuditIssues })`). Pitches are not audited.
- The dashboard shows agent pages only in iframes with `sandbox={PREVIEW_SANDBOX}` (never `allow-same-origin`), and
  serves them with the CSP + `sandbox` directive, `'self'` narrowed to the page's folder (`dashboardPageHeaders()`);
  dashboard pages refuse to be framed. `apps/dashboard/test/preview-sandbox.test.ts` proves a page's script can't
  reach the dashboard. Keep it that way for any new view of a page.
- Honesty and trademark rules live in `packages/core/src/lint.ts` (`lintPageText()` for pages, `lintKit()` for the
  distribution kit). When a real run shows a new failure mode, add a rule there with the real output as a fixture.
- Fonts: agents name families from `landing/fonts.ts` (OFL files from `@fontsource`, latin subset, copied in at
  render, declared in `oe/oe.css`); pages load nothing from third parties.
- Bundles and pitches from before agent-written pages (no `site`) keep rendering with the old template
  (`landing/render.ts`, `theme.ts`, `DIRECTIONS`/`DIRECTION_SPECS`/`palette()`, `fixtures/landing-template/`). Don't
  extend it; new pages never use it.
- Sample pages: handwritten agent-style pages in `fixtures/landing/<name>/` (landing.json + site/), used by the
  recordings (`siteDir`) and the gallery; every one must pass the real checks (tested). Check page changes with
  `pnpm landing:gallery --checks --serve`: light and dark, desktop and 375 px.
- Publishing is never an agent action: only the `publish` task, after a human approval bound to the bundle's hash,
  and the TESTING transition carries the approver as actor. Don't add another path to `deployer.deploy`.
- Visitor personal data (emails, survey answers) stays in D1 and the local DB. It never goes into a prompt, an agent
  workdir, a log line or a notification; agents may only see aggregates and anonymized free text. The audit prompt
  gets the page's visible text with the consent text and the operator's identity redacted.
- `infra/edge/src/app.ts` runs on workerd: Web APIs only, no Node built-ins. Check edge changes under
  `pnpm edge:dev` as well as the tests. Edge migrations (`infra/edge/migrations`) are append-only.
- Never deploy to, or create resources on, the user's Cloudflare account yourself (`edge:setup`, Pages deploys):
  the user runs setup, and publishing happens through their click.

## Workflow for any agent working on this repo
1. Read SPEC.md, PROGRESS.md, `git log`.
2. Run `pnpm install && pnpm test` to verify the state you inherited. Do not trust summaries.
3. Work in small steps. After each working step: run the relevant tests, commit with a descriptive message.
4. Update PROGRESS.md at the end of every task and before stopping for any reason (usage limits included):
   checklist status, decisions + why, known issues, exact next steps.
5. Acceptance criteria of each milestone must exist as tests or as `pnpm demo:mN`.
