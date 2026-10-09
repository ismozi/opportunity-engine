import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { isLandingIcon, type Direction, type HeroVisual, type LandingDesign, type LandingInput, type Settings } from "@oe/core";
import { pageCsp } from "./csp";
import { esc, icon } from "./html";
import { DIRECTION_SPECS, LEGACY_DIRECTION, TEXTURE_FILES, fontFaceCss, fontFiles, palette, preloadFont, readStatic, schemeFor, tokensCss } from "./theme";
import { renderVisual } from "./visual";

export { esc } from "./html";

/**
 * Renders a landing page from agent-written copy and art direction into static files. Honest by construction: the
 * status line, the unticked consent checkbox (CASL), the fake-door disclosure, the "concept sketch" label and the
 * privacy page come from this template, and every piece of copy is HTML-escaped (agent output is untrusted — a
 * prompt-injected agent must not be able to add markup, styles or scripts). The design only selects from what the
 * template implements: a direction's stylesheet, validated colors turned into tokens, bundled fonts and icons.
 */

export const FAKE_DOOR_DISCLOSURE = "Not available yet. Join the waitlist and get launch pricing.";
export const STATUS_LINE = "In development — not available yet. Join the waitlist to hear when it launches.";

export interface SiteInput {
  testId: string;
  /** Edge Worker base URL; null renders a preview that sends nothing. */
  edgeUrl: string | null;
  landing: LandingInput;
  operator: Settings["operator"];
  /** Public URL once known (canonical link). */
  siteUrl?: string | null;
  preview?: boolean;
}

/** Text files as strings, fonts as bytes. */
export type SiteFiles = Record<string, string | Buffer>;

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

/** The CSP for a page's meta tag (frame-ancestors is header-only); the real policy is the response header. */
function metaCsp(edgeUrl: string | null): string {
  return pageCsp({ edgeUrl, frameAncestors: "'none'" }).replace(/; frame-ancestors [^;]+$/, "");
}

// ─────────────────────────── design ───────────────────────────

export type ResolvedDesign = LandingDesign & { legacy: boolean };

/**
 * The design a page renders with. Bundles written before art direction existed get a plain Swiss page whose sketch
 * lists the planned features as open checkboxes.
 */
export function resolveDesign(l: LandingInput): ResolvedDesign {
  if (l.design) return { ...l.design, scheme: schemeFor(l.design.direction, l.design.scheme), legacy: false };
  return {
    legacy: true,
    brief: { audience: "", feeling: "", concept: "" },
    direction: LEGACY_DIRECTION,
    scheme: "light",
    accent: "#1f5f4a",
    texture: "none",
    logo_icon: "box",
    kicker: "",
    section_titles: { problem: "The problem", benefits: "What it will do", how: "How it will work", faq: "Questions" },
    benefit_icons: l.benefits.map(() => "circle-check"),
    hero_visual: {
      frame: "card",
      title: l.product_name,
      meta: "Planned features",
      blocks: [{ type: "checklist", items: l.benefits.slice(0, 5).map((b) => ({ text: b.title, state: "todo" as const })) }],
    },
  };
}

/** The headline with the highlighted phrase (if it is really in the headline) wrapped for the accent style. */
function headlineHtml(text: string, phrase: string | null | undefined): string {
  const at = phrase ? text.indexOf(phrase) : -1;
  if (!phrase || at < 0) return esc(text);
  return `${esc(text.slice(0, at))}<em class="hl">${esc(phrase)}</em>${esc(text.slice(at + phrase.length))}`;
}

function lengthClass(...texts: Array<string | undefined>): string {
  const n = Math.max(...texts.map((t) => (t ?? "").length));
  return n <= 34 ? "len-s" : n <= 60 ? "len-m" : n <= 86 ? "len-l" : "len-xl";
}

const logo = (d: ResolvedDesign) => (isLandingIcon(d.logo_icon) ? d.logo_icon : undefined);
const brandMark = (d: ResolvedDesign) => `<span class="mark" aria-hidden="true">${icon(logo(d), "box")}</span>`;

/** Favicon: the logo icon on the accent color. */
function faviconSvg(d: ResolvedDesign): string {
  const p = palette(d.direction, d.scheme, d.accent, d.accent_2);
  const body = icon(logo(d), "box")
    .replace(/^<svg[^>]*>/, "")
    .replace(/<\/svg>$/, "");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="${p.accent}"/><g transform="translate(5 5) scale(0.9167)" fill="none" stroke="${p["on-accent"]}" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">${body}</g></svg>\n`;
}

// ─────────────────────────── pages ───────────────────────────

function head(title: string, description: string, input: SiteInput, d: ResolvedDesign): string {
  const p = palette(d.direction, d.scheme, d.accent, d.accent_2);
  return `<!doctype html>
<html lang="en" data-direction="${d.direction}" data-scheme="${d.scheme}" data-texture="${d.texture}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<meta property="og:type" content="website">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta name="twitter:card" content="summary">
<meta name="theme-color" content="${p.paper}">
<meta name="color-scheme" content="${d.scheme}">
<meta http-equiv="Content-Security-Policy" content="${esc(metaCsp(input.edgeUrl))}">
<meta name="referrer" content="strict-origin-when-cross-origin">
${input.siteUrl ? `<link rel="canonical" href="${esc(input.siteUrl)}">\n` : ""}<link rel="icon" href="assets/icon.svg" type="image/svg+xml">
<link rel="preload" href="assets/fonts/${preloadFont(d.direction)}" as="font" type="font/woff2" crossorigin>
<link rel="stylesheet" href="assets/style.css">
</head>`;
}

function bodyOpen(input: SiteInput, d: ResolvedDesign, page: "home" | "privacy" | "your-data", extra: Record<string, string> = {}): string {
  const attrs = { "data-test": input.testId, "data-edge": input.edgeUrl ?? "", ...extra };
  const cta = page === "home" ? `<a class="mast-cta" href="#waitlist" data-cta="nav">` : `<a class="mast-cta" href="index.html#waitlist">`;
  return `<body ${Object.entries(attrs)
    .map(([k, val]) => `${k}="${esc(val)}"`)
    .join(" ")}>
<a class="skip" href="#main">Skip to content</a>
${input.preview ? `<div class="preview-banner">Preview — not published. Forms and analytics are disabled.</div>\n` : ""}<div class="status" role="status"><span class="status-dot" aria-hidden="true"></span><span class="status-text">${esc(STATUS_LINE)}</span></div>
<header class="mast">
  <div class="wrap mast-in">
    <a class="brand" href="index.html">${brandMark(d)}<span class="brand-name">${esc(input.landing.product_name)}</span></a>
    <span class="mast-status">In development</span>
    ${cta}${esc(input.landing.waitlist_cta)}</a>
  </div>
</header>`;
}

function footer(input: SiteInput, d: ResolvedDesign): string {
  const op = input.operator;
  const who = op.brand.trim() || op.name.trim() || "[your name]";
  return `<footer class="foot">
  <div class="wrap foot-in">
    <p class="foot-brand">${brandMark(d)}<span>${esc(input.landing.product_name)}</span></p>
    <div class="foot-text">
      <p>${esc(input.landing.product_name)} is a product in development by ${esc(who)}, ${esc(op.mailingAddress.trim() || "[mailing address]")}. Contact: <a href="mailto:${esc(op.email.trim())}">${esc(op.email.trim() || "[contact email]")}</a>.</p>
      <p>This page measures interest before the product is built. It uses no cookies. <a href="privacy.html">Privacy</a> · <a href="your-data.html">Unsubscribe or delete your data</a></p>
    </div>
  </div>
</footer>
<script src="assets/app.js"></script>
</body>
</html>
`;
}

function secHead(n: number, id: string, title: string): string {
  return `<header class="sec-head"><span class="sec-n" aria-hidden="true">${String(n).padStart(2, "0")}</span><h2 id="${id}">${esc(title)}</h2></header>`;
}

function indexHtml(input: SiteInput, d: ResolvedDesign): string {
  const l = input.landing;
  const consent = consentText(l.product_name, input.operator);
  const letter = (i: number) => String.fromCharCode(66 + i); // B, C, … (the hero sketch is A)
  const benefits = l.benefits
    .map((b, i) => {
      const name = d.benefit_icons[i];
      return `<li class="card" data-n="${String(i + 1).padStart(2, "0")}" data-letter="${letter(i)}">
          <span class="card-ic" aria-hidden="true">${icon(name && isLandingIcon(name) ? name : undefined, "circle-check")}</span>
          <h3>${esc(b.title)}</h3>
          <p>${esc(b.body)}</p>
        </li>`;
    })
    .join("\n        ");
  const steps = l.how_it_works.map((s, i) => `<li class="step"><span class="step-n" aria-hidden="true">${i + 1}</span><p>${esc(s)}</p></li>`).join("\n        ");
  const faq = l.faq
    .map((f, i) => `<details class="qa"${i === 0 ? " open" : ""}><summary><span class="q">${esc(f.q)}</span>${icon("plus", "plus", "ic qa-ic")}</summary><div class="a"><p>${esc(f.a)}</p></div></details>`)
    .join("\n        ");
  const survey = l.survey.map((q, i) => `<label class="field">${esc(q)}<textarea name="q${i + 1}" maxlength="1000"></textarea></label>`).join("\n          ");
  const worksWith = l.works_with.length
    ? `<section class="sec compat" aria-labelledby="compat-h">
    <div class="wrap">
      <h2 class="compat-h" id="compat-h">Compatibility</h2>
      <ul class="chips">
        ${l.works_with.map((w) => `<li>${icon("check")}<span>${esc(w)}</span></li>`).join("\n        ")}
      </ul>
      <p class="fine">Other product names are mentioned only to describe compatibility. This project is not affiliated with or endorsed by their owners.</p>
    </div>
  </section>`
    : "";
  const fakeDoor = l.fake_door.enabled
    ? `<button class="btn btn-ghost" id="fake-door" type="button" data-price="${esc(l.price.amount_usd)}">${esc(l.fake_door.button_label)}<span class="btn-price">${esc(l.price.label)}</span></button>`
    : "";
  const headlineB = l.headline_b ? `<span class="hv" data-variant="b" hidden>${headlineHtml(l.headline_b, d.highlight_b)}</span>` : "";
  const ticker =
    d.direction === "poster" ? `\n  <div class="ticker" aria-hidden="true"><div class="ticker-track">${`<span>${esc(l.product_name)}</span><span>${esc(d.kicker || l.waitlist_cta)}</span>`.repeat(6)}</div></div>` : "";
  let n = 0;
  return `${head(`${l.product_name} — ${l.headline}`, l.meta_description, input, d)}
${bodyOpen(input, d, "home", { "data-consent-hash": consentHash(consent) })}
<main id="main">
  <section class="hero" aria-labelledby="headline">
    <div class="hero-bg" aria-hidden="true"></div>
    <div class="wrap hero-grid">
      <div class="hero-copy">
        ${d.kicker ? `<p class="kicker"><span class="kicker-mark" aria-hidden="true"></span>${esc(d.kicker)}</p>` : ""}
        <h1 id="headline" class="${lengthClass(l.headline, l.headline_b)}"><span class="hv" data-variant="a">${headlineHtml(l.headline, d.highlight)}</span>${headlineB}</h1>
        <p class="sub">${esc(l.subheadline)}</p>
        <div class="ctas">
          <a class="btn btn-primary" href="#waitlist" data-cta="hero">${esc(l.waitlist_cta)}${icon("arrow-right", "arrow-right", "ic btn-ic")}</a>
          ${fakeDoor}
        </div>
        <p class="fakedoor-note" id="fake-door-note" hidden>${esc(FAKE_DOOR_DISCLOSURE)}</p>
      </div>
      <div class="hero-art">
      ${renderVisual(d.hero_visual as HeroVisual)}
      </div>
    </div>
  </section>${ticker}
  <section class="sec problem" aria-labelledby="problem-h">
    <div class="wrap sec-grid">
      ${secHead(++n, "problem-h", d.section_titles.problem)}
      <div class="sec-body problem-body"><p>${esc(l.problem)}</p></div>
    </div>
  </section>
  <section class="sec benefits" aria-labelledby="benefits-h">
    <div class="wrap">
      ${secHead(++n, "benefits-h", d.section_titles.benefits)}
      <ul class="cards cards-${l.benefits.length}">
        ${benefits}
      </ul>
    </div>
  </section>
  <section class="sec how" id="how" aria-labelledby="how-h">
    <div class="wrap">
      ${secHead(++n, "how-h", d.section_titles.how)}
      <ol class="steps steps-${l.how_it_works.length}">
        ${steps}
      </ol>
    </div>
  </section>
  ${worksWith}
  <section class="sec offer" id="waitlist" aria-labelledby="waitlist-h">
    <div class="wrap offer-grid">
      <div class="price-card">
        <p class="price-label">Planned launch price</p>
        <p class="price">${esc(l.price.label)}</p>
        <p class="price-note">Nothing is for sale yet, and joining the waitlist is free.</p>
      </div>
      <div class="join">
        <h2 id="waitlist-h">Join the waitlist</h2>
        <p class="join-lede">${esc(l.product_name)} is not built yet. If it launches, people on the waitlist hear first.</p>
        <p class="fakedoor-note" id="fake-door-note-2" hidden>${esc(FAKE_DOOR_DISCLOSURE)}</p>
        <form id="signup" novalidate>
          <label class="field">Email<input type="email" name="email" autocomplete="email" required maxlength="254"></label>
          <label class="consent"><input type="checkbox" name="consent" value="yes"><span>${esc(consent)}</span></label>
          <input type="text" name="website" class="hp" tabindex="-1" autocomplete="off" aria-hidden="true">
          <button class="btn btn-primary btn-block" type="submit" data-cta="signup">${esc(l.waitlist_cta)}</button>
          <p class="msg" id="signup-msg" role="alert"></p>
        </form>
        <p class="msg" id="joined" role="status" hidden></p>
        <form id="survey" hidden novalidate>
          <h3>Three quick questions (optional)</h3>
          ${survey}
          <button class="btn btn-primary" type="submit">Send answers</button>
          <p class="msg" id="survey-msg" role="alert"></p>
        </form>
        <p id="manage" class="fine" hidden>Changed your mind? <a id="manage-link" href="your-data.html">Unsubscribe or delete your data</a>.</p>
      </div>
    </div>
  </section>
  <section class="sec faq" id="faq" aria-labelledby="faq-h">
    <div class="wrap sec-grid">
      ${secHead(++n, "faq-h", d.section_titles.faq)}
      <div class="sec-body qa-list">
        ${faq}
      </div>
    </div>
  </section>
</main>
${footer(input, d)}`;
}

function privacyHtml(input: SiteInput, d: ResolvedDesign, today: string): string {
  return `${head(`Privacy — ${input.landing.product_name}`, `How ${input.landing.product_name} handles your information`, input, d)}
${bodyOpen(input, d, "privacy")}
<main id="main" class="doc">
  <div class="wrap doc-in">
${privacyBody(input.landing.product_name, input.operator, today)}
  </div>
</main>
${footer(input, d)}`;
}

/** The privacy policy (Law 25 / CASL), shared by the template pages and the generated pages of agent-written sites. */
export function privacyBody(product: string, op: Settings["operator"], today: string): string {
  const name = op.name.trim() || "[your name]";
  const email = op.email.trim() || "[contact email]";
  return `  <h1>Privacy</h1>
  <p class="fine">Last updated ${esc(today)}. This page is about the waitlist test for ${esc(product)}.</p>
  <h2>Who is responsible</h2>
  <p>${esc(name)}${op.brand.trim() ? ` (${esc(op.brand.trim())})` : ""}, ${esc(op.mailingAddress.trim() || "[mailing address]")}. Contact and person in charge of the protection of personal information: <a href="mailto:${esc(email)}">${esc(email)}</a>.</p>
  <h2>What is collected</h2>
  <ul>
    <li><strong>If you join the waitlist:</strong> your email address, the time you agreed to receive emails, and the wording you agreed to.</li>
    <li><strong>If you answer the survey:</strong> your answers.</li>
    <li><strong>For everyone:</strong> anonymous usage events — page views, how far you scroll, which buttons you click, the site that sent you, campaign tags in the link, and your country (from the network, never a precise location). To count visitors without cookies, an anonymous code is derived from your connection and browser together with a secret that changes every day; your IP address and browser details are not stored, and the code cannot be traced back to you.</li>
  </ul>
  <p>This site sets no cookies and uses no third-party trackers, ads or font services: its fonts are served from this site.</p>
  <h2>Why</h2>
  <p>To measure whether people want this product before building it, and — only if you agreed — to email you about its launch and ask at most a couple of follow-up questions. Your information is never sold. Your email address is never given to an AI model; survey answers may be summarized by one, with nothing that identifies you.</p>
  <h2>Where it is stored</h2>
  <p>On Cloudflare's servers (which may be outside Canada) and on the developer's own computer.</p>
  <h2>How long</h2>
  <p>Anonymous usage events are kept until the test ends. If the product is not built, waitlist emails and survey answers are deleted within 30 days of that decision. If it launches, your email is kept until you unsubscribe.</p>
  <h2>Your rights</h2>
  <p>You can unsubscribe at any time, and you can ask to see, correct or delete your information. Use the <a href="your-data.html">your data</a> page or email <a href="mailto:${esc(email)}">${esc(email)}</a>.</p>
`;
}

function yourDataHtml(input: SiteInput, d: ResolvedDesign): string {
  return `${head(`Your data — ${input.landing.product_name}`, "Unsubscribe or delete your data", input, d)}
${bodyOpen(input, d, "your-data")}
<main id="main" class="doc">
  <div class="wrap doc-in">
  <h1>Your data</h1>
  <section id="with-token" hidden>
    <h2>From your signup link</h2>
    <p class="btn-row"><button class="btn btn-ghost" id="unsubscribe-btn" type="button">Unsubscribe</button> <button class="btn btn-primary" id="delete-btn" type="button">Delete my data</button></p>
    <p class="msg" id="token-msg" role="status"></p>
  </section>
  <section>
    <h2>Delete by email address</h2>
    <form id="delete-by-email" novalidate>
      <label class="field">Email you signed up with<input type="email" name="email" autocomplete="email" required maxlength="254"></label>
      <button class="btn btn-primary" type="submit">Delete my data</button>
      <p class="msg" id="email-msg" role="status"></p>
    </form>
    <p class="fine">Deletion removes your email address and survey answers. You can also email ${esc(input.operator.email.trim() || "[contact email]")}.</p>
  </section>
  </div>
</main>
${footer(input, d)}`;
}

/** Cloudflare Pages security headers. */
function headersFile(input: SiteInput): string {
  return `/*
  Content-Security-Policy: ${pageCsp({ edgeUrl: input.edgeUrl, frameAncestors: "'none'" })}
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: DENY
  Permissions-Policy: camera=(), microphone=(), geolocation=(), interest-cohort=()
/assets/fonts/*
  Cache-Control: public, max-age=31536000, immutable
`;
}

/** One stylesheet: font faces, the design's tokens, the shared base, the direction's own rules. */
function stylesheet(d: ResolvedDesign): string {
  return [`/* ${d.direction} · ${d.scheme} */`, fontFaceCss(d.direction), tokensCss(d), readStatic("base.css"), readStatic(`directions/${d.direction}.css`)].join("\n\n");
}

export function renderSite(input: SiteInput, now: Date = new Date()): SiteFiles {
  const today = now.toISOString().slice(0, 10);
  const d = resolveDesign(input.landing);
  const files: SiteFiles = {
    "index.html": indexHtml(input, d),
    "privacy.html": privacyHtml(input, d, today),
    "your-data.html": yourDataHtml(input, d),
    "assets/app.js": readStatic("app.js"),
    "assets/style.css": stylesheet(d),
    "assets/icon.svg": faviconSvg(d),
    _headers: headersFile(input),
    "robots.txt": "User-agent: *\nAllow: /\n",
  };
  const texture = TEXTURE_FILES[d.texture].file;
  if (texture) files[`assets/textures/${texture}`] = readStatic(`textures/${texture}`);
  for (const [name, source] of fontFiles(d.direction)) files[`assets/fonts/${name}`] = readFileSync(source);
  return files;
}

/** What a stored bundle renders with, for the dashboard's art direction card. */
export function designOf(landing: LandingInput): { design: ResolvedDesign; palette: Record<string, string>; fonts: string[] } {
  const d = resolveDesign(landing);
  const f = DIRECTION_SPECS[d.direction as Direction].fonts;
  return { design: d, palette: palette(d.direction, d.scheme, d.accent, d.accent_2), fonts: [...new Set([f.display, f.body, f.label, ...(f.accent ? [f.accent] : [])])] };
}

export const CONTENT_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".woff2": "font/woff2",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".webp": "image/webp",
  ".json": "application/json",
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
