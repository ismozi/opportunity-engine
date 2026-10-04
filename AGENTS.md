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
| `pnpm dev` | Worker + dashboard (http://127.0.0.1:3000) against `data/oe.sqlite` with real harnesses |
| `pnpm dev:demo` | Same, but against `data/demo.sqlite` with two fake harnesses (no tokens) |
| `pnpm worker` / `pnpm dashboard` | Run one process only |
| `pnpm demo:m1`, `pnpm demo:m2` | Scripted, non-interactive acceptance demos on fakes; print PASS/FAIL per criterion |
| `pnpm demo:data` | Replace `data/demo.sqlite` with a realistic pipeline for `pnpm dev:demo` (stop it first) |
| `pnpm landing:gallery [--all-directions] [--serve]` | Render the sample landing pages (`fixtures/landing/`) into `data/landing-gallery/`; `--serve` on :3300 |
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
packages/stages   One module per stage (scout, verify, pitch, concept, assets, design, test-connection) + the engine that
                  selects a harness, runs it, streams events to the DB, validates output (zod + the stage's
                  `validate`, e.g. honesty lint), repairs once, fails over, and applies the state transition
                  atomically. Never imports a specific adapter. Also: the landing-page renderer
                  (`src/landing/`: art directions, palettes, fonts, the hero sketch), the non-agent `publish` task, deployers and
                  the edge client (`src/publish.ts`).
apps/worker       Polls jobs and runs them through the engine. Recovers stale jobs; pulls edge data (sync).
apps/dashboard    Next.js 16 (app router), localhost only. Reads/writes the same SQLite DB via @oe/core.
infra/edge        Cloudflare Worker + D1: cookieless events, waitlist, survey, unsubscribe/delete, authenticated
                  sync. `src/app.ts` runs on workerd; `src/local.ts` serves the same code on SQLite for tests/demo.
prompts/*.md      Harness-neutral stage prompts (versioned by content hash).
fixtures/         Fake-adapter recordings.
scripts/          demo, db, fixture and edge-setup tooling.
```
Dependency direction: `runner` ← `core` ← `stages` ← `worker`/`dashboard`. Stages get runners from a registry
passed in at runtime; only `packages/runner/src/registry.ts` and the apps know concrete adapters.

Runtime data:
- DB: `OE_DB_PATH` (default `data/oe.sqlite`, gitignored).
- Agent workdirs: `OE_RUNS_DIR` (default `~/.opportunity-engine/runs`). They are deliberately **outside this repo**,
  so agents never auto-load this file or `CLAUDE.md` during pipeline runs.
- Rendered sites: `OE_SITES_DIR` (default `data/sites/<testId>`). Edge: `OE_EDGE_URL` + `OE_EDGE_SECRET` in `.env`;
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
- Every state change goes through `transition()` in `packages/core/src/state-machine.ts` (it logs actor + reason).
- Verify researches; rules decide (`packages/core/src/verify-rules.ts`). A hard kill quotes a cited page or the
  opportunity (`assessKillReasons()` drops reasons it can't check). Weak-but-not-fatal ideas are decided by the score
  bar (`assessScoreBar()`, `settings.verifyBar`): the overall of the corrected scores, where a change without a reason
  in `score_changes` is ignored. The verdict is pass | kill: don't bring back a free-form middle verdict (it became
  the default answer in real runs). "Your call" (DISCOVERED) is only for a kill it couldn't prove when the scores
  clear the bar. Keep the prompt's "case for first", "competition alone is not a kill" and "willingness to pay is a
  question for the test". Only a human can revive, and only judgment kills: rule kills (`system:*` actors, evidence
  rule included) stay final.
- Scout spreads out by product shape and community, not just mechanism family (`packages/core/src/schemas/shapes.ts`,
  `scoutBreadthErrors()`): one candidate per community and at most two per shape in a run. Size is scored
  (`revenue_ceiling`, which replaced `obviousness_penalty`; `overallScore()` keeps old rows' overall). Keep the prompt's
  "don't skip the obvious; check it": "avoid the obvious" pushed real runs into ever-smaller niches. The first-revenue
  window lives in `FIRST_REVENUE_DAYS` and every prompt that states the constraints (a test checks they agree).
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
  `apps/dashboard/test`). Keep loopback the default, keep the token check, and never accept a non-private Host.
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
- Client components ("use client") must not import runtime code from `@oe/core` (type-only imports are fine), and
  only receive serializable props: pass rendered icons (`icon={<RefreshCw />}`), never icon components. Server
  actions can be passed.
- Check UI changes in a browser in light and dark, at desktop width and at 375 px, before committing.

### Pitches: the first look
- The user meets every idea as its landing page first. After Verify judges an idea, a Pitch job writes the page it
  would have plus a digest (`prompts/pitch.md`, `packages/stages/src/stages/pitch.ts`, table `pitches`), for what
  `settings.autoChain.pitch` selects ("judged" by default: passed, your call and judgment kills). Never for rule kills
  (evidence rule, kill list, duplicates, Scout's filter): `cannotPitch()` / `firstLookStatus()` in
  `packages/stages/src/first-look.ts` decide, and a pitch is written once per Verify (re-runs only on request).
- A pitch is a preview: never published, no approval, no deployer path. It uses the test page's `LandingCopySchema`,
  `lintLanding()` and renderer (`renderPitch()`), and its policy has no web access. Don't add a way to publish a
  pitch: a test page is always a concept's bundle behind the publish gate.
- `prompts/pitch.md` and `prompts/assets.md` share the "Landing page copy" and "Art direction" sections: change
  them together.
- The digest (`PitchDigestSchema`) is for the user, never on the page. Its signals must cite one of the idea's
  source URLs; `checkDigest()` drops any other with a warning (no repair run). The brief beside a pitch
  (`apps/dashboard/lib/first-look.ts`) is derived from stored data: viewing never runs an agent.
- Decisions go through `goDeeper()` / `passOnIdea()` (human actor, logged on the pitch and as transitions). Going
  deeper on a judgment kill is a revive and needs a reason; the evidence rule is re-checked whenever it leaves
  DISCOVERED. Concept 1 of the next Concept run gets `pitchId` and its Assets prompt starts from the pitch page
  (`{pitch_page}`); Concept's prompt gets `{pitch_section}`.

### Landing pages, publishing and the edge (M2)
- Agent-written copy is untrusted input. Agents write plain-text fields only (`LandingCopySchema`); the page
  structure, disclosures, consent text and privacy page come from `packages/stages/src/landing/render.ts`, which
  escapes every field. Never let an agent produce HTML, scripts or styles for a page.
- Honesty and trademark rules live in `packages/core/src/lint.ts` (errors trigger the repair run). When a real run
  shows a new failure mode, add a rule there with the real output as a fixture (`packages/core/test/fixtures`).
- Pages are art-directed, but agents only choose (`landing.design`, `packages/core/src/schemas/design.ts`): a
  direction from `DIRECTIONS`, a scheme the direction offers, hex colors, a texture, icons from `LANDING_ICONS`, a
  few short texts, and a hero "concept sketch" from typed blocks. The template owns everything else, including the
  "Concept sketch · example data" label. Unknown icons and unoffered schemes fall back with a lint warning instead
  of a repair run. The design's page text is linted like copy; `design.brief` is the agent's reasoning for you and
  is not on the page or linted. The Design stage (`prompts/design.md`) re-art-directs an existing page as a new
  version; bundles from before art direction render with a plain Swiss fallback.
- A direction is three things kept in sync: its entry in `DIRECTIONS` (what the prompt says it looks like and fits),
  its recipe in `DIRECTION_SPECS` (`packages/stages/src/landing/theme.ts`: fonts, paper/ink per scheme, default
  second accent, texture) and `static/directions/<name>.css` on top of `static/base.css`. Add a sample to
  `fixtures/landing/` for it; the tests render every direction and scheme.
- Colors come from `palette()`: agents pick a brand color by meaning and the code moves lightness until text
  reaches WCAG AA (ink AAA) on every surface. Direction CSS uses the tokens, never colors of its own (bezel and
  paperclip greys aside). Pages load nothing from third parties: fonts are bundled OFL files from `@fontsource`
  (latin subset, `font-src 'self'`), icons are inlined (Lucide, ISC; `scripts/make-landing-icons.ts`), textures are
  local SVG masks (`scripts/make-landing-textures.ts`). The CSP forbids inline styles, so nothing may need them.
- Check landing changes with `pnpm landing:gallery --all-directions --serve`: every direction, light and dark, at
  desktop width and at 375 px.
- Publishing is never an agent action: only the `publish` task, after a human approval bound to the bundle's hash,
  and the TESTING transition carries the approver as actor. Don't add another path to `deployer.deploy`.
- Visitor personal data (emails, survey answers) stays in D1 and the local DB. It never goes into a prompt, an agent
  workdir, a log line or a notification; agents may only see aggregates and anonymized free text.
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
