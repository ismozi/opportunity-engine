# Opportunity Engine

A local-first system that finds market opportunities, verifies them adversarially, and (in later milestones) tests
demand and builds products — with every stage run by a coding-agent CLI (Claude Code, Codex, OpenCode, …) through a
harness-agnostic runner, and everything visible in a localhost dashboard. The full spec is in [`SPEC.md`](SPEC.md);
the handoff log is [`PROGRESS.md`](PROGRESS.md).

**Status: Milestone 2** — M1 (runner with Claude Code / Codex / fake, Scout, Verify, board) plus Concept, landing
pages, distribution kit, the publish gate, Cloudflare deploy, cookieless event tracking and the waitlist. You meet
ideas through their films in **Reels**. Validate one to make its page and continue the pipeline; Pass skips its page.

## Edit or rerun a reel

In **Reels**, swipe to the version you want, open **⋯**, and choose **Edit this version**. Play or seek, pause at a problem, then write a comment.
For a visual problem, choose **Circle something**, drag around the area, and attach your comment. **Add note**
keeps that moment so you can continue reviewing; click a saved timestamp to return to it and see its circle.
Comments about sound, timing or a whole shot work without circles. **Apply** includes all saved notes and the
comment currently being written, then queues a **Video Editing** job.

Choose its harness and per-stage model under **Harnesses → Video Editing**. The editor gets the source
composition, exact playback timestamps, annotated frames and existing generated media/music. The original stays
available until the edited film passes its render checks. The job log shows progress, repair attempts and failures.
Demo mode uses a fake recording; `pnpm test packages/stages/test/video-edit.test.ts` exercises the edit pipeline
without model calls. **Rebuild this brief** makes another version from that selected film's saved brief;
**Find a new film** reruns Film brief and then Video. Both use the models on Harnesses and the existing caps, and
keep old versions. Restart `pnpm start` after upgrading to load the new dashboard and worker stage.

## Inspiration from X bookmarks

Open **Inspiration** in the desktop sidebar or **Settings → Inspiration library** on your phone. The library is
private and does not steer film generation yet. **Bookmarks** holds imported posts; **Add to library** selects
the references you want. Search creators, captions and your own notes; filter images or video. Removing a
reference keeps the imported bookmark and its notes, and never changes anything on X.

Free sync uses a small [desktop Chrome companion](apps/bookmark-extension/README.md), with your existing X login:

1. On Inspiration, open **Connection & setup → Download companion**, then unzip it.
2. In Chrome, open `chrome://extensions`, enable Developer mode, choose **Load unpacked**, and select the unzipped
   `oe-x-bookmarks` folder (or this repo's `apps/bookmark-extension`).
3. Open `https://x.com/i/bookmarks` in that Chrome profile. Sign in normally if needed.
4. In the same Chrome profile, open `http://127.0.0.1:3000/inspiration` (or your dashboard's port) and refresh.
5. Click **Connect X bookmarks** / **Refresh recent**. The companion refreshes X's page, reads and scrolls the
   rendered bookmarks, then returns to the app. **Import more** continues from that position. Each pass imports
   at most 100 posts; duplicates update their content without losing selections or notes.

There is no paid API, API key, browser-cookie extraction, agent run, or background polling. Imports run only on
your click from desktop Chrome at a loopback address. The phone app uses the same local collection for browsing
and curation. Disable/remove the extension in Chrome to disconnect; your collection stays. X's UI may change its
selectors, and media links may expire. Re-import to refresh them. Blob video streams show a thumbnail with
**Watch on X** for playback and sound; direct media URLs play in the library. Originals are not downloaded or
archived. Imports are additive snapshots, so an unbookmarked/deleted post is not automatically removed locally.

Run `pnpm demo:inspiration` for the no-cost acceptance checks: imports, deduplication, choices, notes, access
boundaries, rendered photo/video parsing and the extension download. No live X account or model is used.

## Requirements

- macOS or Linux, Node.js ≥ 22.12, pnpm 12 (`brew install pnpm`)
- At least one harness CLI, logged in:
  - Claude Code: `claude auth login` (checked with `claude auth status`)
  - Codex: `brew install --cask codex`, then `codex login` (checked with `codex login status`)
  - OpenCode Go: `brew install opencode` (OpenCode **2.x**), then `opencode auth login opencode-go` with the API key
    from your [OpenCode Go](https://opencode.ai/console) subscription (checked with `opencode auth list`). The
    OpenCode desktop app doesn't install the CLI. Instead of logging in you can put the key in `.env` as
    `OPENCODE_API_KEY`.

## Setup

```bash
pnpm install
```

```bash
pnpm browser:install
```

`browser:install` downloads the headless Chromium (about 100 MB, once per machine) that checks every landing page
before you see it; `pnpm test` needs it too. To use a Chromium you already have, set `OE_CHROMIUM_PATH` instead.

```bash
pnpm db:migrate
```

```bash
pnpm db:seed
```

`db:seed` inserts the SPEC section 10 opportunity (Garmin BaseCamp replacement) in VERIFIED. Both commands are
idempotent. Copy `.env.example` to `.env` only if you need to change paths or use API keys.

## Try it without spending tokens

```bash
pnpm demo:m1
```

Scripted acceptance demo on two fake harnesses (recorded runs, no network): a quota error fails over to the second
harness, disabling a harness mid-run moves the job, and it prints the board, per-harness usage and PASS/FAIL checks.

```bash
pnpm dev:demo
```

The same in the dashboard at <http://127.0.0.1:3000> (separate `data/demo.sqlite`). Click **Run scout**, then
**Disable fake** while it runs.

## Try M2 without spending tokens

```bash
pnpm demo:m2
```

Scripted M2 acceptance demo: seed → Concept → Assets → the publish gate refuses to publish without approval →
approve → live page → a visitor joins with consent → the signup is synced into the dashboard → delete-my-data
removes it. Fake harnesses, an in-process edge, no network.

In the dashboard: `pnpm dev:demo`, open the seeded opportunity, **Run Concept**, then the **Landing pages** tab:
read the preview, **Approve and publish**, open the page, join the waitlist, and watch it appear on the **Test** tab.

For a dashboard with something in every state (a scout run with failover, verified and killed ideas, reels
waiting for validation, a live test with a week of visitors, signups and survey answers, one landing page waiting
for approval):

```bash
pnpm demo:data
```

It replaces `data/demo.sqlite` (stop `pnpm dev:demo` first), then run `pnpm dev:demo` as usual.

## The dashboard

<http://127.0.0.1:3000>, localhost only. Light and dark follow your system; the sidebar's theme button overrides it.

**On your phone** (same Wi-Fi): put `OE_DASHBOARD_LAN=1` in `.env` and restart `pnpm start`. It prints a QR code;
scan it once to pair the phone (a cookie, valid 400 days), then use the `http://<your-mac-ip>:3000` address it
shows. Unpaired devices get a 401, and nothing outside your private network gets in. To unpair every device, delete
`data/dashboard-token`. macOS may ask once whether `node` may accept incoming connections: allow it. The traffic is
plain HTTP, so only turn this on for networks you trust (home, not a café).

- **Reels** (home, first phone tab): films for research survivors. Validate/Pass below the caption; editing and reruns
  in ⋯. The badge counts ideas waiting for a decision.
- **Ideas**: research and progress; validated ideas get a Pitch page, then Concept and Assets.
- **Pipeline**: what needs you (reels to decide, approvals, missing setup, blocked or failed jobs, broken
  harnesses), what's running, and the board from Discovered to Testing. Killed and parked ideas are in the archive below it. There's a table view too.
- **Opportunity page**: a stepper showing where it is, and a next-step card that always says what to do. Tabs:
  Overview, Evidence, Concepts (with the test plan as a contract), Landing pages (preview and publish decision side by
  side), Test (results against the plan), Runs, History. Kill and Park live in the ⋯ menu and ask for a reason;
  so does Revive, for a kill you disagree with. Older research awaiting a decision asks for **your call**; new research is reviewed in Reels.
- **Jobs**: every agent run with a live log. **Harnesses**: priority, health, usage, model and reasoning level.
  **Budget**, **Coverage** (which mechanism families and product shapes have been explored, and historical Verify judgments per harness and model),
  **Prompts**, **Settings** (plain forms).

Keyboard: <kbd>⌘K</kbd> or <kbd>/</kbd> opens the command palette (pages, opportunities, actions such as Run scout or
Pause all); <kbd>⌘↵</kbd> submits a reason dialog; <kbd>⌘S</kbd> saves a prompt. In Reels, J/K or ↑/↓ move between
ideas; ←/→ switch versions; Space pauses; M toggles sound; I opens ⋯; F hides the UI.

## Reels-first acceptance runbook

Run `pnpm demo:reels` for the no-cost scripted acceptance. It proves the order with fake agents and local check/render
stand-ins; the full suite also checks real rendering and sandboxed pages.

1. Restart `pnpm start` (applies migration 0010 and rebuilds both processes). `/` opens Reels; Pipeline is still a tab.
2. Run Scout. Scout checks the sources, competition and wedge in the same job. Research survivors get Film brief + Video. No Pitch or Concept runs before your decision.
3. **Validate** a reel: one Pitch page runs, then Concept and Assets. **Pass** another: give a reason; it gets no page.
4. Thumbs steer Scout; the heart selects your favourite film per brief. Neither validates or passes the idea.
5. Swipe to a film version, open ⋯, and edit it. Seek/pause, leave comments with optional circles, close/reopen to
   retain drafts, then Apply. The current film stays while Video Editing runs; Reels links to the job log.
6. ⋯ → **Rebuild this brief** keeps that version's saved direction. **Find a new film** runs both stages anew. They
   confirm quota/budget use, share one active film job per idea, and keep every version.
7. **See details** opens research/progress, with no video or landing-page embeds. The actual test page lives under
   the opportunity's test assets and still needs your approval to publish.

The product card is factual research, richer than a tagline: audience, proposed benefit, mechanism, wedge, why now,
price hypothesis, verified dated claims and quotes, alternatives, the research case for and concerns. It has no page
design. Pitch uses the selected film's name and promise, and Concept 1/Assets start from its checked page. Existing
films, favourites and old decisions survive migration; an already-made legacy page is reused on validation.

## Landing pages: designed by the agent, checked before you see them

Every test page and pitch page is designed from scratch by the agent for that product and its audience: its own
layout, type, colors, drawings, small interactions, its own signup form and disclosure wording. The agent writes the
page as files (`site/index.html` plus CSS, JavaScript and SVG; fonts by name from a bundled list of open-licence
fonts) and describes it in a short JSON file. Safety comes from what happens after it writes, not from limits on
what it can write:

- **The server sets the rules.** Pages are served with a strict Content-Security-Policy from response headers (the
  Cloudflare Pages `_headers` file, and the dashboard's preview routes): the page's own files only, and connections
  to your edge Worker only. No third-party scripts, fonts or images; no inline code. A CSP meta tag in the page can
  only tighten that.
- **`oe/oe.js` talks to the edge.** The page marks its form with `data-oe` attributes and includes our small script,
  which writes the exact CASL consent text into the page, sends a signup only when the visitor ticked the box,
  shows the fake-door message on click, runs the survey and counts cookieless events. The edge refuses a signup
  whose consent text isn't the one the test was published with.
- **Code checks in a real browser** (headless Chromium, no tokens) at 1440 and 375 pixels, light and dark, against
  a throwaway local edge: nothing loads from or talks to anywhere else; the box starts unticked and submitting
  without ticking sends nothing; the concept notice ("In development. Coming soon."), the
  consent text, the privacy link and the fake-door message are there word for word, visible, not covered,
  readable and AA contrast; the honesty lint on the visible text. Failures go back to the agent for one repair run.
- **An audit** by a second agent (no web, the page's files read-only): honesty, trademarks, whether the disclosures
  are clear rather than just present, anything odd in the code, and whether the design fits the product. Its notes
  sit next to **Approve and publish**; a high-severity finding asks you to confirm.
- **Your approval** stays the final gate, bound to the exact files, and the checks run once more right before
  publishing.

The **Landing pages** tab shows the preview (sandboxed), the code checks, the audit and the agent's design brief.
**New design** asks for a new page from scratch for the same product and kit (a short Design run); it becomes a new
version with its own checks, audit and approval. Pages written before this change keep rendering with the old
template.

The first time on a machine, install the headless browser the checks use (about 100 MB, once):

```bash
pnpm browser:install
```

To see the sample pages without running anything:

```bash
pnpm landing:gallery --serve            # add --checks to run the code checks on each, --legacy for the old template
```

It renders the handwritten samples in `fixtures/landing/` into `data/landing-gallery/` (desktop and phone
thumbnails) and serves them on <http://127.0.0.1:3300>.

## Run it for real

```bash
pnpm start
```

Builds the dashboard, then starts the worker and the production dashboard (<http://127.0.0.1:3000>, localhost only) on
`data/oe.sqlite`. Use it every day, and always for your phone: `pnpm dev` (the development server, recompiling as you
edit) is for working on the code, and on a phone it is several times slower (4.3 MB of scripts against 0.6 MB, and
a pause the first time each screen opens).

### M1 acceptance runbook

1. **Harnesses** page: `claude-code` and `codex` show *available* (installed + logged in). Click **Test connection**
   on each: it runs a tiny prompt that only writes `{"ok": true}`.
2. Click **▶ Run scout** (top right). You land on the job page and watch the live log: the harness, model, prompt
   version, messages, web searches/fetches, and token/cost updates.
3. While it runs, click **Disable claude-code**. The agent is stopped, the job is requeued, and it restarts on
   `codex` from the beginning. The log shows each step.
4. Scout discovers ideas and checks the sources, dates, competition and wedge in the same agent session. The
   worker independently re-fetches citations and applies the evidence, score and gap rules. There is no second
   agent review: you are the second opinion. Research survivors receive Film brief + Video automatically.
5. The **Board** shows researched opportunities as VERIFIED or KILLED with logged reasons. The **Evidence** tab
   includes the source checks. In **Reels**, Validate/Pass is your decision; Pitch and Concept wait for Validate.
6. **Budget** and **Harnesses** show cost, tokens and time per harness, stage and day.

Scout uses your subscription quota or API budget; actual usage is recorded on its job. There are no per-candidate
Verify runs. Historical Verify results remain readable; pending Verify jobs are cancelled by the restarted worker
without an agent call. Older ideas lacking completed source checks stay Discovered; run Scout for new research.

### Cloudflare setup (once, for M2)

1. Create a free Cloudflare account. In the dashboard open **Workers & Pages** once (it asks you to pick your
   `*.workers.dev` subdomain).
2. Create an API token (My Profile → API Tokens → template **Edit Cloudflare Workers**, then add
   **Account › D1 › Edit** and **Account › Cloudflare Pages › Edit**). Put it and your account ID in `.env`:
   `CLOUDFLARE_API_TOKEN=…`, `CLOUDFLARE_ACCOUNT_ID=…`.
3. Run:

```bash
pnpm edge:setup
```

It creates the D1 database, deploys the edge Worker, sets its secret, and writes `OE_EDGE_URL` and
`OE_EDGE_SECRET` to `.env`. Everything stays on the free tier. Restart `pnpm dev` afterwards.

### M2 acceptance runbook

1. **Settings → Operator identity**: your name, contact email and a mailing address. CASL requires them on every
   consent request; publishing is blocked until they are set. (Optionally pick per-stage models in each harness's
   **Model and reasoning** panel on the **Harnesses** page, e.g. a cheaper model for Concept and Assets.)
2. Open the seeded opportunity (*Native Apple Silicon replacement for Garmin BaseCamp*, Verified) → **Run Concept**
   in the next-step card (or **Validate** from its reel, which makes Pitch then Concept). One to three concepts appear on the **Concepts** tab with a pre-registered test plan; their
   landing pages and distribution kits are generated automatically.
3. **Landing pages** tab: read the preview (exactly what will be published; switch to the phone view too), the
   reply drafts and the SEO draft. In the **Publish decision** panel check the list, edit the project name (it becomes
   `<name>.pages.dev`; no third-party names), then **Approve and publish**. The publish job deploys that exact
   version, starts the test and locks its plan.
4. Open the `*.pages.dev` URL, tick the consent box and join the waitlist (try without the box first: it refuses).
5. **Test** tab: your signup appears after the next sync (every 60 s while a test is live, or **Sync now**), with
   the visit, its source, the survey answers and the funnel numbers.

To test locally without Cloudflare: set **Settings → Publish target** to *This dashboard*, run `pnpm edge:dev` (the
real Worker in `wrangler dev`, local D1), and put the two `edge:dev` values from `.env.example` in `.env`.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm start` / `pnpm start:demo` | Worker + production dashboard (real harnesses / fake harnesses): use this day to day and on a phone |
| `pnpm dev` / `pnpm dev:demo` | Same with the development server (recompiles as you edit the code) |
| `pnpm android:check` | Drive the Android app on an emulator or phone and check every screen (see `apps/android/README.md`) |
| `pnpm worker`, `pnpm dashboard` | One process only |
| `pnpm test` | All tests (no tokens, no network) |
| `pnpm typecheck` | TypeScript in every package |
| `pnpm build` | Production build of the dashboard |
| `pnpm demo:m1`, `pnpm demo:m2` | Scripted acceptance demos (no tokens, no network) |
| `pnpm demo:data` | Fill `data/demo.sqlite` with a realistic pipeline for `pnpm dev:demo` |
| `pnpm landing:gallery [--checks] [--legacy] [--serve]` | Render the sample landing pages; `--serve` shows them on <http://127.0.0.1:3300> |
| `pnpm browser:install` | Download the headless Chromium the page checks use (once per machine) |
| `pnpm edge:setup [--dry-run]` | One-time Cloudflare setup: D1 + edge Worker + secret, writes `.env` |
| `pnpm edge:dev` | The edge Worker locally (`wrangler dev`, local D1 on port 8787) |
| `pnpm db:migrate`, `pnpm db:seed` | Apply migrations / insert the seed opportunity |
| `pnpm record:run <name> <jobId…>` | Turn a real job into a fake-adapter recording for CI |
| `pnpm fixtures:capture <runId> [kind]` | Turn a real harness error into a classifier test fixture |

## How it works

```
dashboard (Next.js, 127.0.0.1) ──┐                      ┌── claude -p … (Claude Code adapter)
                                  ├── SQLite (WAL) ──── worker ── runner ──┼── codex exec … (Codex adapter)
pnpm scripts ────────────────────┘   jobs · runs · events · opportunities  ├── opencode run … (OpenCode adapter)
                                                                            └── fake (recorded runs)
```

- **Runner** (`packages/runner`): one `AgentRunner` interface; adapters translate a neutral permission policy to each
  CLI's flags, stream normalized events, classify quota / rate-limit / auth errors and parse the reset time.
- **Engine** (`packages/stages`): picks a harness (priority order, cooldowns, caps, research checks
  preference), runs the stage in an isolated workdir outside the repo, validates the JSON output with zod (one repair
  run, then failover), and applies the result in one transaction.
- **Worker** (`apps/worker`): the queue loop. **Dashboard** (`apps/dashboard`): everything you see and click.

## Guardrails in M2

- **Publish gate**: assets wait as a pending approval bound to a hash of the exact page files, copy and kit; only
  your click publishes, after the page's audit, and the move to TESTING is logged as your action. Publishing re-runs
  the code checks and refuses a page that fails them, changed content, missing operator identity, third-party names
  in the subdomain, and more than 3 live tests.
- **Honest pages, checked**: agents write the page; the server sets the CSP; code checks in a real browser and an
  agent audit run before your approval (see above). The required texts (concept notice, fake-door disclosure "Not
  available yet. Join the waitlist and get launch pricing.", the CASL consent text naming who is asking, a privacy
  link) must be on the page and readable. A linter rejects testimonials, user counts, ratings, scarcity, "buy/download
  now" wording, release dates ("available within 2 months"), an SEO article that names the product without a
  disclosure or tells readers to wait for it, and third-party names in product names. The dashboard shows agent
  pages only in sandboxed frames, so a page's script can't reach the dashboard. The Concept tab warns about
  test-plan channels that would contact people directly, need ad spend, or offer trials and demos that don't exist.
- **Privacy**: no cookies or browser storage; no IP addresses or user agents stored (a daily-rotating hash counts
  visitors); unsubscribe and delete-my-data endpoints; emails stay on the edge and this machine and are never put in
  a prompt. **Kill** or **Park** an opportunity and its live waitlist closes right away ("This waitlist is closed.");
  unsubscribe and delete requests made later still reach this machine.
- **No automated posting**: the distribution kit is drafts you post yourself, with a disclosure; "Mark as posted"
  just logs it.
- **Pitches are previews**: never published, no web access for the agent, held to the same code checks and honesty
  lint as test pages (no audit). Going deeper doesn't publish anything either: the test page it leads to still waits for your approval.

## What Scout looks for

Full consumer products one developer can build with AI coding agents and run without a sales team: visible demand,
a reason nobody serves it well, something that changed recently, customers who find you themselves, and a prize big
enough to be a business (`revenue_ceiling`: reachable buyers × price, scored 1–5 from under $1k to over $100k a
month). There is no deadline for first revenue, and Scout is told how much a developer with coding agents can build,
so it stops shrinking ideas into small tools. Obvious needs that are surprisingly unserved count as good finds; Scout
drops what is crowded, not what is obvious. Every candidate names its product shape (consumer app, converter, app
add-on, tool, recurring service, data, content site…) and the community its customers are found through. At least
half of a run must be consumer apps; a run can't have two candidates for the same community or more than two of any
other shape, and Scout favors the families explored least (Coverage shows families and shapes).

## Research checks and your decision

Scout discovers and verifies in one session. You are the second opinion in Reels.

- Scout fetches each cited page, reads its actual date and quotes what supports the claim. It checks competitors
  and the wedge, explains the case for the idea and records questions for the demand test.
- The worker independently re-fetches every citation; missing pages cannot count. The evidence rule requires at
  least two supporting sources within 90 days by default. Failing this rule is a final system kill.
- Scout returns final scores. **Settings → Research score bar** applies to their overall; the competition gap must
  also be at least 3 and the wedge must hold. Score/wedge judgments can be revived by you with a reason.
- Surviving research gets a private film. Your Validate/Pass decision in Reels controls whether the private Pitch
  and Concept work begins. Validation rechecks dated evidence. Publishing, spend and build gates remain unchanged.
- Earlier Verify results and calibration history remain readable. Verify is retired: it has no routing/model
  controls, cannot be requested or retried, and pending jobs are cancelled without spending another agent run.

## Two Claude subscriptions with separate profiles

`pnpm claude:setup` prepares independent Claude entry points: `data/claude/claude-mine` and
`data/claude/claude-second`. It adds a disabled second harness and leaves your current `claude-code` harness
working until activation. Both profiles use your normal connection by default; proxies and separate IPs are optional.

1. Run `pnpm claude:setup`. If you previously prepared the proxy setup, run `pnpm claude:setup --direct` to remove
   the proxy references from the plan and the disabled second harness.
2. Review `data/claude/profiles.json`: mine keeps the current login directory (`~/.claude` by default), the second
   uses `~/.claude-oe-gf`. The `command` field can point at a different CLI installation for either account;
   otherwise both launch independent processes of the installed `claude`. The historical `claude-gf` id and
   launcher remain compatible; `second` is the new friendly command alias and label.
3. Run `pnpm claude:profile second auth login --claudeai` and complete your second account's browser login.
   Mine usually needs no new login; `pnpm claude:profile mine auth status` checks it without spending tokens.
   Use the matching launcher for future logins and interactive sessions, so each account keeps its own profile.
4. Restart `pnpm start` **before activation**, so the worker loads the new code and any `.env` changes. In another
   terminal, run `pnpm claude:setup --activate`. It requires both subscription logins before applying either
   profile, preserves mine's harness id, history and models, enables the second and orders primary → second →
   the other harnesses. Stages pinned to either Claude account keep their chosen account first and gain fallback
   to the other account, then the remaining harnesses. Other stage choices stay unchanged. Activation does not
   contact an IP service or require different public IPs.

Each account has its own usage, quota windows, cooldown, model choices and concurrency on **Harnesses**. Quota and
rate-limit errors cool down only that account and restart the job on the next available harness. A routine login
check preserves its reset time; new jobs return to the primary after its cooldown expires. If both are exhausted,
jobs use another available fallback or wait. A stage's chosen account waits while merely busy. The default profile
leaves `CLAUDE_CONFIG_DIR` unset to reuse the original macOS Keychain login; custom profiles set it explicitly.
Inherited API keys,
OAuth tokens, endpoints and proxy bypasses are removed for these subscription profiles. Saved `settings.json`
authentication/proxy overrides and `apiKeyHelper` are refused because they can replace the intended connection.

For an optional proxy, set `claude.proxyEnv` to an environment variable **name** in the plan and put its HTTP(S)
proxy URL in `.env`. A configured proxy is required for that profile to start; if missing or invalid it refuses
rather than falling back to a direct connection. Claude does not support SOCKS. For an authenticated proxy use
`http://username:password@host:port`, percent-encoding reserved characters. Proxy URLs never enter settings or the
plan. `pnpm claude:profile mine ip` / `second ip` can explicitly inspect either account's public IP via
`api.ipify.org`; they send no account credentials to that service. These are point-in-time checks, not an OS network
sandbox, and the browser login page uses the browser's own network.

Claude documents [multiple account profiles](https://code.claude.com/docs/en/authentication#log-in-with-multiple-accounts)
and [proxy configuration](https://code.claude.com/docs/en/network-config#proxy-configuration). Profile isolation is
not a guarantee against account enforcement. Installed Claude Code 2.1.296 `--help`, `auth --help`, and
`auth login --help` were checked on 2026-10-14; setup makes no model calls.

## Model and reasoning level

Harnesses page → each harness card has a **Model and reasoning** panel: a default for every stage, and optional
per-stage overrides. Claude
Code: aliases (`opus`, `sonnet`, `haiku`, `fable`, `[1m]` variants, `opusplan`) or full ids, reasoning `low`…`max`.
Codex: the live catalog from `codex debug models`, with each model's own levels (`low`…`ultra`). OpenCode Go: the
live OpenCode catalog for the `opencode-go` provider, each model with its own variants (`low`…`max`, or none);
the default is `opencode-go/space-bunny-free` (free for a limited time). Each run records the model and level it
used.

## OpenCode Go

The `opencode-go` harness runs `opencode run --standalone` (a private OpenCode server per run, never the shared
background service) with its own agent and permission rules: everything is denied first, then only what the stage
allows (web search, page fetching, writing `output.json`). Your OpenCode login is reused; your OpenCode config,
`AGENTS.md`, plugins and MCP servers are not loaded. Web search uses TinyFish, which needs no key (set
`opencode.websearch` in the harness definition to `exa`, `tavily`, … and put that provider's key in `.env` to use
another). Each run's OpenCode session is deleted afterwards, so pipeline runs don't show up in your OpenCode history.
Costs are OpenCode's list prices, recorded as notional: Go is a subscription with 5-hour, weekly and monthly limits
(see your [console](https://opencode.ai/console)), so the harness is capped by runs and minutes per day like the
others.

## Guardrails in M1

- Human gates are state-machine edges only a human can pass (publish/build/deploy); no gate is reached in M1.
- Agents get an allow-listed environment (no secrets, no `CLAUDECODE`), secrets are redacted from everything stored.
- Least privilege, verified against the installed CLIs: Scout can search and fetch the web and write only
  their output file — no shell. Claude Code: `--restricted --safe-mode --tools … --permission-mode dontAsk` with an
  `Edit(./output.json)` rule. Codex: shell tools disabled, sandbox confined to the workdir (writes to /tmp blocked),
  user config/plugins ignored. OpenCode: deny-all permission rules plus `edit` on the output file only; reads outside
  the workdir are refused, user config/plugins/MCP ignored. Where an adapter can't enforce a policy exactly, the run gets no credentials, and
  Build/Deploy refuse it.
- Evidence rule: ≥2 sources that exist (the worker also checks each URL itself), support their claim, and were
  published within 90 days — otherwise KILLED with the reason.
- Cost control: per-stage turn/time limits, per-harness daily caps, $2/$10/$60 real-USD caps, a kill switch.

## Troubleshooting

- **Job stays "queued"**: is the worker running (`pnpm dev` or `pnpm worker`)?
- **"blocked no harness"**: every harness is disabled, cooling down, capped or logged out — the job page and the
  Harnesses page say which and until when. It resumes by itself when one becomes available.
- **Harness "not authenticated"**: run `claude auth login` / `codex login` / `opencode auth login opencode-go`, then
  **Re-check all** on the Harnesses page.
- **OpenCode Go runs fail with "Model unavailable"**: the provider isn't connected, or the model id is wrong (pick one
  from the list on the Harnesses page). The harness cools down until you fix it.
- **Start the demo over**: stop `pnpm dev:demo` and delete `data/demo.sqlite*`.

### Ask an agent about an idea

Open an idea from **Ideas** or the Pipeline and click **Ask about this idea**. The most recent conversation reopens automatically. Choose the agent and model in the
chat header, type a question, and send it. The worker answers using the idea's saved research, dated sources,
scores and concerns, plus the conversation so far. Chats are private and saved in the same local database;
**New chat** starts a separate discussion, and the history sidebar (menu on phones) reopens older conversations.

Changing the model applies to the next reply, including **Try again** after a failure or stopped reply.
**Stop reply** cancels that reply. Desktop Enter sends, Shift+Enter adds a line; on phones Enter adds a line and
the arrow sends. Drafts survive reload in the current browser session. The model menu includes configured models
and a custom model ID where the agent supports it. Disabled agents are omitted; a selected busy or cooling-down
agent waits rather than silently switching models. Runs appear in Jobs with the usual usage/cost logs and caps.

Run the dashboard **and worker** with `pnpm start` (or `pnpm start:demo` for fake agents). Startup applies migration
`0011_idea_chats`; no new credentials or Android APK are needed. `pnpm demo:chat` exercises saved history, model
changes, duplicate-send recovery, caps, stop/retry, redaction and the absence of pipeline side effects without tokens.
Answers use saved research, with no live web access. Chat cannot make pipeline decisions or publish/build anything.
