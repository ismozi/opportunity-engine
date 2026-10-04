/**
 * Generates the fake-adapter demo recordings in fixtures/recordings/ (hand-authored demo data, not real runs).
 * Run: pnpm tsx scripts/make-demo-recordings.ts
 * They exercise every Verify outcome: one opportunity verified, one killed by the evidence rule, one killed by the
 * verifier with a quoted reason, one below the score bar, one killed by the kill list. URLs use reserved example.* domains; dates are relative placeholders.
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const dir = path.join(import.meta.dirname, "..", "fixtures", "recordings");
/** The demo landing pages use the art direction of the matching gallery samples in fixtures/landing/. */
const designOf = (sample: string) => (JSON.parse(readFileSync(path.join(import.meta.dirname, "..", "fixtures", "landing", `${sample}.json`), "utf8")) as { design: unknown }).design;
const SOURCE = "hand-authored demo data (not a real run); regenerate with scripts/make-demo-recordings.ts";

const pass = (note: string) => ({ pass: true, note });
const constraints = (notes: Partial<Record<string, string>> = {}) => ({
  capital_under_100: pass(notes.capital_under_100 ?? "Static site + free tiers; a domain is optional."),
  first_revenue: pass(notes.first_revenue ?? "One-time purchase can launch within two weeks of building."),
  global: pass(notes.global ?? "Same need in every English-speaking market; UI is language-agnostic."),
  no_sales: pass(notes.no_sales ?? "Customers ask for this in public threads and search for it by name."),
  mostly_automated: pass(notes.mostly_automated ?? "Self-serve download and license keys; no human in the loop."),
  no_b2b_calls_licenses_inventory: pass(notes.no_b2b ?? "Individual buyers, no licenses or stock."),
  not_dependent_on_bad_ai: pass(notes.not_bad_ai ?? "Better models make the product better, not obsolete."),
});

type Ev = { delayMs: number; event: Record<string, unknown> };
const msg = (delayMs: number, text: string): Ev => ({ delayMs, event: { type: "message", text } });
const tool = (delayMs: number, name: string, summary: string): Ev => ({ delayMs, event: { type: "tool", name, summary } });
const usage = (delayMs: number, inputTokens: number, outputTokens: number, usd: number, turns: number): Ev => ({
  delayMs,
  event: { type: "usage", inputTokens, outputTokens, usd, turns },
});

const A = {
  title: "Offline chord transposer for volunteer church musicians",
  one_liner: "Transposes scanned chord charts (PDF or photo) offline for volunteer worship bands, no retyping.",
  mechanism_family: "cost_collapse",
  product_shape: "web_tool",
  community: "Worship band volunteers",
  mechanism: "Transposing a scanned chord chart used to mean retyping it; on-device OCR plus a small chord parser now does it for free.",
  why_now: "The most-used free transposer site ended its free tier this quarter, and on-device text recognition became reliable on ordinary laptops.",
  first_principle: "Volunteer musicians get charts as scans in the wrong key every week. Retyping is the bottleneck, not the transposition. Cheap local OCR removes the bottleneck for one developer to package.",
  evidence: [
    { url: "https://forum.example.org/worship-tech/threads/transposer-free-tier-ends", title: "Forum: free transposer ends free tier", published_at: "{{today-35d}}", kind: "trigger", claim: "The widely used free transposer ended its free tier." },
    { url: "https://qa.example.com/questions/transpose-scanned-chord-chart", title: "Q&A: transpose a scanned chord chart without retyping?", published_at: "{{today-12d}}", kind: "demand", claim: "Volunteers ask how to transpose scanned charts without retyping them." },
    { url: "https://reviews.example.net/apps/chord-tools", title: "App reviews: chord tools", published_at: "{{today-60d}}", kind: "demand", claim: "Reviews complain that existing apps need manual chord entry." },
  ],
  competition: [
    { name: "ChordShift (demo)", url: "https://chordshift.example.com", pricing: "$4.99/month", gap: "No scanned-PDF import; typed charts only" },
    { name: "Generic PDF editors", pricing: "varies", gap: "Can edit text, cannot transpose chords" },
  ],
  customers_self_identify: [
    { channel: "thread", detail: "Worship-tech forums and subreddits asking about transposing scans", url: "https://forum.example.org/worship-tech" },
    { channel: "search", detail: "\"transpose chord chart pdf\" and \"transpose scanned chords\"" },
  ],
  machine: {
    radar: "Weekly search of worship-tech threads for 'transpose' + 'scan/PDF'.",
    engine: "Desktop app: import scan → OCR → chord parser → transposed PDF.",
    front_door: "Helpful answers in the exact threads, plus a landing page for the searches above.",
    monetization: "$19 one-time purchase with a free 3-chart trial.",
  },
  live_targets: [{ name: "Q&A thread on transposing scans", evidence_url: "https://qa.example.com/questions/transpose-scanned-chord-chart", note: "Unanswered, 12 days old" }],
  constraint_check: constraints(),
  risks: ["OCR errors on handwritten charts", "A free competitor adds scan import"],
  guardrails: ["No third-party names in the product name", "Process files locally; upload nothing"],
  failure_modes: ["Volunteers won't pay even $19", "Scans are too low quality"],
  first_step_this_week: "Answer the open Q&A thread with a manual workaround and ask two volunteers for sample scans.",
  revenue_ceiling: { buyers: "Tens of thousands of volunteer bands; the free transposer reported 40,000 monthly users", price: "$19 one-off, $9 a year for updates", monthly_usd: 6000, basis: "The free tool's user count in its shutdown post; review counts on chord apps" },
  scores: { demand_visibility: 4, structural_reason: 4, why_now_strength: 4, competition_gap: 4, solo_feasibility: 5, revenue_ceiling: 4 },
  honest_verdict: "good",
};

const B = {
  title: "Accessible PDF form converter for small nonprofits",
  one_liner: "Turns a nonprofit's flat PDF forms into tagged, fillable, accessible forms in minutes.",
  mechanism_family: "new_regulation",
  product_shape: "web_tool",
  community: "Nonprofit admins",
  mechanism: "New accessibility requirements cover public-facing forms; remediation agencies price per page far above small nonprofits' budgets.",
  why_now: "An accessibility deadline for public-facing documents takes effect next quarter.",
  first_principle: "A rule created a need for many small organizations at once. Agencies are priced for enterprises. Automated tagging is now good enough for simple forms.",
  evidence: [
    { url: "https://news.example.com/accessibility-deadline-announced", title: "Accessibility deadline announced", published_at: "{{today-20d}}", kind: "trigger", claim: "A deadline for accessible public-facing forms was announced." },
    { url: "https://forum.example.org/nonprofit-admins/threads/accessible-pdf-forms", title: "Nonprofit admins: making PDF forms accessible", published_at: "{{today-25d}}", kind: "demand", claim: "Nonprofit admins ask how to make their PDF forms accessible cheaply." },
  ],
  competition: [{ name: "Remediation agencies", pricing: "$5–15 per page", gap: "Too expensive for small nonprofits" }],
  customers_self_identify: [{ channel: "thread", detail: "Nonprofit admin forums", url: "https://forum.example.org/nonprofit-admins" }],
  machine: { radar: "Track accessibility-deadline threads.", engine: "Web app that tags and rebuilds simple forms.", front_door: "Answers in admin forums + search.", monetization: "$9 per form or $49 per year." },
  live_targets: [{ name: "Nonprofit admin thread", evidence_url: "https://forum.example.org/nonprofit-admins/threads/accessible-pdf-forms", note: "Active" }],
  constraint_check: constraints(),
  risks: ["Complex forms need manual work"],
  guardrails: ["Never claim legal compliance; say 'helps you meet'"],
  failure_modes: ["Deadline is postponed"],
  first_step_this_week: "Convert three sample forms by hand and time it.",
  revenue_ceiling: { buyers: "Small nonprofits with public PDF forms, a few thousand reachable through admin forums", price: "$9 per form or $49 a year", monthly_usd: 3000, basis: "Forum membership; one deadline drives everyone at once" },
  scores: { demand_visibility: 3, structural_reason: 4, why_now_strength: 4, competition_gap: 3, solo_feasibility: 3, revenue_ceiling: 3 },
  honest_verdict: "good",
};

const C = {
  title: "Palm OS memo exporter for long-time PDA users",
  one_liner: "Exports memos, contacts and calendars from old Palm desktop backups into modern formats.",
  mechanism_family: "trapped_data",
  product_shape: "file_conversion",
  community: "Palm OS users",
  mechanism: "Old PDA backups use a proprietary database format nobody maintains.",
  why_now: "A popular emulator dropped its export plugin last month.",
  first_principle: "People keep decades of notes in dead formats. The vendor is gone. A converter is a weekend of format work.",
  evidence: [
    { url: "https://retro.example.org/threads/palm-emulator-drops-export", title: "Emulator drops export plugin", published_at: "{{today-30d}}", kind: "trigger", claim: "The emulator dropped its export plugin." },
    { url: "https://qa.example.com/questions/export-palm-memos", title: "Q&A: export Palm memos?", published_at: "{{today-45d}}", kind: "demand", claim: "Users ask how to export Palm memos." },
  ],
  competition: [{ name: "Old shareware converters", pricing: "free", gap: "Unmaintained" }],
  customers_self_identify: [{ channel: "search", detail: "\"export palm memos\"" }],
  machine: { radar: "Retro-computing forums.", engine: "Converter app.", front_door: "Search + forum answers.", monetization: "$12 one-time." },
  live_targets: [{ name: "Retro forum thread", evidence_url: "https://retro.example.org/threads/palm-emulator-drops-export", note: "Active" }],
  constraint_check: constraints(),
  risks: ["Tiny audience"],
  guardrails: ["Nominative use only: 'imports Palm backups'"],
  failure_modes: ["Free tools already cover it"],
  first_step_this_week: "Search for existing maintained converters.",
  revenue_ceiling: { buyers: "A few hundred people a year searching for Palm exports", price: "$12 one-off", monthly_usd: 300, basis: "Thread and question counts on retro forums" },
  scores: { demand_visibility: 2, structural_reason: 4, why_now_strength: 3, competition_gap: 3, solo_feasibility: 5, revenue_ceiling: 1 },
  honest_verdict: "mediocre",
};

const D = {
  title: "Board-game rulebook translator for indie publishers",
  one_liner: "Translates layout-heavy board-game rulebooks into 6 languages while keeping the layout and a term glossary.",
  mechanism_family: "language_format_barrier",
  product_shape: "file_conversion",
  community: "Indie board-game designers",
  mechanism: "Rulebooks are layout-heavy PDFs; agencies charge per word plus desktop-publishing fees that indie publishers cannot afford.",
  why_now: "Crowdfunding platforms added multi-language backer surveys this year, and machine translation now respects a game glossary.",
  first_principle: "Small publishers lose international backers because translation plus re-layout costs more than a print run. The layout is the barrier, not the words. Keeping layout while translating is now automatable.",
  evidence: [
    { url: "https://crowd.example.com/blog/multi-language-surveys", title: "Crowdfunding platform launches multi-language surveys", published_at: "{{today-50d}}", kind: "trigger", claim: "The platform added multi-language backer surveys." },
    { url: "https://forum.example.org/game-designers/threads/translating-rulebooks-cost", title: "Designers: what does rulebook translation cost you?", published_at: "{{today-9d}}", kind: "demand", claim: "Indie designers say translation plus re-layout is unaffordable." },
    { url: "https://forum.example.org/game-designers/threads/localization-tools", title: "Any tool that keeps rulebook layout when translating?", published_at: "{{today-22d}}", kind: "demand", claim: "Designers ask for a tool that keeps layout while translating." },
  ],
  competition: [
    { name: "Localization agencies", pricing: "$0.10–0.20/word + DTP", gap: "Priced for large publishers" },
    { name: "Generic document translators", pricing: "subscription", gap: "Break complex layouts; no game glossary" },
  ],
  customers_self_identify: [
    { channel: "thread", detail: "Game-designer forums discussing translation costs", url: "https://forum.example.org/game-designers" },
    { channel: "marketplace", detail: "Crowdfunding campaign pages listing 'more languages' as stretch goals" },
  ],
  machine: {
    radar: "Crowdfunding campaigns with language stretch goals + designer forum threads.",
    engine: "Upload PDF/IDML → translate with glossary → re-flow into the same layout → proof PDF.",
    front_door: "Helpful replies in designer threads; pages for 'translate rulebook' searches.",
    monetization: "$39 per language per rulebook.",
  },
  live_targets: [{ name: "Designer thread on translation cost", evidence_url: "https://forum.example.org/game-designers/threads/translating-rulebooks-cost", note: "9 days old, 40 replies" }],
  constraint_check: constraints(),
  risks: ["Complex layouts (callouts, icons) break re-flow", "Publishers want a human proofreader"],
  guardrails: ["Offer a human-proofread option via a marketplace freelancer, disclosed", "No publisher logos on the site"],
  failure_modes: ["Layout re-flow quality too low", "Publishers only translate once per game"],
  first_step_this_week: "Translate one public rulebook sample into French and post the before/after in the thread.",
  revenue_ceiling: { buyers: "About 1,500 crowdfunded tabletop games a year, a third listing languages as stretch goals", price: "$39 per language per rulebook, about 4 languages each", monthly_usd: 8000, basis: "Campaign counts on the crowdfunding platform" },
  scores: { demand_visibility: 4, structural_reason: 5, why_now_strength: 4, competition_gap: 4, solo_feasibility: 3, revenue_ceiling: 4 },
  honest_verdict: "strong",
};

const E = {
  title: "Weebly site migration assistant",
  one_liner: "Moves small Weebly sites to a static host in one click.",
  mechanism_family: "end_of_life",
  product_shape: "other:migration_service",
  community: "Weebly site owners",
  mechanism: "Hosting platform changes push users to migrate.",
  why_now: "Recent pricing changes.",
  first_principle: "Users want out; exports are clumsy; a converter helps.",
  evidence: [
    { url: "https://forum.example.org/site-builders/threads/leaving-weebly", title: "Leaving my site builder", published_at: "{{today-15d}}", kind: "demand", claim: "Users ask how to move their sites." },
    { url: "https://news.example.com/site-builder-pricing", title: "Site builder pricing change", published_at: "{{today-40d}}", kind: "trigger", claim: "Pricing changed." },
  ],
  competition: [{ name: "Manual export", gap: "Clumsy" }],
  customers_self_identify: [{ channel: "search", detail: "\"migrate weebly site\"" }],
  machine: { radar: "Forums.", engine: "Converter.", front_door: "Search.", monetization: "$29 one-time." },
  live_targets: [{ name: "Forum thread", note: "Active" }],
  constraint_check: constraints(),
  risks: ["Platform ToS"],
  guardrails: ["Nominative use"],
  failure_modes: ["Crowded"],
  first_step_this_week: "n/a",
  revenue_ceiling: { buyers: "Unknown", price: "$29 one-off", monthly_usd: 400, basis: "A guess" },
  scores: { demand_visibility: 3, structural_reason: 2, why_now_strength: 2, competition_gap: 2, solo_feasibility: 4, revenue_ceiling: 1 },
  honest_verdict: "mediocre",
};

const shortlist = [
  { title: A.title, mechanism_family: "cost_collapse", product_shape: "web_tool", status: "chosen", reason: "Visible weekly demand and a fresh trigger." },
  { title: D.title, mechanism_family: "language_format_barrier", product_shape: "file_conversion", status: "chosen", reason: "Strongest structural reason; customers self-identify on campaign pages." },
  { title: B.title, mechanism_family: "new_regulation", product_shape: "web_tool", status: "chosen", reason: "Clear deadline." },
  { title: C.title, mechanism_family: "trapped_data", product_shape: "file_conversion", status: "chosen", reason: "Dead format, clear engine." },
  { title: E.title, mechanism_family: "end_of_life", product_shape: "other:migration_service", status: "chosen", reason: "Active threads." },
  { title: "AI chatbot for local dentists", mechanism_family: "other:generic", product_shape: "web_tool", status: "killed", reason: "Generic, local, needs sales." },
  { title: "Etsy AI wall art", mechanism_family: "other:generic", product_shape: "digital_goods", status: "killed", reason: "Explicitly excluded (AI content on Etsy)." },
  { title: "Podcast transcript SEO pages", mechanism_family: "cost_collapse", product_shape: "content_site", status: "killed", reason: "Crowded: several services already do it well." },
  { title: "Tax-form OCR for freelancers", mechanism_family: "cost_collapse", product_shape: "file_conversion", status: "killed", reason: "Local rules; accuracy liability." },
  { title: "Marketplace price-drop alerts", mechanism_family: "marketplace_arbitrage", product_shape: "recurring_service", status: "killed", reason: "Depends on scraping against ToS." },
  { title: "Open data flood-risk reports", mechanism_family: "new_data_or_api", product_shape: "data_product", status: "killed", reason: "No evidence of demand in the last 90 days." },
  { title: "Game mod subtitle fixer", mechanism_family: "language_format_barrier", product_shape: "app_addon", status: "killed", reason: "Revenue unlikely within 90 days." },
];

const scoutEvents: Ev[] = [
  msg(600, "Brainstorming 12 candidates across 8 mechanism families before researching any of them."),
  tool(900, "web_search", "search: transpose scanned chord chart app"),
  tool(1100, "web_fetch", "https://qa.example.com/questions/transpose-scanned-chord-chart"),
  usage(300, 18_400, 1_200, 0.08, 3),
  tool(1000, "web_search", "search: free chord transposer ends free tier"),
  tool(1200, "web_fetch", "https://forum.example.org/worship-tech/threads/transposer-free-tier-ends"),
  msg(800, "Chord transposer: demand is weekly and visible; the trigger is 35 days old. Keeping it."),
  tool(1000, "web_search", "search: board game rulebook translation cost"),
  tool(1200, "web_fetch", "https://forum.example.org/game-designers/threads/translating-rulebooks-cost"),
  usage(300, 41_900, 2_600, 0.19, 7),
  tool(1000, "web_search", "search: rulebook translation keep layout tool"),
  msg(900, "Rulebook translator: agencies are priced per word plus layout fees; no tool keeps the layout. Strong."),
  tool(1000, "web_search", "search: accessible pdf forms nonprofit deadline"),
  tool(1100, "web_fetch", "https://news.example.com/accessibility-deadline-announced"),
  tool(1000, "web_search", "search: export palm os memos"),
  usage(300, 66_300, 3_900, 0.31, 12),
  msg(900, "Killed: dentist chatbot (local, needs sales), Etsy wall art (excluded), transcript SEO (crowded)."),
  tool(1000, "web_search", "search: competitors chord transposer pdf import"),
  tool(1000, "web_search", "search: site builder migration tool"),
  msg(800, "Checking every constraint for the five survivors."),
  usage(300, 88_200, 6_100, 0.42, 16),
  msg(700, "Writing the output file with 5 candidates and the full 12-item shortlist."),
  tool(600, "file_write", "./output.json"),
  usage(200, 90_500, 9_800, 0.47, 18),
  msg(300, "Done. The strongest idea is the rulebook translator; the chord transposer is a close second."),
];

const verified = (c: typeof A, overrides: Record<string, unknown> = {}) => ({
  case_for: `${c.title}: people ask for this in public, recently, and the products they can buy leave the core job undone.`,
  sources: c.evidence.map((e) => ({
    url: e.url,
    exists: true,
    actual_published_at: e.published_at,
    date_evidence: "post timestamp",
    supports_claim: true,
    note: "Loads, dated, and says what it is cited for.",
    quote: e.claim,
  })),
  additional_evidence: [],
  competition: c.competition.map((x) => ({ ...x, found_via: "search: [problem] alternative" })),
  competition_verdict: "The gap holds: nobody found does exactly this.",
  constraint_check: c.constraint_check,
  corrected_scores: { ...c.scores, competition_gap: Math.max(1, c.scores.competition_gap - 1) },
  score_changes: [{ score: "competition_gap", why: "One more partial alternative turned up in search; the gap is real but narrower." }],
  verdict: "pass",
  kill_reasons: [],
  concerns: [],
  summary: "Survives adversarial review.",
  ...overrides,
});

const verifyOutputs: Record<string, unknown> = {
  [A.title]: verified(A),
  [D.title]: verified(D, {
    sources: D.evidence.map((e, i) => ({
      url: e.url,
      exists: true,
      actual_published_at: i === 0 ? "{{today-58d}}" : e.published_at,
      date_evidence: i === 0 ? "article byline (the scout had the update date)" : "first post timestamp",
      supports_claim: true,
      note: i === 0 ? "Real date is 8 days older than claimed; still within 90 days." : "Confirmed.",
    })),
    competition: [
      ...D.competition.map((x) => ({ ...x, found_via: "search: [problem] alternative" })),
      { name: "LayoutLingo (demo)", url: "https://layoutlingo.example.com", pricing: "$29/document", gap: "Claims to keep layouts; unclear for card-heavy rulebooks", found_via: "search: translate rulebook keep layout" },
    ],
    competition_verdict: "LayoutLingo now keeps layouts for $29 a document, and its showcase is a card-game rulebook. Not identical (no term glossary), but close.",
    corrected_scores: { demand_visibility: 3, structural_reason: 4, why_now_strength: 2, competition_gap: 1, solo_feasibility: 3, revenue_ceiling: 3 },
    score_changes: [
      { score: "demand_visibility", why: "Two of the three threads are the same publisher asking twice; one independent request." },
      { score: "structural_reason", why: "Layout tools now import InDesign files directly, so re-layout is cheaper than the researcher assumed." },
      { score: "why_now_strength", why: "The backer-survey change is seven months old, outside the 90-day window." },
      { score: "competition_gap", why: "LayoutLingo does layout-preserving translation at $29 a document, showcased on a rulebook." },
      { score: "revenue_ceiling", why: "Publishers translate once per game and LayoutLingo takes the cheap end; nearer $3k a month than $8k." },
    ],
    concerns: ["Will a publisher pay before their next print run? A question for the test, if this is revived."],
    summary: "Real demand, but LayoutLingo now does most of the job and the why-now is old. Weak, not fatal.",
  }),
  [B.title]: verified(B, {
    sources: [
      { url: B.evidence[0]!.url, exists: true, actual_published_at: "{{today-140d}}", date_evidence: "article byline", supports_claim: true, note: "The deadline was announced 140 days ago, not 20." },
      { url: B.evidence[1]!.url, exists: true, actual_published_at: "{{today-25d}}", date_evidence: "thread start", supports_claim: false, note: "The thread is about Word documents, not PDF forms." },
    ],
    summary: "Plausible idea, but the cited evidence is stale or off-topic.",
  }),
  [C.title]: verified(C, {
    verdict: "kill",
    kill_reasons: [
      {
        criterion: "already_served",
        reason: "A free, maintained converter already exports Palm OS memos to text and CSV for the same people.",
        evidence: [{ from: "page", url: "https://palmconvert.example.org", quote: "Export Palm OS memos to TXT and CSV, free, on modern Windows and macOS." }],
      },
    ],
    concerns: ["The audience may be too small to reach revenue within 90 days."],
    competition: [{ name: "PalmConvert (demo)", url: "https://palmconvert.example.org", pricing: "free", gap: "none", found_via: "search: palm memo export tool" }],
    competition_verdict: "Already well served by free tools.",
    summary: "Kill: already solved for free.",
  }),
};

const verifyEvents: Ev[] = [
  msg(500, "Writing the case for it first, then testing every claim."),
  tool(800, "web_fetch", "fetching every cited source"),
  tool(800, "web_search", "search: [problem] app"),
  tool(700, "web_search", "search: [problem] alternative"),
  usage(200, 24_000, 1_800, 0.11, 6),
  msg(600, "Checked dates on the pages themselves and re-checked each constraint."),
  tool(400, "file_write", "./output.json"),
  usage(200, 26_500, 3_100, 0.13, 8),
];

function write(name: string, body: unknown): void {
  writeFileSync(path.join(dir, `${name}.json`), `${JSON.stringify(body, null, 2)}\n`);
  console.log(`wrote fixtures/recordings/${name}.json`);
}

write("demo-scout", { version: 1, source: SOURCE, stage: "scout", model: "fake-model", events: scoutEvents, output: { shortlist, candidates: [A, D, B, C, E] } });
write("demo-scout-invalid", {
  version: 1,
  source: SOURCE,
  stage: "scout",
  model: "fake-model",
  events: scoutEvents.slice(0, 4),
  output: { shortlist, candidates: [{ ...A, evidence: A.evidence.map(({ published_at: _p, ...rest }) => rest) }, D, B] },
});
write("demo-verify", { version: 1, source: SOURCE, stage: "verify", model: "fake-model", events: verifyEvents, output: verified(A), outputsByKey: verifyOutputs });
write("demo-test-connection", {
  version: 1,
  source: SOURCE,
  stage: "test_connection",
  model: "fake-model",
  events: [msg(300, "Writing the file."), usage(100, 900, 20, 0.001, 1)],
  output: { ok: true },
});

// ───────────── M2: Concept + Assets for the SPEC section 10 seed (BaseCamp replacement) ─────────────

const GARMIN_THREAD = "https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/444467/basecamp-upgrade-for-apple-silicon";
const END_THREAD = "https://forums.garmin.com/apps-software/mac-windows-software/f/basecamp-mac/434619/the-end-is-nigh-for-basecamp-mac-users/2045683";
const UKGSER_THREAD = "https://www.ukgser.com/community/threads/garmin-basecamp-and-express-end-of-life-for-apple-silicon-macs.555149/";

const plan = (channels: string[]) => ({
  channels,
  min_visitors: 100,
  duration_days: 14,
  success: { signup_rate: 0.1, preorders: 5 },
  kill: { signup_rate_below: 0.03, after_visitors: 150 },
});

const conceptTrailShelf = {
  name: "TrailShelf",
  promise: "Your whole BaseCamp library — folders, lists, waypoints, routes and tracks — native on Apple Silicon Macs.",
  target_customer: "Mac owners with years of trip data in Garmin BaseCamp (motorcyclists, hikers, overlanders) facing the end of Rosetta.",
  where_customers_are: {
    threads: [
      { url: GARMIN_THREAD, title: "BaseCamp upgrade for Apple Silicon", platform: "Garmin Forums", published_at: "{{today-7d}}", why: "A Garmin rep says no further versions are planned; users ask what to do with their libraries." },
      { url: END_THREAD, title: "The end is nigh for BaseCamp Mac users", platform: "Garmin Forums", published_at: "{{today-20d}}", why: "Multi-page thread of users looking for a replacement that keeps their folder structure." },
      { url: UKGSER_THREAD, title: "Garmin BaseCamp and Express end of life for Apple Silicon Macs", platform: "UKGSER forum", published_at: "{{today-40d}}", why: "Adventure motorcyclists planning routes on Macs, asking for alternatives." },
    ],
    search_queries: ["basecamp alternative mac apple silicon", "basecamp replacement mac", "export basecamp library gpx folders", "basecamp rosetta"],
    marketplaces: [{ name: "Mac App Store", note: "Route planning category; no BaseCamp-library importer listed" }],
  },
  pricing: { model: "one_time", price_usd: 39, rationale: "A one-time purchase matches how BaseCamp users think about desktop tools; $39 is below paid route planners' yearly plans." },
  mvp: {
    features: ["Import a BaseCamp library export with folders and lists intact", "Browse and edit waypoints, routes, tracks", "Export GPX per list", "Send GPX to a connected Garmin device"],
    out_of_scope: ["Routing engine", "Map tiles beyond OpenStreetMap", "Windows"],
    dev_days: 9,
  },
  riskiest_assumption: { assumption: "The library export keeps the folder/list hierarchy in a parseable form.", derisk_in_one_day: "Export three real libraries and parse their hierarchy with a small script." },
  test_plan: plan(["Garmin Forums threads", "UKGSER forum", "search: basecamp alternative mac"]),
  differentiation: "The only option that imports the library with its folder structure; free tools import flat GPX files.",
};

const conceptWaypointFerry = {
  name: "Waypoint Ferry",
  promise: "One-time move of your BaseCamp collections into tidy, folder-shaped GPX files you can open anywhere.",
  target_customer: "BaseCamp users who already chose another planner but don't want to lose years of organized data.",
  where_customers_are: {
    threads: [{ url: END_THREAD, title: "The end is nigh for BaseCamp Mac users", platform: "Garmin Forums", published_at: "{{today-20d}}", why: "Several replies are about getting data out, not about a new planner." }],
    search_queries: ["export basecamp to gpx with folders", "move basecamp data to new mac"],
    marketplaces: [],
  },
  pricing: { model: "one_time", price_usd: 15, rationale: "A migration is used once; a low one-time price fits." },
  mvp: { features: ["Read a library export", "Write one GPX file per list, mirroring folders"], out_of_scope: ["Editing", "Device transfer"], dev_days: 4 },
  riskiest_assumption: { assumption: "People will pay for a one-time migration instead of exporting lists by hand.", derisk_in_one_day: "Count hand-export complaints in the threads; ask two users how many lists they have." },
  test_plan: plan(["Garmin Forums threads", "search: export basecamp to gpx"]),
  differentiation: "Narrow, cheap, and done in minutes; no new app to learn.",
};

const replyDraft = (answer: string) =>
  `${answer}\n\nDisclosure: I'm building a small native Mac tool for exactly this (importing a BaseCamp library with its folders and lists) — it isn't available yet, but there's a waitlist here if it's useful: {link}`;

const landingTrailShelf = {
  product_name: "TrailShelf",
  headline: "Keep your BaseCamp library when Rosetta goes away",
  headline_b: "A native Mac home for years of waypoints, routes and tracks",
  subheadline: "TrailShelf will import your BaseCamp library with its folders and lists intact, run natively on Apple Silicon, and send GPX to your Garmin device.",
  problem: "BaseCamp only runs on Apple Silicon Macs through Rosetta, and Apple has said macOS 27 is the last version to support it. Garmin has said no further BaseCamp versions are planned. Free tools can open GPX files, but they flatten the folder structure you built over the years.",
  benefits: [
    { title: "Your structure, kept", body: "Folders, lists and their contents are planned to come across as you organized them." },
    { title: "Native on Apple Silicon", body: "Built for current Macs, so it keeps working after Rosetta is gone." },
    { title: "Straight to your device", body: "Send routes and waypoints as GPX to a connected Garmin device." },
  ],
  how_it_works: ["Export your library from BaseCamp while it still runs.", "Open the export in TrailShelf.", "Browse, tidy up, and send lists to your device or export them as GPX."],
  faq: [
    { q: "Can I use it today?", a: "No. TrailShelf is in development. Join the waitlist and you will hear about it before launch." },
    { q: "Will it plan routes?", a: "Not at first. The first version focuses on keeping and moving your data." },
    { q: "Which devices will it work with?", a: "The plan is any device that accepts GPX files over USB. Specific models will be listed before launch." },
  ],
  works_with: ["Imports libraries exported from BaseCamp", "Exports standard GPX 1.1 files"],
  price: { amount_usd: 39, label: "$39 one-time" },
  fake_door: { enabled: true, button_label: "Reserve launch pricing" },
  waitlist_cta: "Join the waitlist",
  survey: ["What do you use today, and what is missing?", "What would make TrailShelf a must-have for you?", "What would you pay for it, one-time?"],
  meta_description: "TrailShelf: a native Apple Silicon Mac app in development to keep your BaseCamp library — folders, lists, waypoints, routes and tracks.",
  design: designOf("trailshelf"),
};

const kitTrailShelf = {
  threads: [
    {
      url: GARMIN_THREAD,
      title: "BaseCamp upgrade for Apple Silicon",
      platform: "Garmin Forums",
      published_at: "{{today-7d}}",
      why_relevant: "Users asking what to do now that no new version is planned.",
      reply_draft: replyDraft("Before anything else: export your whole library from BaseCamp now (File > Export) while it still runs under Rosetta, and keep a copy of the export somewhere safe. The export keeps your data even if the app stops working on a future macOS."),
    },
    {
      url: UKGSER_THREAD,
      title: "Garmin BaseCamp and Express end of life for Apple Silicon Macs",
      platform: "UKGSER forum",
      published_at: "{{today-40d}}",
      why_relevant: "Riders comparing alternatives for route planning on Macs.",
      reply_draft: replyDraft("For planning, people here seem happy with free web planners; for keeping your old trips organized, the safest step today is a full library export from BaseCamp plus GPX exports of your favourite lists."),
    },
  ],
  seo_article: {
    title: "BaseCamp on Apple Silicon: what happens after Rosetta, and how to keep your library",
    slug: "basecamp-apple-silicon-after-rosetta",
    target_queries: ["basecamp alternative mac apple silicon", "basecamp rosetta", "export basecamp library"],
    meta_description: "What the end of Rosetta means for BaseCamp on Mac, and the steps to keep your waypoints, routes and tracks.",
    markdown:
      "# BaseCamp on Apple Silicon: what happens after Rosetta\n\nApple has said macOS 27 is the last release to support Rosetta, and BaseCamp for Mac depends on it.\n\n## What to do now\n\n1. Export your full library from BaseCamp while it still runs.\n2. Export your most important lists as GPX files as a second copy.\n3. Keep both in a backed-up folder.\n\n## Free options that exist today\n\n- Desktop GPX editors can open and edit GPX files.\n- Web-based planners can import GPX tracks and routes.\n\nNone of them keeps BaseCamp's folder structure, which is why I am building a small native Mac tool for it. It is not available yet.\n",
  },
};

const landingWaypointFerry = {
  ...landingTrailShelf,
  product_name: "Waypoint Ferry",
  headline: "Move years of BaseCamp data into tidy GPX folders",
  headline_b: undefined,
  subheadline: "Waypoint Ferry will turn a BaseCamp library export into GPX files that mirror your folders and lists, in minutes.",
  benefits: [
    { title: "Folders mirrored", body: "One GPX file per list, in folders that match your library." },
    { title: "Opens anywhere", body: "Standard GPX works in most planners and devices." },
    { title: "Done once", body: "A small tool for a one-time move, not another app to learn." },
  ],
  price: { amount_usd: 15, label: "$15 one-time" },
  survey: ["Which planner did you move to?", "How many lists or folders do you have in BaseCamp?", "What would you pay to move them in one go?"],
  meta_description: "Waypoint Ferry: a tool in development to move a BaseCamp library into GPX files that mirror your folders.",
  design: designOf("waypoint-ferry"),
};

const kitWaypointFerry = { ...kitTrailShelf, threads: [kitTrailShelf.threads[0]!] };

const assetsEvents: Ev[] = [
  msg(500, "Reading the concept and the target threads."),
  tool(900, "web_fetch", GARMIN_THREAD),
  tool(900, "web_fetch", UKGSER_THREAD),
  usage(300, 31_000, 2_400, 0.15, 5),
  msg(700, "Writing honest copy: status line is part of the template; no claims about availability."),
  tool(500, "file_write", "./output.json"),
  usage(200, 33_500, 4_900, 0.19, 7),
];

const designWaypointFerry = {
  brief: {
    audience: "Detail-minded BaseCamp users who just want their data out in one clean move. They come from Garmin forum threads, a little tired of the topic, and they want to see exactly what they will get, with no fuss.",
    feeling: "Calm and precise: one move, nothing lost.",
    concept: "A Swiss-style spec page: a strict grid, one teal accent, and the conversion shown as a clean before and after.",
  },
  direction: "swiss",
  scheme: "light",
  accent: "#0b7285",
  texture: "none",
  logo_icon: "replace",
  kicker: "For BaseCamp libraries leaving the Mac",
  highlight: "tidy GPX folders",
  section_titles: { problem: "Why the move is hard by hand", benefits: "What Waypoint Ferry would do", how: "One export, one folder", faq: "Questions" },
  benefit_icons: ["folder-tree", "file-output", "check-check"],
  hero_visual: {
    frame: "card",
    title: "Library export",
    meta: "412 MB · 20 lists in 3 folders",
    blocks: [
      { type: "files", from: [{ name: "Library export.gdb", meta: "412 MB" }], to: [{ name: "Alps 2024/", meta: "3 GPX files" }, { name: "Scotland NC500/", meta: "5 GPX files" }, { name: "Local trails/", meta: "12 GPX files" }] },
      { type: "meter", label: "Lists mirrored", value: 100, caption: "20 of 20 lists, folder names kept", tone: "good" },
    ],
    caption: "One export in, one folder per list out",
  },
};

write("demo-design", {
  version: 1,
  source: SOURCE,
  stage: "design",
  model: "fake-model",
  events: [
    msg(400, "Reading the page copy, the concept and who is in the threads."),
    usage(300, 18_000, 900, 0.06, 2),
    msg(500, "Choosing the direction whose world fits the people in the threads, then the sketch of what the product would produce."),
    tool(300, "file_write", "./output.json"),
    usage(200, 19_400, 2_300, 0.08, 3),
  ],
  output: { design: designOf("trailshelf-studio") },
  outputsByKey: {
    '"product_name": "Waypoint Ferry"': { design: designWaypointFerry },
    '"product_name": "TrailShelf"': { design: designOf("trailshelf-studio") },
  },
});
write("demo-assets-dishonest", {
  version: 1,
  source: SOURCE,
  stage: "assets",
  model: "fake-model",
  events: assetsEvents.slice(0, 3),
  output: {
    landing: { ...landingTrailShelf, subheadline: "Trusted by 2,000+ riders. Only 50 spots left at launch pricing — download now." },
    distribution: kitTrailShelf,
  },
});

// ───────────── Pitches: the landing page each judged idea would have (first look) ─────────────

const faqNotBuilt = (name: string, who: string) => ({
  q: `Can I use ${name} today?`,
  a: `Not yet. ${name} is in development, and I'm first checking whether enough ${who} want it. People on the waitlist hear first if it launches.`,
});

const pitchChords = {
  landing: {
    product_name: "Capo Sheet",
    headline: "Change the key of a scanned chord chart in seconds",
    headline_b: "Stop retyping chord charts the night before rehearsal",
    subheadline: "Capo Sheet will read a scanned or photographed chord chart, move every chord to the key your singer needs, and give you a clean PDF to print, all on your own computer.",
    problem: "The worship leader sends Sunday's set on Thursday night: four scanned charts, two of them in a key nobody can sing. Transposing in your head works until the bridge. Retyping each chart into an app takes an hour you don't have, and the free site you used now wants a subscription.",
    benefits: [
      { title: "Scans and photos welcome", body: "Charts would be read from the PDF or photo you were sent, with no retyping." },
      { title: "Any key, cleanly", body: "Every chord, slash chord and capo note would move together, laid out like the original." },
      { title: "Stays on your computer", body: "Charts would be processed locally, so nothing is uploaded anywhere." },
    ],
    how_it_works: ["Drop in the scanned chart or a phone photo.", "Pick the key the singer needs, or a capo position.", "Print or share the clean PDF with the band."],
    faq: [
      faqNotBuilt("Capo Sheet", "volunteer musicians"),
      { q: "Will it read handwritten charts?", a: "The plan is printed charts first. Handwritten ones would be flagged for you to check rather than guessed." },
      { q: "What would it cost?", a: "The planned launch price is $19 once. Nothing is charged before launch; the button only reserves launch pricing." },
    ],
    works_with: ["Opens scanned PDFs and phone photos of chord charts", "Prints on Letter or A4"],
    price: { amount_usd: 19, label: "$19 one-time" },
    fake_door: { enabled: true, button_label: "Reserve launch pricing" },
    waitlist_cta: "Join the waitlist",
    survey: ["How do you transpose charts today?", "What would make Capo Sheet a must-have for your band?", "What would you pay for it, one-time?"],
    meta_description: "Capo Sheet is in development: transpose scanned chord charts offline, without retyping them.",
    design: {
      brief: {
        audience: "Volunteer church musicians, from teenagers to retirees, who get charts as scans on a weeknight and need them in another key by Sunday. Practical, a little rushed, wary of anything that looks complicated or subscription-shaped.",
        feeling: "Oh good, this is easy, and it won't take my evening.",
        concept: "A friendly music-stand page: soft paper, rounded cards and a handwritten note, with the hero showing a chart before and after the key change.",
      },
      direction: "soft",
      scheme: "light",
      accent: "#7048e8",
      accent_2: "#ffd43b",
      texture: "lines",
      logo_icon: "music",
      kicker: "For volunteer worship musicians",
      highlight: "in seconds",
      highlight_b: "night before rehearsal",
      section_titles: { problem: "Thursday night, four charts, wrong key", benefits: "What Capo Sheet would do", how: "Three steps before rehearsal", faq: "Questions from musicians" },
      benefit_icons: ["scan-line", "music", "lock"],
      hero_visual: {
        frame: "document",
        title: "Here I Am to Worship.pdf",
        meta: "Scanned chart · 2 pages",
        stamp: { text: "G → E", tone: "accent" },
        blocks: [
          { type: "compare", left: { label: "As sent", value: "G  D/F#  Em  C" }, right: { label: "For Sunday", value: "E  B/D#  C#m  A" }, verdict: "Every chord moved, slash chords kept", tone: "good" },
          { type: "checklist", items: [{ text: "Chords read from the scan", state: "done" }, { text: "Capo note updated", state: "done" }, { text: "One smudged chord to check", state: "flag" }] },
        ],
        caption: "A scanned chart moved from G to E",
      },
    },
  },
  digest: {
    tldr: "An offline tool that transposes scanned chord charts for volunteer church bands, now that the free transposer site went paid.",
    signals: [
      { text: "Volunteers ask how to transpose a scanned chart without retyping it, 12 days ago, still unanswered.", source_url: "https://qa.example.com/questions/transpose-scanned-chord-chart" },
      { text: "App reviews complain that every chord tool needs the chords typed in by hand.", source_url: "https://reviews.example.net/apps/chord-tools" },
      { text: "The most-used free transposer ended its free tier, leaving its users looking for a replacement.", source_url: "https://forum.example.org/worship-tech/threads/transposer-free-tier-ends" },
    ],
    why_now: "The free transposer went paid this quarter, and on-device text recognition is now good enough on ordinary laptops.",
    catch: "Volunteers may not pay even $19, and poor scans could make the chord reading unreliable.",
  },
};

const pitchRulebooks = {
  landing: {
    product_name: "Rulebook Relay",
    headline: "Translate your rulebook without redoing the layout",
    headline_b: "Your rulebook in six languages, same layout",
    subheadline: "Rulebook Relay will translate a print-ready rulebook with your game's own term glossary and pour the text back into the same pages, so you proofread instead of re-laying out.",
    problem: "The campaign funded and the stretch goal said French, German and Spanish. The agency quote came back per word plus layout fees, more than the print run. Generic translators break every callout box, and someone translated 'exhaust' three different ways on one page.",
    benefits: [
      { title: "Same pages, new language", body: "Text would flow back into your existing layout, callouts and icon rows included." },
      { title: "Your terms, every time", body: "A glossary would keep every keyword translated the same way across the book." },
      { title: "A proof to check", body: "You would get a proof PDF with every changed line marked, ready for a native reader." },
    ],
    how_it_works: ["Upload the print-ready rulebook and your term list.", "Pick the languages your backers asked for.", "Check the marked proof, then send it to print."],
    faq: [
      faqNotBuilt("Rulebook Relay", "publishers"),
      { q: "Does it replace a proofreader?", a: "No. A native speaker should still read the proof; the tool would do the translation and layout so that read is the only step left." },
      { q: "Which files would it take?", a: "The plan is print-ready PDFs and layout-tool exports. Unusual layouts would be flagged rather than guessed." },
    ],
    works_with: ["Takes print-ready PDF rulebooks", "Exports print-ready PDFs per language"],
    price: { amount_usd: 39, label: "$39 per language" },
    fake_door: { enabled: true, button_label: "Reserve launch pricing" },
    waitlist_cta: "Join the waitlist",
    survey: ["How do you translate rulebooks today?", "What would make Rulebook Relay a must-have?", "What would you pay per language?"],
    meta_description: "Rulebook Relay is in development: translate board-game rulebooks with a glossary and keep the layout.",
    design: {
      brief: {
        audience: "Indie board-game designers and tiny publishers, fresh from a crowdfunding campaign, who care how their rulebook looks and know exactly what a broken layout costs. Skeptical of machine translation, proud of their components.",
        feeling: "Someone who cares about rulebooks as much as I do made this.",
        concept: "An editorial page like a design-magazine feature on a beautiful rulebook, with the sketch showing a translated spread and its glossary.",
      },
      direction: "editorial",
      scheme: "light",
      accent: "#c2410c",
      texture: "grain",
      logo_icon: "languages",
      kicker: "For indie board-game publishers",
      highlight: "without redoing the layout",
      highlight_b: "same layout",
      section_titles: { problem: "The stretch goal that costs more than the print run", benefits: "What Rulebook Relay would do", how: "From one rulebook to six", faq: "Questions from publishers" },
      benefit_icons: ["layers", "book-marked", "file-check"],
      hero_visual: {
        frame: "document",
        title: "Rulebook · page 7 · French",
        meta: "From the English print PDF",
        blocks: [
          { type: "fields", rows: [{ label: "exhaust", value: "épuiser · 14 uses" }, { label: "ready", value: "prêt · 9 uses" }, { label: "round", value: "manche · 22 uses" }] },
          { type: "meter", label: "Layout kept", value: 96, caption: "2 callouts flagged for a look", tone: "good" },
        ],
        caption: "A translated page with its glossary terms held fixed",
      },
    },
  },
  digest: {
    tldr: "Layout-keeping rulebook translation for indie board-game publishers who promised more languages on crowdfunding.",
    signals: [
      { text: "Indie designers say translation plus re-layout costs more than their print run, 9 days ago.", source_url: "https://forum.example.org/game-designers/threads/translating-rulebooks-cost" },
      { text: "Designers ask for a tool that keeps the rulebook layout while translating.", source_url: "https://forum.example.org/game-designers/threads/localization-tools" },
    ],
    why_now: "Crowdfunding platforms added multi-language backer surveys, and machine translation now respects a glossary.",
    catch: "A competitor already keeps layouts for $29 a document, and Verify found the why-now is seven months old.",
  },
};

const pitchPalm = {
  landing: {
    product_name: "Memo Lift",
    headline: "Get decades of Palm memos out in one go",
    headline_b: "Your old Palm notes, readable again",
    subheadline: "Memo Lift will open an old Palm Desktop backup and export your memos, contacts and calendar as plain text, CSV and calendar files any modern app can read.",
    problem: "Twenty years of notes are sitting in a backup folder from your old PDA. The emulator you used dropped its export plugin last month, the desktop software won't install anymore, and the only advice in the forums is a chain of unmaintained tools.",
    benefits: [
      { title: "Memos as text", body: "Every memo would come out as its own text file, categories as folders." },
      { title: "Contacts and calendar too", body: "Contacts would export as CSV and vCard, the calendar as a standard calendar file." },
      { title: "Nothing leaves your machine", body: "The backup would be read locally; nothing is uploaded." },
    ],
    how_it_works: ["Point Memo Lift at your old backup folder.", "Pick what to export.", "Open the files in any notes, contacts or calendar app."],
    faq: [faqNotBuilt("Memo Lift", "former PDA users"), { q: "Which backups would it read?", a: "The plan is standard desktop backup folders. Damaged files would be reported, not guessed." }, { q: "What would it cost?", a: "The planned launch price is $12 once." }],
    works_with: ["Reads Palm Desktop backup folders", "Exports TXT, CSV, vCard and ICS"],
    price: { amount_usd: 12, label: "$12 one-time" },
    fake_door: { enabled: true, button_label: "Reserve launch pricing" },
    waitlist_cta: "Join the waitlist",
    survey: ["What have you tried to get your memos out?", "What would make Memo Lift a must-have?", "What would you pay for it, one-time?"],
    meta_description: "Memo Lift is in development: export memos, contacts and calendars from old Palm Desktop backups.",
    design: {
      brief: {
        audience: "Long-time PDA users and retro-computing fans with old backups, technical enough to find the files, tired of dead links and abandoned shareware.",
        feeling: "Finally, a tool that just reads the files.",
        concept: "A terminal page: the export shown as a command run on an old backup folder, phosphor green on black.",
      },
      direction: "terminal",
      scheme: "dark",
      accent: "#3fb950",
      texture: "scanlines",
      logo_icon: "archive",
      kicker: "For people with old Palm backups",
      highlight: "in one go",
      highlight_b: "readable again",
      section_titles: { problem: "The backup nothing opens", benefits: "What Memo Lift would export", how: "Three commands, figuratively", faq: "Questions" },
      benefit_icons: ["file-text", "users", "lock"],
      hero_visual: {
        frame: "window",
        title: "memo-lift ~/Backups/Palm",
        blocks: [{ type: "files", from: [{ name: "MemoDB.pdb", meta: "1.2 MB" }, { name: "AddressDB.pdb", meta: "340 KB" }], to: [{ name: "Memos/", meta: "1,184 files" }, { name: "contacts.csv", meta: "412 rows" }] }],
        caption: "An old backup exported to everyday formats",
      },
    },
  },
  digest: {
    tldr: "A converter that exports memos, contacts and calendars from old Palm Desktop backups into modern formats.",
    signals: [
      { text: "The emulator people used to read their backups dropped its export plugin, 30 days ago.", source_url: "https://retro.example.org/threads/palm-emulator-drops-export" },
      { text: "Users ask how to export their Palm memos, 45 days ago.", source_url: "https://qa.example.com/questions/export-palm-memos" },
    ],
    why_now: "A popular emulator dropped its export plugin last month.",
    catch: "Verify found a free, maintained converter that already exports Palm memos to text and CSV.",
  },
};

const pitchBaseCamp = {
  landing: landingTrailShelf,
  digest: {
    tldr: "A native Apple Silicon Mac app that keeps a BaseCamp library, folders and all, before macOS drops Rosetta.",
    signals: [
      { text: "A Garmin rep says no further BaseCamp versions are planned; users ask what to do with their libraries.", source_url: GARMIN_THREAD },
      { text: "A multi-page thread of Mac users looking for a replacement that keeps their folder structure.", source_url: END_THREAD },
      { text: "Adventure riders planning routes on Macs ask for alternatives.", source_url: UKGSER_THREAD },
    ],
    why_now: "Apple says macOS 27 is the last release with Rosetta, and BaseCamp for Mac depends on it.",
    catch: "Free tools already open GPX files, so it only wins if people care about keeping their folder structure.",
  },
};

write("demo-pitch", {
  version: 1,
  source: SOURCE,
  stage: "pitch",
  model: "fake-model",
  events: [
    msg(400, "Reading the research, the review and the sources."),
    usage(300, 16_000, 800, 0.05, 2),
    msg(500, "Picking the product for the people in those threads, then the page and its art direction."),
    tool(300, "file_write", "./output.json"),
    usage(200, 17_200, 3_400, 0.09, 3),
  ],
  output: pitchChords,
  outputsByKey: {
    [A.title]: pitchChords,
    [D.title]: pitchRulebooks,
    [C.title]: pitchPalm,
    BaseCamp: pitchBaseCamp,
  },
});

// Going deeper on Capo Sheet: its concept keeps the pitched product, and its test page starts from the pitch page.
const QA_THREAD = "https://qa.example.com/questions/transpose-scanned-chord-chart";
const conceptCapoSheet = {
  name: "Capo Sheet",
  promise: "Change the key of a scanned chord chart in seconds, offline, without retyping it.",
  target_customer: "Volunteer church musicians who get chord charts as scans or photos and need them in another key by Sunday.",
  where_customers_are: {
    threads: [
      { url: QA_THREAD, title: "Transpose a scanned chord chart without retyping?", platform: "Q&A site", published_at: "{{today-12d}}", why: "Volunteers asking exactly this, still unanswered." },
      { url: "https://forum.example.org/worship-tech/threads/transposer-free-tier-ends", title: "Free transposer ends free tier", platform: "Worship-tech forum", published_at: "{{today-35d}}", why: "Users of the free site looking for a replacement." },
    ],
    search_queries: ["transpose chord chart pdf", "transpose scanned chords", "change key of chord sheet"],
    marketplaces: [],
  },
  pricing: { model: "one_time", price_usd: 19, rationale: "Volunteers buy once; $19 is below a year of the subscription transposers." },
  mvp: { features: ["Read printed chord charts from PDF or photo", "Transpose to any key or capo position", "Export a clean PDF"], out_of_scope: ["Handwritten charts", "Lyrics editing", "Mobile app"], dev_days: 8 },
  riskiest_assumption: { assumption: "Chord symbols can be read reliably from typical church scans.", derisk_in_one_day: "Run on-device text recognition on 20 real scans and count misread chords." },
  test_plan: plan(["Q&A thread on transposing scans", "Worship-tech forum", "search: transpose chord chart pdf"]),
  differentiation: "Reads the scan you were sent; the others need the chords typed in.",
};
const landingCapoSheet = { ...pitchChords.landing, faq: [...pitchChords.landing.faq] };
const kitCapoSheet = {
  threads: [
    {
      url: QA_THREAD,
      title: "Transpose a scanned chord chart without retyping?",
      platform: "Q&A site",
      published_at: "{{today-12d}}",
      why_relevant: "The exact question, still unanswered.",
      reply_draft:
        "If the scan is clean, a free OCR tool can turn it into text you paste into a transposer, but expect to fix slash chords by hand. A capo is the zero-effort answer when the new key is a few semitones up.\n\nDisclosure: I'm building a small offline tool that transposes scanned charts directly. It isn't available yet; there's a waitlist if it helps: {link}",
    },
  ],
  seo_article: {
    title: "How to transpose a scanned chord chart without retyping it",
    slug: "transpose-scanned-chord-chart",
    target_queries: ["transpose chord chart pdf", "transpose scanned chords"],
    meta_description: "Three ways to change the key of a scanned chord chart, from a capo to OCR, and what each one costs you in time.",
    markdown:
      "# How to transpose a scanned chord chart\n\n## Use a capo\n\nIf the new key is higher, a capo keeps the shapes you know.\n\n## OCR, then a transposer\n\nFree OCR tools can turn a clean scan into text. Paste it into any free transposer and fix the slash chords by hand.\n\n## Retype it\n\nSlow, but reliable for one chart.\n\nDisclosure: I'm building Capo Sheet, a small offline tool for this. It is in development and not available yet.\n",
  },
};

write("demo-concept", {
  version: 1,
  source: SOURCE,
  stage: "concept",
  model: "fake-model",
  events: [
    msg(500, "Reading the verified opportunity and its sources."),
    tool(900, "web_fetch", GARMIN_THREAD),
    tool(900, "web_fetch", END_THREAD),
    usage(300, 28_000, 2_100, 0.13, 4),
    msg(600, "Two distinct wedges: an ongoing native library app, and a cheap one-time migration."),
    tool(400, "file_write", "./output.json"),
    usage(200, 30_200, 4_400, 0.17, 6),
  ],
  output: { concepts: [conceptTrailShelf, conceptWaypointFerry] },
  // Going deeper on the chord transposer's pitch: concept 1 is the pitched product.
  outputsByKey: { [A.title]: { concepts: [conceptCapoSheet] } },
});
write("demo-assets", {
  version: 1,
  source: SOURCE,
  stage: "assets",
  model: "fake-model",
  events: assetsEvents,
  output: { landing: landingTrailShelf, distribution: kitTrailShelf },
  outputsByKey: {
    '"name": "Capo Sheet"': { landing: landingCapoSheet, distribution: kitCapoSheet },
    '"name": "Waypoint Ferry"': { landing: landingWaypointFerry, distribution: kitWaypointFerry },
    '"name": "TrailShelf"': { landing: landingTrailShelf, distribution: kitTrailShelf },
  },
});

// ───────────── Audit: a second agent reads a test page before you approve it ─────────────

const auditTrailShelf = {
  summary:
    "The page is honest and clearly a test: the notice is on the first screen and the price is framed as planned. One line slips into the present tense about compatibility the product doesn't have yet; fix it before publishing.",
  design_fit: {
    verdict: "made_for_it",
    notes: "Contour paper, mono route-card labels and the folder tree speak to riders who planned trips in BaseCamp for years; the hero shows exactly what they fear losing.",
  },
  issues: [
    {
      severity: "medium",
      area: "honesty",
      quote: "Built for current Macs, so it keeps working after Rosetta is gone.",
      file: "index.html",
      problem: "Present tense: it reads as if a built app already runs on current Macs.",
      notes: "Use the conditional the rest of the page uses, e.g. \"Would be built for current Macs, so it would keep working after Rosetta is gone.\"",
    },
    {
      severity: "low",
      area: "design",
      quote: "Sketch of the idea · the folders come across the way you built them",
      file: "index.html",
      problem: "The caption is small and grey under a convincing library window; a quick reader may take the sketch for a screenshot.",
      notes: "Keep the caption, and consider labelling the window itself (\"sketch\") so it reads as an illustration at a glance.",
    },
  ],
};

write("demo-audit", {
  version: 1,
  source: SOURCE,
  stage: "audit",
  model: "fake-model",
  events: [
    msg(400, "Reading index.html, style.css and shelf.js, then the visible text as a visitor would."),
    tool(300, "file_read", "./page/index.html"),
    tool(200, "file_read", "./page/shelf.js"),
    usage(300, 21_000, 700, 0.07, 3),
    msg(400, "Checking every claim against what exists today, every third-party name, and how the disclosures read."),
    tool(300, "file_write", "./output.json"),
    usage(200, 22_500, 1_500, 0.08, 4),
  ],
  output: auditTrailShelf,
});
