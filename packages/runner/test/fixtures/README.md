# Runner test fixtures — provenance

All files are real harness output. Sanitized only: absolute paths replaced with `/work/...`, and the
Claude `system/init` event trimmed to relevant keys (skill/plugin lists removed). No account identifiers.

## Captured locally on 2026-09-30
| File | Command |
| --- | --- |
| `claude-code/auth-not-logged-in.stdout.jsonl` | claude 2.1.282 `-p --bare` with no API key (auth failure, no cost) |
| `claude-code/success-write.stdout.jsonl` | claude 2.1.282, haiku, `--restricted --safe-mode --tools … --permission-mode dontAsk`, writes `output.json` |
| `claude-code/policy-denials.stdout.jsonl` | same flags; the prompt tries shell, a write outside the workdir, and a non-allowed file — all denied |
| `claude-code/web-tools.stdout.jsonl` | WebSearch + WebFetch; shows that a `Write(./output.json)` rule alone does NOT permit the write (use `Edit(...)`) |
| `claude-code/max-turns.stdout.jsonl` | `--max-turns 1` → `error_max_turns` |
| `codex/auth-401.stdout.jsonl` (+ `.stderr.txt`) | codex-cli 0.159.2 with an empty `CODEX_HOME` (not logged in, no cost) |
| `codex/shell-disabled-write.stdout.jsonl` | `--disable shell_tool --disable unified_exec`; before the `/tmp` exclusions a write under /tmp outside the workdir still succeeded |
| `codex/web-search.stdout.jsonl` (+ `.stderr.txt`) | `web_search="live"` + tmp exclusions: the outside write is rejected, web search works |

## Reported publicly (quota errors cannot be triggered on demand)
`errors.json` lists verbatim error texts copied from public GitHub issues, each with its source URL and date.
`claude-code/quota-rejected.issue-57096.stdout.jsonl` rebuilds the three stream-json lines pasted in
https://github.com/anthropics/claude-code/issues/57096 (2026-05-07); the reporter elided some fields with `...`,
which are simply absent here.

When a real quota/rate-limit error happens in a pipeline run, its raw output is stored (redacted) on the run.
Promote it to a fixture with `pnpm fixtures:capture <runId> <adapter> <name>`.

## Model catalogs
| File | Command |
| --- | --- |
| `codex/debug-models.json` | `codex debug models` from codex-cli 0.159.2, trimmed to slug/name/description/reasoning levels/visibility |
