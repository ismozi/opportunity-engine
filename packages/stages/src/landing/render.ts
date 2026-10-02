import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { repoRoot, type LandingCopy, type Settings } from "@oe/core";

/**
 * Renders a landing page from agent-written copy into static files. Honest by construction: the status line, the
 * unticked consent checkbox (CASL), the fake-door disclosure and the privacy page come from this template, and every
 * piece of copy is HTML-escaped (agent output is untrusted — a prompt-injected agent must not be able to add markup
 * or scripts).
 */

export const FAKE_DOOR_DISCLOSURE = "Not available yet. Join the waitlist and get launch pricing.";
export const STATUS_LINE = "In development — not available yet. Join the waitlist to hear when it launches.";

export interface SiteInput {
  testId: string;
  /** Edge Worker base URL; null renders a preview that sends nothing. */
  edgeUrl: string | null;
  landing: LandingCopy;
  operator: Settings["operator"];
  /** Public URL once known (canonical link). */
  siteUrl?: string | null;
  preview?: boolean;
}

export type SiteFiles = Record<string, string>;

export function esc(value: unknown): string {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function staticFile(name: string): string {
  return readFileSync(path.join(repoRoot(), "packages", "stages", "src", "landing", "static", name), "utf8");
}

export function operatorMissing(op: Settings["operator"]): string[] {
  const missing: string[] = [];
  if (!op.name.trim()) missing.push("name");
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(op.email.trim())) missing.push("contact email");
  if (op.mailingAddress.trim().length < 10) missing.push("mailing address");
  return missing;
}

/** CASL express-consent wording: purpose, who is asking, how to reach them, and that consent can be withdrawn. */
export function consentText(productName: string, op: Settings["operator"]): string {
  const who = op.brand.trim() ? `${op.brand.trim()} (${op.name.trim()})` : op.name.trim() || "[your name]";
  return `Yes, email me about ${productName}: launch news and at most a couple of follow-up questions. Sent by ${who}, ${op.mailingAddress.trim() || "[mailing address]"}, ${op.email.trim() || "[contact email]"}. I can unsubscribe at any time.`;
}

export function consentHash(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 32);
}

function csp(edgeUrl: string | null, forHeaders: boolean): string {
  const connect = edgeUrl ? new URL(edgeUrl).origin : "'none'";
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self'",
    "img-src 'self' data:",
    `connect-src ${connect}`,
    "form-action 'none'",
    "base-uri 'none'",
    ...(forHeaders ? ["frame-ancestors 'none'"] : []),
  ].join("; ");
}

function head(title: string, description: string, input: SiteInput): string {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta http-equiv="Content-Security-Policy" content="${esc(csp(input.edgeUrl, false))}">
<meta name="referrer" content="strict-origin-when-cross-origin">
${input.siteUrl ? `<link rel="canonical" href="${esc(input.siteUrl)}">\n` : ""}<link rel="stylesheet" href="assets/style.css">
</head>`;
}

function bodyOpen(input: SiteInput, extra: Record<string, string> = {}): string {
  const attrs = { "data-test": input.testId, "data-edge": input.edgeUrl ?? "", ...extra };
  return `<body ${Object.entries(attrs)
    .map(([k, v]) => `${k}="${esc(v)}"`)
    .join(" ")}>
${input.preview ? `<div class="preview-banner">Preview — not published. Forms and analytics are disabled.</div>\n` : ""}<div class="status" role="status">${esc(STATUS_LINE)}</div>`;
}

function footer(input: SiteInput): string {
  const op = input.operator;
  const who = op.brand.trim() || op.name.trim() || "[your name]";
  return `<footer class="wrap small">
  <p>${esc(input.landing.product_name)} is a product in development by ${esc(who)}, ${esc(op.mailingAddress.trim() || "[mailing address]")}. Contact: <a href="mailto:${esc(op.email.trim())}">${esc(op.email.trim() || "[contact email]")}</a>.</p>
  <p>This page measures interest before the product is built. It uses no cookies. <a href="privacy.html">Privacy</a> · <a href="your-data.html">Unsubscribe or delete your data</a></p>
</footer>
<script src="assets/app.js"></script>
</body>
</html>
`;
}

function indexHtml(input: SiteInput): string {
  const l = input.landing;
  const consent = consentText(l.product_name, input.operator);
  const benefits = l.benefits.map((b) => `<li><strong>${esc(b.title)}</strong>${esc(b.body)}</li>`).join("\n      ");
  const steps = l.how_it_works.map((s) => `<li>${esc(s)}</li>`).join("\n      ");
  const faq = l.faq.map((f) => `<dt>${esc(f.q)}</dt><dd>${esc(f.a)}</dd>`).join("\n      ");
  const survey = l.survey
    .map((q, i) => `<label>${esc(q)}<textarea name="q${i + 1}" maxlength="1000"></textarea></label>`)
    .join("\n        ");
  const worksWith = l.works_with.length
    ? `<section>
    <h2>Compatibility</h2>
    <ul>
      ${l.works_with.map((w) => `<li>${esc(w)}</li>`).join("\n      ")}
    </ul>
    <p class="small">Other product names are mentioned only to describe compatibility. This project is not affiliated with or endorsed by their owners.</p>
  </section>`
    : "";
  const fakeDoor = l.fake_door.enabled
    ? `<button class="btn ghost" id="fake-door" type="button" data-price="${esc(l.price.amount_usd)}">${esc(l.fake_door.button_label)} · ${esc(l.price.label)}</button>`
    : "";
  return `${head(`${l.product_name} — ${l.headline}`, l.meta_description, input)}
${bodyOpen(input, { "data-headline-b": l.headline_b ?? "", "data-consent-hash": consentHash(consent) })}
<header class="wrap"><div class="brand">${esc(l.product_name)}</div></header>
<main class="wrap">
  <section class="hero">
    <h1 id="headline">${esc(l.headline)}</h1>
    <p class="sub">${esc(l.subheadline)}</p>
    <div class="ctas">
      <a class="btn primary" href="#waitlist" data-cta="hero">${esc(l.waitlist_cta)}</a>
      ${fakeDoor}
    </div>
    <p class="fakedoor-note" id="fake-door-note" hidden>${esc(FAKE_DOOR_DISCLOSURE)}</p>
  </section>
  <section>
    <h2>The problem</h2>
    <p>${esc(l.problem)}</p>
  </section>
  <section>
    <h2>What it will do</h2>
    <ul class="benefits">
      ${benefits}
    </ul>
  </section>
  <section>
    <h2>How it will work</h2>
    <ol>
      ${steps}
    </ol>
  </section>
  ${worksWith}
  <section>
    <h2>Planned pricing</h2>
    <p>${esc(l.price.label)} at launch. Nothing is for sale yet, and joining the waitlist is free.</p>
  </section>
  <section class="waitlist" id="waitlist">
    <h2>Join the waitlist</h2>
    <p class="fakedoor-note" id="fake-door-note-2" hidden>${esc(FAKE_DOOR_DISCLOSURE)}</p>
    <form id="signup" novalidate>
      <label>Email<input type="email" name="email" autocomplete="email" required maxlength="254"></label>
      <label class="consent"><input type="checkbox" name="consent" value="yes"><span>${esc(consent)}</span></label>
      <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
      <button class="btn primary" type="submit" data-cta="signup">${esc(l.waitlist_cta)}</button>
      <p class="msg" id="signup-msg" role="alert"></p>
    </form>
    <p class="msg" id="joined" role="status" hidden></p>
    <form id="survey" hidden novalidate>
      <h3>Three quick questions (optional)</h3>
        ${survey}
      <button class="btn primary" type="submit">Send answers</button>
      <p class="msg" id="survey-msg" role="alert"></p>
    </form>
    <p id="manage" class="small" hidden>Changed your mind? <a id="manage-link" href="your-data.html">Unsubscribe or delete your data</a>.</p>
  </section>
  <section>
    <h2>Questions</h2>
    <dl class="faq">
      ${faq}
    </dl>
  </section>
</main>
${footer(input)}`;
}

function privacyHtml(input: SiteInput, today: string): string {
  const op = input.operator;
  const name = op.name.trim() || "[your name]";
  const email = op.email.trim() || "[contact email]";
  return `${head(`Privacy — ${input.landing.product_name}`, `How ${input.landing.product_name} handles your information`, input)}
${bodyOpen(input)}
<main class="wrap">
  <h1>Privacy</h1>
  <p class="small">Last updated ${esc(today)}. This page is about the waitlist test for ${esc(input.landing.product_name)}.</p>
  <h2>Who is responsible</h2>
  <p>${esc(name)}${op.brand.trim() ? ` (${esc(op.brand.trim())})` : ""}, ${esc(op.mailingAddress.trim() || "[mailing address]")}. Contact and person in charge of the protection of personal information: <a href="mailto:${esc(email)}">${esc(email)}</a>.</p>
  <h2>What is collected</h2>
  <ul>
    <li><strong>If you join the waitlist:</strong> your email address, the time you agreed to receive emails, and the wording you agreed to.</li>
    <li><strong>If you answer the survey:</strong> your answers.</li>
    <li><strong>For everyone:</strong> anonymous usage events — page views, how far you scroll, which buttons you click, the site that sent you, campaign tags in the link, and your country (from the network, never a precise location). To count visitors without cookies, an anonymous code is derived from your connection and browser together with a secret that changes every day; your IP address and browser details are not stored, and the code cannot be traced back to you.</li>
  </ul>
  <p>This site sets no cookies and uses no third-party trackers or ads.</p>
  <h2>Why</h2>
  <p>To measure whether people want this product before building it, and — only if you agreed — to email you about its launch and ask at most a couple of follow-up questions. Your information is never sold. Your email address is never given to an AI model; survey answers may be summarized by one, with nothing that identifies you.</p>
  <h2>Where it is stored</h2>
  <p>On Cloudflare's servers (which may be outside Canada) and on the developer's own computer.</p>
  <h2>How long</h2>
  <p>Anonymous usage events are kept until the test ends. If the product is not built, waitlist emails and survey answers are deleted within 30 days of that decision. If it launches, your email is kept until you unsubscribe.</p>
  <h2>Your rights</h2>
  <p>You can unsubscribe at any time, and you can ask to see, correct or delete your information. Use the <a href="your-data.html">your data</a> page or email <a href="mailto:${esc(email)}">${esc(email)}</a>.</p>
</main>
${footer(input)}`;
}

function yourDataHtml(input: SiteInput): string {
  return `${head(`Your data — ${input.landing.product_name}`, "Unsubscribe or delete your data", input)}
${bodyOpen(input)}
<main class="wrap">
  <h1>Your data</h1>
  <section id="with-token" hidden>
    <h2>From your signup link</h2>
    <p><button class="btn ghost" id="unsubscribe-btn" type="button">Unsubscribe</button> <button class="btn primary" id="delete-btn" type="button">Delete my data</button></p>
    <p class="msg" id="token-msg" role="status"></p>
  </section>
  <section>
    <h2>Delete by email address</h2>
    <form id="delete-by-email" novalidate>
      <label>Email you signed up with<input type="email" name="email" autocomplete="email" required maxlength="254"></label>
      <button class="btn primary" type="submit">Delete my data</button>
      <p class="msg" id="email-msg" role="status"></p>
    </form>
    <p class="small">Deletion removes your email address and survey answers. You can also email ${esc(input.operator.email.trim() || "[contact email]")}.</p>
  </section>
</main>
${footer(input)}`;
}

/** Cloudflare Pages security headers. */
function headersFile(input: SiteInput): string {
  return `/*
  Content-Security-Policy: ${csp(input.edgeUrl, true)}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()
`;
}

export function renderSite(input: SiteInput, now: Date = new Date()): SiteFiles {
  const today = now.toISOString().slice(0, 10);
  return {
    "index.html": indexHtml(input),
    "privacy.html": privacyHtml(input, today),
    "your-data.html": yourDataHtml(input),
    "assets/app.js": staticFile("app.js"),
    "assets/style.css": staticFile("style.css"),
    _headers: headersFile(input),
    "robots.txt": "User-agent: *\nAllow: /\n",
  };
}

export const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
};

/** UTM-tagged link for a thread reply (SPEC stage 4: "UTM-tagged links for each thread and channel"). */
export function utmLink(siteUrl: string, opts: { source: string; medium: string; campaign: string; content?: string }): string {
  const u = new URL(siteUrl);
  const slug = (s: string) =>
    s
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 40) || "unknown";
  u.searchParams.set("utm_source", slug(opts.source));
  u.searchParams.set("utm_medium", slug(opts.medium));
  u.searchParams.set("utm_campaign", slug(opts.campaign));
  if (opts.content) u.searchParams.set("utm_content", slug(opts.content));
  return u.toString();
}
