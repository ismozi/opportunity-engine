# PROGRESS.md — handoff log

## Inspiration library + free X bookmark sync (2026-10-14, ready for review)

- [x] Added `/inspiration`: Library and imported Bookmarks, creator/source credits, photo galleries, video previews,
  text/creator/notes search, media filters, add/remove selections and notes (2,000 characters). Sidebar on desktop;
  Settings → Inspiration library on phones, retaining the five direct tabs. Library is private; no generation steering.
- [x] Free desktop Chrome companion in `apps/bookmark-extension`, with downloadable ZIP and in-app setup. Uses
  existing X login to read the **rendered bookmarks page**, no paid API, agent, cookie access, hidden X state or
  background sync. Explicit import activates X briefly; Refresh recent reloads/starts at the top, Import more
  resumes the visible scroll position. Bounded to 18 reads / 100 posts per click. Disable it in Chrome to disconnect.
- [x] Validated same-window, same-origin request/reply bridge, correlated imports; only top-frame loopback
  `/inspiration` requests accepted by the extension. No HTTP write endpoint or credential storage added. Imported
  text/notes are redacted and rendered as React text; media allow-list is HTTPS pbs.twimg.com/video.twimg.com.
- [x] Migration 0012 adds only `inspiration_items`. Atomic imports dedupe by post id, preserve choices and notes,
  refresh metadata, and never create jobs or alter opportunity state. Imports are additive snapshots: removing a
  bookmark on X does not delete it locally. Blob video URLs cannot be exported from rendered DOM; those references
  use thumbnails + Watch on X for picture/sound. Direct CDN videos play locally; originals are not archived.
- [x] Browser QA on demo :3100: desktop and 375 px, light/dark; empty state, bookmark cards, add, persisted notes,
  removal confirmation, search by saved notes, setup dialog, and ZIP download. No document overflow. Corrected a
  Strict Mode mount/cleanup issue by keeping the notes dialog mounted. Downloaded ZIP passed Python zipfile CRC
  validation and contains all five expected files. Temporary demo reference rows were removed afterwards.
- [x] `pnpm typecheck` and `pnpm build` pass. Focused acceptance: **8 passed** (`pnpm demo:inspiration`). Full suite:
  **563 passed, 1 existing failure** in Scout prompt/SPEC Appendix A equality (same failure as the 555-pass baseline).
  Real headless Chromium fixture checks verify photo galleries, creator/date/text extraction, blob-video fallbacks
  and invalid-page refusal. Background tests verify scope/frames, refresh vs continue, and import serialization.
  No palette tokens changed. Read installed Next route-handler, cookies, server-action, connection and revalidation
  docs. Build retains the existing filesystem-tracing warnings; no new build failures.
- [x] README, companion README, `.env.example`, SPEC and AGENTS updated. No X API credentials/config needed.
- [ ] First live X import waits for the user to load the companion in their signed-in desktop Chrome profile.
  Native Chrome access was interrupted during the earlier exploration; **no live bookmarks or credentials were read**.
  Test fixture/bridge verification does not claim a live-account end-to-end import.
- [x] User requested the production restart after implementation. Confirmed no running jobs, stopped only the old
  production pnpm process tree, and restarted detached `pnpm start` (PID 82989, `data/stack.log`). Migration/build
  completed; http://127.0.0.1:3000/inspiration returns HTTP 200 with the new library and X setup. The demo preview
  on :3100 remains separate. No live X import or agent validation was triggered.

Next, user: open http://127.0.0.1:3000/inspiration, download/unzip the companion, load it via Chrome → Extensions →
Developer mode → Load unpacked, open X Bookmarks in that profile, then open the library in the same Chrome and
import. Review this milestone before adding film steering.

## New logo mark (2026-10-14, requested: "revamp the logo in the mobile"; ready for review)

- [x] The trend-line-and-dot mark is replaced by a disc with one 70° slice lifted out up-right: the wedge Scout
  looks for. Filled shapes with a 0.6-unit rounded join, a gap that stays open at 12–14 px. Rejected along the way:
  a ring with a gap and a dot (read as a "reload" arrow), a ring with a sparkle (AI cliché), an orbit (read as "C").
- [x] One geometry everywhere (`LOGO_DISC`/`LOGO_SLICE` in `shell.tsx`, same paths copied into `app/icon.svg`,
  `public/icons/app.svg` and the Android vectors): sidebar, the phone header (mark + name, centered; the mark had
  been hidden there), favicon, PWA icons 192/512, a real maskable 512 (mark inside the 80% safe zone),
  apple-touch 180, the Android adaptive foreground (42dp inside the 66dp safe zone) and its themed monochrome layer.
- [x] Checked in the browser on :3100 at 375 px (light, dark) and desktop; `pnpm android:build --debug` compiles the
  new vectors; dashboard typecheck passes.

- [x] Release APK rebuilt with the new launcher icon: `data/android/opportunity-engine.apk` (2026-10-14 21:19).
- [ ] Production restart on :3000 deferred: three Scout jobs (#411–413) were running with live heartbeats, and the
  user asked to restart only when no jobs run.

Next: reinstall the APK on the phone; restart `pnpm start` once #411–413 finish so the dashboard shows the new mark.

## Mobile navigation, Harnesses and Settings (2026-10-14, requested; ready for review)

- [x] Five direct phone tabs: Reels, Pipeline, Ideas, Jobs, **Harnesses** replaces More. Removed the slide-out
  navigation. Mobile header: icon-only Scout at **top left**, Settings gear at **top right**, with the old search
  and attention badge removed. Reels has neither header action, including its empty state (user clarification).
- [x] Scout opens a count picker (1–5) and requires explicit confirmation; it uses the existing request/caps/routing
  path and respects Pause all. Verified confirming 2 creates exactly two queued Scout jobs (#16–17) on the demo DB,
  without starting a worker or calling a real model. Redirects remain handled by Next, not swallowed as errors.
- [x] Harnesses has Connections, Stages, Parallel and Permissions views, retaining unfinished form state across
  them. Connection cards show status, usage and provider windows first; models, advisor, overrides, test/cooldown
  controls and detailed spend expand on demand. Touch reorder arrows, enable switches and inputs have 44 px targets.
  Stage routing and permissions use stacked controls instead of wide matrices. Dirty mobile forms keep Save above
  the tab bar. Existing routing, quota/cooldown, caps and failover behavior stay on the existing server actions.
- [x] Settings is a grouped directory: Budget, Coverage and Prompts, plus seven `/settings/[section]` subpages for
  research/pipeline, films, identity/publishing, spending/run limits, worker/notifications, phone and advanced JSON.
  Internal publishing/attention links point at the new subpages. Run limits are stacked fields. Theme, notifications
  and Pause all remain reachable from the hub; the saved theme is reapplied on navigation.
- [x] Browser QA on the fake demo dashboard at :3100: 375 px and 1440 px, light/dark; all seven settings pages fit
  without document overflow; checked expanded models and permissions, routing/model saves, count confirmation,
  and absence of the Reels header. No palette tokens changed. Read installed Next 16 forms, routing, navigation and
  redirect/rethrow documentation; added local Suspense boundaries for the two request-bound pages being rebuilt.
- [x] `pnpm install`, `pnpm typecheck`, `pnpm build` and whitespace check pass. Focused dashboard/core/engine suite:
  **57 passed**. Broader suite excluding four headless-browser files: **504 passed, 1 pre-existing failure** in the
  Scout prompt/SPEC Appendix A equality check, already documented above. Full suite was attempted but its headless
  browser work stalled; excluded `checks.test.ts`, `page.test.ts`, `video.test.ts`, `preview-sandbox.test.ts` for the
  broader run. UI verification used the in-app browser instead. Next dev still reports existing full-prefetch /
  instant-navigation notices on older routes; production build succeeds.

- [x] User requested the restart after review: stopped this repository's idle production worker/dashboard and
  restarted detached `pnpm start` (PID 48329, output in `data/stack.log`). Migration/build passed, the worker is
  ready on `data/oe.sqlite`, and both Claude logins detected authenticated. `/harnesses` on :3000 returns HTTP 200
  and contains the new four-view UI. No running jobs were interrupted.

Next: review/use the updated everyday dashboard at http://127.0.0.1:3000/harnesses. The separate demo preview on
:3100 remains available. Demo-only jobs and saved fake model/routing choices remain in `data/demo.sqlite`.

## Both Claude profiles usable with quota failover (2026-10-14, requested; activated)

- [x] Preserved the first account's existing login. On this machine, Claude 2.1.296 reports the default login
  authenticated when `CLAUDE_CONFIG_DIR` is unset, but not when explicitly set to `~/.claude` (macOS Keychain
  scopes by the selector). `buildClaudeEnv()` now leaves it unset for the default directory and sets it for custom
  directories. Inherited auth/endpoint/proxy overrides are still stripped. Real free auth checks confirmed the fix.
- [x] Started `pnpm claude:profile second auth login --claudeai`; browser login completed successfully. Verified
  both profiles have Claude Pro subscription logins and are **different accounts** by comparing `auth status`
  identities only in memory; no identity/credentials were printed or persisted by the check.
- [x] Activation puts `claude-code` → `claude-gf` → existing backups (`codex`, `opencode-go`, `gemini-cli`) in
  global priority. Active stages pinned to either Claude gain `fallback: true`; the chosen account remains first,
  then the other Claude, then existing backups. Other chosen harnesses, models, caps and history stay unchanged;
  the retired Verify override and private chat's explicit harness selection are not changed.
- [x] Fixed `recordDetect()`: a successful login check clears only **auth** cooldowns. It previously cleared
  quota/rate-limit cooldowns too, so five-minute detection could send jobs back to an exhausted account.
- [x] Regression tests: existing default credential scope; auth-only cooldown clearing; pair priority over Codex;
  fallback enabled for both primary- and second-pinned stages; non-Claude/retired choices preserved. Engine test on
  fake adapters under the real two harness ids: primary quota → second finishes → re-detection preserves reset →
  next job starts on second → both exhausted waits → primary reset returns the job to primary. No model tokens.
- [x] Focused runner/core/setup/engine checks **55 passed**, `pnpm typecheck` and `pnpm build` pass. Full suite:
  **555 passed, 1 failed** (45 files). The failure is the Scout prompt/SPEC Appendix A equality check: concurrent
  research commit `f59807d` changed the competition/wedge text and process order but left the Appendix older.
  Both passages were untouched by this task; kept the current research prompt intact. Whitespace check clean.
- [x] Restarted only this repository's idle production stack, activated both profiles, and brought worker + built
  dashboard back up in the background with the existing `data/stack.log`. Confirmed both harnesses enabled and
  **available**, fresh successful worker detection, all five Claude-pinned stages with fallback on, and HTTP 200
  from `/harnesses`. No live agent jobs were started as validation.

Next: review. The accounts are already active; a new Claude job uses primary first and falls back when it hits
quota/rate/auth limits. The per-account reset time controls when primary returns. Resolve the Scout Appendix/prompt
documentation drift in its own research task; don't undo the current prompt to silence the check.

## Scout: "crowded" means an established product; competition is checked first (2026-10-14, requested; review milestone)

Why: Scout jobs 405–407 (and 391) failed with no survivors after 3 attempts each, about 30% of a 5-hour window. Since
job 376, 13 Scout jobs made 34 attempts and only 7 produced a batch. Every empty attempt was the agent killing all its
own ideas as "crowded", often on one obscure App Store or Product Hunt listing, after it had already fetched evidence.

- `prompts/scout.md`: an idea is crowded only when an established product (many reviews or ratings, a known brand, a
  feature built into a platform they use) already does the wedge well for the same people. Small, new, little-reviewed
  or clumsy attempts are evidence of demand: listed in the competition with why we'd beat them, and can still score a
  `competition_gap` of 3. The app's `MIN_COMPETITION_GAP` / `NO_WEDGE_GAP` rules are unchanged.
- Process order: the competition/wedge search (step 5) now comes before the 90-day evidence search (step 6), which runs
  only for ideas that survived it, so crowded ideas die before the expensive fetches.
- `wedge_check.holds` / `note` descriptions in `ResearchSchema` (`schemas/stages.ts`) say the same.
- The user chose to keep the automatic fresh retries of empty batches (they rescued 4 of the 7 successes).
- Checked: typecheck; prompts, scout-research and scout-breadth tests. Not checked with a real run (needs approval).

Real run (job 408, approved, Opus low, 2026-10-14): attempt 1 empty in 58 s (6 ideas, all killed as close variants of
prior/liked ideas or held by a platform owner, mostly without fetches), attempt 2 passed with 1 survivor (#147
CaughtUp). 1.55M input tokens (129k uncached), 18k output vs 1.24–3.11M (155–209k uncached) for each failed 405–407.
One run is not a trend. The remaining kills are near-duplicates of earlier ideas (spoilers, audiobooks, sports,
tabletop): the neighbourhood is getting mined out, not the crowding rule.

Next: watch the next few Scouts; if attempts keep emptying on close variants, steer away from the mined clusters
rather than loosening the duplicate rule.

## Claude accounts: normal connection by default, proxies optional (2026-10-14, clarified; ready for review)

The user clarified that the second account is theirs, paid on their card. Proxies were only proposed to avoid a
ban, not a networking requirement. This supersedes the mandatory proxy and distinct-IP steps in the previous
entry. Anthropic's current multiple-account documentation describes separate config directories on one machine;
it does not require distinct IPs or provide an account-enforcement guarantee. No ban-evasion mechanism was added.

- [x] `claude.proxyEnv` is optional in types/schema/adapter. Direct profiles keep account isolation and remove
  inherited auth/endpoint/proxy variables. If a proxy is explicitly configured, missing/invalid values still
  refuse to spawn; no silent direct fallback. Existing settings override checks and redaction remain.
- [x] Preparation defaults to direct profiles. `pnpm claude:setup --direct` removes the previous plan's proxy
  references and updates the staged, disabled second account, preserving the current first harness and any
  already-active second harness. Setup no longer writes proxy placeholders into `.env`.
- [x] Activation requires two saved subscription logins but does no IP lookup or distinct-IP gate. Explicit `ip`
  remains available for direct or proxied profiles. Both accounts may use the same normal connection.
- [x] Friendly command aliases `mine` / `second`, a `data/claude/claude-second` launcher, label "Claude · second".
  The internal `claude-gf` id, old launcher and config path stay compatible to preserve references/history.
- [x] Applied `pnpm claude:setup --direct` locally: two direct profiles prepared; second remains disabled; mine
  unchanged. No new login, activation, worker restart or model call. Previously empty proxy entries in `.env` are
  harmless and unused; no credentials were changed.
- [x] Focused runner/process/setup tests **27 passed**, whole-workspace `pnpm typecheck` passes, diff whitespace
  clean. Checks cover direct and proxied detect+run env isolation, configured missing proxy no-spawn, activation
  without an IP service, same-IP use, staged migration and preservation of active profiles. The previous full
  suite passed (550 tests); this refinement touches no rendering/dashboard code. README, SPEC, AGENTS and
  `.env.example` now describe optional proxies.

Next, user: `pnpm claude:profile second auth login --claudeai`, complete the second account's login; restart
`pnpm start` to load the new code, then `pnpm claude:setup --activate` in another terminal. Review this refinement
before the next milestone.

## Two Claude subscriptions, independent CLI profiles and proxies (2026-10-14, requested; ready for review)

The user has two Claude subscriptions, only mine signed in, and no proxies yet. They requested a separate CLI and
IP per subscription and chose one proxy per CLI. Setup is prepared; activation waits for the user's proxies/login.

- [x] `definition.claude` stores an absolute `configDir` and `proxyEnv` **name**; the URL/password stays in `.env`.
  The registry passes the profile into the Claude adapter. `buildClaudeEnv()` is shared by detection, runs and
  the interactive launcher: required HTTP(S) proxy, isolated saved subscription login, no inherited API key,
  OAuth token, endpoint or proxy bypass. It rejects saved auth/proxy env overrides and `apiKeyHelper` (Claude's
  settings can beat its launch environment). Missing/invalid proxy refuses to spawn; SOCKS is unsupported.
- [x] Proxy env names count as secret names for redaction, including OE-prefixed names; URL user/password text is
  also scrubbed when an error prints a normalized URL. No proxy value is persisted in settings or the plan.
- [x] `pnpm claude:setup` / `pnpm claude:profile <id> <CLI args|ip>`: launchers in `data/claude/claude-mine` and
  `data/claude/claude-gf`, editable non-secret plan in `data/claude/profiles.json`. Defaults reuse mine's current
  config directory (`~/.claude`) and use `~/.claude-oe-gf` for the second login. Both use independent processes
  of the installed CLI; `command` can point at a separate installation. Prep adds `claude-gf` **disabled** and
  does not alter mine or priority. Activation checks both subscription logins and public IPs through the proxies
  (`api.ipify.org`, curl with .curlrc disabled, credentials only in env), then atomically applies both profiles,
  enables the two ids and ranks GF after mine. Original history, models, caps and stage routing are preserved.
- [x] Ran preparation on the real local DB: second harness disabled, mine unchanged, two empty proxy fields
  appended to `.env`, both launchers created. Verified missing-proxy login/status and activation refuse without
  spawning a Claude process or changing mine. No model calls, new login or proxy purchase.
- [x] README runbook, `.env.example`, SPEC and AGENTS updated. CLI flags checked against installed Claude Code
  **2.1.296**: `--help`, `auth --help`, `auth login --help` (`--claudeai`); current official multiple-account and
  proxy documentation checked on 2026-10-14.
- [x] Verification: full `pnpm test` **44 files / 550 tests passed** with localhost/browser access; the latest
  focused tests **9 passed** (profile routing for detect+run, missing/invalid proxy no-spawn, settings overrides,
  redaction, prepare/activate preservation, distinct IP/login gates, independent cooldowns); `pnpm typecheck`
  passes. The initial restricted-sandbox suite failed on denied localhost/Chromium access; the full rerun passed.
  An optional process-inspection escalation timed out in automatic approval review; it was unnecessary and dropped.

Next, user: obtain two HTTP(S) proxies with different stable public IPs; put their URLs in `CLAUDE_MINE_PROXY` and
`CLAUDE_GF_PROXY` in `.env`; run `pnpm claude:profile claude-gf auth login --claudeai`; inspect each profile's `ip`;
restart `pnpm start` **before activation** to load the code and env; then `pnpm claude:setup --activate` in another
terminal. No restart or new live run was started here. IP checks are point-in-time checks, not an OS network
sandbox; the browser login page uses the browser's own network. Review this change before the next milestone.

## Films: picture ambition back in the bar (2026-10-14, requested)
CallSync's first two films on the new prompts (#398 Sonnet build, #399 Opus build, one brief #397) had a better idea
(the call arrives ahead of the play; the film loops to centre ice) but the user found them visually weaker than #388:
the brief overcorrected to "a flat, exact overhead rink… one camera, never cuts… no glow, no blur", a white diagram
with small marks. The new bar had lost the old one's picture ambition along with its techniques.
- [x] Bar (shared, word for word): "Every frame is a picture" (full, scale, light, texture, depth; flat films as rich
  as photographic ones) and "Transformation" restored; Restraint is about choice, never about a poorer picture.
- [x] House look narrowed to the spent combination; its tools are not banned; a different look is at least as rich.
  Camera bullet: depth and light either way. Brief: a richness test.
- [x] Dead time 5 → 3.5 s.
- Next: CallSync brief + Sonnet and Opus builds on these prompts (queued 2026-10-14, the user's call), compare with
  #388/#398/#399.

## Films: less recipe, more film (2026-10-14, requested; review milestone)
The user found films "a flash of interesting, but still kinda AI slop" and wants reel-to-reel variance without more
structure. Diagnosis from films #360–#395 (briefs, posters, contact sheets): every film ended on the same app-ad end
card (name, tagline, "Join the waitlist" button, notice, ~4 s); every brief was "own: one material pushed to its limit",
mostly dark macro with chromatic fringes and focus racing; 11 of 12 hooks began "Frame one is already moving". The
prompt's bar listed those techniques and the agents copied them; the craft checks punished stillness.
- [x] Shared "The bar" and "What the film must do" (video, film-brief, video-edit, word for word): qualities instead of
  techniques; the ending is the film's own (name + notice on the last frame; the caption carries the waitlist; one
  quiet line allowed; no app-ad end card). Films are still posted (the user's call).
- [x] Craft bullets: "The frame is a choice" (a still camera or flat page is fine; optics only where they mean
  something). The house look is named in the machine-made list (all three prompts); the brief gets a house-look test.
- [x] Schema descriptions (`end_card`, `look`, `visual_anchor`, caption) follow; the field names are unchanged.
- [x] Craft checks: dead time 2.5 → 5 s (`MAX_STILL_SEC`), the still-opening check removed.
- Tests: prompts, video-craft, film-brief, film-studio, video, video-edit (60) + typecheck pass. No real film run yet.
- Next: with the user's approval, 3–4 real films to compare against #360–#395. Then step 4 (one random ingredient per
  brief: a tone, a brightness, a lineage) and step 5 (film hearts/passes steer the brief), both proposed, not built.

## Fix: film briefs failed on the product card's own research text (2026-10-12, requested)
- [x] Job #378 (film_brief, HoldScout) failed 3 attempts + 3 repairs with `page: dishonest claim (implies the product
  already exists): "available now"`. The phrase was in the product card's `promise` (research: "push alerts when a title
  becomes available now"), not in anything the agent wrote: `filmLanding()` passed the promise as `meta_description`,
  which `lintPageText()` lints as shown text. The same bug would have hit the Video caption and render checks.
- [x] `filmLanding()` now sends an empty `meta_description`: film checks lint only the agent's own text (brief name,
  caption, visible text). Test in `film-brief.test.ts` with the real promise (fails before, passes after).
- Next: retry job #378 from Jobs (one real run, the user's call).

## Scout remembers rejected ideas; no repair for honest empty batches (2026-10-12, requested; review milestone)

Why: job 373 (Haiku 5.5) ran 58 min, 9 runs, ~$7.1 of subscription quota, and every attempt researched 20–38 ideas
and rejected all of them; each retry started blind and re-killed the same ideas (parking-sign reader, cloned-voice
bedtime stories, jigsaw solver, video home inventory). The last four Scouts (Codex and Haiku) ended the same way.

- [x] `packages/core/src/scout-memory.ts`: `rememberRejections()` keeps an invalid attempt's killed shortlist on the
  job (`payload.rejected`, deduped by title); `scoutRejections()` reads those plus finished jobs' `result.shortlist`,
  the current job's first, then newest, minus titles that became opportunities, capped at 100 (reason cut to 180
  chars). Existing history (754 rejected ideas in finished jobs) counts at once; no migration.
- [x] `prompts/scout.md` gets `{rejected_ideas}` next to prior opportunities: don't research them again unless new
  dated evidence overturns the reason. The repair continuation's task context includes it too.
- [x] Engine: new optional `StageModule.onInvalidOutput()` sees each invalid output before repair/failure. Scout's
  records the rejections and, for an empty batch with a rejected shortlist, skips the repair run: the attempt counts
  as a failure ("No survivors: …") and the retry starts fresh with the memory. Retries stay (the user wants a Scout
  click to keep trying for opportunities); an empty batch with no shortlist is still repaired.
- [x] Tests (scout-research): empty batch → no repair, second attempt's prompt lists the first's rejections, later
  Scouts see them (minus opportunities); repair continuation keeps its policy/limits and now carries the rejections;
  exhausted empty attempts = 3 runs, not 6. Focused scout/prompts/engine tests **51 passed**, typecheck passes,
  `pnpm demo:m1` **7/7**. No live agents.

Not changed: the competition-gap bar stays at 3 (discussed: lowering it alone would have passed 4 ideas since
2026-10-07, all with a wedge that didn't hold, i.e. it would drop the wedge requirement). Job 373's own rejections
were never stored (it predates this); its run folders still hold them if wanted.

Next: review, merge, restart `pnpm start` so the worker loads the new engine and prompt.

## Pipeline and Reels cleanup (2026-10-12, requested; review milestone)

- [x] Pipeline: Verify is part of Scout, so VERIFIED is simply where an idea joins the pipeline. The Discovered
  column, "Your call" / "Same-harness check" pills and the score-bar / Your-call attention items are gone from this
  screen (`applyScoreBarToAll` removed; the per-idea score-bar action on opportunity pages stays). Only verified ideas
  are shown; the archive keeps killed/parked ideas that once reached VERIFIED (`everVerified()` in core).
- [x] Board only (the table view and its toggle are removed); Running now moved to the top, above Needs you.
- [x] Needs you items dismiss with an ✕ (hidden at once, Undo in an 8 s toast). Stored server-side in
  `settings.dismissedAttention` so every device and the sidebar/tab counts agree; pruned to items still present, and
  aggregate ids name their content (the Reels queue's ideas, a harness's status) so a changed item shows again.
- [x] Running now, Needs you and each board column collapse (`Fold`, remembered per device in localStorage).
- [x] Reels: New / Validated / Passed switch at the top centre (dark pill, above the film on wide screens, on it on a
  phone). New by default, Validated when nothing is new (then Passed). `?at=` opens the list holding that idea;
  the address keeps `?show=`. A reel you decide on stays until you switch lists, so its answer stays visible.

Validation: typecheck passes; focused tests (state-queue, rules, tab-memory, momentum) **50 passed**. Browser check on
a separate demo DB (worktree, port 3120, a rendered sample film attached to three demo ideas): dismiss + Undo, count
updates, folds remembered across reloads, list switching, pass → stays in New → empty New message → fresh load opens
Validated; desktop dark and 375 px light. Console shows only the existing dev-mode "uncached data" warning (every page).

Known issue (pre-existing): `pnpm demo:data` fails at its film step: the fake recordings have no `film_brief` stage
since Film brief became the default.

Next: your review; restart `pnpm start` to pick up the dashboard changes. No migration.

## Idea detail spacing and action hierarchy (2026-10-12, requested; review milestone)

- [x] Fixed `/pitches/<id>` (Ideas detail): the legacy phone preview layout's `display: contents` flattened the
  brief rail and removed its spacing. The scoped idea layout now keeps a normal, unbounded page flow at every
  width, with 28 px between groups and a shared reading width for the brief and full research.
- [x] Grouped Reels/chat actions (stacked and full-width on phones), separated taste from navigation, grouped
  progress and its next action, and gave decision time/reason their own lines. Decided ideas say “View in Reels”.
  Cards have more padding, readable values, two columns on phones and three on wider screens; research sections
  have distinct spacing and dividers. Existing design tokens and pipeline actions remain unchanged.
- [x] `pnpm typecheck`, `pnpm build`, and `git diff --check` pass. Browser QA on Recall Player (#137) from a
  separate SQLite backup, in light/dark at 375/900/1440 px, passes both dev and production: no horizontal overflow
  or page errors, 44 px actions, 28 px group gaps, research expansion, and navigation to chat. Screenshots and the
  QA script/results live in `data/idea-layout-review/`. No agents or paid calls; live DB was only read for backup.

Known: production build has the existing dynamic-filesystem tracing warnings. Next dev also logs existing
uncached-data navigation warnings on idea/chat routes (production checks pass); this task changes layout only.

Next: review the layout; restart the everyday `pnpm start` stack to load the newly built dashboard, then reopen
the idea on the phone. The existing everyday server/worker were left running; no Android rebuild is needed.

## Scout research continuation and smaller honest batches (2026-10-12, requested; review milestone)

- [x] New researched Scout contract accepts 1–5 candidates (3–5 remains the target); the legacy Scout contract
  stays unchanged. Consumer/capability mix minimums apply to batches of 3–5, so one good survivor never needs
  filler. Community separation, individual research/constraints, worker HTTP evidence and score/wedge checks stay.
- [x] Scout-specific `scout-repair.md` continues research with the full task/context, previous output and errors,
  web search/fetch and the original web-only policy; no shell, credentials or extra write paths. It may fetch
  missing quotes/evidence or find replacements; other stages keep their offline structural repair. The task
  context omits its duplicate output schema to avoid wasting context. Prompts and SPEC/AGENTS are in step.
- [x] Existing limits unchanged: one continuation per attempt, the normal per-run caps and bounded failure count.
  Empty batches remain invalid rather than becoming a success or fabricated survivor. Final repair errors now
  appear in the redacted failure reason instead of only the generic “still invalid” message.
- [x] Fake regression coverage: 1/2 survivors without padding or repair, empty output → research continuation with
  original context and unchanged policy/limits/workdir, exhausted empty attempts → failure/no ideas or films,
  and other stages' repairs remain offline. Focused checks and typecheck pass; `pnpm demo:m1` **7/7**.

Validation: full fake-only suite **539 passed / 42 files** with browser/local-server permissions; final focused
engine/research/prompt checks **75 passed**, typecheck passes and `pnpm demo:m1` **7/7**. The sandboxed baseline
was stopped after local-server/Chromium permission errors. No live agents, media calls, DB changes, failed-job
retries or dashboard UI changes. No real Scout quality/continuation run was made; judge the next one in Reels.

Next: review, then restart `pnpm start` so the worker loads the new engine. Existing failed jobs keep their history;
a dashboard retry/new Scout will use the continuation on its next invalid output. No migration or adapter flags.

## Private idea chat (2026-10-12, requested; review milestone)

- [x] Local `idea_chats` / `idea_chat_messages` persistence (migration 0011), validated send/model/reply contracts,
  redacted research snapshots and full bounded history, client-UUID send dedupe, one pending reply per conversation.
- [x] `idea_chat` uses the existing engine and worker, prompt versions, isolated offline sandbox, caps, usage logs,
  pause switch and concurrency. The selected agent/model is explicit; cooldowns wait for it rather than switching.
  Explicit models use their own reasoning/advisor defaults; defaults still inherit Harnesses' Idea chat override.
  Demo accepts fake agents only. Questions do not change the pipeline or receive visitor data/credentials/page code.
- [x] Stop cancels the job and the scheduler aborts the run. Engine checks cancellation before failure handling and
  application. Retry creates a new job and rebinds the question; stale replies cannot win. Jobs Retry refuses chats.
  Fake acceptance: `pnpm demo:chat` (six cases); final chat/engine/model/prompt/LAN checks: 72 passed; typecheck passes.
- [x] ChatGPT-style full-screen conversation UI, on-page agent/model picker (including custom IDs), saved-history
  sidebar/phone drawer, safe Markdown with tables/code, copy, starter questions, stop/retry, pinned auto-growing
  composer, desktop Enter/Shift+Enter and mobile multiline Enter, draft recovery, offline/reconnect feedback.
  Both idea detail routes offer Ask about this idea; reopening resumes the latest chat; New chat is separate.
  The chat owns scroll/chrome and uses VisualViewport and safe areas. Cached hidden chats close menus and stop polls.
- [x] Browser checks on separate fake DB at :3116, 1440×1000 and 375×812, light/dark: entry links, model switching,
  saved conversations/reload, stop/retry, draft retention, history drawer, no page errors/overflow. Screenshots and
  QA scripts in `data/chat-review/`. Additional checks passed for safe table/code rendering, scroll retention,
  offline drafts, hidden-chat polling cleanup, latest-chat reopening and a 375×440 simulated keyboard viewport.
- [x] Final production browser smoke after navigation/announcement polish: New chat URL/reset, latest-chat resume,
  fake-only model menu, multiline mobile Enter, safe Markdown, offline draft, scroll retention, hidden polling and
  375×440 composer bounds pass with no page errors. `data/chat-review/extra-results.json` records the results.
  Two working-step commits; UI, SPEC/AGENTS and README runbook complete. Ready for human review.

Validation: inherited sandbox run hit localhost/Chromium permission errors plus a pre-existing mismatch between
SPEC Appendix A and the already-updated Scout prompt. Synced the two missing constraint/Think-big paragraphs in
SPEC (no Scout behavior change). The full fake-only suite with browser access passed **531 tests / 42 files**;
the later demo-agent/default-reasoning regressions passed in the final **72-test** focused run. Production build
passes with the existing dynamic-filesystem tracing warnings. Palette tokens unchanged; no adapter flags changed.

Limits: replies appear after the runner finishes and validates its answer (not streamed token by token). Research
is saved context with no live web access. No real model or paid media calls, live DB migration or Android build.
The viewport checks simulate keyboard height; a physical phone's keyboard has not been exercised.

Next: your review. Restart `pnpm start` to apply migration 0011 and run both worker
and dashboard. No new environment variables, credentials or Android APK. This request does not start M3.

## Scout: ideas the user can use or judge themselves (2026-10-12, requested; review milestone)

The user found Scout's ideas too niche: products for situations they don't share and could never check before
shipping, even if they built them. They didn't want an "about me" profile (it would bias Scout toward their
interests); they want ideas any ordinary adult could use and judge.

- [x] New constraint `judge_it_myself` ("I can use or judge it myself") in `CONSTRAINT_KEYS`. It's required on new
  Scout research (`ResearchedScoutOutputSchema`, note ≥ 20 chars: how to try it in ten minutes and spot a bad result)
  and optional in `ConstraintCheckSchema`, so stored outputs stay readable. `constraintRows()` shows it only when it was
  checked. A failed check is killed by the existing Scout constraint filter.
- [x] `prompts/scout.md`: the constraint (no products only a professional, or someone with a specific condition, job,
  trade, status, life event, place, device or hobby, could check; "not about my interests"); "Think big" prefers
  situations most adults share; a broad group ("general search", an app store) counts as a community, so the
  one-per-community rule no longer pushes ideas into small forums; an instruction to fill the check honestly.
- [x] Demo recordings regenerated (`scripts/make-demo-recordings.ts`); test in `scout-research.test.ts`.

Decisions: a constraint rather than a new score: it's a yes/no the user wants enforced, and constraints already kill
by Scout's own check. No user profile, by the user's choice.

Verified: `pnpm typecheck`; core tests plus scout, engine, verify-guardrails, reel-reruns and model-override (158 pass).
The full suite wasn't run.

Next: judge the next real Scout run in Reels. If ideas still lean niche, the families list's "segments too small
for incumbents to bother with" and the growing prior-opportunities exclusion are the next things to look at.

## Scout owns checked research; the human is the second opinion (2026-10-12, requested; review milestone)

- [x] Removed the independent reviewer from the active pipeline. Scout discovers ideas, fetches/checks evidence,
  reads actual publication dates and copies source quotes, checks competition/the wedge, states the case for and
  concerns, and returns final scores in the same agent session. New `ResearchedScoutOutputSchema` requires the
  research; legacy stored Candidate/Scout/Verify contracts and results remain readable. No duplicate correction
  output or second model call is required. The prompt keeps taste, capability/consumer breadth, fairness and
  willingness-to-pay-as-a-test-question rules.
- [x] Worker HTTP re-fetches run after output validation, once per distinct citation with four concurrent requests;
  their results pass into the same atomic/idempotent Scout application as source checks, evidence decisions,
  score/wedge gates and film requests. HTTP 404/410/DNS misses override the agent; bot blocking stays inconclusive.
  Sources use the checked actual dates/support/quotes, and insufficient recent evidence remains a final system
  kill. Final Scout scores use the retained `verifyBar` setting; score/wedge kills remain revivable judgments.
- [x] Scout survivors queue Film brief/Video directly. Your Reels Validate/Pass remains the human review and page
  gate; Pitch/Concept cannot run first. Existing films, pages, decisions and research are preserved. No DB migration.
- [x] Retired Verify from the stage registry, new defaults, routing/model/run-limit controls, prompt navigation,
  retry UI and re-review actions. Requests/retries fail explicitly and direct engine execution starts no agent.
  The scheduler cancels queued/blocked/paused Verify jobs, including old jobs beyond the recent list and while
  paused globally, without modifying their idea or needing any available harness. Stale running jobs are handled
  by existing worker recovery before cancellation. Restart the old worker to apply this behavior.
- [x] Dashboard describes research and your review, avoids duplicate Scout/Verifier competition rows for new
  research, and retains historical Verify details/calibration as history. Old incomplete research stays Discovered
  with a next step to run Scout; no sources or successful review are fabricated for it. SPEC, AGENTS and README
  updated together. Demo Scout recording now carries checked research; a separate legacy fixture preserves tests
  of old kills, scores, revival and historical calibration without invoking a retired reviewer.
- Validation: full fake-only suite **523 passed**; final focused core/engine/research/human-gate/legacy checks
  **109 passed**; typecheck and production build pass; `pnpm demo:m1` **7/7** (includes no Verify runs).
  Final retirement regression also covers >100 newer jobs. Build retains the existing filesystem-tracing warnings.
- Browser: separate scratch fake DB at :3112, no worker or paid calls; Pipeline, opportunity Overview/Evidence,
  Settings, Harnesses, Prompts, Reels and a cancelled legacy Verify job, light/dark at 375×812 and 1440×1000; no overflow or page errors, current
  Verify controls and retired-job Retry absent, final Scout scores/source labels and competition rows correct. Screenshots and QA tools:
  `data/scout-review/`. No live DB or Android shell changes.
- Limitation: no real Scout or media call made; token savings and the combined prompt's quality need the next real
  run. Existing Scout caps stay as configured. Retirement preserves older incomplete opportunities rather than
  auto-approving them or spending another reviewer run.
- Next: your review. Restart `pnpm start` for the new worker and dashboard; no migration or APK rebuild needed.

## Tap to expand reel descriptions (2026-10-12, requested; review milestone)

- [x] The existing caption toggle was unreachable: `.reel-ui` disables pointer events and only its buttons/links
  opt back in, while the caption was a clickable paragraph. Converted it to a native button with `aria-expanded`:
  tap to expand inline, tap again to collapse, Enter/Space work. Caption gestures don't pause the film, turn a
  version or trigger hold-to-hide. The expanded text has a readable scrim, preserves line breaks and scrolls within
  42dvh for long legacy descriptions; idea/decision controls stay visible. Changing versions resets it; returning
  to a cached tab preserves the expanded state (verified by going to Ideas and back on the final build).
- [x] Scratch fake DB browser check: 375×812 and 1440×1000, light/dark; normal caption grew from 20 to 117 px with
  all text visible and playback continuing. Tap/keyboard collapse/expand and version-change reset verified. A long
  temporary caption scrolled to the end (341 px viewport, 861 px content, scrollTop 520) without pausing/hiding the film;
  restored the original scratch metadata afterwards. No overflow or script errors. Screenshots: `data/caption-review/`.
- Validation: inherited full suite 512 passed; final build, typecheck and dashboard tests (18) pass.
  No live DB, agent/media calls, palette or Android changes.
- Next: your review. Restart `pnpm start`; no APK rebuild or migration required.

## Simple Jobs and icon-only phone navigation (2026-10-12, requested; review milestone)

- [x] Jobs table replaced by a compact list: stage, idea, status with its icon, and elapsed/relative time. Whole rows
  open details; models, harnesses, attempts, errors and logs remain there. Removed the unnecessary latest-run query.
  All shows in-progress work before recent history; All/Active/Attention/Done filters fit the phone's width. Short
  description and useful empty states, no horizontal scrolling, no hover blocks on phones.
- [x] Phone navigation: no visible labels, highlight capsule, raised active icon or underline. Paired outline/solid
  SVG marks (`TabIcon`) for Reels, Pipeline, Ideas, Jobs and More; transparent cutouts work on both themes and Reels.
  Full-width touch targets in the 58 px bar, safe-area padding, accessible names, haptics and cached destinations preserved.
  Count bubbles replaced by small attention/live dots, with accessible descriptions; sidebar remains labelled.
- [x] Browser on a separate scratch fake DB, no worker or paid runs: 375×812 light/dark and 1440×1000 light/dark;
  queued/running/blocked/failed/done/cancelled examples; whole-row job detail, restored filter on returning, all five
  phone icons including solid More, navbar over Reels. Width equals scrollWidth (375), no list table or tab labels,
  no script errors. Final build rechecked on phone: empty Done state and its See all jobs action work; each navbar
  target is 57 px tall (plus the bar border), and phone rows have no sticky hover highlight. Screenshots in
  `data/jobs-ui-review/`. No live DB, palette-token or Android-shell changes.
- Validation: inherited full suite 512 tests passed; dashboard tests 18 passed; typecheck and production build pass.
  Final production build and typecheck after the phone hover and empty-state copy cleanup pass.
- Next: your review. Restart `pnpm start` to serve it; no APK rebuild or migration needed.

## Smooth tab switching (2026-10-12, requested; review milestone)

- [x] Enabled Next 16's Cache Components / React Activity to retain recent screen DOM and state, plus a 60-second
  client route cache and full navigation-link prefetching. Root HTML is prerendered; SQLite reads remain behind
  `connection()` and root Suspense, with no server data caching. Read the installed Next navigation, staleTimes,
  Cache Components, migration and preserving-UI-state guides before changing this.
- [x] Phone tabs and desktop navigation return to their last query (Reels idea, Pipeline view, Jobs filter); small
  session-only tab memory restores window scroll and never saves detail routes over their parent tabs. Two regression
  tests cover filter/idea retention, detail isolation, changed-filter resets and independent scroll positions.
- [x] Cached Reels retains selected versions, pause/sound, active idea and editor drafts. Hidden films pause, including
  outstanding autoplay promises; hidden modals leave the native top layer, and hidden Reels releases its chrome via
  `data-reels` rather than global `:has` selectors. Live polling, action invalidation, pull-to-refresh and app-return
  refresh remain in place. Next bounds retained DOM to its three most recent routes; older screens may remount, with
  their remembered tab query/scroll restored. First visits/expired data can still need a server response.
- [x] Browser QA on the scratch fake DB at :3107: light/dark, 375×812 and 1440×1000; selected paused version retained
  through tabs/details; inactive video silent; menu closes on navigation; Pipeline table and Jobs Active filter retained;
  Ideas scroll restored exactly (685.5 px); a new scratch queued job appeared via existing polling without navigation.
  No script errors/overflow. Screenshots: `data/tab-cache-review/`. No Android shell change or APK needed, no paid runs,
  live DB changes or worker launched. A phone scroll bug found in QA was fixed: shared links must not overwrite a
  returning tab's saved position before its screen restores it.
- Scratch-server teardown after closing an active tab printed Next's `ERR_INVALID_STATE: Controller is already
  closed` for an aborted stream. Navigation and polling remained functional with no browser errors; server was stopped
  deliberately. Recheck this framework log if the production server reports aborted navigation streams.
- Validation: typecheck and production build pass; dashboard tests: 18 passed. Baseline: 509 passed, one inherited
  iframe-count assertion failed because Pitch details no longer embed pages; corrected the minimum to one, keeping
  all sandbox checks. Full changed suite: 511 passed, sample-film render timed out while builds ran concurrently;
  the isolated render retry passed (107 seconds), covering all 512 tests across the full run and retry. Palette tokens
  unchanged.
- Next: your review. Restart `pnpm start` to serve the dashboard change;
  no migration or APK rebuild is required. This requested milestone leaves M3 unscheduled.

## Reels-first workflow (2026-10-11, requested; review milestone)

- [x] Verify passes queue Film brief + Video before any page; Pitch's old film chaining and Verify's direct Concept
  chain are removed. Old `autoChain.pitch` / `verifyToConcept` values remain readable and cannot bypass validation.
- [x] `videos.pitch_id` is nullable; films/locks/versions belong to opportunities. Migration 0010 keeps compositions,
  MP4 names, favourite timestamps, old decisions (backfilled into `idea_reviews`) and continued concepts. No live
  database was migrated during development. The M2 seed retains its direct Concept acceptance path.
- [x] Factual product card from opportunity + Verify: proposed benefit, audience, mechanism, wedge, why now, price
  hypothesis, dated claims/quotes, alternatives, case for and concerns, risks. No page files, fonts, visible words or
  design. The brief may choose a short working name; it is checked for trademarks. Card saved once on the job and
  retained through builds, edits and repairs; Pitch gets the validated film's card to retain its product identity.
- [x] Human Validate queues one Pitch, only its clean checked page queues Concept; Concept 1/Assets reuse the page.
  Pass logs a human kill/reason, cancels queued Pitch/Concept and blocks stale page application. Validation rechecks
  evidence, judgment revives require a reason, rule kills stay final. Taste and version favourites stay separate.
- [x] Reels is home/first phone tab; Pipeline moves to `/pipeline`. Ideas/pitch details hold research and progress,
  without film/page embeds. Validate/Pass below the caption; ⋯ edits the selected version, rebuilds its saved brief,
  or finds a new film (brief + build). Old versions stay; one active film job per idea, exact source notes/circles,
  drafts per source and a fixed editor footer. Active jobs link from Reels. Existing media caps, models and gates.
- [x] Migration, page-gate, selected-version edit/rerun and end-to-end fake tests; `pnpm demo:reels` prints PASS for
  the order, selected-brief rebuild, validation chaining and pass-without-page. Updated SPEC, AGENTS, README and
  `demo:data` / Android-check expectations. No new environment variables or paid runs.
- [x] Full suite: 39 files, 510 tests passed (including real rendering, code checks and preview sandboxing). Final
  targeted migration, page/Concept guards, selected-version edits/reruns and prompt checks passed after cleanup.
  Typecheck, production build and `pnpm demo:reels` pass. No palette tokens changed.
- Verified so far: typecheck and production build; migration test; fake pipeline/rerun suite; existing film studio
  tests including a real render (16 passed). Initial baseline inside the sandbox failed Chromium launch/local HTTP
  binds, and its no-key music test read the real daily cache; rerun with local-process access, and that test now uses
  a larger test cap. The first changed full run found old pitch-dependent film-studio setup; updated it, all 16 pass.
- Browser checks use a scratch fake DB on :3107, with existing local MP4s only for playback. Editing a selected version
  preserved a comment and circle across close/reopen and queued exact source feedback; no browser errors. A phone
  layout issue (Apply scrolled away) led to the fixed editor footer. Light/dark at 1440 and 375 px checked in the
  browser: Reels, editor, research details and idea library fit with no horizontal overflow. Pass and revive/validate
  confirmations, selected older version, exact queued feedback, both rerun confirmations and payloads, immediate
  disabling during active work, version selection retained on server refresh, and zero script errors verified.
  Screenshot artifacts: `data/reels-review/` (gitignored). The Android shell was unchanged; native-device
  `android:check` was not run. The next real film is the quality test of the richer card; no paid agent/media calls
  were made for this milestone.
- Next: your review of this completed requested milestone. Restart `pnpm start` to apply migration 0010 and serve the new
  worker/dashboard; then choose/validate an idea in Reels. This requested milestone leaves M3 unscheduled.

## Image edits in the film studio: FLUX.3 Edit (2026-10-11, requested)

The user saw film 43's dog cut out and pasted onto a generated hallway: it looked bad. The agent had no way to make a
picture from earlier ones, and the prompt said figures are "usually" cutouts.
- [x] `edit_of` on `FilmImageSchema` (1–4 earlier images, image 1 first) and the model `flux-3-edit`
  (`FILM_EDIT_MODELS`, the default when `--edit` is given; `filmImageProblem()` refuses an edit without refs, refs on
  another model, an edit with `style_of`, an image made from itself). Studio: `./film image <name> --edit hall,dog
  --prompt …` (cutout/depth still apply to the result); treatments (`produceFilmMedia`) support it too.
- [x] fal endpoint checked on 2026-10-11 (`https://fal.ai/api/openapi/queue/openapi.json?endpoint_id=blackforestlabs/flux-3/edit-image`):
  input `prompt`, `image_urls` (1–10, URLs or data URIs, ≥ 256 px), `aspect_ratio` (auto, 21:9 … 1:2; our 2.35:1 →
  21:9), `resolution` (512sq, 768sq, 1k, 2k, 4k), `output_format`, `safety_tolerance` 0–4; output `images`. Price
  from its page: $0.048 a 1K image (the launch price of $0.024 ended 2026-10-08). We always ask for 1k.
- [x] Prompt (`IMAGE_CRAFT`, `FIGURES_COMMISSION`): a subject inside a photographed or painted place is made there
  with `--edit` (light, shadows, contact, perspective, grain); cutouts stay for graphic worlds. Offered as a tool,
  not a rule. Film brief: `material` can name "a subject placed into a scene by an image edit".
- [x] Tests: film-studio (16, a new edit test on the fake backend: request refs, refusals, help), prompts, stage,
  media; typecheck. Not tried against the real fal endpoint yet (no paid call made).
- Next: watch the next films with a figure in a scene; if edits come back off-style, consider `resolution: "2k"`
  (price unknown) or passing the cutout instead of the full image as the subject reference.

## Android APK refreshed (2026-10-11, requested)

- [x] Rebuilt the release APK from the current checkout with `pnpm android:build`; signing verification passed.
  Download: `data/android/opportunity-engine.apk` (gitignored). One existing Android API deprecation warning.
- The APK is the WebView shell; dashboard changes come from the paired server. Restart `pnpm start` to serve the
  latest dashboard and worker changes if the everyday stack is still running an older build.

## No synth notes over the music track (2026-10-11, requested)

The user heard the same basic synth pads and chords in the latest films, laid over the ElevenLabs track and often not
matching its mood. Films 40–42 all did it: `S.pad` chords (40, 42), a `S.pluck` loop (42), `S.chime` / `S.glass` (40, 41),
`S.bass808`. The prompt already said "not for more music"; the agents ignored it, so it is now a check.
- [x] Runtime (`oe-video.js`): the kit counts its top-level pitched calls (`PITCHED`: pad, strings, choir, organ, arp,
  stab, keys, pluck, musicBox, chip, bass, bass808, chime, glass) and `renderAudio()` returns them as `played`.
  Nothing in the contract changed: films without a track still use every instrument.
- [x] Renderer: with a music track, any of them is an error (`pitchedOverTrack()`), so it shows on every `./film
  render` and is fixed in the session (a repair run if not). The contract shown with a track lists no instruments,
  drums or chime/glass. Video Editing of an older film that did this will meet the error and fix it.
- [x] Prompts: the Video/Video Editing sound section (`MUSIC_SOUND`) now asks for sound design made for this film:
  generated foley described like a foley artist, layered, varied per repeat, changing with the story; a pitched
  moment is a generated sound or part of the music brief; kit effects only for the small things. Film brief: the
  `sound` field names real sounds of the world, never synth notes over the track.
- [x] Sample films with a track (capo-sheet-music, capo-sheet-depth) lost their chimes/glass (pops, ticks, the capo
  sound). video.test.ts (15) + stage/prompt tests + typecheck pass.
- Not done: the kit's instruments themselves are unchanged; they're only used when no music service works (rare since
  every film needs a track). Raw `S.osc` tones aren't checked (a 6 kHz ring in film 40 was deliberate design); the
  prompt forbids "your own oscillators" as notes. Next: watch the next films' scores for synths made with `S.osc`.

## Reels: Instagram-like, cost in ⋯, hide the UI (2026-10-11, requested)

- [x] Minimal rail like Instagram's: outline icons, no circles, no words (screen-reader text kept), counts only;
  Details, MP4 and the old Info link moved into ⋯; sound is a small corner button; version bar → dots + hover chevrons.
- [x] ⋯ sheet: model/effort/advisor, agent runs (API-price equivalent, with a note that a subscription uses quota),
  generated media, total, length, date; See details, MP4, Hide UI.
- [x] Hide UI: press-and-hold hides it while held; "Hide UI" or F hides it (fixed full-screen layer + Fullscreen API
  where available) until a tap or Esc; the active reel stays in view across the switch. The system bar (paused / no
  harness) no longer pushes the feed under the tab bar on Reels.
- [x] Verified on the scratch demo copy: 375 px dark and desktop light, sheet contents, hide/tap/hold/F/Esc, swipe
  versions, no overflow; typecheck.

## Film versions: all versions on the pitch, swiped in Reels, one liked per brief (2026-10-11, requested)

- [x] Pitch page: "All versions (N)" under the film, grouped by brief (A/B builds, edits), each with model, effort,
  advisor, agent and media cost, date, inline playback, and a heart; "Shown first" marks the current one.
- [x] Reels: swipe left/right (or ←/→, H/L, the ‹ › bar) between a reel's versions; the bar says "n / N · kind" and ♥
  for the liked one; the heart on the rail likes the version on screen. The version on screen is tracked by id, so a
  like (which reorders the versions) doesn't jump.
- [x] Data: `videos.liked_at` (migration 0009); `likeVideo()` keeps one per brief and makes it current; `createVideo()`
  keeps a liked version current when another of its brief lands. Decision: liked = current, so every view agrees;
  the heart is about the film, the thumbs stay about the idea.
- [x] Verified: typecheck; core video-likes (2), stages video/video-edit (15), dashboard (16) tests. Browser on a scratch
  copy of demo.sqlite with four versions (sample films): 375 px dark and desktop light, swipe/keys/tap, like moving
  within a brief, reload starting on the liked one, no overflow, no console errors on a fresh load.
- Next: restart `pnpm start` (migration 0009 applies on start).

## Cheaper films: studio fixes + a build-model A/B (2026-10-11, requested)

- Why: an Opus 5.5 brief + Opus 5.5 (medium) build is the user's quality bar, but one film used ~20% of a 5-hour
  window; Reels-first would need a film per idea. Trace of real runs (jobs 313–327): the brief is ~$0.4–0.7, the build
  ~$3–5.6 over 83–131 turns (4–8M input tokens, ~97% cached: the session re-read each turn, 36k → 160k). Output
  (~80k incl. thinking) is the other half. Sonnet/Haiku builds weren't cheaper per film: they take more turns.
- [x] Fixed what wasted turns in real runs: false "studio is not running" (9 runs; sync ffmpeg stalled the
  heartbeat → `ffmpegAsync()`, client tolerates 120 s); output.json over the schema's lengths (repair run on most
  Opus films → `./film render`/`status` list it); "board" blocked as a brand from competitor "Board Bots"
  (`trademarkTermsFor(…, { leadingWords: false })` for generation prompts); a refused music brief turned music off
  for the film (now `MusicBriefRefusedError`: rewrite, music stays on; a failed service hands over to the other paid
  one, ElevenLabs ↔ fal; the user: "i always want there to be music").
- [x] Cheaper review: `./film stills` and `render` put their frames on one sheet (`writeSheet()`), singles for details.
- [x] `payload.modelOverride` (per job, per harness) + `pnpm film:ab` (scripts/film-ab.ts): builds films from existing
  briefs with chosen models, claimed by the script so the running worker never takes them, keeps the current film.
- [x] A/B (same briefs, only the build changes; A/B on the new studio, baselines on the old one):
  | Brief | Opus medium (baseline) | Opus low | Sonnet 5.5 medium + Opus 5.5 advisor |
  | 326 (pitch 64) | $3.81, 83 turns + repair (job 327) | $1.74, 48 turns, 8 min (job 328) | $2.00, 62 turns, 16 min (job 329) |
  | 324 (pitch 92) | $3.27 incl. repair (job 325) | $1.17, 35 turns, 7 min (job 330) | $0.96, 45 turns, 10 min (job 331) |
  Later, Haiku 5.5 high + Opus 5.5 advisor on brief 324: $2.00, 119 turns, 20 min (job 334, video #41); its run
  still hit "studio is not running" 10 times. Cause: the heartbeat file was rewritten in place and ./film read it
  empty (not the 15 s window fixed first). Fixed with an atomic write + a 5 s grace in ./film; tested from a separate
  process. The earlier A/B runs may have lost turns to it too.
  No repair runs in any A/B build. Costs are what the CLI reported (whether the advisor's share is in Sonnet's $ is
  unverified). The quality call is the user's: the A/B films are versions of pitches 64 and 92 (Reels, swipe).
- Verified: typecheck; film-studio, music, video-stage, lint, model-override tests (57 passed).
- Next: the user restarts `pnpm start` (the running worker still has the old studio); compare the A/B films; then the
  Reels-first milestone (films only for Verify "pass", landing pages only after a reel is validated).

## Your taste: like / dislike steers Scout (2026-10-11, requested)

- [x] Table `idea_feedback` (migration 0008): one verdict per opportunity (`like` | `dislike`), where it was given
  (`pitch` | `video` | `reel`), timestamps; cascades with the opportunity. `setTaste()` (null clears), `tasteFor()`,
  `tasteByOpportunity()`, `tasteProfile()` in `packages/core/src/taste.ts`.
- [x] Scout's prompt gets `{taste}` (`tasteSection()`): the liked and disliked ideas with family, shape, lens, community
  and wedge (20 most recent of each), the families/shapes/lenses they lean to, and a steer that grows with the count:
  1–4 tips close calls, 5–14 at least half the candidates and the pick, 15+ all but one exploration. It says to find
  new ideas of the liked kind, never the same ones. "Prefer the least-tested families" now comes after taste.
- [x] Dashboard: Like / Dislike on the pitch page ("Your kind of idea?"), icon buttons beside its video, two buttons on
  the Reels rail, a Liked/Disliked marker on Pitches cards. Tapping the pressed one clears it; optimistic with a
  haptic and a toast saying how hard Scout leans now; reverts on error.
- [x] Decision: the verdict is on the idea, not the film or page (the goal is steering Scout), so one control state is
  shared across pitch, video and reel. Go deeper / Not for me are unchanged and don't count as taste.
- [x] Verified: `pnpm typecheck`; taste, scout-breadth, prompts and dashboard tests (39 passed). Browser on a worktree copy of
  demo.sqlite with two sample films (port 3107): like on the pitch synced to its video buttons and the reel; dislike
  in Reels (375 px, dark) showed on the pitch page (375 px, light) and the Pitches list (desktop, dark); no overflow
  or console errors; the rendered `{taste}` section checked against the demo DB. The everyday DB and stack untouched.
- Known: the breadth rules (half consumer apps, a third capability-lens, one per community) still bind even if your
  taste points elsewhere; revisit if the likes clearly favour, say, need-driven tools. Verify doesn't see taste.
- Next: restart the everyday `pnpm start` stack (migration applies on start), rate a dozen ideas, then run Scout.

## Video Editing: timestamped feedback and a revision job (2026-10-11, requested)

- [x] `video_edit` stage and `video-edit.md`: edits the saved composition with the same studio, renderer,
  honesty/craft checks, repair and failover as Video. It has its own harness routing, per-stage model/effort/advisor
  and limits. No new adapters, credentials, migrations or environment settings.
- [x] `requestVideoEdit()` validates 1–30 notes, each with source playback `at_sec`, a comment and an optional
  normalized ellipse bounding box; checks duration and the current source/pitch, redacts feedback and queues the
  job transactionally. Film brief, Video and Video Editing share the one-active-job-per-pitch guard.
- [x] Seed `video/` + `output.json` from the source; restore its studio media/music without another purchase.
  Read-only `feedback/notes.json` and `feedback/note-N.png` carry the exact source times and circles burned onto
  actual MP4 frames. The last-frame clamp also handles a note at the end. Apply stores a new video only after
  validation; a newer pitch/video wins, and failed edits leave the original current.
- [x] Older films remain editable: the first 17 of 22 current real films lack form/anchor/look/tempo fields.
  `VideoSourceOutputSchema` accepts those omissions on sources only; the edit writes the full current schema.
  Existing films over 25 s can retain their length, including ones without a generated track.
- [x] Nine editing tests: queue/model selection, exact timestamps, comment-only notes, bounds/redaction, legacy
  metadata, media restoration, stale versions/cancellation, repair/failure, quota failover and actual frame
  extraction/circle location. Shared film prompt sections checked against Video and Film brief.
- [x] Dashboard editor on each pitch: play/pause/seek; drag a circle with mouse or touch; comments with or without
  circles; saved timestamp links restore the source moment and mark; delete unsent notes; Apply includes the
  comment still being written. Annotations wait for the sought frame to load. Notes survive closing/reopening
  the dialog, and submission errors keep them available. Editing progress links to its job and refreshes the pitch.
- [x] Harnesses lists Video Editing in both the routing controls and the per-harness model/effort/advisor controls.
  README runbook and AGENTS conventions updated. No palette token changes.
- [x] Verified: `pnpm typecheck`; production `pnpm build` (existing filesystem-tracing warnings); full `pnpm test`
  (34 files, 492 tests passed), plus the later legacy-source case and all editing/shared-prompt tests (14 passed).
  Video/Film brief/Film studio and dashboard regression subset: 39 passed, including real studio render/review.
  Chrome with H.264 playback on a scratch copy of the real DB: light/dark at 1440 and 375 px; playback, seeking,
  mouse/touch drawing, comment-only notes, source timestamp and circle restoration, submitting an unsaved comment,
  exact queued payloads, no horizontal overflow or browser errors. Screenshots inspected in all four layouts;
  annotated agent source frames inspected too. All 22 current real films pass source compatibility validation.
- No real agent editing run was started, and the everyday DB was untouched. Demo mode replays a film recording;
  it demonstrates the job lifecycle, not semantic editing of the comments. If a source MP4 has been removed, the
  job warns and provides the saved composition and notes without stills.
- A pre-existing macOS test path mismatch surfaced in Audit: the test helper returned `/var/...` while the engine
  canonicalizes to `/private/var/...`. The helper now returns the canonical path; Audit passes.
- Next: your review of this requested feature; milestone scope unchanged. Restart the everyday `pnpm start`
  stack to load the new dashboard and worker stage, choose the Video Editing model on Harnesses, then try an edit.

## Reels: newest films first (2026-10-10, requested)

- [x] `reelFeed()` sorts current videos by their creation timestamp descending, then video id for ties. First-look
  and decision status no longer affect the order; a new film for an older pitch rises to the top. Superseded pitches
  and videos stay excluded; waiting badges and direct `?at=` links still work.
- [x] Updated the Reels convention in `AGENTS.md`.
- [x] Verified: dashboard typecheck; all 16 dashboard tests; headless Chromium against a copy of the real database
  (22 reels), light/dark at 1440 and 375 px: full feed matches newest-to-oldest video timestamps, direct links open
  the requested reel, no horizontal overflow or script errors. Screenshots inspected in all four layouts.
- Browser navigation that aborted video streams produced `Controller is already closed` in the dev server log;
  playback and browser checks passed. The video-serving route is unchanged by this ordering fix.
- Next: restart the everyday `pnpm start` stack to build and load the change; existing production processes still
  serve their earlier build. Milestone scope unchanged.

## Pitch films: the references' level of craft (2026-10-10, requested)

The user found the films' creativity held back by what they had to adapt to (the landing page above all) and shared
seven code-made pieces from X as the bar (a stippled bead atom with depth of field, a macro push into glossy beads,
ff-tracking's virtual camera filming a terminal through a lens shader, a living dot-matrix poster, a still cat whose
fur boils into fire, a refracted-RGB liquid shader, fframes' title). What they share: one material pushed to its
limit, a camera with real optics, transformation, sound made from the same idea as the picture, restraint. The user
keeps the story arc and on-screen words: the references set the craft, not the structure.

- [x] **No page design in either film run**: `productCard()` (`stages/video.ts`) gives the product in words only
  (name, headline, promise, audience, planned price, works-with, the page's visible words from its checks or its
  stripped HTML), as `{product_card}` and `product.json` (read-only). The `page/` folder and `{landing_json}` /
  `{page_dir}` are gone from both prompts.
- [x] **Shared prompt sections rewritten** (`video.md` = `film-brief.md`, word for word): "The bar" names the five
  qualities; "And it must sell, with a story"; "What the film must do" keeps the hook, adds "Tell a story in three
  movements" and "Words carry the story" (poster-set words, not subtitles), keeps one rule + one anchor and the end
  card; every hit you hear is "made from the same idea as the picture".
- [x] **Finding the film**: one form dealt from the catalog (`dealForms(…, 1)`), two wild cards from outside product
  films (`WILD_CARDS`, `dealWildCards()`), one concept from each plus one of its own; the catalog is "a library, not a
  menu"; a new **repost test**. With three dealt forms every film was a version of a catalog entry.
- [x] **Brief**: new optional `signature` (the shot people rewind for and its technique); `look` asks for the one
  material and the camera's optics, `sound` for what each kind of event sounds like. The build is told to spend its
  craft on the signature first.
- [x] **Five new forms** from the references (`forms.ts`): `object-study`, `lens-on-flat`, `metamorphosis`,
  `living-poster`, `liquid-light`, all buildable in code (no media needed).
- [x] **`shader()` in the WebGL kit** (`oe-fx.js`, documented in `videoContract()`): the whole picture as one
  Shadertoy-style fragment shader (`mainImage`, `iTime`, `iFrame`, `iMusic` = bass/mid/high/beat, `iChannel0..3` from
  images, textures, 2D canvases or other stages, y-up like Shadertoy; helpers `oeFbm`, `oeRot`, `oeLuma`, the kit's
  noise; uniforms as values, arrays or functions of t; works under `post()`, converting its display colours to linear).
  The build prompt's craft gains "Push the material", optics for the camera, and "Sound from the picture".
- [x] **Sample film `fixtures/video/memo-lift-lens/`** (form `lens-on-flat`): a 2D canvas of an old handheld's screen
  filmed through `shader()` (tilted plane, focus hunting with 24 golden-angle taps, an LCD grid in the sharp band,
  chroma and row tears on each tracker lock), the rows lifting off the glass into four warm files, kit score. Passes
  every check (`pnpm video:render fixtures/video/memo-lift-lens`: OK, 540 frames in 33 s).
- [x] Tests updated: `prompts.test.ts` (story, words, "sounds how it looks", product card, no page vars, repost test,
  wild cards), `video-stage.test.ts` / `film-brief.test.ts` (product.json read-only, no `page/`, one dealt form and two
  wild cards), `video-craft.test.ts` (wild-card dealing, a single dealt form left to chance), `film-studio.test.ts`
  (vars). Ran: those five files, and `video.test.ts` "every sample film" + "serves three.js" (pass). Typecheck clean.

### Decisions (and why)
- **fframes not integrated as a renderer.** fframes (github.com/dmtrKovalenko/fframes, MIT) is a Rust + SVG + Skia
  framework; a film there is a Rust crate compiled per film. Swapping it in would lose what the studio stands on: the
  honesty lint and craft checks read HTML text, the CSP'd sandbox, the agent's `./film` loop, the kit and Web Audio
  score. What made its films stand out is reachable here: its second pass (a flat frame filmed through an SkSL lens)
  is now `shader()` with a canvas channel, and its agent tools (`strip`, `frame`, `audio analyze`) already have
  equivalents in `./film render` (cut strips, frames, loudness). Its `onion` (blended frames to show a move's easing)
  could be a future `./film` command.
- **Model choice left to the user**: Film brief's model is set on the Harnesses page (Opus or Fable suggested).

### Known issues / next
- Not tried on a real run yet (real runs need the user's approval): brief + build on two or three pitches, compare
  with the earlier films.
- Text drawn into a shader can't be linted, so words stay HTML on top (CSS blur/transforms follow the camera). A lens
  over the words themselves would need the render to film the DOM (a second render pass); not built.

## Film brief: the film is found in its own run, on its own model (2026-10-10, requested)

The user tried Haiku 5.5 with an Opus advisor on the video stage: the films came out generic. Generic is a concept
problem, so the creative call now has its own stage (and its own model on the Harnesses page): a strong model finds the
film, a cheaper one builds it in the studio.

- [x] Stage `film_brief` (`stages/film-brief.ts`, `prompts/film-brief.md`, `FilmBriefSchema` in
  `core/schemas/video.ts`): reads the pitch page (read-only in `page/`), pitches three concepts from the dealt hand,
  holds them to the swap, first-idea, world and sale tests, and writes the brief: form, formal rule, anchor, hook,
  turn, end card, look, sound, duration, rough beats, material, `generic_traps`. No studio, no shell, no web, no paid
  call. Validation: a beat at or after the end is an error; an unknown form or one that isn't the chosen concept's is
  a warning. Its `apply` queues the build (`requestFilmBuild()`, idempotent per brief job); a pitch replaced meanwhile
  is skipped.
- [x] `requestVideo()` queues the brief when `settings.videoStudio.brief` is on (default), else the video job as before.
  `activeVideoJob()` covers both stages (one job on a pitch's film at a time); the pitch page says "writing its brief".
- [x] The build (`video.md`): "Finding the film" is now `{direction}`. With a brief, it is the brief (also in
  `plan/brief.json`, read-only) as the goal, with its form's catalog entry: a direction, not a shot list; the timings,
  words, material and craft stay with the builder, which checks its frames against `generic_traps` and reports any
  departure in `brief.departures` (a changed form without one is a warning). Without one, the old text (dealt hand,
  recent films, catalog), unchanged.
- [x] `video.md` and `film-brief.md` share "The bar", "The material", "What the film must do" and "Honesty rules"
  word for word (`prompts.test.ts`).
- [x] Routing: `film_brief` is in `ROUTABLE_STAGES`, the Harnesses page's model list ("Film brief"; video is labelled
  "Video (film build)") and `stageLimits` (40 turns, 20 min, $1.50). Settings → Pitch film studio has the switch.
- [x] Demo: `demo-film-brief` recording (the Capo Sheet ink film as a director would brief it); `applyDemoSettings()`
  adds missing stage recordings to an older demo DB's fake harnesses.
- [x] Tests: `film-brief.test.ts` (brief then build for every pitch, separate models per stage, the switch off, the
  brief in the build's prompt and workdir, the departure warning, the brief's checks). The test pipeline turns the
  brief off unless asked (`pipeline({ filmBrief: true })`): the other film tests are about the build session.

### Suggested setup
Harnesses page → Claude Code: Film brief on Opus (or Fable), Video on Sonnet 5.5 (optionally with the Opus advisor
for judging renders). Haiku as the builder was the setup that came out generic.

### Known issues
- `video.test.ts` "passes every sample film" and "renders a film on generated media" hit their 180 s timeout in a
  full `pnpm test` on the cloud container (real renders under load); unrelated to this change.
- Not tried on a real run yet: compare a few films (brief on Opus, build on Sonnet) with the earlier ones.

## Film studio: a real run checked; the repair run no longer replays the studio (2026-10-10, requested)

Checked job 307 (Haiku 5.5, first real studio run). Media worked: `FAL_KEY` and `ELEVENLABS_API_KEY` set, music and
images available (`musicProviderFor`/`mediaBackendFor` both ready), 4 fal sound effects made ($0.02). The agent chose
a typographic form and ordered no image and no track: both are optional in the prompt ("a real track, if the film
wants one").

- [x] Fix: the repair run serves the same workdir, and its studio re-ran every request of the first run (8 renders,
  the 4 sounds from the cache): renders 9 and 10 were spent by replays, and the agent's own renders were refused.
  `serveStudio()` now skips a request that already has an answer (test in `film-studio.test.ts`).
- [x] `VideoOutputSchema.music` said "when the Sound section asks for one"; the agent read it as "no music wanted".
  It now says to leave it out (a track is made with `./film music`).

### Known issues
- `film-studio.test.ts` "talks to ./film through files" is flaky when run next to `video.test.ts` (the slow render
  call gets exit 2, "studio not running", instead of 75): the heartbeat is judged stale under load. Passes alone.

## Every pitch film has a music track (2026-10-10, requested)

- [x] The user's call after job 307: a film must be cut to a generated track whenever one can be made. The prompt's
  Sound section says so (compose it early; it comes first in the budget), `./film music off` is refused while the
  music model works, and validation fails a film without a track (`trackRequired()` in `studio.ts`, an error for the
  repair run). It lets go when the music is off, the service failed for the film (`down.music`), the day's tracks are
  used or the film's budget or the day's media budget can't pay for a track: the kit scores the film then.
- Images stay optional (not asked for).

## Android app on an emulator; the production dashboard for every day (2026-10-10, requested)

The user: "the android app is not smooth at all and buggy … is there a way you could test it and iterate on it",
then "go ahead with the emulator, and switch to production build".

### What changed
- **Production stack**: `pnpm start` / `pnpm start:demo` (migrate → `next build` → worker + `next start`, LAN pairing as
  before). Measured against `next dev` on the same demo data: 0.64 MB of scripts instead of 4.3 MB, 10–15 ms per
  screen render instead of 35–190 ms warm, and no first-visit compile pauses (up to 1.9 s). The docs, the Settings →
  Phone app text, the pairing error messages and the app's own texts now say `pnpm start`; `pnpm dev` stays for working
  on the code.
- **Emulator testing**: SDK `emulator` + `system-images;android-35;google_apis;arm64-v8a`, AVD `oe-test` (Pixel-7-like,
  1080×2400 @ 420 dpi, host GPU). `pnpm android:build --debug` builds `opportunity-engine-debug.apk` (aapt2
  `--debug-mode`, `d8 --debug`) whose WebView turns on `setWebContentsDebuggingEnabled` (only when debuggable, so the
  served release APK is unchanged). `pnpm android:check` (`scripts/android-check.ts`): Playwright's `_android` attaches
  to the app's WebView, touches go through `adb input`; checks every screen fits with no console/script/5xx errors in
  light and dark, tab bar + active tab, back key history, first look preview width + a short swipe springs back, reels
  play and swipe, offline recovery (wifi/data off and on); frame times from `dumpsys gfxinfo`; screenshots in
  `data/android-check/`. 32 checks, all pass. How-to in `apps/android/README.md`.
- **Bugs found and fixed** (all seen on the emulator first):
  - First look: the page preview was only as wide as its content (347 of 380 px on a 412 px phone): the desktop
    grid's `align-items: start` survived into the phone's flex column. Now `stretch`.
  - `/prompts` laid out 447 px wide (an inline `gridTemplateColumns` beat the phone media query) and `/budget` 416 px
    (a header's segmented control didn't fit): `.settings-layout.wide-nav`, card/section head actions wrap, segmented
    controls scroll inside themselves.
  - Phone chrome (top bar, tab bar, decision dock) was translucent with a backdrop blur: page text showed through the
    dock's Skip and counter, and a blur over scrolling content costs GPU time on every frame. Now opaque.
  - The app's "Can't reach your Mac" screen stayed up after the dashboard came back (only "Try again" cleared it): it
    now hides when a main-frame load finishes without error, and retries by itself every 5 s while shown and in front.
  - "⌘↵ to submit" / "⌘S" hints hidden on touch screens (`.keys-only`).

### Decisions (and why)
- **Keep the WebView shell.** The jank wasn't from the shell: no main-thread long tasks during swipes or tab changes,
  and the big costs were the dev server and GPU-heavy CSS. Capacitor is the same WebView; a TWA needs HTTPS (a
  `*.ts.net` name, which `lan.ts` refuses on purpose); a native rewrite doubles the UI. Revisit with native screens for
  the swipe deck and reels only if a real phone still shows jank there with the production build.
- **The emulator finds bugs, not smoothness**: its GPU is emulated, frame times sit near 17–20 ms whatever the page does
  (A/B with blur off and live thumbnails hidden showed no difference beyond noise). The check prints frame times as
  information only.
- Playwright emulates `prefers-color-scheme: light` on any page it attaches to; the check turns that off
  (`emulateMedia({ colorScheme: null })`) or every dark check reads light. The app follows the system theme live.
- The check disables Android's stylus-handwriting tutorial (`stylus_handwriting_enabled 0`): it popped over the app
  after `adb input text`. Text goes through Playwright's `fill` instead.

### Verified
- `pnpm typecheck` clean. `pnpm test`: 479 passed, 1 failed: `audit.test.ts` "reads the page files read-only…", the
  known failure from before (runs dir through macOS's /var → /private/var symlink), untouched here.
- `pnpm android:check` on the emulator (WebView 124) against `pnpm start:demo` on fresh `pnpm demo:data` + three sample
  films: 32/32 pass. By hand: pairing via `oeapp://connect`, go deeper with a reason (stamp, confetti, next pitch,
  "Queue cleared"), pass with a one-tap reason, reels with sound, dark mode switched live, offline → online.

### Known issues
- Reel swipes have the worst frame times on the emulator (p90 34–69 ms, p99 110–150 ms; no long tasks): likely video
  decoder start-up for the next reel. Needs a real phone to tell.
- The emulator's WebView is 124 (no Play Store image); phones have newer ones.
- `pnpm video:render … --pitch` failed once per film on the first try ("Command failed", worked on retry) while
  filling demo data; not investigated.
- Each screen prefetches its visible links (production `next start` behaviour): many small RSC requests on lists such
  as Jobs. The server answers each in ~1 ms; watch it over Tailscale.

### Next
- The user installs the new build on the phone and runs `pnpm start` instead of `pnpm dev`. Then the same check on the
  real phone over wireless debugging (`adb pair` / `adb connect`, `--url http://<mac-ip>:3000`) for real frame times,
  especially reels and the swipe deck.
- Ask the user which bugs they saw on the phone; add each as a check in `scripts/android-check.ts`.

## Pitch films made in one agent session with a film studio (2026-10-10, requested)

The user felt the video pipeline was "too structured, like different LLM calls stitched together rather than an agent
given a detailed and structured goal and navigating the action space". It was: a treatment run, then the engine
generated media, then a production run, then the engine's checks, a repair run, and up to 6 review rounds, each a
fresh run told "here is your input, write your output". The agent could never act on what it discovered (order
another image mid-build, look before committing, try a track and drop it).

### What changed
- **One session, one prompt** (`prompts/video.md`, rewritten; `film-treatment.md`, `film-production.md` and
  `film-review.md` deleted). The prompt gives the goal, the bar (showreel stakes, "And it must sell."), the material,
  the forms, what the studio can make and at what price, the craft and the honesty rules, and when it is done. It
  says how good directors tend to work but "how to work is yours to decide": no sequence of steps.
- **The film studio** (`packages/stages/src/video/studio.ts`): `./film render [--at …]` (the real render and every
  check; frames of the MP4, cut strips, contact sheet, loudness; capped by `settings.videoStudio.maxRenders`, default
  10), `stills`, `image`, `sound`, `music` (spec as flags, a file in `plan/`, or `--json`), `music off`, `status`,
  `wait`. Every order is priced and checked against the film's budget before any call (`produceImage()` /
  `produceSound()` split out of `produceFilmMedia()`, which stays for the sample-film script). A service failure
  closes that service for the film (`StudioState.down`) and is a warning, not a job failure.
- **Transport**: `./film` (`static/film.cjs`, installed read-only and executable in the workdir) only writes a request
  into `.studio/requests/` and waits for `.studio/answers/` (100 s per call, then "run `./film wait <id>`"). The worker
  serves it for exactly as long as each run: `StageModule.serveTools`, started and closed by `runOnce()`. No network,
  works in every sandbox, keys stay in the worker.
- **Engine**: the prelude (`PreludeModule`, `preludeOf()`, `prelude.ts`) and review rounds (`ReviewModule`,
  `reviewRounds()`, `continueIn`, soft attempts) are removed; nothing else used them.
- **State on the job** (`payload.studio`, `StudioState` in `src/video/film.ts`): what was made (with cache hashes),
  renders used, the last clean render's key + report. A failover's new workdir gets the files back
  (`placeStudioFiles()`) and the prompt says they are already paid for. A job from before the change keeps its
  treatment's media (`studioState()` reads an old `prelude` record).
- **The final check reuses the studio's last clean render** when `renderKey()` (files, fonts, length, media) matches
  and the MP4 is there (the renderer only writes the MP4 on a clean render, so it is always the last clean one).
- **Policy**: video gets `shell: true, allowedCommands: ["./film"]` and writes to `video/**`, `plan/**`,
  `output.json`. Claude Code now maps `allowedCommands` to `Bash(./film)` + `Bash(./film *)` (it ignored them before);
  with no credentials that counts as enforced (checked against `claude --help` 2.1.296: `--allowedTools "Bash(git *)
  Edit"`). With credentials (Deploy) it stays a gap, so Deploy still refuses Claude. OpenCode reports the limit as a
  text pattern only.
- Settings: `videoReview` → `videoStudio { maxRenders }` (dashboard card "Pitch film studio"); `stageLimits.video`
  default 300 turns, $6, no time limit (one session does what up to 9 runs did).
- Fake adapter: recordings can run shell commands (`commands`, `commandsByKey`) after writing their files, so tests
  and the demo drive the real studio. `demo-video` replays the ink film with one `./film render`, or, when the prompt
  offers images (demo stand-ins), a whole studio session on the depth film (orders from its `treatment.json`, music,
  render). The test pipeline sets both media providers to "off" by default so no test can reach a paid service
  whatever keys the shell has.

### Verified
- `pnpm typecheck` clean. `pnpm test`: everything passes except `audit.test.ts` "reads the page files read-only…"
  (fails on main too, see below). New `film-studio.test.ts`: the whole session on fakes (orders, files read-only, state,
  events, render inputs), reuse of the last clean render, failover with nothing made twice, budget refusal before any
  call (paid ElevenLabs settings with $0.18 already spent), argument checks and trademark refusal, no-media prompts,
  the file mailbox with the real `./film` (answer, "still working" + `wait`, studio not running), the prompt with
  nothing unfilled, and a real render through the studio (frames, cut strips, final check reused).
- A one-off end-to-end run of the demo recording on the real renderer with stand-in media: the session ordered 2
  images, 3 sounds and a track, rendered once (40 s), got 7 frames + 3 cut strips, and the final check reused the
  render (47 s in all). Settings page checked on a worktree demo DB: dark desktop, light 375 px, save toast.
- No real harness run (needs approval: it would spend quota).

### Known issues
- Codex and OpenCode can't limit the shell to `./film` (reported as policy gaps; the engine warns and runs with no
  credentials, as for any gap). Their shell can run other commands and read outside the workdir (keys are only in
  the repo's `.env`, never in the agent's environment). Route Video to Claude Code (Harnesses page) for the enforced
  version, or make Video a strict-policy stage if that is preferred.
- A user's stored `stageLimits.video` (if they ever saved that card) overrides the new 300-turn default: 30 turns is
  far too few for a whole session. Check Settings → limits.
- `packages/stages/test/audit.test.ts` "reads the page files read-only…" still fails on main
  (`run.workdir.startsWith(runsDir)`: realpath vs tmpdir), not looked into.

### Next steps
- One real Video run on Claude Code (cheap model, approval first) to see how an agent paces itself with the studio:
  renders used, turns, whether it looks at frames, whether 100 s per call fits its shell timeout.
- If agents over-render, lower `maxRenders`; if they under-look, the prompt's "When you are done" is the place.

## Claude Code advisor + Sonnet 5.5 / Haiku 5.5 (2026-10-09, requested)

The user asked for Claude Code's advisor tool (a cheaper main model that consults a stronger one at decision points,
e.g. Haiku 5.5 + Opus 5.5, Haiku + Sonnet, Sonnet + Opus; https://code.claude.com/docs/en/advisor) as a harness
option, and for the new Sonnet 5.5 and Haiku 5.5 in the model list.

### What changed
- `advisor` next to `model`/`effort` everywhere they travel: `HarnessDefinition` + `HarnessDefinitionSchema`,
  `stageModels[stage].advisor`, `modelFor()`, `RunRequest.advisor`, the engine (passed to the runner, shown in the
  "▶ Run" line). Claude Code gets `--advisor <model>`; `"off"` passes no flag and sets
  `CLAUDE_CODE_DISABLE_ADVISOR_TOOL=1` (the flag has no off value, and an `advisorModel` saved in the user's own
  Claude Code settings would otherwise apply to pipeline runs). Codex/OpenCode ignore it; the save action refuses an
  advisor on them.
- `CLAUDE_ADVISOR_CHOICES` + `ModelChoice.advisors` (the docs' pairing table: an advisor ranks at or above the main
  model; Haiku 4.5 can't advise). `ModelOptions.advisors` makes the Harnesses page show a third picker (default + per
  stage; "The CLI's advisor setting" / "No advisor" / the accepted advisors); changing the model drops an advisor it
  doesn't accept. Video added to the per-stage list (it was missing).
- Models: `claude-sonnet-5-5` (claude 2.1.284+) and `claude-haiku-5-5` (2.1.293+), both effort low…max, default
  medium.

### Verified
- Checked: the hidden `--advisor <model>` flag is in the installed claude 2.1.282 binary; the 2.1.282 binary has no
  `claude-sonnet-5-5` / `claude-haiku-5-5` strings (unrecognized models: the advisor is not attached, 32k output cap).
- Tests: buildClaudeArgs (flag, order before `--allowedTools`, "off"), the pairing table, engine passes per-stage
  advisor. Harnesses page checked on a copy of demo.sqlite with a claude-code harness (dark 800 px, light 375 px),
  filtering and save. No real run (needs approval; would spend quota).

### Known issues
- The installed claude is 2.1.282: update it (`claude update`) before using Sonnet 5.5, Haiku 5.5 or an advisor
  pairing with them. Advisor reads count toward the subscription's limits and aren't cached between calls.
- The advisor needs feature-flag fetching: a run env with `DISABLE_TELEMETRY` or similar would turn it off (the
  allow-listed env doesn't pass them).
- `packages/stages/test/audit.test.ts` "reads the page files read-only…" fails on main before this change
  (`run.workdir.startsWith(runsDir)`), not looked into.

### Next steps
- After `claude update`: one tiny real run (Haiku 5.5 + Opus advisor, test connection) to confirm the stream-json
  usage/cost includes advisor tokens, and record it here.

## Pitch films review themselves until satisfied (2026-10-09, requested)

The user asked whether the video agent gets any visual feedback (it didn't, unless a check failed: then one repair
run with a contact sheet) and wants it "to review and correct until it's satisfied", with the types of things to
look out for rather than a short checklist.

### What changed
- Engine: `StageModule.review` (`ReviewModule`): after the stage's output is valid, `reviewRounds()` runs review
  rounds on the same harness in the same workdir (`RunOptions.continueIn`: no setup, output.json kept). Each round's
  output is checked like the stage's (one repair run). `attempt(…, soft)`: a failed round, a cooldown or a machine
  error ends the review only; the last good output is applied and its render restored.
- Video: `review/frames/` (540 px stills from the MP4: each scene once it has landed, first/last frame,
  `review.look_closer` times), `review/cuts/` (9 frames 0.1 s apart across each cut), `review/film.json` (with the
  loudness per second), written by `validate()` after every clean render when reviews are on.
  `VideoReviewOutputSchema` = the film's output + `review { seen, changes, satisfied, look_closer }`, stored in the
  video's meta. The build prompts get `{review_note}` (refine later, don't polish blind).
- `prompts/film-review.md`: what to look out for (broken or cheap-looking drawings, type, composition, motion and
  cuts, the idea, look and finish, sound against picture, the end card) plus the figures rule and the contract.
- Settings → Pipeline → "Pitch film review": rounds cap (default 6, 0 = off). Test helpers default to 0 rounds;
  `film-review.test.ts` covers satisfied, the cap, a failed round, off, the prompt and the material (and one real
  render). The demo recording answers review prompts "satisfied" at once.

### Known issues
- Each round is a full agent run plus a render (minutes, tokens); 6 rounds is the safety cap, not a target.
- The review can't watch motion, only frames and strips: timing feel is judged from 0.1 s strips.
- `audit.test.ts` ("reads the page files read-only…") still fails on main, unrelated.

### Next steps
- Watch the job log of the next real film: what each round saw and changed, and how many rounds it took.

## Pitch films: ElevenLabs music by default, new films 25 s at most (2026-10-09, requested)

The user signed up to ElevenLabs ("change the pipeline to use that") and wants films of 25 s or less, for new films
only ("dont need to cut existing films").

### What changed
- `settings.videoMusic.provider` defaults to `elevenlabs` (`music_v2_5`, $0.15 a minute: about $0.06 a 25 s film).
  The local DB has no saved `videoMusic`, so the default applies after a worker restart. Lyria 3 Pro on fal stays
  selectable in Settings.
- `VIDEO_DURATION` = 12–25 s for new films: the prompts (`{max_sec}`, "15 to 20 is usually right"), the video
  contract text, `treatmentErrors()` and the one-run `validate()` (a production run keeps its treatment's length).
  `VIDEO_DURATION_ACCEPTED` (12–45 s) is what the zod schemas and the renderer accept, so stored films, stored
  treatments (retries) and the 35 s `told` sample keep working.
- The demo's one-run film is now `capo-sheet` (24 s) instead of `told` (35 s, which a new film can't be);
  `fixtures/recordings/demo-video.json` regenerated. Tests for the cap in `video-stage.test.ts`.

### Known issues
- The ElevenLabs key is scoped (no `user_read`), so I couldn't check the plan. If it is the free plan, music calls
  answer 402 and the film job fails (a music service error is not repaired): switch to Lyria or the kit in Settings.
- The JSON schema shown to agents says 12–25 s in its description but allows up to 45 (for old data); a new film
  over 25 s gets one repair run.

### Next steps
- Restart `pnpm dev` so the worker picks up the new default, then watch one real film's music.

## Pitch films: Lyria 3 Pro for music, figures from the image model (2026-10-09, requested)

The user: MiniMax Music 3 sounds poor, use Lyria 3 (on fal); and the last film (job 302, SignCue) was good except its
hand-sign drawing, an SVG path that read as a scribble on every card: complex drawings must come from the image model.

Checked on 2026-10-09: fal's OpenAPI for `fal-ai/lyria3` and `fal-ai/lyria3/pro`: input `prompt` (required, ≤ 5000
chars), `image_url`, `enable_safety_checker`; `negative_prompt` deprecated ("not supported"); no duration or seed.
Output `audio` (File, MP3 44.1 kHz / 192 kbps) and `lyrics`. Prices (llms.txt): Lyria 3 $0.04 per clip (always
30 s), Lyria 3 Pro $0.08 per track (up to 3 min). Google's Lyria docs: structure is held with timestamped sections
(`[0:00 - 0:10] Intro: …`), "Instrumental only, no vocals" for instrumentals.

### What changed
- `falMusicProvider()` now calls `fal-ai/lyria3/pro` (id `fal-lyria-3-pro`): one prompt with the styles, BPM, length,
  "Instrumental only, no vocals", the avoid list as sentences, and each section as a timestamped line (rounded to
  whole seconds). Still `holdsSections: false` (timing is close, not exact) and fitted to the film's length.
  Chose Pro over the base model: films run 12–45 s and the base model always makes 30 s with no timing control.
- Music is priced per track: `musicTrackUsd(settings, durationSec)` ($0.08 on fal; ElevenLabs keeps its per-minute
  rate) replaces `musicUsdPerMinute()`; `estimateFilm(plan, { musicUsd })` and `mediaCatalogText({ music: { usd,
  price } })` take the track's price. A film now has $0.12 left for images and sounds.
- Figures: `FIGURES_COMMISSION` (treatment with images: every hand, face, body, animal or detailed object in the
  storyboard is commissioned, usually with a cutout, in the film's style), `FIGURES_NO_IMAGES` (treatment without
  images) and `figuresProduction()` (production and single-run films: only the generated images show figures; else
  change the shot). Forms adjusted: ink-doodle (figures are generated ink-line cutouts revealed by a mask),
  silent-short (a geometric character or generated cutouts), chaos-cut, assembly.
- Settings card, `.env.example`, `scripts/video.ts` (`--music fal` = Lyria 3 Pro), tests.

### Known issues
- Not run against the real endpoint (it spends the user's fal balance). Unverified: how closely Lyria follows the
  timestamps on a 12–45 s track, and whether it ever adds vocals despite the prompt.
- `audit.test.ts` ("reads the page files read-only…") still fails on main, unrelated.
- The repair loop can't see a crude drawing (no automatic check): the rule is in the prompts only.

### Next steps
- Retry job 302 (SignCue) or the next film with `FAL_KEY` and listen; check the hand icons are generated cutouts.
- Old tracks cached under the MiniMax request hash stay in `data/videos/music/` (a retry keeps its produced music;
  only a new treatment asks Lyria).

## No time limit on video runs (2026-10-09, requested)

Jobs 301 and 302 (Cadence, SignCue) failed after Claude's session limit reset: their production runs planned for
~13 minutes before writing the film and were killed at the 15-minute limit three times each. Their treatment and
paid media are kept in the job payload (`prelude`) and the media cache, so Retry reuses them at no fal cost.

### What changed
- `stageLimits[stage].timeoutSec` is optional (unset = no time limit); the video stage has none. Max turns and
  max USD still stop a run. `spawnLines()` only arms its timer when `timeoutMs` is set; the adapters pass it through.
- Settings page: an empty time limit means none.

### Known issues
- `packages/stages/test/audit.test.ts` ("reads the page files read-only…") fails on `main` before this change too.

### Next steps
- After the quota resets, Retry jobs 301 and 302 from their job pages (a real run: the user's call).

## Pitch film music on fal: MiniMax Music 3 (2026-10-08, requested)
A real film failed with ElevenLabs HTTP 402 `paid_plan_required`: the free ElevenLabs plan has no music API. ElevenLabs'
own model on fal (`fal-ai/elevenlabs/music`) costs $0.60 per minute, rounded up to a whole minute: $0.60 a film, over
the $0.20 cap. The user chose `minimax/music-3` on fal instead.

Checked on 2026-10-08: fal's OpenAPI schema for `minimax/music-3`: input `prompt` (required), `lyrics` (required;
structure tags on their own lines: intro, verse, pre-chorus, chorus, post-chorus, bridge, instrumental, solo, outro),
`duration` (1–300 s, an upper bound: the model may stop early), `seed`, `num_inference_steps`, `guidance_scale`,
`enable_safety_checker`; output `audio` (44.1 kHz 16-bit stereo WAV), `duration`, `seed`. Model page price: $0.002
per second. No instrumental flag: the prompt says "no singing" and the lyrics are tags only.

### What changed
- `settings.videoMusic.provider` gains `"fal"`, the new default (`usdPerMinute` default 0.15, used for ElevenLabs only;
  fal is counted at its list price through `musicUsdPerMinute()`).
- `falMusicProvider()` (`src/video/music.ts`): the brief's styles, tempo, avoid list and the arrangement with each
  section's times go into the prompt; lyrics `[intro]`/`[instrumental]`/`[outro]`; `fitToLength()` makes the track
  exactly the film's length (silence if short, a 0.4 s fade if long). Errors are `MusicServiceError` (key, balance:
  the job fails without a repair run, as before).
- The model doesn't hold section lengths: `holdsSections: false` → `analyzeMusic(…, { looseSections: true })` moves
  each section start to the biggest loudness change within 2.5 s of the plan, snapped to a beat. The production run's
  media text says so for fal tracks.
- Settings card, `.env.example`, `pnpm video:render --music fal` (the default when `FAL_KEY` is set).

### Known issues
- `audit.test.ts` "reads the page files read-only…" fails on main as well (the copied workdir file assertion); not
  touched here.
- Not run against the real endpoint (it spends the user's fal balance). Untested: whether the model honours "no
  vocals" with tags-only lyrics, and how often it stops well short of the requested length.

### Next steps
- Retry one real film on fal and listen: vocals, length, and whether the section placement matches what you hear.
- If the user saved the music settings before, pick "MiniMax Music 3 (fal.ai)" in Settings → Pipeline → Pitch film
  music (a stored setting keeps the old provider).

## Pitch films on generated media: a treatment run, Krea 2 on fal, a WebGL kit (2026-10-08, requested)
Requested: "step up the creativity of the video generator … a creative and artsy attention catching masterpiece
generator … integrate the use of any fal model (that's not video) … Krea 2 should be your image model of choice … a
video should never equate to more than 20 cents", with four reference posts (viewed frame by frame in the browser pane:
a ferrofluid eye and a spectrogram canyon in volumetric 3D; anime stills broken into particles and colour fields cut on
the beat; a fast motion-graphics product piece; tracking boxes and coordinates over big glitched type). What they share:
generated imagery as raw material that code transforms, a travelling 3D camera, post-processing, and picture locked to
the music. The goal stays the waitlist: the art must make the product the payoff. Correction from the user mid-task:
ElevenLabs music on a subscription is cheap (Creator $22 ≈ 134 min ≈ $0.17/min), so it stays the music engine (it is
also the only model that holds each section to its length) and is counted at that rate.

### What changed
- **Two agent runs per film when any media service is available.** The treatment (`prompts/film-treatment.md`,
  `FilmPlanSchema`): three concepts in three forms, the one kept, the music brief, the images (`krea-2` = Krea 2
  Medium $0.03, `krea-2-large` $0.06, `krea-2-turbo` ~$0.017 at 9:16; `style_of` = a style reference, +$0.005;
  `cutout` = BiRefNet v2, `depth` = Depth Anything v2, ~$0.002 each) and the sound effects (ElevenLabs SFX v2 on fal,
  $0.002/s). Its checks: unique names, `style_of` on an earlier image and not on Turbo, no third-party names in
  prompts, the brief adding up, and **the estimate under the film's budget** (else back to the agent, nothing made).
  Then `produce` generates the music and media; then the production run (`prompts/film-production.md`) gets
  `treatment.json`, `assets/` (read-only), `review/music.json` (cues without the curves), `review/music.png` (the
  track's spectrogram) and `review/media.json`, and the prompt lists each image with its size and palette. Without any
  service: one run, `prompts/video.md`, kit score, as before (the old single-run music path is gone: music always
  comes from a treatment now).
- **Engine**: `StageModule.prelude` / `promptFor` (`types.ts`, `engine.ts`, `prelude.ts`): a run before the stage's
  own with its own prompt, schema, checks and repair run, then a non-agent `produce`; the result is kept in
  `job.payload.prelude`, so a failover skips the treatment and reuses the media. Fixed on the way: `setFailedOn`
  rewrote the payload from the copy the job started with, wiping what the run had added (it would have re-run the
  treatment on failover).
- **`src/video/media.ts`**: the fal client (`https://fal.run/<endpoint>`, `Authorization: Key …`; 429/5xx retried
  twice; 401/403/402 → `MediaServiceError` fails the job; 400/404/422 or a safety-blanked image → `MediaItemError`,
  that item skipped), the price catalog, the cache and ledger (`data/videos/media/<hash>.<ext>` + `.json` with the
  cost and job), `spentForJob()` / `spentToday()` over both ledgers (music ledger rows now carry `usd`), the per-film
  budget enforced item by item, a fake backend (gradient/disc PNGs, noise-burst WAVs) for tests and the demo, images
  normalised to JPEG (cutouts/depth PNG) with size and a 5-colour palette via ffmpeg, a spectrogram picture.
- **Settings**: `videoMedia { provider: fal | fake | off, budgetUsd ≤ 0.20 (schema max), maxUsdPerDay }`,
  `videoMusic.usdPerMinute` (0.17). Settings → Pipeline → "Pitch film media" card; `FAL_KEY` in `.env.example`.
  Demo mode uses the fake music and media providers.
- **Renderer and runtime**: three.js 0.180.0 (`oe/three.module.js` + `oe/three.core.js`) and `oe/fx.js` served with
  every film; `assets/` served from the cache; `OE.ready` awaited before the first frame (60 s cap); a 404 names the
  film's assets; `S.sample(t, name, { gain, rate, pan, dur, reverse, … })`; `OE.freeze(t, moments, hold)`;
  `OE.image`; `OE.assets` / `OE.sounds`; the cues carry a 24-band spectrum at 30 fps (`OE.music.spectrum/band/bass/
  mid/high/spectrogram`; cached tracks without it are re-analysed on read). Film renders use the GPU on macOS
  (`--use-angle=metal`): measured 55 ms/frame vs 109 ms on SwiftShader for a 3D mesh + 60k points + bloom + chroma
  + grain at 1080×1920.
- **`oe/fx.js`** (`static/oe-fx.js`): `stage`, `texture`, `look`, `frameAt`, `imagePlane` (depth displacement,
  ripple, noise, reveal by depth), `particles` (an image as points: disperse/swirl/stagger from a point, re-form),
  `spectrumTerrain` (ridge or canyon), `post` (bloom, chroma, grain, vignette, scanlines, ordered dither, pixelate,
  halftone, glitch, contrast/saturation/exposure/invert/tint/duotone), all driven from t.
- **Forms**: depth-diorama, disintegration, audio-sculpture, bullet-time, machine-vision, impact-frames, each with
  `needs` (images / music); `dealForms(…, means)` deals them only to films that can use them and always deals one
  when they can.
- **Sample film** `fixtures/video/capo-sheet-depth/` (treatment.json + a composition on the kit) and the demo
  recording answers both prompts with it (`siteDirByKey` value "" = a run that writes no files).
  `pnpm video:render <dir> --media fake|fal` renders a folder with a treatment.
- **Dashboard**: the pitch's film says what it was made with and what it cost.
- **Encoding**: H.264 capped at 10 Mbit/s (`-maxrate 10M`): per-frame film grain made a 20 s demo film 100 MB at CRF 20
  alone; now 25 MB.

### Decisions (and why)
- **Two runs, not one blind run**: the agent can't build a shot around an image it hasn't seen; the production run
  looks at the real images (sizes, palettes, where the subject is), the real cues and the spectrogram. The treatment
  is small (no code), so the second run costs less than the quality it buys.
- **The pipeline generates, never the agent** (as with music): no key in any agent environment, every call priced,
  cached and capped before it is made.
- **Budget = hard cap, items skipped rather than the film failed**: a film without one image is still a film; a key
  or balance problem is the machine's and fails the job.
- **No words in generated images** (prompt rule + an appended "No text, no lettering, no logos…"): text in pixels
  can't be linted. Product screens are drawn in code.
- **three.js vendored, our kit on top**: agents know three.js; the kit gives them depth, particles and post in a few
  lines, so the tokens go into the idea. Text stays HTML above the canvas.
- Not used (yet): video models (excluded by the request), fal-hosted music (ElevenLabs on fal is $0.60/min rounded
  up; MiniMax Music 3 $0.002/s but no section lengths), image editing models (Krea style references cover one world
  across shots for now).
- Endpoint inputs checked against fal's OpenAPI (`fal.ai/api/openapi/queue/openapi.json?endpoint_id=…`) on
  2026-10-08: `krea/v2/medium|large/text-to-image` (prompt, aspect_ratio enum, creativity raw|low|medium|high, seed,
  image_style_references[{image_url, strength}], styles, moodboards), `fal-ai/krea-2/turbo` (image_size
  {width,height}, $0.008/MP), `fal-ai/birefnet/v2` (model "General Use (Heavy)", operating_resolution, output_format),
  `fal-ai/image-preprocessors/depth-anything/v2` (image_url), `fal-ai/elevenlabs/sound-effects/v2` (text,
  duration_seconds 0.5–22, prompt_influence, loop, output_format).

### Verified
- `pnpm typecheck` clean. `pnpm test`: 463 passed, 1 failed — `audit.test.ts` "reads the page files read-only…", the
  known failure on untouched main (macOS /var → /private/var symlink). New: `media.test.ts` (prices, Turbo sizes, fal
  client on a stubbed fetch, cache, ledger, budget skipping, refused items), `film-stage.test.ts` (both runs, files in
  the workdir read-only, render inputs, the production prompt, treatment checks, failover reuse with nothing made
  twice, the single-run fallback), `video.test.ts` (the depth sample rendered for real: WebGL draws, a missing asset
  and an unknown sound are named errors; the spectrum and `OE.freeze`; three.js served), the forms dealing, the film
  prompts' honesty rules.
- Browser (worktree, demo DB, port 3140): the settings card at desktop dark and 375 px light; a $0.50 budget is
  refused; a demo film made through treatment → media → production → render (job #20 in 47 s,
  the 600-frame render 37 s on the GPU).
- `pnpm demo:m1` 6/6 (it had failed since pitch videos: its scouts chained Video jobs it has no recording for; its
  setup now turns the video chain off), `pnpm demo:m2` 7/7.
- Not verified: a live fal call (no `FAL_KEY` here) and a real agent run on the new prompts (needs approval; costs a
  run's tokens plus up to $0.20).

### Next steps
- With `FAL_KEY` set: `pnpm video:render fixtures/video/capo-sheet-depth --media fal --music elevenlabs` (≈ $0.14),
  check the requests are accepted as built and how Krea 2's 9:16 output sizes come back; then one real film job.
- Watch the first real treatments: do they spend on images the code transforms, or on slideshows? Tighten the prompt
  or add a craft check (e.g. an image held still and full-frame for over N seconds) from what they do.
- Consider an image-edit model (Krea edit / Kontext) for consistent characters across poses, within the budget.
- Show the treatment (concepts, prompts, images) next to the film in the dashboard.

## Pitch films on a generated music track, the picture synced to it (2026-10-09, requested)
Requested: the synth kit limits sound design; "maybe the pipeline could instead directly prompt the audio model with
detailed description? and then the video elements could be synced to it … implement that. also with elevenlabs you
can choose length". Before this, a manual test: the Capo Sheet score rendered without its effects as a base clip,
fed by hand to a music model (audio-to-audio), mixed back with the effects. The model held the tempo (100 BPM,
within ~10 ms of the grid) but not the fine structure (it filled the silence and faded early), which is why the
picture now follows the music instead of the music following a base clip.

### What changed
- Schema: `MusicBriefSchema` (core `schemas/video.ts`): `styles`, `avoid`, `sections[{ name, duration_sec 3–120,
  styles, avoid }]`; optional `music` in `VideoOutputSchema`. Settings `videoMusic: { provider: elevenlabs | fake |
  off, model: "music_v2_5", maxPerDay: 10 }` (Settings → Pipeline → Pitch film music). `ELEVENLABS_API_KEY` in
  `.env` (documented in `.env.example`; never in the agent env, which is allow-listed).
- `packages/stages/src/video/music.ts`: providers (`elevenLabsProvider`: POST `/v1/music?output_format=mp3_48000_192`,
  `xi-api-key`, `composition_plan.chunks[{ text: "[name]", duration_ms, positive_styles, negative_styles }]` for
  music_v2/v2_5, the older `sections` plan with `respect_sections_durations` for music_v1, a seed from the brief;
  retries 429/5xx twice, a 400/401/402/403/422 stops at once; `fakeMusicProvider` (a synthetic track, no call);
  `fileMusicProvider` (scripts)), the cache (`data/videos/music/<hash>.<mp3|wav>` + `<hash>.json` ledger with the
  request, time and cues; the daily cap counts paid tracks in the ledger by local date), and the analysis
  (`analyzeMusic`: ffmpeg → mono 22 kHz, spectral flux, tempo by autocorrelation with a prior on the brief's
  tempo, Ellis DP beat tracking, bars by bass accent + a vote for the brief's section starts, sections snapped to a
  beat within 0.15 s, hits = onsets weighted by the loudness rise, quiet spans 24 dB under the loud parts, a 0.1 s
  loudness curve).
- Runtime (`oe-video.js`, additive): `OE.music` (null without a track): `section(name)`, `beats`, `downbeats`,
  `beat(i)`, `bar(i)`, `nearestBeat`, `nextBeat`, `hits`, `quiet`, `level(t)`, `pulse(t)`, `bpm`. The track (16-bit
  PCM from the renderer, brought to -14 LUFS) plays on the kit's music bus, so `S.duck/pump/muffle/unmuffle/fadeOut`
  move it; `S.track` is its gain. `OE.score` is optional when there is a track (effects on top).
- Renderer: `RenderVideoInput.music` ({ cues, track, provider, hash, generated }), cues in the oe/video.js config,
  `report.music`; `videoContract({ music })` (`VIDEO_CONTRACT` = the kit version); `videoStills(…, { music })`.
- Video stage: `musicPlan(ctx)` decides once per job (stored in the job payload, one system event saying which and
  why). Music mode → the prompt's `{sound_section}` asks for a brief and syncing to `OE.music`; kit mode → the old
  Sound section. `validate`: brief errors (sections not adding up to `duration_sec`, duplicate names) go to the repair
  run before any call; then `ensureMusic` (cache or generate), cues written to `review/music.json` for the repair
  run, the render gets the track. A `MusicServiceError` (key, credits, outage) fails the job without a repair run,
  like a missing ffmpeg. No brief in music mode → kit only, with a warning.
- `pnpm video:render <dir> --music elevenlabs|fake|<audio file>` for compositions with a brief.
- Sample film `fixtures/video/capo-sheet-music/`: Capo Sheet on a generated track. Its cue sheet is the plan,
  warped section by section onto where `OE.music` says each section landed and snapped to a beat within 0.09 s; the
  score is effects only (muffled through the wall, cut to silence before the capo whatever the model played, ducked
  on the impacts). Tested with the fake provider; rendered here on the user's ElevenLabs track (drop at 9.612 s).

### Decisions (and why)
- One agent run: the agent writes brief and composition together and reads the times from `OE.music` at render
  time, instead of a second run after the music exists (tokens). It can't hear the track, so the prompt says not to
  rely on anything it didn't ask for.
- ElevenLabs composition plans hold each section to its length (v2 always), so the sections are the contract;
  beats, bars and hits come from the audio.
- The track goes through the kit's music bus rather than an ffmpeg mix: the existing mix moves, the peak
  normalisation, the loudness pass and the silence check all apply unchanged.
- Not an agent action and no tokens, but a paid call: counted by a daily cap, cached by request hash (a repair run
  that keeps the brief pays nothing), on by default only where a key is set. Kit mode stays the fallback.
- Verified the API against `@elevenlabs/elevenlabs-js` 2.71.0's types (the docs site is blocked from the session):
  `BodyComposeMusicV1MusicPost`, `CompositionPlan.chunks` (`GenerationChunkInput`: text, duration_ms 3000–120000,
  positive_styles, negative_styles), `MusicModelId` (music_v1 deprecated, music_v2, music_v2_5), output formats.

### Verified
- `pnpm typecheck`; `pnpm test` (new: `music.test.ts`: plan shape, retries and refusals, cap, cache, analysis on a
  known track: beats within 30 ms, bars, sections, drop, silence; `video.test.ts`: a film with a track and no score,
  mix moves on the track, an unknown section is a script error, `OE.music` null without one, the music sample film;
  `video-stage.test.ts`: kit fallback without a key, the full flow with the fake provider and a repair that reuses
  the track, a bad brief sent back before any call).
- Real track: the user's ElevenLabs output for Capo Sheet analysed at 99.9 BPM, drop at 9.612 s, fade at 22 s;
  `capo-sheet-music` rendered on it with no errors. Settings card checked at 1440 px light and 375 px dark.
- Not verified: a live ElevenLabs call (no key and no route to elevenlabs.io from this session).

### Next steps
- First real run with a key: check the request is accepted as built (field names from the SDK types), the
  generation time, and how well section lengths and the requested BPM hold; tune `ONSET_LAG_SEC` if beats read early
  or late on real tracks.
- Show the track's brief and cues next to the film in the dashboard (stored in `report.music` and the ledger).
- If films lean on the model's mood rather than their brief, ask for the brief's moods per section in the
  storyboard's `sound` too.

## A phone app that feels good: tab bar, swipe-to-decide, haptics, an Android APK (2026-10-08, requested)
Requested: "make the UI/UX dopamine hijacking, addictive, and the most pleasant experience on my laptop/mobile …
mobile is a bit clunky … make it so I can download an APK of the client."

### What changed
- **Phone chrome** (≤ 900 px): bottom tab bar (Pipeline, Pitches, Reels, Jobs, More → the sidebar sheet) with live
  badges that pop, a sliding spring indicator; detail screens show Back (history when it stays in the app, else the
  list); pull-to-refresh (router.refresh, never an agent run); dialogs become bottom sheets, ⌘K drops from the top;
  toasts centered above the bottom chrome; loading.tsx skeleton so every tap answers at once; coming back after 20 s
  re-reads the screen (`FreshOnReturn`).
- **First look on a phone**: name and verdict, then the page (phone-sized, fake browser chrome dropped), then the
  brief. A dock replaces the tab bar: ✕ pass, Skip, ✓ go deeper. Swiping the screen right/left (outside the page
  preview) does the same as the buttons, with tilt, tint and a tick at the threshold. After a decision: a stamp
  ("Going deeper" / "Passed"), haptic, confetti for going deeper, the next pitch slides in. Pass reasons submit on
  one tap. Momentum (`lib/momentum.ts`): decided today, pitches left, a daily streak (local days, from
  `pitches.decided_at`); "Queue cleared" with confetti when the last one is decided.
- **Everywhere**: React ViewTransition per screen (`app/template.tsx`): tabs crossfade and rise, details slide
  forward/back, chrome stays put; pressed states on buttons/cards; `--spring`/`--spring-soft` easings; reduced motion
  turns all of it off.
- **Reels**: full-bleed with dark chrome on phones, a haptic per reel, "Waiting for your first look · Decide →".
- **Installable**: `app/manifest.ts` + icons (`public/icons/`): Chrome/Edge can install it from localhost on the
  laptop; theme-color and viewport-fit.
- **Android app** (`apps/android`, `pnpm android:build`): WebView shell, ~28 KB. Pairs by pasting the pairing link or
  opening `oeapp://connect?u=…` (printed by `pnpm dev`, Tailscale address first). Native haptics and bar colors via
  `window.OEApp`; outside links open in the browser; downloads via DownloadManager with the pairing cookie;
  offline / not-paired screens; predictive back. Served to a paired phone at `/download/android`
  (Settings → Phone app).

### Decisions (and why)
- **No Gradle**: aapt2 → javac → d8 → zipalign → apksigner straight from the SDK. No Maven downloads, a reproducible
  ~30-line script, a 28 KB APK. Plain Java, no AndroidX (nothing needs it).
- **A WebView shell, not a rewrite**: the dashboard stays the single UI; the app adds only what a page can't do well
  (haptics, bars, back, downloads). Chrome's own PWA install needs HTTPS, which the LAN/Tailscale IP setup doesn't
  have (and `*.ts.net` names stay refused).
- **The bridge is reachable from agent-page iframes** (addJavascriptInterface has no origin filter without AndroidX):
  it only exposes `haptic` and `bars`, both harmless. Don't add anything that reads data or navigates.
- **Swipes mirror buttons**: go deeper on a judgment kill still asks for the reason; pass still opens the reason
  sheet. Nothing became easier to trigger by accident than it was.
- **Cleartext HTTP** in the app (usesCleartextTraffic): the dashboard is plain HTTP on a private/Tailscale address;
  Tailscale encrypts the link.
- The pairing token never appears in the dashboard UI (the app link is printed by `pnpm dev` only).

### Verified
- `pnpm typecheck` clean. `pnpm test`: 427 passed, 1 failed — `audit.test.ts` "reads the page files read-only…"
  fails identically on the untouched branch (the runs dir resolves through macOS's /var → /private/var symlink in
  this environment); not touched here. New: `apps/dashboard/test/momentum.test.ts`.
- Browser (demo data with the three sample films rendered in): phone 375 px light and dark, 1440 px dark; tab bar,
  back header, dock, go deeper (stamp, confetti, next pitch, momentum 1 today + streak), pass with a one-tap
  reason (keyboard X), reels full-bleed, Settings → Phone app. No console errors on a fresh load. The browser pane
  refuses sandboxed preview iframes (ERR_BLOCKED_BY_CLIENT), so pitch pages showed blank there; unrelated.
- APK: builds, `apksigner verify` passes, `aapt2 dump badging` shows dev.oe.app, min 26 / target 35. **Not yet run
  on a device or emulator** (no system image downloaded).

### Next
- Install on the phone (Settings → Phone app → Download) and check: pairing via the pasted Tailscale link, haptics,
  swipe feel, reels with sound, back gesture, the offline screen with Tailscale off.
- Touch swipe can't be driven from the desktop browser pane; check it on the device.

## Dashboard over Tailscale (2026-10-08, requested)

- `lib/lan.ts`: `hostKind()` counts Tailscale's 100.64.0.0/10 IP literals as LAN, so with `OE_DASHBOARD_LAN=1` a
  tailnet device gets in after pairing, exactly like Wi-Fi (no cookie → 401). `lanAddresses()` and so Next's
  `allowedDevOrigins` pick up the 100.x address, so the page hydrates there. `pnpm dev` prints a labelled Tailscale
  pairing link after the Wi-Fi one (the QR code stays on Wi-Fi).
- Decision: IP literals only. `*.ts.net` names stay refused, like every domain name (DNS rebinding); the rest of 100.x
  stays refused. The pairing cookie is per host, so a phone pairs once per address it uses.
- Verified: `apps/dashboard/test/lan.test.ts` (Tailscale range bounds, pairing over 100.x), and on the real stack
  `http://100.125.202.46:3000`: 401 without cookie, pair link 307, 200 with cookie, page hydrates (headless Chromium).
- Next: the user opens the Tailscale pairing link on the phone once (Tailscale app on, same account).

## Pitch films that stop the scroll: forms, a richer runtime, craft checks (2026-10-08, requested)
Requested: "I don't like the videos generated, I find them boring … make a system that generates diverse videos,
each tailored to the product … the type of creativity like in the prompt library [awesome-opus5-5-videos] … beware of
prompt injection."

### The library (read as untrusted data)
Cloned into the session's scratchpad, never into the repo or a prompt: 513 creator prompts (317 motion, 67
explainer, 59 3D, 70 interactive). Scanned for injection (instructions aimed at an agent, exfiltration, commands,
keys): none aimed at us; some prompts tell their own agent to use API keys, web scraping, real brand assets or AI
image/video generators, none of which our offline, honest pipeline allows. Nothing was copied: what makes those films
work was distilled and rewritten. What recurs in the good ones: showreel stakes ("show what an incredible motion
designer you are"), one strong formal idea held from the first frame (never cut, everything is paper, every note
is a collision), a visual anchor from the subject's world, a beat grid with something landing on every beat,
closed-form springs, transitions made from the scenes, contact sheets before the render, scores written in code
that land on the picture, and explicit bans on machine-made looks (glowing brains, neon gradients, glass cards,
corner HUDs, slideshow title cards).

### What changed
- `prompts/video.md` rewritten: showreel stakes; "Find the film" (people and their moment → a visual anchor → three
  self-pitched concepts in different forms → one formal rule kept to the end card → a beat sheet); the forms; craft
  (motion, transitions from the scenes, camera, texture, a list of machine-made looks to avoid); sound (instruments
  of the film's world, muffled intro and a drop, a key change at the turn, sound on every hit). The page is the source
  of what the product is, no longer a style guide the film must copy. Honesty rules unchanged.
- `packages/stages/src/video/forms.ts`: 18 forms (`FILM_FORMS`, each with idea, fits, build, sound, trap).
  `dealForms(jobId, recentForms)`: three per job, seeded (same on retry), never one of the last four films' forms.
  `recentVideos()` (core) feeds `{recent_films}`. Schema: `form`, `visual_anchor`, `look`, `tempo_bpm` (required for
  new output; old rows' meta isn't re-parsed). A form outside the catalog (not "own: …") or a repeat is a warning.
- Runtime `oe-video.js` (additive): `OE.spring/springs/tween/grid/stagger/scene/steps/boil/shake/seeded/mix/split/
  draw`; `OE.define({ motionBlur: true | 2–4 })` (sub-frames blended by ffmpeg `tmix`). Sound kit: `S.strings, choir,
  organ, stab, bass808, musicBox, chip, arp, pattern` (step sequencer), effects `glitch, typewriter, scribble, boing,
  heartbeat, glass, thud, zap, coin, snap, shutter`, mix moves `muffle/unmuffle` (music-bus low-pass), `pump`
  (sidechain). Argument guards for all of them. `OE.draw` hides the stroke at 0 % (a round cap painted a dot).
- Renderer: craft checks (`video/craft.ts`, every 0.25 s: held sentence off the frame, similar-size texts on top of
  each other, held words under 20 px, > 2.5 s of identical frames outside the last 4 s, a still first 0.75 s); text is
  measured from its text nodes, clipped by overflow containers, and skipped under clip-path/mask or behind something
  opaque. The repair run gets `review/contact-sheet.png` (engine passes `workdir` to `validate`). Script errors are
  reported when a film fails to define itself. Contexts are closed on every exit (early returns leaked pages).
- `prompts/repair.md` covers films in `video/` and points at the contact sheet.
- Sample films, each in a different form and rendered here: `fixtures/video/capo-sheet/` (ink doodle: the chart is
  the score; the capo clamps on and chart and song move up a whole step on one downbeat; 24 s, motion blur) and
  `fixtures/video/memo-lift/` (pixel sprite: notes trapped in a handheld screen, an orange lift carries them up,
  color returns floor by floor; 24 s, all-chip score). Told kept (form recorded as "own: kinetic type").

### Decisions (and why)
- A dealt hand, not a forced form: the agent still chooses what fits the product (tailoring), but its starting
  options rotate, so a run of films doesn't settle into one look. Repeats warn instead of failing (a repair can't
  re-conceive a film).
- Craft checks are errors (repair run), tuned on Told and both new films: the first draft of Capo Sheet had two real
  collisions they caught; the false positives found (a button's pointer counted as text, tight display leading,
  overlays) were fixed in the probe, not by loosening the thresholds.
- No taste review pass by an agent (it would spend quota on every film); the contact sheet goes to the repair run.

### Verified
- `pnpm typecheck`; `pnpm test`: 28 files, 423 tests, all green. New: `video-craft.test.ts` (checks on synthetic samples, forms dealing),
  `video.test.ts` (runtime helpers deterministic across seeks, every new instrument, craft failures end to end, motion
  blur + contact sheet, every sample film passes with distinct forms), `video-stage.test.ts` (dealt hand avoids the
  latest film's form, prompt fully rendered, repeat warning).
- Renders on this container: Capo Sheet 24 s with 2× motion blur in ~3 min; Memo Lift in ~40 s.

### Next steps
- Run the Video stage for real on a few pitches (it spends quota) and look at the films side by side in Reels: are
  the forms varied, does each feel like its product? Add forms or "looks to avoid" from what real runs converge on.
- A third sample in a camera form (continuous zoom) would exercise the camera and motion blur further.
- `make-demo-recordings.ts` still films every demo pitch with Told; it could use the matching sample per product.

## Reels: the pitch videos as a vertical feed (2026-10-08, requested)
Requested: "add a tab that is an instagram reel clone to view the pitch videos".

### What changed
- New sidebar tab **Reels** (`/reels`, after Pitches). `lib/reels.ts` `reelFeed()`: every current pitch with a
  current video, the first-look queue first (its order), then the rest newest first. Stored data only.
- `app/reels/client.tsx`: one reel per screen with scroll snap (wheel, swipe, ↑/↓ or J/K, the arrows on the right).
  The reel on screen plays and loops, the others pause and rewind; only the active reel and its neighbours load the
  MP4 (posters otherwise). Tap pauses. Sound is one switch for the feed (M); if the browser refuses autoplay with
  sound it falls back to muted and the button shows it. Overlay: handle, verdict chip (always a label), the film's
  caption (`videos.meta.caption`, else the digest's tl;dr) with "more", "Waiting for your first look". Right rail:
  Details (the pitch's first-look page, O), comments = the people asking (quotes + signals with their sources, in a
  dialog), sound, MP4 download. A thin progress line runs along the bottom. `?at=<opportunityId>` follows the reel on
  screen, so a refresh or coming back from Details lands on it.
- Empty state: offers "Make N videos" (`makeBacklogVideosAction`, with the usual quota confirm) when pitches have none.
- Tokens `--reel-*` (a video surface, dark in both themes). Phone (≤ 640 px): full-bleed reel with the rail on it.

### Decisions (and why)
- No decisions (Go deeper / Not for me) and no likes in the feed: SPEC's game-mode note keeps pipeline decisions in
  normal mode; "Details" is the way out. Likes would need a stored signal nobody reads yet.
- Videos are shown with `object-fit: contain`: the concept notice is on the last frame and must not be cropped.

### Checked
- Typecheck, tests (410; `video.test.ts` can time out at 120 s if a dev server runs alongside on 4 cores). In headless Chromium (light/dark, 1440 and 375 px) against the demo DB with the "Told" film
  attached to three pitches (`pnpm video:render fixtures/video/told --pitch N`). Playwright's Chromium has no H.264,
  so the check served a WebM transcode of the same film; real Chrome/Safari/Edge play the MP4 directly.

### Next steps
- Try it on a phone over LAN (`OE_DASHBOARD_LAN=1`): swipe feel and autoplay-with-sound on iOS Safari.

## Video job #248 (AloneTime, Haiku) took three runs: fixed what threw two away (2026-10-07, requested)

### What happened (claude-code 2.1.282, claude-haiku-5-5, effort xhigh, subscription billing)
| Run | Result | Output tokens | Time | Why |
| --- | --- | --- | --- | --- |
| #662 | lost | 128.6k | 10.5 min | The CLI stopped it: "response exceeded the 32000 output token maximum". The CLI doesn't know claude-haiku-5-5 (`unrecognized_model`) and falls back to a 32k per-response cap. Counted as a failure → a fresh run in a new workdir. |
| #663 | lost | 193.9k | 14 min | Valid output, but its score called `S.pad(notes, t, dur)` (the kit is `S.pad(t, dur, notes)`): NaN time → the renderer's `page.evaluate` threw → "engine error" → counted as a failure → another fresh run instead of the cheap repair run. |
| #664 | invalid | 202.1k | 14.5 min | Storyboard used another key than `at_sec` → schema error → repair. |
| #665 | ok | 2.7k | 12 s | Repair fixed the key. |
About 61% of the job's output tokens (322k of 527k) and 25 of 40 minutes went to the two lost runs (the runs' USD
figures, ~$8.8 of ~$14.8, are notional: billing is the subscription). The agent also looked for `oe/video.js` five
times (it doesn't exist in the workdir).

### What changed
- claude-code adapter: sets `CLAUDE_CODE_MAX_OUTPUT_TOKENS=64000` (the variable named in the CLI's own error) unless you
  set it; it's on the harness env allow-list so yours passes through. Test with a stand-in CLI (process.test.ts).
- Engine: anything a stage's `validate` throws (other than a missing browser/ffmpeg) becomes a validation error for
  the repair run on the same workdir, instead of an engine error that throws the run away.
- Renderer: soundtrack and per-frame failures are reported as errors with the composition's file:line.
- Sound kit: accepts the note/chord first (`S.pad(notes, t, dur)`, `S.keys(note, t)`) and reorders it; a non-finite
  time fails with the signature in the message. Run #663's composition now passes the checks unchanged.
- `VideoOutputSchema`: storyboard start times written as `time`/`start`/`at`/`t` are accepted.
- Workdir: `reference/oe-video.js` (read-only); the prompt points to it, repeats the time-first argument order and
  asks for several moderate files written in one go.

### Next steps
- Restart the worker (`pnpm dev`) to pick these up.
- Haiku at effort xhigh spent 130–200k output tokens per run (mostly reasoning). Try effort "medium" for the video
  stage (Harnesses → models per stage) before judging Haiku.

## Pitch videos: a motion film with sound for every pitch (2026-10-07, requested)
Requested: "test a motion video generated by you for one of the products … with sound … persist your workflow so
it's generated along any pitch", using free tools that need nothing from the user.

### What was made
- **The film:** Told (opportunity #56, pitch #52: AI interviews of a parent in French or English → a bilingual memoir
  and audiobook). 35 s, 1080×1920, 30 fps, H.264 + AAC. Eight scenes on a 96 BPM grid: hook ("Every family has a
  story nobody wrote down." over a live recording line) → the gap → the Told mark → the interview card (French words
  lighting up, the AI follow-up) → the bilingual book page switching language → the audiobook → three punch cuts →
  end card with "Join the waitlist" and the notice. Score: felt-piano Bm–G–D–A progression, pads, mallet melody, a
  drop at 7.5 s, sound design on every move. Composition in `fixtures/video/told/`; attached to pitch #52 in
  data/oe.sqlite as video #1 (job #247, rendered by hand with `pnpm video:render fixtures/video/told --pitch 52`).
- **Tools (all free, local):** headless Chromium (already installed for the page checks) captures frames and renders
  the Web Audio score; ffmpeg (Homebrew, already on this machine) encodes. No accounts, no network.

### What changed (the workflow, persisted)
- `packages/stages/src/video/`: `static/oe-video.js` (runtime: deterministic timeline, `OE.define/onFrame/score`, a
  sound kit with pads, felt keys, mallet, bass, drums, whooshes, risers, impacts, chimes, paper, ducking; seeded
  random, frozen clocks; live playback when opened outside the renderer) and `render.ts` (`renderVideo`,
  `videoStills`, `VIDEO_CONTRACT`, static checks, CSP, loudness: measured gain to -14 LUFS + a limiter).
- Stage `video` (`stages/video.ts`, `prompts/video.md`, `VideoOutputSchema`), table `videos` (migration 0007),
  `createVideo/currentVideo/currentVideos`, `requestVideo/videoBacklog/requestBacklogVideos`. Pitch's apply queues it
  (`autoChain.video`, default on). Routable (Harnesses page), limits 30 turns / 15 min / $0.75. Engine: `siteDir` and
  `validatingNote` on stage modules; ffmpeg missing → fail with hint, no repair. Fake adapter: `siteTarget`.
- Dashboard: the Video panel on a pitch (player, caption + copy, MP4 download, make/make another, progress), the
  `/videos/[file]` route (byte ranges; only `job-<id>.mp4|jpg`), a "no video yet" backlog callout on Pitches with a
  confirm (it spends quota), and the Settings switch. Checked in Chromium at 1440 and 375 px, light and dark.
- `pnpm video:render` (scripts/video.ts) for compositions outside the pipeline. Demo recording `demo-video` (the Told
  film); test helper `quickRenderVideo` (no browser/ffmpeg) for pipeline tests.

### Decisions (and why)
- The agent writes code, the renderer makes the file: a composition is HTML/CSS/JS like a page, so any harness can
  write it with no tools, and the render is deterministic (frame = f(t)), checkable and free.
- Vertical 9:16 only: the film is for feeds (Reels, Shorts, TikTok), where the waitlist traffic would come from.
- Sound is synthesized (Web Audio), not stock audio or TTS: nothing to license or download. No voice-over: the
  available offline voices sound robotic and the film must work muted anyway.
- Loudness: single-pass loudnorm silently fell back to dynamic compression (the kick transients broke its peak
  ceiling) and flattened the intro and the drop to the same level (LRA 1.5 LU); measured gain + limiter keeps the arc
  (Told: intro -21 LUFS, body -15, end -13.5, overall -14.8).
- Videos are previews, never published, like pitches; the end card's `data-oe-url` gets the page address only when a
  publish path for videos exists (not built).

### Verified
- `pnpm typecheck`; `pnpm test`: all green except the known `audit.test.ts` failure. New: `video.test.ts` (real
  Chromium + ffmpeg: Told passes; silent, no notice, faded notice, dishonest text, wrong length, script errors fail;
  an MP4 encodes with poster) and `video-stage.test.ts` (every pitch filmed, policy offline, page read-only, switch
  off + backlog + remake supersedes).
- Told: 1050 frames in ~49 s on this Mac; ffprobe h264 1080×1920 + aac 48 kHz, 35.0 s; plays in the dashboard.

### Known issues / next steps
- No real agent run of the Video stage yet (needs your approval: it spends quota). Worth one on a cheap model to see
  whether agents can write a good composition blind (they can't watch the render); the repair run gets the errors.
- Restart `pnpm dev` (the worker) to pick up the new stage: a worker started before this change fails video jobs as
  "unknown stage".
- 95 older pitches have no video; the Pitches page offers "Make all" behind a confirm (one agent run each).
- Taste isn't checked by code: a film can pass every check and still be dull. A later step could have the audit agent
  read stills.
- The demo recording reuses the Told film for every demo pitch (it's about Told, not Capo Sheet).

## Ideas that impress: a capability lens, a wedge gate, a testable market, semantic duplicates (2026-10-07, requested)
Requested after an analysis of the 114 real opportunities (none impressed the user; 19 pitches passed as "not
interesting enough", 77 undecided): do the capability lens, the wedge gate, the market rule and the duplicates.

### What we saw (real DB, 2026-10-07)
- 92 ideas since 2026-10-06, all scouted by deepseek-v4.1-flash: 42% "reads your notice/letter/export", 30% "drafts
  an appeal/claim/packet", 22% rule navigators, 16% shutdown rescues, 27% condition companions.
- Verify passed crowded ideas: 44 of 57 passed had a competition gap of 2, with about 11 named competitors each, and
  verdicts like "the claimed broad feature gap is not real". The average let demand and timing carry them.
- "Global market" killed the top scorers (4.3, 4.2, 4.0, 4.0, 4.0) when Scout wrote "US only", while US-only ideas
  that wrote "downloadable worldwide" passed.
- Rephrased duplicates got through: Beacon / AfterCloud / SecondWind (smart-device shutdowns), two CGM apps, two
  CPAP apps, two sewing-fit apps, two choir apps. Word overlap scored them 0.17–0.35, below unrelated pairs
  ("Greenwash Sentinel" / "RMD Sentinel" 0.43).

### What changed
- **Market:** constraint `global` → `testable_market` ("local is fine, but its customers must be reachable online by
  a landing page, without travelling or meeting anyone"). Same wording in scout, verify, concept and pitch prompts and
  SPEC section 1. `global` moved to `LEGACY_CONSTRAINT_KEYS` so old checks still display.
- **Capability lens:** candidates carry `lens` ("capability" | "need"); `scoutBreadthErrors()` wants at least a third
  "capability" (`MIN_CAPABILITY_SHARE`). The Scout prompt adds "Two ways in" (a need, or something AI can newly do
  that people would want even if nothing were broken), names the repeated patterns (letter→appeal co-pilots, shutdown
  rescues, condition companions, rule navigators) as defaults to avoid, and says recent demand is enough evidence
  (no trigger needed). SPEC Appendix A synced (test checks it verbatim).
- **Wedge gate:** candidates carry `wedge` (one thing nothing else does; a feature bundle, "cheaper", "simpler" or
  "all in one" is not one). Verify writes `wedge_check {holds, note}`. `assessScoreBar(…, wedge)`: a wedge that
  doesn't hold caps the competition gap at `NO_WEDGE_GAP` (2), and a gap under `MIN_COMPETITION_GAP` (3) fails
  whatever the overall. Reason: "No wedge: … (competition gap 2, needs 3; overall 4.2)" or "Crowded: …". A judgment
  kill (revivable, pitched under "judged"). Outputs without a wedge check (older ones) keep the average-only bar.
  Concept and Pitch get the wedge and the check (`opportunityBrief`); Pitch is told to lead the page with it.
- **Duplicates:** `stripBrand()` drops one- or two-word product names before the dash in Scout's word match.
  `nearest()` (core/dedupe.ts: cosine over rare-word-weighted title + one-liner) and
  `similarEarlierOpportunities()` pick the 5 closest *earlier* ideas; Verify sees them (`{similar_opportunities}`)
  and may answer `duplicate {id, why}`. Only an id it was shown counts: then KILLED with `duplicate_of`, actor the
  agent (revivable), outcome `duplicate`, no pitch, not counted by calibration. Any other id is ignored and noted
  (`verification.duplicateIgnored`).
- **Dashboard:** the wedge and "starts from" on the overview and the pitch's full picture; Verify's wedge check in the
  review card; heads "No wedge / Crowded: competition gap N (needs 3)" and "A repeat of #N" (with a link); brief chip
  "No wedge" / "Crowded" / "Repeats #N"; the Competition tile says whether the wedge holds.

### Decisions (and why)
- The wedge is a gate in the rules, not a kill reason: Verify still researches and doesn't kill for competition
  ("competition alone is not a kill" stays in the prompt); the rules act on its wedge check and scores.
- Duplicates are judged by Verify from a short list, not by a threshold: on real data no TF-IDF threshold separated
  rephrased duplicates from neighbours. Earlier ids only, so two parallel siblings can't each call the other the copy.
- No migration of old rows: old ideas keep their verdicts. Rule kills by the old "global" scout check stay final
  (rule kills are never revived); re-scouting finds them again under the new rule if they are still good.

### Verified
- `pnpm typecheck`; `pnpm test` all green except the known `audit.test.ts` workdir failure (fails on main too).
- New tests: gap gate units, `stripBrand`/`nearest` on real titles, capability share and required lens/wedge,
  prompts (no "global market", wedge/duplicate placeholders), duplicate kill end to end (no pitch, calibration,
  revivable) and an ignored unknown id; the demo's rulebook idea now dies as "No wedge".

### Known issues / next steps
- Worth a real Scout run (needs the user's approval: it spends quota) to see what the lens and the wedge produce,
  ideally on a stronger model than deepseek-v4.1-flash, with Verify on a different one.
- Not done (from the analysis, not requested this time): feed the user's pass notes back to Scout, soften the
  "least-tested families" rotation, put Scout/Verify on stronger and different models.

## No daily run or time cap per harness (2026-10-06, requested: "the cap is the harness's limit")

### What changed
- Removed `caps.runsPerDay` (default 30) and `caps.minutesPerDay` (default 240) from `HarnessSettingsSchema` and from
  `checkHarnessCaps()`. A harness now stops only on its own quota/rate-limit errors (cooldown), the optional
  `usdPerDay`/`tokensPerDay`, or the global spend caps. Stored values are dropped when settings parse (zod strips them).
- Harnesses page shows today's runs and time with no "/ cap"; settings, budget copy and SPEC 4.6 updated.

### Known issues / next steps
- `packages/stages/test/audit.test.ts` ("reads the page files read-only…") fails on main too; not touched here.

## Landing pages tailored to each product (2026-10-06, requested)
Requested: the last 14 pitches were different ideas but looked the same; every page should be made for its product.

### What we saw
All 14 shared one house style: dark forest green or cream, a serif headline, small monospace labels, a split first
screen with a "PRODUCT SKETCH · example data" card beside the headline, a "Join the waitlist ↗" button, and soft
compound names (Mewleaf, Leafward, Threadleaf, Notefold, Dayfold, Monthkeep). The shared prompt section caused it:
it prescribed "one picture … labelled as a sketch" on the first screen (read as: a card beside the headline), its
examples of a product's world were all paper documents, "not tech blue or purple" sent every run to the same
green, and "what would make them leave (hype …)" made every page quiet whatever the product.

### What changed
- "Design it for these people" (shared word for word by `prompts/assets.md`, `pitch.md`, `design.md`) rewritten:
  every decision comes from the product and its people; the test is "cover the name and the words: could someone
  who read the research guess the product?"; steps: the people, the product's character (energy set to match:
  playful, official, loud, calm…), its world and the form the product really has (phone app, sheet, board, map…),
  three different directions and keep the most specific, a first-screen picture in the product's own form with a
  free composition (full screen, headline above, try-it, or beside only when it truly fits). Both the generic SaaS
  page and the quiet "tasteful" default the runs converged on are named as looks to use only with a reason.
- Name rule in "What the page must say": drawn from what the product does or its people's world, not a soft
  compound (-leaf, -fold, -keep, -ly).
- `landing.brief.concept` (max 600) now asks where the visual idea comes from and the directions left behind.
- Test: `prompts.test.ts` checks the tailoring steps stay in the shared section.

### Decisions (and why)
- No comparison with earlier pages (tried and dropped at the user's request): a page should be tailored to its own
  product, not defined by what others look like. Diversity follows from tailoring.
- No new code check for "looks generic": it can't be judged reliably from pixels; the brief records the reasoning.

### Next steps
- Re-run Pitch on a few ideas (re-runs are on request) and compare with the old pages; if a new default appears,
  name it in the shared section the same way.

## Parallel jobs and a harness per stage (2026-10-06, requested)
Requested: run jobs in parallel, choose how many to start, and choose which harness runs each pipeline step.

### What changed
- **Run scout ×N** (sidebar): a count picker (1–5) next to the button. `requestScouts(db, n)` (`packages/stages/src/actions.ts`,
  capped at `MAX_SCOUT_BATCH` = 10) starts n new Scout jobs even while one is running; a single click keeps the old
  "one at a time" behavior (`requestScout`, also used by the schedule). Each run of a batch gets
  `payload.batch = {index, of}` and, through `{parallel_runs}` in `prompts/scout.md` (`parallelRunNote()`), its own
  share of the mechanism families to start from, so parallel runs spread out instead of returning the same ideas.
  Later runs dedupe against what earlier ones stored, as before.
- **Parallel runs** card (Harnesses page): jobs at once (`worker.concurrency`), the per-harness default
  (`worker.perHarnessConcurrency`) and a limit per harness (new optional `harnesses[id].concurrency`,
  `harnessConcurrency()`). Both limits are capped at 20.
- **Harness for each stage** card (Harnesses page): per agent stage (`ROUTABLE_STAGES`: scout, verify, pitch, concept,
  assets, design, audit) "Automatic" or a harness, stored as `stageOverrides[stage].harness`, with `fallback`
  (unavailable → next in the global order) or not (the job waits/blocks for it). `stageHarnessOrder()` builds the
  order; `selectHarness()` runs a chosen harness ahead of the Verify cross-check, which stays a toggle for Automatic.
  The old `priority` lists still work (Settings → Advanced JSON).
- Tests: chosen harness over order and cross-check, busy → wait, unavailable → blocked / fallback, per-harness
  concurrency, three Scouts started together running two at a time on two harnesses, batch family shares disjoint.
  UI checked in Chromium: light/dark, 1440 and 375 px; saving both cards writes the expected settings.

### Decisions (and why)
- A chosen harness beats the cross-check: you picked it explicitly. A chosen harness that is busy makes the job wait
  even with fallback on; fallback is for unavailable (cooling down, capped, not logged in, disabled), not for busy.
- Defaults unchanged (2 jobs at once, 1 per harness): running several jobs on one subscription burns its quota faster,
  so raising it is your call.

### Known issues / next steps
- No real multi-Scout run yet: check that the family shares give genuinely different candidates and that a
  subscription harness running 2+ jobs doesn't hit its rate limit (it cools down and the jobs move on if so).

## Ambitious consumer products, no first-revenue deadline (2026-10-05, requested)
Requested: Scout kept finding small, niche tools rather than full consumer products; drop the time-to-revenue
constraint, since agents underestimate how fast one developer with AI coding agents can build now.

### What changed
- Constraint `first_revenue` removed (`CONSTRAINT_KEYS`, `ConstraintCheckSchema`, `FIRST_REVENUE_DAYS` gone). Old
  outputs' `first_revenue` / `revenue_30d` checks still show, after the current ones (`LEGACY_CONSTRAINT_KEYS`,
  `constraintRows()`), labeled with the rule they judged.
- New product shape `consumer_app` ("Full consumer product: a web or mobile app people sign up for and keep using").
  `scoutBreadthErrors()`: at least half a run (rounded up, `MIN_CONSUMER_SHARE`) must be consumer apps; they are
  exempt from the two-per-shape cap. One community per candidate still applies.
- `prompts/scout.md` (and SPEC Appendix A, kept verbatim): asks for a real consumer product, explains that a full app
  is a few weeks of work with coding agents ("don't shrink an idea to fit what one person could hand-code"), no
  revenue deadline, brainstorm ≥ 8 of 12 as consumer products, "think big, then check", shrinking a product into a
  small tool named as a failure mode; shape coverage no longer pushes away from consumer apps.
- `revenue_ceiling` scale raised: `REVENUE_CEILING_SCALE` = 1 under $1k … 5 over $100k a month (was … over $15k),
  injected as `{revenue_scale}` into Scout and Verify. Estimate horizon: about two years (was the first year).
  `solo_feasibility` = can one developer with AI coding agents build and run it, not how small it is.
- Verify: no revenue deadline; told not to mark an idea down for being a big build, only for what one developer
  can't do (licenses, sales, inventory, big spend).
- Concept / Pitch: MVP limit 10 → 20 developer-days with AI coding agents (`MVP_MAX_DEV_DAYS`, `{mvp_days}`), and
  told to prefer the full product people come back to over the smallest thing that could sell.
- Demo recordings: the five hand-authored ideas are unchanged, but A, C, E are labeled `consumer_app` so a demo
  Scout run passes the new rule. Tests: breadth rule, prompts free of a revenue deadline and the 10-day build, one
  revenue scale for Scout and Verify, legacy constraint rows.

### Decisions (and why)
- A hard minimum (half the run) rather than a softer prompt nudge: the earlier prompt already said "the prize is worth
  it" and runs still returned small tools. Not 100%: a great non-consumer find can still come through.
- Kept the evidence rule's 90-day window (guardrail 7, about how fresh sources are, not revenue) and all other
  constraints, including under $100 capital and no sales.
- Revenue scale raised so consumer products can out-score niche tools; stored scores keep their old meaning (old rows
  aren't rescored). The Verify score bar (`settings.verifyBar`) is unchanged.

### Known issues / next steps
- No real Scout run yet on the new prompt: run one and check the candidates are full consumer products with
  believable buyer counts. If `revenue_ceiling` estimates inflate, tighten Verify's counting instruction.
- The demo ideas are still small tools under consumer labels; replace them with consumer examples if the demo
  should show the new direction.

## Notice wording: "In development. Coming soon." (2026-10-05, requested: pages shouldn't say they are a test)

### What changed
- `CONCEPT_NOTICE` (`packages/core/src/schemas/page.ts`) is now "In development. Coming soon." instead of "This is a
  concept test. The product is not built yet." Same rules: word for word, first screen, readable, AA contrast.
- The shared page section of `prompts/assets.md`, `pitch.md` and `design.md` no longer asks for an FAQ answer saying
  the developer is "first checking whether enough people want it"; it asks for one saying it is in development and
  not available yet, and that the waitlist hears first when it launches.
- Sample pages, the bad-page fixture, tests, SPEC Stage 4 and README updated to the new wording.

### Decisions (and why)
- Kept: no implying the product exists, no release dates or timeframes ("coming soon" has none, so the timeline lint
  doesn't flag it), the fake-door disclosure, the consent text, the privacy page. Only the "this is a test" framing
  went. Agent-facing prompt context (Assets/Audit told it's a demand test) is unchanged: it never reaches the page.
- The old template (`landing/render.ts`, older bundles only) keeps its own status line; not extended, per AGENTS.md.

### Known issues / next steps
- Pages written before this change carry the old notice, so their code checks now fail (also in the publish task).
  Re-run Design (or Assets) on any unpublished bundle or pitch before approving it.

## Agent-written landing pages (2026-10-05)
Branch `claude/vibrant-turing-reatrr` (7 commits on top of `1a62f8e`). Status: **done, awaiting review**. Not a
milestone; M3 has not started. Requested: the agent designs every test page and pitch page from scratch
(HTML, CSS, JS, SVG); safety moves from template limits to the server's CSP, code checks in a real browser and an
agent audit, before the human approval. Plan agreed with the user before coding (seven steps, one commit each).

### Checklist
- [x] 1. Sandboxed previews (`2d9fffc`): iframes `sandbox="allow-scripts allow-forms"`, previews and `/sites` served
      with the production CSP + `sandbox`, `'self'` narrowed to the page's directory, dashboard pages
      `frame-ancestors 'none'`, LAN preview keys, CORS on non-HTML page assets. Test in headless Chromium.
- [x] 2. Page format + edge contract: `packages/core/src/schemas/page.ts` (bundle rules, `PageLandingSchema`,
      `CONCEPT_NOTICE`), `site_json` on bundles and pitches (migration 0004, part of the hash), `oe/oe.js`,
      `landing/page.ts` renderer, font catalog (`landing/fonts.ts`, 28 OFL families), edge `tests.consent_hash`
      (edge migration 0002), `readSiteDir()` (never follows links), sample page `fixtures/pages/trailshelf`.
- [x] 3. Code checks (`packages/stages/src/landing/checks.ts`, `checkPage()`): static file checks, then the page as
      published (CSP from `_headers`) against a throwaway local edge in headless Chromium, desktop 1440 and 375 px,
      light and dark: requests/CSP violations/popups/navigation, structure (oe.js/oe.css, no inline code, frames or
      form actions), notice on the first screen, privacy link, consent (unticked box drawn and not covered, exact
      text in its label within 48px, readable), fake door on click, the consent flow (nothing sent unticked; ticked
      → the edge stores the right hash), survey, storage/cookies, `lintPageText()` on the visible text. 13
      adversarial pages in `fixtures/pages-bad/` must fail (test). The publish task re-runs the checks on the approved
      files before anything goes out; reports are stored in `checks_json` (migration 0005).
- [x] 4. Audit stage (`prompts/audit.md`, `packages/stages/src/stages/audit.ts`, table `audits`, migration 0006): the
      page's files copied read-only into `page/` in the workdir (new engine hook `setupWorkdir`), no web, writes only
      output.json; one result per issue (severity high/medium/low, area, exact quote + file, problem, notes) plus a
      design-fit verdict; quotes not found in the page are flagged, not dropped. `requestAudit()`, `auditGate()`:
      approving a page bundle waits for an audit of exactly its hash; high-severity findings need
      `acceptHighAuditIssues` (the dashboard's confirm dialog; recorded on the approval). Dashboard: Publish decision
      shows Code checks + Audit, then the Audit card (issues, design fit, Audit again), the Code checks card and the
      agent's design brief. Demo recording `demo-audit`. The prompt gets the page's visible text with the consent
      text and your name, email and address redacted.
- [x] 5. Prompts and stages: `prompts/assets.md`, `pitch.md`, `design.md` rewritten around four shared sections
      (What the page must say, Honesty rules, Design it for these people, How the page is built) that a test keeps
      identical; the font list, the oe.js contract, the required texts, the bundle limits and the trademarks are
      injected (`pagePromptVars()`). Assets, Pitch and Design write `site/` (+ output.json with `PageLandingSchema`
      metadata); the engine reads `site/` (`writesPage`), runs `validate` async (code checks + kit lint for Assets,
      + digest check for Pitch) and hands files and the check report to `apply`. Assets/Design queue the audit;
      Pitch doesn't. Assets from a pitch starts with the pitch's files in `site/`; Design gets the current page
      read-only in `current/` (or the old template's copy) and designs from scratch. Missing Chromium fails the job
      with the install hint (no repair run). `prompts/repair.md` covers page errors. Recordings point at page
      folders (`siteDir`/`siteDirByKey` in the fake adapter); six more handwritten sample pages in `fixtures/pages`.
      `demo:m2` now runs real browser checks and a real-browser visitor.
- [x] 6. Fixtures and demos: the handwritten agent-style samples are `fixtures/landing/<name>/` (landing.json +
      site/; seven pages, each passing the real checks, tested), the old template samples moved to
      `fixtures/landing-template/` (still tested: they keep the fallback renderer honest). `pnpm landing:gallery`
      renders the samples with desktop and 375 px thumbnails (`--checks` runs the code checks, `--legacy` adds the
      template samples, `--all-directions` restyles those, `--serve` serves each page sandboxed with the scoped CSP).
      Recordings point at `../landing/<name>/site`. `demo:m1`, `demo:m2`, `demo:data` and `pnpm build` pass; the
      dashboard shows the agent pages in Pitches and on the Landing pages tab (light/dark, desktop/375 px).
      Removed `DesignOutputSchema` (no users). Fixed a race in the consent-flow check (listen before submitting).
- [x] 7. Docs: AGENTS.md ("Pitches" and "Landing pages, publishing and the edge" rewritten: agents write the page;
      the server sets the CSP; code checks and the audit run before the human approval), README (setup step
      `pnpm browser:install`, the landing-page section, guardrails, commands), SPEC.md Stage 4 (who designs the page,
      the notice's wording, what runs before the gate), `.env.example` (`OE_CHROMIUM_PATH`).

Verify: `pnpm install && pnpm browser:install && pnpm db:migrate && pnpm typecheck && pnpm test && pnpm build &&
pnpm demo:m1 && pnpm demo:m2`, then `pnpm landing:gallery --checks --serve` (http://127.0.0.1:3300), and
`pnpm demo:data && pnpm dev:demo` → Pitches (agent pages as thumbnails) → the seeded opportunity → Landing pages
(preview, Audit, Code checks, Design brief; approving asks to confirm when the audit found a serious issue).

### Decisions so far (and why)
- **Checks measure, in an isolated world**: geometry and hit tests run in a CDP isolated world (the page's scripts
  can't patch `getComputedStyle` or `elementFromPoint`), and contrast is measured from pixels (each text line is
  captured with and without its glyphs; 90th percentile of the changed pixels' contrast, worst line decides). That
  catches overlays with `pointer-events: none`, same-colour text, opacity and clipping that style reads would miss.
  Minimum text size 12px; AA (4.5:1, 3:1 for large text).
- **Every CSP violation is an error**: inline styles, handlers, third-party loads all show up there, with the static
  scan for clearer messages (network/storage/eval in page scripts, external URLs in CSS/SVG/HTML loads).
- **Tests use a quick stand-in for the browser checks** (`quickCheckPage()` in `packages/stages/test/helpers.ts`:
  static checks + lint on the page's text) because every chained Pitch would otherwise spend ~12 s in Chromium. The
  real checks run in `checks.test.ts` (samples and adversarial pages), `page.test.ts` (Assets and publish end to
  end, `realChecks: true`), `demo:m1` and `demo:m2`. The engine takes an injectable `checkPage` for this.
- **The audit is advisory but gating**: you can't approve before it ran (an approval should never skip the
  second reading), and a high-severity finding asks for an explicit confirmation, enforced server-side too. It
  never blocks you outright: you are the final gate.
- **Checks run in the worker and again in the publish task** (no repair there: publishing fails with the reasons).
  The worker side is wired in step 5 together with the stages.
- **Our script, not a documented API** (`oe/oe.js`, contract in `PAGE_CONTRACT`, `landing/page.ts`): the test id,
  edge URL and consent hash exist only at publish time, after approval; as a generated file they never change the
  approved files. One reviewed implementation of consent and cookieless events instead of one per page; the edge
  protocol can change without rewriting pages. The page marks elements with `data-oe` attributes and keeps its design.
- **oe.js writes the consent text** into the page's `[data-oe=consent-text]` and the fake-door message into
  `[data-oe=fake-door-note]`: both exact by construction, the consent text follows Settings → operator (no operator
  identity in agent prompts or workdirs), and the checks verify the result in the browser (present, visible,
  unticked box, contrast). oe.js refuses to send if the shown text differs; the edge refuses any other hash (409).
- **Concept notice** (agent-written, checked word for word): "In development. Coming soon."
- **CSP strict** (`style-src 'self'`, no inline styles or scripts): the user's rule was "our own files". Inline code
  would be silently ignored by the browser, so the static check flags it for the repair run (step 3).
- **Bundle format**: index.html + .css/.js/.svg, ≤ 20 files, ≤ 200 KB each, ≤ 600 KB total, ≤ 2 folders deep, text
  only. Reserved: our generated files and anything starting with `_` (Cloudflare Pages would deploy `_worker.js` as
  server code and `_headers` would replace the CSP) and `functions/`.
- **Fonts by family name** from `landing/fonts.ts`; files copied at render from pinned @fontsource packages, faces
  in `oe/oe.css`. Added 12 OFL families for range (slab, didone, pixel, plex). Roboto Slab skipped (Apache, not OFL).
- **Stages switch in step 5, with the prompts**, so prompt and schema never disagree in a commit.
- **Known limit (headless detection)**: a script can behave differently when it detects a headless browser or a
  check (user agent, `navigator.webdriver`, timing). The checks use a desktop user agent, re-check the notice after
  interactions, and the static scan warns on scripts that read the browser's identity, but this can't be ruled out.
  The agent audit and your own look at the live preview before approving are the backstops.
- **Playwright**: `playwright-core` 1.56.1 (Chromium 141, revision 1194, the build preinstalled in the cloud container,
  so nothing was downloaded). On the user's Mac: `pnpm browser:install` once (the user's call).
- **Preview isolation goes beyond the iframe attribute**: the CSP `sandbox` directive (a preview opened in its own
  tab is isolated too), `'self'` narrowed to the page's folder (an `<img src="/api/…">` can't hit dashboard routes),
  `frame-ancestors 'none'` on dashboard pages, CORS only on a page's non-HTML files (fonts and CSS masks load in CORS
  mode from an opaque origin), and per-preview HMAC keys in LAN mode (sandboxed requests carry no pairing cookie).
- **oe.js in preview mode simulates the signup** (nothing sent) so you see the joined state and the survey the agent
  designed.

### Verified
- `pnpm typecheck`, `pnpm test` (374, about 90 s: real-browser checks), `pnpm build`, `pnpm demo:m1` (6/6),
  `pnpm demo:m2` (7/7, with a real-browser visitor joining through oe.js), `pnpm demo:data`.
- Browser (cloud container, my own `pnpm dev:demo` on :3000 and gallery on :3300, stopped afterwards): Pitches and
  the first-look page with agent pages, the Landing pages tab (Audit, Code checks, Design brief, the confirm dialog
  for a high-severity finding), light and dark, desktop and 375 px, console clean; a signup through the sandboxed
  locally published page; the gallery's seven samples in light/dark/desktop/375 px.
- Mutation check: weakening the preview CSP makes the sandbox test fail.
- No real harness run (not approved). The prompts were not run on a real model.

### Known issues / limitations
- **Headless detection** (also above): a page script could behave differently under the checks. The audit and
  your look at the preview are the backstops.
- **Navigation is not covered by CSP**: a page may link to other sites (allowed for compatibility notes), and a
  script could navigate the window with data in the URL. The static scan rejects scripts that assign `location` or
  open windows, the checks fail navigation away during their interactions, and the audit reads the code.
- **No real model has written a page yet.** The first real Assets/Pitch run shows whether models follow the contract;
  failures get the usual repair run with the check messages. Expect more output tokens per page run than the old
  copy-only output (the pages here are 10–25 KB); input is about the same (~5.5k tokens of instructions). Pitches
  run for every judged idea: `autoChain.pitch = survivors` halves that.
- Each page run now spends ~10–15 s in Chromium (validation) and the publish task ~10 s more. `pnpm test` takes
  ~90 s.
- The publish-time re-check runs against a local test edge, not your deployed Worker (same oe.js and page; the
  Worker's own behavior is covered by the edge tests and `pnpm edge:dev`). The real Cloudflare `_headers` path is
  still unexercised until your first publish.
- Your existing bundles and pitches keep the old template until you click **New design** (a Design run) or write new
  ones. Their approvals stay valid (the hash formula is unchanged for bundles without files).
- The checks don't test the page with JavaScript off (the signup can't work without oe.js anyway).

### Next steps
1. You: review (`git log 1a62f8e..`), run `pnpm browser:install` on your Mac, then the Verify line above.
2. With your approval: one real Pitch run on the cheapest model to see a model design a page under the contract,
   then one Assets run (it will also run the audit).
3. If real runs show new tricks, add them to `fixtures/pages-bad/` and the checks; if models struggle with a part
   of the contract, simplify `PAGE_CONTRACT` rather than loosening a check.
4. Then M3 as planned.

## Scout breadth: product shapes, communities, revenue ceiling, "don't skip the obvious" (2026-10-04)
Branch `scout-breadth` (worktree `../opportunity-engine-scout`). Status: **done, awaiting review**. Requested: "I feel
like they are all similar hyper niche use cases" and then "add all those", plus replace "avoid the obvious" with
reaching for obvious opportunities that are surprisingly not (or barely) covered.

Why: in the real DB, 4 Scout runs gave 12 opportunities and about 120 shortlisted candidates. The mechanism labels
varied, but the product was nearly always "upload file X from hobby Y, get it fixed, pay once": 5 converters, 3
dispute kits, 3 Affinity scripts from a single run, 1 watch-face pack. The prompt drove it: "avoid the obvious"
(and "assume many others run this prompt"), first revenue in 30 days, no score for size (`obviousness_penalty` even
rewarded niche), and diversity counted only mechanism labels.

### What changed
- [x] `packages/core/src/schemas/shapes.ts`: `PRODUCT_SHAPES` (9 + `other:`), `normalizeShape()`, `inferShape()`
      (keyword guess for opportunities scouted before; all 12 real ones guessed right), `shapeOf()`,
      `sameCommunity()` (one label's names all in the other's, generic words ignored).
- [x] Candidate schema: `product_shape`, `community`, `revenue_ceiling {buyers, price, monthly_usd, basis}`; shortlist
      entries carry `product_shape`. Score `revenue_ceiling` (1 = under $500/mo … 5 = over $15k) replaces
      `obviousness_penalty`. `overallScore()` takes old score sets and counts 6 − obviousness instead, so stored
      overalls don't move. `scoreLabel()` labels the old score "Obviousness (old score)".
- [x] Constraint `revenue_30d` → `first_revenue` (`FIRST_REVENUE_DAYS = 90`). Old checks are shown under their own
      label ("revenue within 30 days (the rule until 2026-10-04)") via `constraintRows()`.
- [x] Scout stage: `scoutBreadthErrors()` (validate → repair run): no two candidates for the same community
      ("general search" exempt), at most `MAX_PER_SHAPE` = 2 of one shape. Prompt context adds shapes tested and
      each prior opportunity's shape (marked "guessed" for old ones) and community.
- [x] `prompts/scout.md` (and SPEC Appendix A, which a test keeps verbatim): 90 days; "the prize is worth it",
      recurring revenue welcome; brainstorm across ≥4 shapes and ≥6 communities; step 2 is now "Don't skip the
      obvious; check it" (obvious-but-unserved is a good find, drop what's crowded, going ever more niche is a failure
      mode); output the size of the prize; "same shape for the same community is a close variant".
- [x] `prompts/verify.md`: 90 days; revenue ceiling checked against what it can count (users, members, reviews), not
      lowered for unproven willingness to pay; "being obvious is not a weakness". `concept.md`/`pitch.md`: 90 days.
      Concept/Pitch briefs include shape, community and the revenue estimate.
- [x] Dashboard: first look has 8 tiles (adds **Ceiling** and **Shape**), opportunity/full picture "How it makes
      money" shows what they get, where they're found and the size of the prize (`lib/prize.ts`), Scores card shows
      the revenue ceiling (old rows: the old obviousness score), Coverage has a **Product shapes** table.
- [x] Demo recordings regenerated with the new fields; seed has `product_shape`/`community`. Tests:
      `packages/core/test/shapes.test.ts`, `packages/stages/test/scout-breadth.test.ts` (+ updated score tests).

### Decisions (and why)
- Shape and community live in `candidate_json`, not new columns: no migration, and coverage already loads every
  row. Old rows get a guessed shape so "file_conversion: 5" shows up immediately instead of "unknown: 12".
- Within-run spread is enforced (repair run); the cross-run "same shape + same community = close variant" rule is in
  the prompt only, because rejecting it in validate could fail whole jobs when Scout can't find a replacement.
- 90 days rather than 60: the user was offered "60–90"; 90 matches the evidence window. One constant + the prompts.
- Obviousness is dropped, not inverted: how crowded an idea is was already `competition_gap`.

### Verified
- `pnpm typecheck`, `pnpm test` (328), `pnpm demo:m1`, `pnpm demo:m2`, `pnpm build`.
- Browser (worktree on :3102 demo and :3103 dashboard-only on a `.backup` copy of the real DB): first look, opportunity
  page, Coverage, in light and dark, desktop and 375 px (no horizontal scroll). Old rows show "Ceiling — not
  estimated", the guessed shape, the old obviousness score and the old 30-day rule, labelled as such.
- No real Scout run (needs the user's approval and quota).

### Next steps
- One real Scout run (user's call) to see whether shapes and sizes actually spread; check the shortlist's
  `product_shape` mix and whether the community rule caused a repair run.
- If Scout keeps proposing close variants of prior ideas across runs, promote "same shape + same community as a prior
  opportunity" from the prompt to a validate error or a dedupe signal.

## Backlog note (2026-10-03)
The user added a future idea, not scheduled and not started: **game mode** (a TikTok/X-style feed of videos, posts
and ads for the opportunities, toggled on demand, with a "See details" exit back to normal mode). Documented in SPEC
section 9, "Future ideas". Don't build it until the user schedules it.

## Dashboard on your phone (2026-10-03, requested: "make this possible to open from my phone on the same network")
Status: **done**. Opt-in: `OE_DASHBOARD_LAN=1` in `.env`, restart `pnpm dev`, scan the printed QR code once.

### What changed
- [x] `apps/dashboard/scripts/serve.ts` now starts `next dev` / `next start` (the package scripts call it). Default
      unchanged: 127.0.0.1. With LAN on it binds 0.0.0.0, passes `OE_DASHBOARD_TOKEN` (from the env/.env, else
      `data/dashboard-token`, 24 random bytes, mode 600, created once) to Next only, and prints a QR code + pairing
      link per private IPv4 address (`qrcode` 1.5.4, new dependency). It also reads `OE_DASHBOARD_PORT` from `.env`
      now (the old shell script only saw the shell env).
- [x] `apps/dashboard/lib/lan.ts` + `proxy.ts`: loopback always allowed; other hosts only when LAN is on, only private
      IPv4 literals or `*.local` names (blocks DNS rebinding), and only with the `oe_pair` cookie (httpOnly, Lax, 400
      days), set by `?pair=<token>` which then redirects to the same URL without the token. Timing-safe compare.
- [x] `next.config.ts`: `allowedDevOrigins` = the LAN addresses + `*.local` when LAN is on (Next 16 blocks dev assets
      and HMR from other origins). Server actions need nothing: Origin and Host match.
- [x] Tests: `apps/dashboard/test/lan.test.ts` (added to vitest's include).

### Decisions (and why)
- Opt-in plus pairing instead of just binding 0.0.0.0: the dashboard has no login and can approve publishing and
  spend harness quota (guardrail 1), so on a shared network anyone could otherwise click those gates. SPEC section 5
  says "localhost only"; this keeps it the default and the user asked for the exception.
- Token in `data/` (gitignored) rather than written into `.env`: no edits to the user's secrets file; `.env` can still
  override. It is printed only in the terminal that runs `pnpm dev`, never in the UI, logs, DB or agent env.

### Verified
- Worktree copy on port 3101 (the user's `pnpm dev` held the main checkout): via `http://192.168.0.152:3101` unpaired
  → 401, bad link → 403, pairing → 307 + cookie, then 200; `Host: evil.example.com` with the cookie → 403;
  localhost → 200. In the browser at 375 px over the LAN address: styled page, no console errors, "Mark all read"
  (server action) → POST 200. The user's running server on :3000 still refuses the LAN address.
- `pnpm build` not run (it shares `.next` with the user's running dev server); typecheck passes.

### Known issues / next steps
- Plain HTTP: the cookie can be sniffed on an untrusted Wi-Fi. Fine for home; HTTPS would need a local CA.
- A DHCP address change needs a restart of `pnpm dev` (allowedDevOrigins and the printed link are computed at start).

## Pitch-first review (2026-10-03, requested after the Verify score bar and art direction)
Branch: `pitch-first`, on top of `main` (01b4fa2; worktree `../opportunity-engine-m2`). Status: **done, awaiting
review**. Not a milestone; M3 has not started.

Why: the user wants the tedious parts automated so they can understand and control the pipeline at a high level, and
said nothing judges an idea better than its landing page: "the details are important for me to know, but only if I
see something interesting on first sight". Landing pages came last (after Verify, your Concept click and Assets), so
in their real DB 8 of 9 ideas died as text (6 by judgment: the verifier or the score bar) and only ScanCheck ever had
a page. They also asked for the details as a quick brief first, then full but not verbose.

Verify: `pnpm install && pnpm db:migrate && pnpm typecheck && pnpm test && pnpm build && pnpm demo:m1 && pnpm demo:m2`,
then `pnpm demo:data && pnpm dev:demo` → **Pitches** (three waiting) → Start your first look → <kbd>D</kbd> on Capo
Sheet → its concept "Capo Sheet" and a test page built from the pitch appear on its Landing pages tab.

### What changed
- [x] **Pitch stage** (`prompts/pitch.md`, `packages/stages/src/stages/pitch.ts`): after Verify judges an idea it writes
      the landing page the idea would have (`LandingCopySchema` incl. art direction) plus a digest (`PitchDigestSchema`:
      tldr, 1–4 signals each citing a source URL, why now, the catch). No web access (default "none" policy); ~12k
      input tokens on the demo (mostly the JSON schema), one turn. Same lint (`lintLanding()`, split out of
      `lintAssets()`) and renderer (`renderPitch()`). Signals citing anything but the idea's sources are dropped with
      a warning. Table `pitches` (versioned, `current | superseded`, your decision + note), migration `0003_pitches`
      (also `concepts.pitch_id`).
- [x] **Chaining**: `settings.autoChain.pitch` = `judged` (default: passed, your call, judgment kills) | `survivors` |
      `off`; never for rule kills; once per idea (later versions on request). `pitchAfterVerify()` in verify.ts.
- [x] **First look** (`packages/stages/src/first-look.ts`): `firstLookStatus()` (verified / your_call / killed /
      final / beyond / unjudged), `firstLookQueue()` (survivors, then your calls, then kills; best score first),
      `goDeeper()` (your call → VERIFIED; judgment kill → revive with your reason → VERIFIED; evidence rule re-checked;
      then Concept), `passOnIdea()` (kill with your reason, revivable; on a kill it only records that you agree),
      `requestPitch()`, `pitchBacklog()` / `requestBacklogPitches()` for ideas judged without a pitch.
- [x] **Concept and Assets grow from the pitch**: Concept's prompt gets `{pitch_section}` (concept 1 = the pitched
      product); concept 1 gets `pitchId`; its Assets prompt gets `{pitch_page}` (keep the art direction and voice,
      rewrite what the concept changed). Other concepts start fresh.
- [x] **Dashboard**: **Pitches** in the sidebar (count of waiting first looks): live thumbnails, the backlog offer
      ("6 ideas were judged without a pitch page · Write all 6", with a confirm), pitches being written, the ones you
      decided. **First-look screen** (`/pitches/[id]`): the page large (desktop/phone toggle), the brief beside it
      (verdict chip, six tiles: score vs bar, evidence, demand, competition, constraints, planned price; why people
      need it; in their words: quotes from the sources; why now; the catch), **Go deeper** / **Not for me** (reason
      chips), keys D / X / J / K, auto-advance to the next pitch. Below: **The full picture**, one collapsed row per
      question with its answer in one line (reuses the Overview's verdict, scores, constraints and competition, now
      exported from `tabs.tsx`). Needs you has one "pitches wait for your first look" item (your-call items with a
      pitch fold into it); the opportunity page's next step and header link to the pitch; Settings → Stage chaining
      has the pitch choice; Harnesses' per-stage models list Pitch (and Design, which was missing).
- [x] Demo: `demo-pitch` recording (Capo Sheet, Rulebook Relay, Memo Lift, and TrailShelf for the seed); the demo
      data goes deeper from the seed's pitch; going deeper on Capo Sheet yields a Capo Sheet concept and test page.
- [x] Tests (+13, 310 total): `packages/stages/test/pitch.test.ts` (who gets a pitch, settings, no web access, lint
      and render, digest citations, queue order, go deeper from verified / killed / passed, the pitch reaching Concept
      and Assets prompts, not for me, backlog, recordings lint clean); the end-to-end Scout → Verify test now checks
      pitches.

### Decisions (and why)
- **After Verify, not after Scout.** Rule kills get no pitch (no tokens on ideas that can't move), and the page can
  answer the review's concerns. The delay doesn't matter: the user reviews asynchronously.
- **Judgment kills get a pitch by default.** The point is that the user's eyes get the last word; their DB showed the
  verifier and the score bar killing 6 of 9 by judgment. `survivors` halves the runs if that's too many.
- **No new state.** VERIFIED / your call / killed already say where an idea stands; the decision lives on the pitch,
  and every state change is a `transition()` with you as the actor. SPEC.md section 6 is unchanged (the state
  machine is the same; Pitch is a stage between Verify and Concept, documented here and in AGENTS.md).
- **Go deeper = Concept, with continuity.** The page you liked becomes concept 1 and the start of its test page, so
  you don't meet a different product after saying yes. Concept still offers up to two different alternatives.
- **Not for me = kill (revivable), not park.** A pass is a judgment; Park means "paused by you" and stays as it was.
- **The brief is derived; the digest is written.** Numbers and quotes come from stored data (no runs on view); the
  digest compresses the research in plain words and must cite sources, so it can't invent demand.
- **No web access for pitches.** Cheap and fast; the research already happened.

### Verified in the browser (worktree demo on port 3100)
Pitches inbox (dark and light, 1440 px and 375 px, no horizontal scroll); first-look screen in both themes and on a
phone; Go deeper by button and by <kbd>D</kbd> (toast, next pitch, sidebar count), Let it go by <kbd>X</kbd> with a reason
chip (no new transition), Go deeper anyway refusing an empty reason; the full picture's sections; the opportunity
page's "Open its pitch"; Needs you; Settings; Capo Sheet going from pitch to concept to a test page waiting for
approval. Console clean in a fresh tab. Also, on a migrated **copy** of the user's real DB (scratchpad, dashboard
only, no worker; deleted afterwards; the real DB was not modified): Pitches offers the 6 judgment kills (#1, 5, 6, 7,
8, 9; #2 and #3 are rule kills, #4 ScanCheck is past the first look), and the brief shows real quotes from their
sources. `pnpm build`, both demos and 310 tests pass.

### Known issues / limitations
- **No real model has run the Pitch prompt.** The first real run shows whether models write good pages and cite
  sources in the digest; schema or honesty errors get the usual one repair run, bad citations are dropped.
- Each scout now costs one extra short run per judged idea (typically 3–5).
- `prompts/pitch.md` duplicates the copy and art-direction sections of `prompts/assets.md` (prompts are versioned
  files the user can edit; a shared partial wouldn't be captured by the prompt version).
- The demo's concept recording is keyed by title: going deeper on Rulebook Relay (demo only) yields the BaseCamp
  concepts.
- Thumbnails are live iframes (lazy-loaded): fine for tens of pitches, heavy for hundreds.
- The pitch's price is the agent's guess; Concept refines it, and the test checks it.

### Next steps
1. You: review (`git log main..pitch-first`, `pnpm demo:data && pnpm dev:demo`), merge if happy
   (`git merge --ff-only pitch-first && pnpm install` in the main checkout; `pnpm dev` applies migration 0003).
2. On **Pitches**, **Write all 6** for the ideas judged before pitches (six short runs on your harness), or ask me to
   run one first on the cheapest model to see a real model follow the prompt.
3. Then M3 as planned (see the M2 section's next steps).

## Art-directed landing pages (2026-10-02, requested after the first real Concept + Assets run)
Branch: `landing-art-direction`, merged into `main` by you (faf6530). Status: **done**. Not a milestone; M3 has not
started.

Why: the user's first real pages (Dent Docket, Claim Clock: bundles 1 and 2 in their DB) were "very bland and
boring". The copy was good; the template was one 720 px column of system font with a green accent, the same for every
product. They asked for pages that are eye-catching, crafted for the audience and the product, "with solid art
direction".

Verify: `pnpm install && pnpm typecheck && pnpm test && pnpm build && pnpm demo:m1 && pnpm demo:m2`, then
`pnpm landing:gallery --all-directions --serve` (every sample in every direction on http://127.0.0.1:3300), and
`pnpm demo:data && pnpm dev:demo` → seeded opportunity → Landing pages: the Art direction card, New design.

### What changed
- [x] `landing.design` (`packages/core/src/schemas/design.ts`): the agent is the art director but only chooses — a
      direction (`DIRECTIONS`: editorial, blueprint, dossier "Case file", topo "Field guide", soft "Friendly",
      poster, swiss, terminal, studio), a scheme the direction offers, an accent and optional second color (hex),
      a texture, icons from `LANDING_ICONS`, a kicker, a highlight phrase (per headline), section headings, and a
      hero "concept sketch" of typed blocks (fields, checklist, files, timeline, compare, meter, tree, excerpt,
      note). `brief` (audience, feeling, concept) is the reasoning shown to you, never on the page.
- [x] Renderer (`packages/stages/src/landing/`): `theme.ts` (fonts, paper/ink recipes per direction and scheme,
      `palette()` in OKLCH with WCAG contrast enforced), `color.ts`, `visual.ts` (the sketch, labelled "Concept
      sketch · example data" by the template), `icons.ts` (generated Lucide subset), `static/base.css` +
      `static/directions/*.css`, texture SVG masks, favicon, Open Graph tags, both A/B headlines rendered and escaped
      server-side (`app.js` only toggles which shows). Fonts are bundled OFL files (`@fontsource`, latin subset;
      CSP `font-src 'self'`; the privacy page now says fonts are served from the site). SiteFiles carry bytes.
- [x] Prompts: `assets.md` gained an art-direction section (read the audience, pick the world, a brand color from
      the product's world, the sketch rules); the direction catalog and icon list are injected from code
      (`{design_directions}`, `{design_icons}`). New `design.md` + Design stage: a new art direction (and tighter
      headlines when they run long) for a concept's latest page, as a new bundle version with its own approval;
      copy and kit unchanged; skipped if a newer version appeared meanwhile.
- [x] Lint: the design's page text is held to the honesty rules; the brief and enum values are not linted.
      Warnings (no repair run) for unknown icons, unoffered schemes, a highlight not in the headline, icon count.
- [x] Dashboard: Art direction card beside the preview (direction, reasoning, palette, type, texture) with **New
      design**; old pages say they predate art direction. Stage label "Design". The preview route serves font bytes.
- [x] `fixtures/landing/`: nine samples, one per direction (your Dent Docket and Claim Clock copy with a tighter
      headline and an art direction; TrailShelf as Field guide and as Studio; five others). `pnpm landing:gallery`.
      Demo recordings: TrailShelf (Field guide) and Waypoint Ferry (Blueprint), `demo-design` (Studio / Swiss).
- [x] Tests (+58, 297 total): palettes readable for 65 brand colors in all 15 direction/scheme pairs (ink ≥ 7:1,
      text ≥ 4.5:1, buttons ≥ 4.5:1, field borders ≥ 3:1); every direction keeps the status line, unticked consent,
      fake-door disclosure, sketch label and privacy link, with no inline styles or handlers; agent text in every
      design field stays escaped and out of the CSS; hex-only colors; highlights; legacy bundles; the Design run
      end to end; every sample validates and lints clean.

### Decisions (and why)
- **Choices, not code.** Guardrail: agents never write HTML/CSS/scripts. Nine hand-built directions plus
  agent-chosen color, texture, icons, words and sketch give each product a distinct page without that risk.
- **Directions picked for the audiences the pipeline finds**: disputes and claims (Case file), outdoor/GPS (Field
  guide), crafts and beginners (Friendly), authors (Editorial), developers (Terminal, Blueprint), Mac buyers (Studio),
  paperwork (Swiss), fed-up online consumers (Poster).
- **Contrast is code's job**: agents pick colors by meaning; `palette()` moves lightness until every text color
  passes on every surface. A tested property, not a review step.
- **Self-hosted fonts**: Google Fonts would send visitor IPs to a third party, contradicting the privacy page.
- **`design` is required** in Assets output (models skip optional fields), but lenient where a slip shouldn't cost a
  repair run: unknown icons and unoffered schemes fall back with a warning; 3-digit hex and null for optional
  fields are accepted.
- **A design-only stage** so existing pages (yours included) can get art direction without regenerating copy and kit.
- **Old bundles render with a plain Swiss fallback** whose sketch lists the planned features as open checkboxes.
- **The sketch is honest by label**: the template says "Concept sketch · example data"; the prompt forbids people,
  ratings, counts, buy/use buttons and logos in it; lint checks its text.

### Verified in the browser
Gallery (port 3300): all nine directions at 1440 px and 375 px, every dark/light variant, cross-pairings (135
pages); fixed what the review found (oversized headlines, a stamp over the sketch title, step alignment, dotted FAQ
borders, Poster hero placement and highlight overlap, a texture-less hero turning grey, file names wrapping on
phones, grain too heavy outside Case file, the hero disclosure fading in). Worktree demo (port 3100): Art direction
card in dark, light and at 375 px; New design → fake Design run → Waypoint Ferry v2 in Swiss, v1 superseded, new
pending approval; a locally published page loads its fonts and texture with no CSP errors, the fake door discloses,
and a test signup + survey work.

### Known issues / limitations
- **No real model has run the new prompts.** The first real Assets or Design run shows whether models fill `design`
  well (sketch quality, icon names, headline length). Fallbacks and warnings cover small slips; schema errors get the
  usual one repair run.
- The Assets prompt is longer (output schema ~31 KB, design ~20 KB of it): a few thousand more input tokens per run.
- Pages weigh more: 2–3 font files (60–270 KB) plus a texture (contours 41 KB), cached long-term on Pages.
- No social preview image yet (Open Graph title/description only): generating PNGs is M4 (creatives).
- Approval binds the bundle's content (copy + design), not the template: a template change after approval changes
  the rendered page, as before.
- Your two existing pages render with the Swiss fallback until you click **New design** (a real, small run each).

### Next steps
1. You: review (`git log main..landing-art-direction`, `pnpm landing:gallery --all-directions --serve`), merge if
   happy (`git merge --ff-only landing-art-direction && pnpm install` in the main checkout: new font packages, no
   migrations), restart `pnpm dev`.
2. On Landing pages, **New design** for Dent Docket and Claim Clock (a small Design run each on your harness), or
   ask me to run one first on the cheapest model.
3. Then M3 as planned (see the M2 section's next steps).

## Verify score bar (2026-10-02, requested after real runs of the Verify guardrails)
Branch: `verify-score-bar`, merged into `main` by you (792ef91). Status: **done**. Not a milestone; M3 has not
started.

Why: on real runs (codex gpt-6.1-sol and OpenCode space-bunny-free), 5 of the 6 verifications after the guardrails
came back "borderline" (the sixth was a quoted kill). The user: "this pass doesn't seem to add a lot of value". The
research was good (wrong dates, unsupported claims, missed competitors, scores corrected down by 0.5–1.2), but the
verdict wasn't: the verifier could only kill with quoted proof of a hard failure or say borderline, so every weak idea
landed in the middle, and it counted unproven willingness to pay / 30-day revenue (unknowable before a test) as doubt.
Options offered: rank without gating (recommended), score bar kills, bar with a gray zone, prompt fix only. The user
chose **score bar kills**.

Verify: `pnpm install && pnpm typecheck && pnpm test && pnpm build && pnpm demo:m1 && pnpm demo:m2`, then
`pnpm demo:data && pnpm dev:demo`: the board-game translator is killed "Below the bar: 2.7 after Verify (needs 3.0)"
with a reason per score, and can be revived.

### What changed
- [x] Verdict is `pass | kill`. `score_changes` (one reason per changed score) added to the output.
      `assessScoreBar()` (`packages/core/src/verify-rules.ts`): overall of the corrected scores (same formula as the
      board), a change without a reason is ignored and Scout's score stands. Outputs from before `score_changes`
      existed count every change (their reasons are in prose).
- [x] Decision order in `verify.apply`: evidence rule (system kill) → quoted kill reasons (agent kill) → below
      `settings.verifyBar` (default 3.0: agent kill, reason "Below the bar: 2.7 after Verify (needs 3.0). Competition
      gap 4→1: …", revivable) → your call only for an unprovable kill or an unbacked failing constraint when the
      scores clear the bar → VERIFIED ("Survived review: 3.2 after Verify (bar 3.0), …"). `verifiedScores` and
      `overallScore` store the counted scores; `verification.scoreBar` keeps the assessment.
- [x] Prompt: "judge only what can be checked before a test" (willingness to pay, conversion, traffic and first-sale
      timing go to `concerns` as test questions); revenue_30d fails only when a sale in 30 days is impossible; the bar
      and the reason-per-change rule are explained; no middle verdict.
- [x] Calibration: outcome `below_bar`, `belowBar` column, counted in the kill rate (and the alert text).
- [x] Earlier "borderline" verdicts: `scoreBarPreview()` / `applyScoreBar()` decide them from the stored scores (no
      agent run), with you as the actor (so kills are revivable). Not for ones you revived. Dashboard: one Needs you
      item with a confirm dialog listing each outcome, and "Apply the score bar" on the opportunity's card.
- [x] Dashboard: Verdict heading "Below the bar: …", a "How Verify scored it" card (each change, its reason, ignored
      ones marked), Settings → Verify score bar, Coverage "Below bar" column; the your-call card puts its four
      buttons on their own row.
- [x] Demo recordings: the board-game translator is the below-the-bar case (Scout 4.0 → 2.7, five reasons).

### Decisions (and why)
- **Score bar kills** (the user's choice over ranking without a gate). The verifier's scores discriminated well in
  real runs (2.3 to 3.2) while its verdict didn't; a number against a visible setting is easier to audit and tune
  than a model's verdict. Kills stay revivable and count in calibration, so over-killing shows up.
- **A score change needs a reason, or it doesn't count.** The counterpart of "a kill needs a quote": scores now
  kill, so an unexplained drop must not. Failing open (Scout's score stands) errs toward testing, not killing.
- **The bar applies to unprovable kills too**: below the bar it's a bar kill (the scores carry the reasoning);
  above it, it's your call.
- **Earlier borderline verdicts are applied by a button, not automatically**: on the user's real DB that kills 4 of 5
  (#4 ScanCheck 3.2 → verified; #9 2.8, #5 2.7, #6 2.7, #7 2.3 → killed), so the user decides when. Checked with
  `scoreBarPreview` on a backup copy of the real DB (deleted afterwards); the real DB was not modified.
- **Verdict enum without "borderline"**: a model that still answers "borderline" fails validation and gets one
  repair run. Accepted: the prompt and the schema description both say there is no middle verdict.

### Verified in the browser (worktree demo on port 3100)
Two demo opportunities rewritten as pre-bar borderline (like the user's): the Needs you item and its dialog ("2.7 →
killed", "4.0 → verified"), Apply the score bar on the card (confirm, toast, KILLED with "by you", Revive), revive
→ Run Verify again on the other harness → killed below the bar by the agent with five score reasons; the bulk action
on the remaining one ("1 verified, 0 killed"); Coverage columns; Settings save (2.5 stored, reverted to 3); dark and
light, desktop and 375 px (no horizontal scroll). Console clean. 239 tests, both demos and `pnpm build` pass.

### Known issues / limitations
- **Not re-run on a real model.** The first real Verify will show whether models fill `score_changes`. If one skips
  it, every change is ignored and Scout's (optimistic) scores decide, so it would pass more, not kill more; the
  "How Verify scored it" card shows the ignored changes.
- Scout's scores run optimistic (0.5–1.2 above Verify's in real runs), so the ideas that reach the bar are the ones
  Verify scores well. If too few pass, lower the bar in Settings rather than coaxing the verifier.
- The page-quote and calibration-lag limitations from the Verify guardrails section still apply.

### Next steps
1. You: review (`git log main..verify-score-bar`), merge if happy (`git merge --ff-only verify-score-bar` in the main
   checkout; no new dependencies or migrations), restart `pnpm dev`, then Pipeline → Needs you → **Apply the bar**
   for the 5 ideas judged before it (or open each one first).
2. Optional, with your approval: one real Verify run to see a model fill `score_changes`.
3. Then M3 as planned (see the M2 section's next steps).

## OpenCode Go harness (2026-10-02, requested after the Verify guardrails)
Branch: `opencode-harness`, merged into `main` by you (e0423b5). Status: **done**. Not a milestone (SPEC 4.2 planned OpenCode "later"); M3 has not started. The user asked to "add opencode go
as a harness": OpenCode with the OpenCode Go subscription (provider `opencode-go`).

Verify: `pnpm install && pnpm typecheck && pnpm test && pnpm build`, then Harnesses → **Re-check all**: `opencode-go`
shows Ready (v2.0.20, subscription, "connected to OpenCode Go (API key)") with the live model list.

### What changed
- [x] `packages/runner/src/adapters/opencode.ts`: `opencode run --standalone --format json --agent oe-run --title …
      --model provider/model#variant`, prompt on stdin. Our agent and permissions come in through
      `OPENCODE_CONFIG_CONTENT`: `* * deny` first, then read/glob/grep (workdir only, `.env` re-denied), `edit` on the
      write paths, `webfetch`, `websearch`, shell or the allowed commands. Isolated `XDG_CONFIG_HOME`,
      `OPENCODE_DISABLE_PROJECT_CONFIG=1`, `OPENCODE_DISABLE_AUTOUPDATE=1`. Steps = maxTurns; a USD stop at maxUsd.
- [x] After each run: `opencode session export` (exact usage and model), `opencode session delete`, and Bun's unpacked
      libraries (~15 MB per start) are removed from the run's TMPDIR.
- [x] detect(): `opencode --version` (2.x required) + `opencode auth list --standalone --format json`. Billing:
      opencode-go → subscription, opencode (Zen) → api, else by login method.
- [x] Model list: a short-lived `opencode serve` on a random loopback port with a one-time password, polled until the
      catalog loads (~1 s), cached 10 min per command + provider at module level. Each model's variants are its
      reasoning levels.
- [x] Default harness `opencode-go` (label "OpenCode Go", model `opencode-go/space-bunny-free` — the user's pick),
      priority `claude-code → codex → opencode-go → gemini-cli`. New optional definition field
      `opencode: { provider, websearch }`. Error patterns `OPENCODE_ERROR_PATTERNS`.
- [x] Engine: runs in the canonical workdir path (`realpathSync`). Under `/var` → `/private/var` (any tmpdir on macOS)
      OpenCode refused the output file named in the prompt as outside the workdir.
- [x] Tests: `packages/runner/test/opencode.test.ts` (20: parser on real captures, policy mapping, catalog, auth,
      a fake `opencode` binary for run/detect), classifier fixtures per adapter. Docs: README (requirements, OpenCode
      Go section, guardrails, troubleshooting), `.env.example`, AGENTS.md, fixtures README.

### CLI checks (opencode 2.0.20 from Homebrew, `--help` of run, models, auth, session, serve, service, debug)
- Homebrew's local catalog said 1.18.30 but installed **2.0.20**: OpenCode 2 is a different CLI (background service,
  `permissions` rules with action/resource/effect, `shell`/`subagent` actions, no `OPENCODE_PERMISSION`). The v2 docs
  (opencode.ai/v2/docs, fetched as markdown) were the reference; v1 docs don't apply.
- Without `--standalone` every command joins or starts the shared background service (its own env and config).
  `opencode service status` stayed "stopped" throughout.
- `opencode models --standalone` prints nothing: the catalog loads lazily and the first `/api/model` call returns []
  (the second returns the list). Hence the `serve` approach.
- `steps` exhaustion is a normal exit 0 ("Maximum steps reached" text), not an error.
- The JSON stream never emits `step_finish` for the last step; `session export` has the totals. Token `input`
  excludes cache reads (we add them, like the Claude adapter). `--title` skips the title-generation model call.
- Web search needs a provider in v2; with no key none is configured. TinyFish has a keyless mode
  (`X-TinyFish-Access-Mode: keyless`), confirmed in a real run.
- Errors: `{"type":"error","error":{"type":"provider.auth"|"provider.no-route"|"provider.quota"|"provider.rate-limit"…,
  "message","status","response":{"body"}}}`, exit 1. OpenCode retries rate limits itself.

### Real runs (user-approved: 4 tiny prompts on deepseek-v4-flash + 1 test-connection job)
- 4 raw `opencode run` calls on `opencode-go/deepseek-v4-flash` (off-peak), about $0.004 notional in total: a write,
  web search + fetch + a refused write, shell/step limit, reads outside the workdir. All behaved as above.
- Free captures: not connected (empty data dir), unknown model, invalid key (401).
- One Test connection job through the full engine on `opencode-go/space-bunny-free` (free): done in 12 s, 4 turns,
  8.0k in / 0.5k out tokens, policy enforced, session deleted afterwards. It caught the `/private/var` issue above.
- The experiment sessions were deleted from the user's OpenCode database afterwards (by id).

### Decisions (and why)
- **Reuse the user's OpenCode login (shared data dir), isolate config.** Like the Claude and Codex adapters. A
  separate data dir would need the Go key in `.env`; that still works (`OPENCODE_API_KEY` is forwarded) but isn't
  required. Sessions are deleted after each run, the way `--no-session-persistence` / `--ephemeral` work elsewhere.
- **`provider.no-route` ("Model unavailable") counts as auth**: it means the provider isn't connected or the model id
  is wrong. Retrying on the same harness can't fix either, so it cools down and fails over.
- **sandboxEnforcement: false** in the capability matrix: OpenCode enforces permission rules, not an OS sandbox.
  Scout/Verify/Concept/Assets are fully enforced; shell is reported as a gap, so Build/Deploy refuse (same as Claude).
- **Third in the priority order**, after Claude Code and Codex. Verify's cross-check gets a third, different harness.
- **TinyFish by default** for web search: no key, no extra cost. `opencode.websearch` switches provider.

### Known issues / limitations
- **Running OpenCode 2 migrated `~/.local/share/opencode/opencode.db`** (10 v2 migrations, including
  `clear_v1_session_permission`, applied on the first `opencode auth list`). The OpenCode **desktop app 1.18.31**
  uses the same database. v2's docs say v1 and v2 aren't meant to be installed side by side; if the desktop app
  misbehaves, update it to a v2 build.
- The Go 5-hour/weekly/monthly limit error has never been seen: the quota test is synthetic (`provider.quota` type plus
  OpenCode's own "usage limit" wording). Capture the first real one with `pnpm fixtures:capture <runId>`.
- No real Scout/Verify/Concept/Assets has run on OpenCode Go yet (the agreed budget was tiny runs).
- `space-bunny-free` is free "for a limited time". When it goes, runs fail with "Model unavailable" and the harness
  cools down: pick another model on the Harnesses page.
- Each run spends ~1.5 s after the agent finishes (export + delete), and the Harnesses page ~1 s every 10 min for the
  model list.
- OpenCode still discovers skills in `~/.claude/skills`; the `skill` permission is denied, so they're neither listed
  nor loadable.

### Next steps
1. Done: you merged it.
2. Optional, with your approval: one real Scout or Verify on OpenCode Go to see an open model follow the prompts.
3. Then M3 as planned (see the M2 section's next steps).

## Verify guardrails (2026-10-02, requested after the redesign)
Branch: `verify-guardrails`, merged into `main` by you (60032f0). Status: **done**; the "borderline" outcome was
replaced by the score bar after real runs (see Verify score bar). Not a milestone; M3 has not
started. The user's concern: an LLM asked to kill an idea will almost always find a reason, so every opportunity
dies. They asked for all five proposed guardrails.

Verify: `pnpm install && pnpm typecheck && pnpm test && pnpm build && pnpm demo:m1 && pnpm demo:m2`, then
`pnpm demo:data && pnpm dev:demo`. The board-game translator waits for your call; the Palm OS exporter's kill quotes
the competitor's page and can be revived; Coverage → How Verify judges has the calibration table.

### What changed
- [x] **Evidence-backed kills.** `kill_reasons` are structured: criterion (`already_served` | `no_live_demand` |
      `constraint` + which one), a reason, and quotes (`from: "page"` with a URL, or `from: "opportunity"`).
      `assessKillReasons()` (`packages/core/src/verify-rules.ts`) keeps a reason only if every quote checks out: a
      page quote's URL must be among the pages the verifier reported (sources, additional evidence, competitors); an
      opportunity quote must literally appear in the candidate; `already_served` needs a page. Constraints marked
      failing without a supported reason are flagged too. Unsupported reasons are stored (`unsupportedKills`) and shown
      as "Kill reasons that didn't hold".
- [x] **Case for first.** `case_for` (required) is written before the attack; `concerns` hold soft worries that never
      kill. `prompts/verify.md` rewritten: "test it hard and fairly", competition alone is not a kill, a constraint
      fails only with a quote, verdict rules for pass / borderline / kill. The output contract line is unchanged.
- [x] **Your call.** Verdict `borderline`, or `kill` with no supported reason, leaves the opportunity in DISCOVERED
      with `verification.review` (why), a notification and a "Your call" item in Needs you. The opportunity page offers
      Mark as verified (human transition, reason required, evidence rule re-checked today, chains Concept if
      `autoChain.verifyToConcept`), Run Verify again, or Kill. The verdict shows your decision and reason afterwards.
- [x] **Revive.** KILLED → the state it was killed from, human only, reason required (`reviveTarget()`,
      `reviveOpportunity()`); killReason is cleared. Rule kills (`system:*`, evidence rule included), candidates Scout
      filtered out, and kills made while parked are final, and the page says why.
- [x] **Calibration.** `verifyCalibration()` (`packages/core/src/calibration.ts`): per harness and model, over the last
      `window` judgments, passed / your call / killed / kill rate / kills you revived (only revivals after that job's
      kill) / evidence-rule kills (reported apart, not counted). Above `maxKillRate` with ≥ `minSample` judgments:
      a notification and a Needs you item. Settings → Verify calibration (default 90% over 10, window 20).
- [x] Dashboard: the opportunity Verdict section (case for, each kill reason with its quote and link, concerns, what
      didn't hold), "Your call" card + board pill, Revive in the next-step card and the ⋯ menu, Coverage → How Verify
      judges, the Settings card; the stepper's "killed here" note no longer overlaps the next step.
- [x] Demo recordings: the board-game translator is borderline; the Palm OS kill quotes the competitor's page.
      `demo:m1`'s criterion now reads "verified with dated sources, explicitly killed, or left for your call".
- [x] `.gitignore`: a bare `coverage/` rule (meant for test coverage output) hid `apps/dashboard/app/coverage/`, so
      the Coverage page had **never been committed**: each checkout kept its own local copy (the main checkout still
      had the M1 version). Now only `/coverage/` and `/*/*/coverage/` are ignored and the page is tracked. A merge
      replaces the stale ignored copy without complaint (tried on a scratch clone).

### Decisions (and why)
- **Unsupported kills become "your call", not a repair run.** A repair run costs quota and tends to produce a better-
  worded kill, not a better-founded one. Only contract errors (kill with no reasons, reasons without a kill) trigger
  the repair run.
- **"Your call" stays in DISCOVERED, not PARKED** (the earlier proposal said Parked): PARKED means "paused by you" and
  closes waitlists; DISCOVERED with a verification and no active Verify job is unambiguous and keeps it on the board.
- **The evidence rule stays non-negotiable** (guardrail 7): its kills can't be revived and Mark as verified re-checks
  it. Revive is for judgments only.
- **Calibration excludes evidence-rule kills**: they are facts about the sources, not the verifier's judgment.
- **SPEC.md left as written** ("an adversarial prompt: try to kill this"): Verify is still adversarial, it just has to
  prove each kill. The convention is in AGENTS.md so nobody "restores" the old prompt.
- **Correction:** the M2 known issue said Verify's cross-check compared harnesses only. It doesn't:
  `crossCheck = different harness OR different model` (`packages/stages/src/stages/verify.ts`), when both runs record
  a model. Harness selection still prefers a different harness; it never switches models on its own.

### Verified in the browser (worktree demo on port 3100)
Pipeline "Your call" item and card pill; opportunity 3 (borderline): Verdict, Mark as verified dialog → toast →
VERIFIED with "Design product concepts" next; opportunity 5 (Palm OS): kill with quote, Revive dialog → DISCOVERED
with the your-call card → Run Verify again → killed again on the other fake harness ("Cross-checked"); Coverage
calibration table (caught and fixed: a revival was credited to a later kill); Settings card; light and dark.
209 tests pass, both demos pass, `pnpm build` passes.

### Known issues / limitations
- **Page quotes are checked for consistency, not re-fetched**: the URL must be one the verifier reported, but the
  quote isn't matched against the page text, and competitor URLs aren't fetched by the worker. A verifier could still
  invent a quote from a real page. Next step: match quotes against the worker's own fetch of each URL.
- The calibration notification is computed when a Verify job applies, from finished jobs only, so it lags one job.
- The prompt was not re-run on a real model (no quota spent). The first real Verify run will show whether models
  follow the quote format; contract errors get one repair run, unsupported reasons become "your call".
- Candidates Scout filtered out (constraint check) can't be revived; they never had a Verify run.

### Next steps
1. You: review (`git log main..verify-guardrails`), try it in `pnpm dev:demo`, merge if happy
   (`git merge --ff-only verify-guardrails && pnpm install` in the main checkout).
2. Optional, with your approval: one tiny real Verify run (Haiku) to see a real model follow the quote format.
3. Then M3 as planned (see the M2 section's next steps).

## Dashboard redesign (2026-10-01, requested after M2)
Branch: `ui-redesign`, merged into `main` by you. Status: **done**. Not a milestone: the user asked for "the best UI/UX" because the dashboard looked generic and wasn't
intuitive. No pipeline behavior changed except the stats fix below. M3 has not started.

Verify: `pnpm install && pnpm typecheck && pnpm test && pnpm build`, then `pnpm demo:data && pnpm dev:demo` and click
through (light and dark, desktop and phone width).

### What changed
- [x] Design system (`globals.css`): warm neutral planes, ink primary buttons, color only for meaning, light + dark
      (system default; the sidebar button overrides it without a flash), Geist Sans/Mono bundled from the `geist`
      package (no font requests at run time), consistent spacing, radii, focus rings and motion (reduced-motion aware).
- [x] Shell: sidebar with live counts, harness health, notifications, theme, pause-everything; ⌘K / "/" command
      palette; mobile drawer; toasts; 404 and error pages; page titles in the browser tab; favicon.
- [x] Pipeline: "Needs you" and "Running now" above a board whose empty columns explain themselves; live test numbers
      on cards (the leading test when several are live); archive for killed/parked; table view.
- [x] Opportunity page: stepper, next-step card, ⋯ menu with reason dialogs, adaptive Overview, evidence cards, runs,
      history timeline; Concepts with the plan as a contract and a structured plan editor; Landing pages with a framed
      desktop/phone preview beside a sticky publish-decision panel; Test tab with KPIs, the rate against the kill and
      promising lines, funnel, per-day charts, sources, headline test, survey answers, waitlist, posting log.
- [x] Jobs and job page (attempt cards, terminal-style log with filters/search/copy), Harnesses (cards with usage
      meters, quota windows, a labelled "Model and reasoning" panel), Settings (forms instead of JSON), Budget,
      **Coverage** (new: the nav link used to 404), Prompts (editor with versions).
- [x] core: "read 75%" and fake-door clicks count visitors once (a visitor reaching 100% counted twice);
      `testFunnel()` and `dailyTestCounts()`; tests in `packages/core/test/stats.test.ts`.
- [x] `pnpm demo:data`: a realistic demo database for `pnpm dev:demo`.

### Decisions (and why)
- **One sans everywhere** (Geist), including big numbers: the dataviz guidance treats display or serif faces on
  figures as decoration. Proportional figures for big values, tabular figures in tables.
- **Palette validated, not eyeballed** (the dataviz skill's validator): the 2-series chart palette passes CVD and
  contrast checks in both modes; the 5-step blue ramp (funnel, pipeline stages) passes the ordinal checks on both
  surfaces; every text token is >= 4.5:1 on every surface it sits on. Warning-yellow is below 3:1 on light surfaces,
  so it never appears without an icon or a label.
- **Ink, not blue, for primary buttons**: color stays free to mean something (status, data).
- **Settings forms over the same server action**: each card builds the JSON value client-side and calls the existing
  zod-validated `saveSetting`, so validation still lives in one place. JSON remains for harness definitions and stage
  routing.
- **Next-step card** derives the one thing to do from state, jobs and approvals, so the page answers "what now?".
- **Theme script** via `next/script` `beforeInteractive` (an inline `<script>` in the layout triggers a React warning).

### Verified in the browser (worktree demo on port 3100)
Pipeline, opportunity (testing, verified, killed), every tab, Jobs, a live scout run (streaming log, Disable),
Approve and publish (job → published), the Kill dialog, pause everything / resume, notifications, ⌘K navigation,
settings save and revert (stored value checked in SQLite), Budget, Coverage, Prompts; light and dark; 375 px layout
and the mobile drawer. Console clean in a fresh tab. `pnpm build` passes; 192 tests pass.

### Known issues / limitations
- Screenshots only, no automated visual or accessibility tests for the dashboard yet.
- The board fits its five columns side by side from about 1,414 px of window width; narrower windows scroll it sideways (phones stack it).
- Menus close on Escape and outside clicks but have no arrow-key navigation yet.

### Next steps
1. Done: you merged it.
2. Then M3 as planned (see the M2 section's next steps).

## M2 — Concept, landing page, distribution kit, publish gate, Cloudflare deploy, event tracking, waitlist
Branch: `m2`, merged into `main` by you. Status: **done**, except the real pages.dev acceptance, which needs your
Cloudflare account and your publish click (README → "M2 acceptance runbook").

Verify the state yourself: `pnpm install && pnpm typecheck && pnpm test && pnpm demo:m2 && pnpm build`.

### Checklist
- [x] Model and reasoning level per harness, with per-stage overrides. Claude Code: aliases or full ids +
      `--effort low…max` (claude 2.1.282). Codex: the live `codex debug models` catalog with each model's levels,
      passed as `-c model_reasoning_effort` (codex 0.159.2). Every run records its model and level.
- [x] Schema + migrations `0001_run_effort`, `0002_m2_tests`: concepts, asset bundles, approvals, tests, test events,
      signups, survey answers, posts, edge cursors.
- [x] Concept stage: 1–3 concepts with a pre-registered test plan (section 3 defaults unless stricter). The plan
      locks when the test starts; later edits need a reason and show as "amended".
- [x] Assets stage: landing copy + distribution kit (target threads, reply drafts that answer first and disclose,
      SEO draft, UTM links per thread). Honesty/trademark lint errors trigger the repair run. Each version is a
      bundle with a hash and a pending publish approval.
- [x] Landing renderer, honest by construction: "in development" status line, fake-door disclosure, unticked
      consent naming the operator (CASL), 3-question survey after signup, privacy page, your-data page
      (unsubscribe/delete), strict CSP, no cookies or browser storage, A/B headline, UTM capture, escaped copy.
- [x] Publish gate: approval bound to the bundle hash → non-agent `publish` task → deploy → test registered at the
      edge → plan locked → ASSETS_READY→TESTING with actor "me (approval #N)". Refuses an unapproved or changed
      bundle, lint errors, missing operator identity, third-party names in the subdomain, more than 3 tests, or no
      edge.
- [x] Deployers: Cloudflare Pages through the pinned wrangler 4.144.0 (allow-listed env, telemetry off), and local
      (the dashboard serves `/sites/<testId>/`).
- [x] Edge Worker + D1 (`infra/edge`): cookieless events (pageview, scroll, CTA, fake door) counted with a daily
      rotating visitor hash, bot filter, signup only with `consent: true`, honeypot, 5 signups/day/visitor, survey,
      unsubscribe, delete-my-data with tombstones, authenticated `/sync` and `/admin/tests`.
- [x] Worker: pulls edge data every 60 s while a test is live and every 15 min while waitlist emails are stored
      here; closes the waitlist of killed or parked opportunities. Stale-job recovery is safe with two workers
      running (30 s heartbeat cutoff, re-checked every 30 s).
- [x] Dashboard: Concept / Assets / Test tabs, publish gate box with the live preview, kit with UTM links, copy
      buttons, "mark as posted" and pasted replies, plan editor, model pickers, approvals panel on the board, new
      settings (operator identity, publish target, third-party names, stage chaining, sync interval).
- [x] Chaining: you start Concept; Assets follow automatically (Settings → `autoChain`).
- [x] `pnpm demo:m2`, `pnpm edge:setup`, `pnpm edge:dev`, README runbook, `.env.example`.
- [ ] **Your** acceptance on pages.dev: operator identity → Cloudflare token → `pnpm edge:setup` → Run Concept →
      Approve & publish → sign up on the page → Test tab.

### Where each M2 criterion is proven
| Criterion | Proof |
| --- | --- |
| Concepts for the seeded opportunity | `m2.test.ts` end to end; `demo:m2` check 1; the real Haiku run below |
| Honest landing page + distribution kit | `m2.test.ts` "landing page template…" and "rejects dishonest copy and repairs it"; `lint.test.ts` (including the real Haiku output); `demo:m2` checks 2 and 5 |
| Nothing goes live without the publish gate | `m2.test.ts` "publish refusals"; `demo:m2` check 3; clicked through in the dashboard |
| Cloudflare deploy | **Not run against Cloudflare** (needs your account). The wrangler commands match wrangler 4.144.0's `--help`; `pnpm edge:setup --dry-run` walks every step. The local target runs end to end |
| Event tracking + waitlist | `edge.test.ts` (15 tests); the same flows under real `wrangler dev` (workerd + local D1) on 2026-10-01 |
| A test signup appears in the dashboard | `m2.test.ts`; `demo:m2` check 6; in the browser: page → consented signup → Sync now → Test tab shows the email, consent time, source and survey answers |

### Real runs for M2 (2026-09-30, user-approved: one cheap Concept run + one Assets run)
Claude Code 2.1.282, model `haiku` (claude-haiku-4-5-20251001), Pro subscription, through the full engine on a
scratch DB with the seeded opportunity.
- **Concept**: valid on the first try. 85 s, 3 turns, 40.0k input / 7.2k output tokens, $0.079 notional. It opened
  the Garmin thread (WebFetch under the `fetch_only` policy) and returned RouteVault ($24.99 one-time) and
  TrailBackup ($9.99).
- **Assets** (RouteVault): valid on the first try, no repair. 108 s, 2 turns, 32.3k / 11.5k tokens, $0.092
  notional. All three reply drafts answered first and disclosed.
- Reading the output found what lint missed. It is now caught (commit 07b671b; both outputs are test fixtures):
  - the FAQ promised "a public release available within the next 1-2 months" (my prompt had asked for "when you
    expect to know more")
  - the SEO article recommended "Wait for RouteVault" as a neutral guide, without a disclosure
  - the test plans proposed "Direct outreach to 20-30 users…" (CASL), a "free trial conversion" and a "free
    conversion demo", and an invented domain for the product
- Not re-run after those prompt changes (budget). Claude's 5-hour window was at 93% afterwards.
- Codex did not run for M2 (the agreed real-run budget covered Claude only). Its model list parser is tested on a
  real `codex debug models` capture.

### Decisions (and why)
- **Honest by construction**: agents write plain-text copy only; the template owns structure, disclosures, consent
  and privacy, and escapes every field. Lint is the second line.
- **Approval bound to a hash of the exact bundle**: content can't change between your click and the deploy; a new
  version withdraws the pending approvals of older ones.
- **Publishing is a non-agent task** run by the worker after your click, so no agent ever holds Cloudflare
  credentials.
- **One Worker + one D1 for all tests** (free tier, one secret). Tests are registered through `/admin/tests`; unknown
  or ended tests are ignored.
- **Pull-based sync** with a bearer secret: nothing on your machine is reachable from the internet; emails live
  only in D1 and the local DB.
- **Visitor counting without cookies**: a hash of connection + browser + test + a secret that changes daily. IP and
  user agent are never stored, so a visitor can't be followed across days. Country (from Cloudflare) is stored and
  disclosed on the privacy page.
- **CASL**: the consent text names the operator, a mailing address and an email; publishing is blocked until they
  are set; each signup stores its consent time and a hash of the consent text it saw.
- **Kill/Park closes the waitlist** at the edge and locally (data kept; unsubscribe/delete keep working).
  TESTING→EVALUATED is left to M3, because the spec's "Extend N days" can keep a test running.
- **Third-party names**: the settings list plus each opportunity's competitor names (a multi-word name adds its first
  word only if it has 5+ letters, so "Garmin Explore" doesn't block "Explore"), checked in product names and
  subdomains.
- **Codex `fetch_only`** maps to live web search, because Codex can't allow opening pages without also allowing
  search. Reported as a policy gap on each run.
- **Demo mode** serves the edge in-process on port 8788, uses a demo operator identity and publishes locally.
- **Pages deploys use `--commit-dirty=true`**: the rendered site directory is not a git repository.

### Known issues / limitations
- **The real Cloudflare path is unexercised** (by design: only you deploy). The first `pnpm edge:setup` and first
  Approve & publish are its real test; the job log shows wrangler's output if anything differs.
- **The prompt changes from the real run were not re-run** on a real model. If the next real Assets run trips the new
  rules, the lint errors drive one repair run and are shown on the job page.
- **The privacy page promises** that waitlist emails and survey answers are deleted within 30 days of a decision
  not to build. Killing now closes the waitlist, but the 30-day purge is not automated yet. It is the first M3
  item; until then, a kill means deleting that list by hand within 30 days.
- No real pre-orders (guardrail 4 requires approval, refunds and a stated delivery date), so the plan's "5
  pre-orders" threshold can't trigger yet. Fake-door clicks are the price-intent signal for now.
- Not in M2 (M3: test metrics and evaluation): daily snapshots, ending a test automatically at its duration or
  sample size, funnel and daily charts, Wilson intervals, the decision memo, the full approval inbox, and email.
- A killed test's page stays online with a closed waitlist; taking it down is manual (Cloudflare → Pages → delete
  the project).
- The A/B headline is picked per page view (nothing is stored), so a returning visitor may see either variant.
- ~~Verify's cross-check compares harnesses only~~ — wrong: a different model on the same harness counts as a
  cross-check when both runs record a model (corrected 2026-10-02, see Verify guardrails).

### Next steps
1. You: review M2 (`git log m1..m2`, `pnpm demo:m2`, `pnpm dev:demo`), then run the M2 acceptance runbook.
2. After approval, M3: the 30-day waitlist purge after a kill decision, daily snapshots, test end at duration or
   sample size, metrics with Wilson intervals, Evaluate stage + decision memo, approval inbox, notifications (email
   via Resend behind gate (e)).

## M1 — skeleton, runner, Scout, Verify, board (done, reviewed 2026-09-30)

Verify: `pnpm demo:m1`. The "M1 acceptance runbook" in README.md covers the real-harness check.

#### Checklist
- [x] Tooling: pnpm 12.8.1 + codex 0.159.2 via Homebrew; git repo; workspace skeleton; AGENTS/CLAUDE/GEMINI docs
- [x] Runner: types, allow-listed env, redaction, subprocess helper (process-group kill), error classification +
      retryAt parsing, fake adapter + recordings
- [x] Claude Code adapter, verified against claude 2.1.282 (real runs, captured fixtures)
- [x] Codex adapter, verified against codex-cli 0.159.2 (real runs, captured fixtures)
- [x] Core: Drizzle schema + migration, settings (section 7 defaults), state machine, queue, caps/budget, evidence
      rule, dedupe, redaction, notifications, section 10 seed
- [x] Stages: prompts (scout = Appendix A verbatim), scout, verify (+ worker's own HTTP source check), test
      connection, engine (repair, failover, cooldown, aborts), harness selection, scheduler
- [x] Worker: loop, recovery of stale jobs + orphaned agent processes, periodic detection, demo mode
- [x] Dashboard: board, live job log (SSE), opportunity page, harnesses (status, caps, provider quota windows,
      reorder, enable/disable, test connection, capability + policy matrices), settings, budget, coverage, prompt
      editor, kill switch, notifications; localhost-only
- [x] `pnpm demo:m1`, README runbook, `.env.example`, `record:run` + `fixtures:capture` tools

#### Where each M1 acceptance criterion is proven
| Criterion | Proof |
| --- | --- |
| Click "Run scout" and watch live logs | Dashboard job page (SSE). Clicked through in a browser on fake harnesses during the build |
| Disable the first harness mid-run → job completes on the second | `engine.test.ts` "disabling the running harness…"; `demo:m1` scenario B; clicked through in the dashboard |
| Failover tested with the fake adapter emitting a quota error | `engine.test.ts` "a quota error mid-run…"; `demo:m1` scenario A |
| ≥3 opportunities, each verified with dated sources or explicitly killed | `engine.test.ts` "Scout → Verify end to end"; `demo:m1` |
| Costs, tokens or time recorded per harness | `engine.test.ts`; `demo:m1`; Budget + Harnesses pages |

#### Real CLI verification done on 2026-09-30 (user-approved tiny runs)
- **Claude Code 2.1.282** (Pro subscription): 4 raw Haiku runs (~$0.09 notional) + 1 test-connection job through
  the full engine ($0.005). Findings baked into the adapter:
  - `--restricted` confines file tools to the workdir; `--permission-mode dontAsk` denies anything not allowed.
  - Only an `Edit(./output.json)` rule authorizes the write; `Write(./output.json)` alone is ignored.
  - Hidden `--max-turns` still works → `subtype: error_max_turns`; budget stop → `error_max_budget_usd`.
  - `rate_limit_event` carries status (`allowed`/`allowed_warning`/`rejected`), resetsAt and 5h/7d utilization.
  - Auth failure = synthetic assistant message `error: authentication_failed` + result `is_error: true`.
- **Codex 0.159.2** (ChatGPT login): 2 raw runs + 1 free not-logged-in capture + 1 test-connection job through
  the engine. Findings:
  - `--disable shell_tool --disable unified_exec` removes the shell; writes still work via apply_patch.
  - `workspace-write` allows /tmp and $TMPDIR by default → `sandbox_workspace_write.exclude_slash_tmp=true` and
    `exclude_tmpdir_env_var=true` are required (a write under /tmp outside the workdir succeeded without them).
  - `--ignore-user-config` keeps the user's plugins, MCP servers and model settings out of pipeline runs.
  - `Reconnecting... n/5` error lines are transient; `turn.failed` is terminal.
- Quota/rate-limit texts cannot be triggered on demand: `packages/runner/test/fixtures/errors.json` uses verbatim
  texts from public GitHub issues (URLs + dates cited). Capture real ones with `pnpm fixtures:capture`.

#### Decisions (and why)
- **TypeScript pinned to 6.0.3**: 7.0 is the Go port; Next.js and drizzle-kit rely on the JS compiler API.
- **next 16.3.7 / vitest 5.0.2**: pnpm 12's `minimumReleaseAge` blocked same-day releases; we pin versions that
  pass it instead of adding exclusions.
- **Agent workdirs outside the repo** (`~/.opportunity-engine/runs`, `OE_RUNS_DIR`, enforced in code) so pipeline
  agents never load this repo's AGENTS.md/CLAUDE.md. Each run also gets its own `TMPDIR` inside its workdir.
- **Subscription vs API billing (SPEC 4.6)**: detected per harness (`claude auth status` → claude.ai, `codex login
  status` → ChatGPT = subscription), overridable. Subscription USD is recorded as *notional*; spend caps
  ($2 run / $10 day / $60 month) apply to real API-billed USD (setting `applyUsdCapsToSubscription` to change).
  Subscription harnesses are capped by runs and minutes per day.
- **Gates** are state-machine edges that require a human actor (publish, build, deploy).
- **Interface additions to SPEC 4.1** (all optional/additive): `RunRequest.signal` + `onProcess`,
  `AgentRunner.checkPolicy()`, a `meta` RunEvent (model, session, provider quota windows), `code` on errors
  (`max_turns`, `max_budget`, `aborted`, `spawn_failed`), and `PermissionPolicy.allowedCommands` (Deploy: only
  `pnpm deploy`) so adapters that can't restrict the shell honestly report it.
- **Scheduler in `@oe/stages`** (not `apps/worker`) so the worker, tests and `demo:m1` share one loop.
- **Evidence rule details**: sources the verifier found and fetched itself (`additional_evidence`) count; the
  worker's own HTTP check only disqualifies on 404/410/DNS failure (401/403/429/5xx are inconclusive — forums
  block bots); the verifier's date on the page decides the 90-day window; the same URL counts once.
- **Scout filter**: candidates on the kill list, duplicates (title/one-liner similarity ≥ 0.6) and candidates that
  fail the scout's own constraint check are stored as KILLED with the reason (visible, not silently dropped) and
  never reach Verify.
- **Verify cross-check**: prefers a harness ≠ Scout's; waits if that harness is only busy; falls back to the same
  one only when no other is usable and flags it (`crossCheck=false`, board badge, transition reason).
- **Failures**: quota/rate_limit/auth → cooldown until the parsed reset (else 60 min default / 5 min for plain rate
  limits) and requeue, not counted as a failure. Crash/timeout/max turns → counted (3 = failed) and the next attempt
  prefers another harness. Hitting the per-run USD cap fails the job (retrying elsewhere would spend more).
- **One scout at a time**; "Run scout" while one is active opens it.
- **Unranked harnesses** (configured but not in the priority list) are never used, except by connection tests.
- **Settings** are edited as zod-validated JSON per key in M1 (small, honest UI); forms can come later.
- **Demo mode** (`OE_DEMO=1`): two fake harnesses billed as "api" (so caps are exercised), stubbed source checks
  (no network), separate `data/demo.sqlite`.
- **Next.js**: `agentRules: false` (it otherwise generates a nested AGENTS.md/CLAUDE.md), telemetry off, `proxy.ts`
  rejects non-loopback Host headers (DNS rebinding), server binds 127.0.0.1.
- `.claude/launch.json` (used to preview the dashboard during the build) is local-only via `.git/info/exclude`.

#### Known issues / limitations
- **No real Scout has run yet** (the agreed budget was tiny runs only). Your first real Scout is the true test of
  the prompt + schema with a real model. If its output fails validation, the job page shows the zod errors and the
  repair run; `pnpm record:run` can turn a good real run into a CI fixture.
- Codex does not report which model ran (no model in `codex exec --json`) nor USD; runs show model "default" and
  USD "unknown" (tokens + time are recorded). Set `harnesses.codex.definition.model` to record a model.
- At the end of the build session the Claude Pro 5-hour window was at 96% (resets 19:40 local): wait before a real
  Claude Scout.
- Build/Deploy cannot run on any adapter yet (shell sandbox mapping arrives with M5) — they refuse by design.
- Drag-to-reorder was verified with synthetic DragEvents (automation can't do native drags); ↑/↓ buttons also work.
- Notifications are the dashboard bell + macOS desktop notifications; email (Resend) is M3.
- The scout schedule (off by default) works but has only a light test.
- Global git config has no `user.name`; commits use the author name "Opportunity Engine" with your email.

#### Next steps
1. You: review M1 (`git log main..m1`, `pnpm demo:m1`, `pnpm dev:demo`), then run the real acceptance runbook.
2. After approval: plan M2 — Concept stage, landing page + distribution kit, publish gate (approvals table + inbox),
   Cloudflare Pages deploy, Worker + D1 events/waitlist with CASL consent, privacy page, unsubscribe/delete
   endpoints; done when the seeded BaseCamp opportunity is live on pages.dev and a test signup shows up.
