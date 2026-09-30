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
| `pnpm demo:m1` | Scripted, non-interactive M1 acceptance demo on fakes; prints PASS/FAIL per criterion |
| `pnpm db:migrate` / `pnpm db:seed` | Apply migrations / insert SPEC section 10 seed (idempotent) |
| `pnpm db:generate` | Regenerate SQL migrations after editing `packages/core/src/db/schema.ts` |
| `pnpm build` | Production build of the dashboard (type-checks it too) |
| `pnpm fixtures:capture <runId> [kind]` | Save a real run's (redacted) error output as a classifier test fixture |
| `pnpm record:run <name> <jobId…>` | Export real job(s) as a fake-adapter recording (`fixtures/recordings/<name>.json`) |

## Architecture
```
packages/runner   Harness abstraction (SPEC 4). AgentRunner interface + adapters (claude-code, codex, fake),
                  allow-listed subprocess env, error classification, redaction. No DB dependency.
packages/core     SQLite via Drizzle (schema, migrations), zod schemas for every stage's I/O,
                  pipeline state machine, table-backed job queue, settings, budget/caps, evidence rule,
                  dedupe, notifications, seed.
packages/stages   One module per stage (scout, verify, test-connection) + the engine that selects a
                  harness, runs it, streams events to the DB, validates output (zod), repairs once,
                  fails over, and applies the state transition atomically. Never imports a specific adapter.
apps/worker       Polls jobs and runs them through the engine. Recovers stale jobs on start.
apps/dashboard    Next.js 16 (app router), localhost only. Reads/writes the same SQLite DB via @oe/core.
prompts/*.md      Harness-neutral stage prompts (versioned by content hash).
fixtures/         Fake-adapter recordings.
scripts/          demo, db, fixture tooling.
```
Dependency direction: `runner` ← `core` ← `stages` ← `worker`/`dashboard`. Stages get runners from a registry
passed in at runtime; only `packages/runner/src/registry.ts` and the apps know concrete adapters.

Runtime data:
- DB: `OE_DB_PATH` (default `data/oe.sqlite`, gitignored).
- Agent workdirs: `OE_RUNS_DIR` (default `~/.opportunity-engine/runs`). They are deliberately **outside this repo**,
  so agents never auto-load this file or `CLAUDE.md` during pipeline runs.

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
- Stages must be idempotent: outputs are applied in one DB transaction keyed by job id.
- Verify CLI flags against the installed CLI's `--help` before changing an adapter; record what you checked in
  PROGRESS.md.
- Dates: store ISO strings (UTC timestamps; `YYYY-MM-DD` for publication dates). "Per day" caps use local time.
- Dashboard = Next.js 16, newer than most agents' training data (params are Promises, `proxy.ts` replaced
  `middleware.ts`, synchronous SQLite reads need `await connection()` — use `db()` from `apps/dashboard/lib/db.ts`).
  Read the matching guide in `apps/dashboard/node_modules/next/dist/docs/` before changing dashboard code.
  `agentRules: false` in next.config stops Next from generating a nested AGENTS.md/CLAUDE.md; keep it that way.
- Telemetry stays off (`NEXT_TELEMETRY_DISABLED=1` in the dashboard scripts).

## Workflow for any agent working on this repo
1. Read SPEC.md, PROGRESS.md, `git log`.
2. Run `pnpm install && pnpm test` to verify the state you inherited. Do not trust summaries.
3. Work in small steps. After each working step: run the relevant tests, commit with a descriptive message.
4. Update PROGRESS.md at the end of every task and before stopping for any reason (usage limits included):
   checklist status, decisions + why, known issues, exact next steps.
5. Acceptance criteria of each milestone must exist as tests or as `pnpm demo:mN`.
