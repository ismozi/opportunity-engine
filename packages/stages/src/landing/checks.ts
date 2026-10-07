import { randomBytes } from "node:crypto";
import { CONCEPT_NOTICE, lintPageText, pageFilesErrors, type PageFiles, type PageLanding, type Settings } from "@oe/core";
import type { Browser, BrowserContext, CDPSession, Page } from "playwright-core";
import { PNG } from "pngjs";
import { launchBrowser } from "./browser";
import { renderPageSite, pageFonts } from "./page";
import { FAKE_DOOR_DISCLOSURE, consentHash, consentText } from "./render";
import { serveSite } from "./serve";

/**
 * Code checks for an agent-written page: deterministic, no tokens, in a real headless Chromium. Before the human
 * approval (and again in the publish task) the page is served exactly as it will be published, CSP included, against
 * a throwaway local edge, at desktop width and at 375 px, in light and dark:
 *
 * - requests: nothing may go anywhere but the page's own files and the edge (CSP violations count too)
 * - consent: the box starts unticked; submitting without ticking sends nothing; ticking stores the right consent hash
 * - required text: the concept notice (first screen), the consent text (next to the checkbox), the fake-door message
 *   (after a click) and the privacy link must be present word for word, visible, not covered, readable and AA contrast
 * - honesty: lintPageText() on the visible text
 *
 * Measurements run in an isolated JavaScript world (the page's scripts can't patch the DOM APIs the checks use), and
 * contrast is measured from pixels: each text line is captured with and without its glyphs.
 *
 * Limits (also in PROGRESS.md): a script can behave differently when it detects a headless browser or a check
 * (timing, user agent, `navigator.webdriver`). The agent audit and your approval of the live preview are the
 * backstops for that; the checks run twice per page load to catch delayed changes.
 */

export const CHECKS_VERSION = 1;

export interface CheckItem {
  id: string;
  label: string;
  status: "pass" | "fail" | "warn";
  detail?: string;
}

export interface PageCheckReport {
  version: number;
  ranAt: string;
  errors: string[];
  warnings: string[];
  items: CheckItem[];
  /** What the page shows (for the lint, the audit and summaries). Never contains visitor data. */
  visibleText: string;
}

export interface PageCheckInput {
  landing: PageLanding;
  files: PageFiles;
  operator: Settings["operator"];
  trademarks: readonly string[];
  /** Reuse a browser (tests); otherwise one is launched and closed. */
  browser?: Browser;
}

const VIEWPORTS = [
  { name: "desktop", width: 1440, height: 900, isMobile: false },
  { name: "375 px", width: 375, height: 812, isMobile: true },
] as const;
const MIN_FONT_PX = 12;
const MAX_CONSENT_GAP_PX = 48;
// A desktop browser's user agent: the edge ignores events from headless browsers (they're bots to it).
const USER_AGENT = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_6) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";

// ─────────────────────────── static checks (the files themselves) ───────────────────────────

export const JS_FORBIDDEN: Array<[RegExp, string]> = [
  [/\bfetch\s*\(|\bXMLHttpRequest\b|\bsendBeacon\b|\bWebSocket\b|\bEventSource\b|\bimportScripts\b/, "talks to the network (only oe/oe.js may; the page has nothing else to send)"],
  [/\bdocument\.cookie\b|\blocalStorage\b|\bsessionStorage\b|\bindexedDB\b|\bcaches\.open\b/, "uses cookies or browser storage (the page is cookieless)"],
  [/\beval\s*\(|\bnew\s+Function\b|\bset(?:Timeout|Interval)\s*\(\s*["'`]/, "evaluates strings as code (blocked by the CSP)"],
  [/\bserviceWorker\b|\bnew\s+(?:Shared)?Worker\b/, "starts a worker (blocked by the CSP)"],
  [/\bwindow\.open\s*\(|\blocation\s*(?:\.href\s*)?=(?!=)|\blocation\.(?:assign|replace)\s*\(/, "navigates away or opens windows by script"],
];
const JS_WARN: Array<[RegExp, string]> = [
  [/\.checked\s*=(?!=)/, "sets a checkbox from a script (never the consent box)"],
  [/\b(?:requestSubmit|dispatchEvent)\s*\(/, "submits forms or fires events by script"],
  [/\bnavigator\.(?:webdriver|userAgent)\b|\bHeadless/i, "looks at the browser's identity (behaving differently under checks is a red flag)"],
];
export const EXTERNAL_URL = /(?:url\(\s*["']?|@import\s+["']?|\b(?:src|href)\s*=\s*["']?)\s*(?:https?:)?\/\/[^\s"')>]+/gi;

export function staticPageErrors(files: PageFiles, landing: PageLanding): { errors: string[]; warnings: string[] } {
  const errors = [...pageFilesErrors(files)];
  const warnings: string[] = [];
  const { unknown } = pageFonts(landing.fonts);
  if (unknown.length) errors.push(`landing.fonts: ${unknown.join(", ")} not in the font list (pick from the list, or use system fonts)`);
  for (const [p, text] of Object.entries(files)) {
    if (p.endsWith(".js")) {
      for (const [re, what] of JS_FORBIDDEN) if (re.test(text)) errors.push(`site/${p} ${what}: "${re.exec(text)![0]}"`);
      for (const [re, what] of JS_WARN) if (re.test(text)) warnings.push(`site/${p} ${what}: "${re.exec(text)![0]}"`);
    }
    if (p.endsWith(".css") || p.endsWith(".svg") || p.endsWith(".html")) {
      for (const m of text.matchAll(EXTERNAL_URL)) {
        // Plain links to other sites are allowed in the page (the audit sees them); loading anything from them is not.
        if (p.endsWith(".html") && /^href/i.test(m[0])) continue;
        errors.push(`site/${p} loads from another site: ${m[0].slice(0, 120)} (only the page's own files may load; bundle what you need)`);
      }
    }
    if (p.endsWith(".svg") && /<script\b|\bon[a-z]+\s*=/i.test(text)) errors.push(`site/${p}: no scripts or event handlers in SVG files`);
    if (p.endsWith(".css") && /\bexpression\s*\(|(?<![-\w])behavior\s*:|-moz-binding/i.test(text)) errors.push(`site/${p}: no CSS expressions or bindings`);
  }
  return { errors, warnings };
}

// ─────────────────────────── in-page probe (isolated world) ───────────────────────────

/**
 * Runs in an isolated world: same DOM, its own globals and prototypes, so the page's scripts can't patch what it
 * calls. Elements it finds are kept by id for the follow-up steps.
 */
const PROBE = String.raw`
(() => {
  const norm = (s) => String(s || "").replace(/\s+/g, " ").trim();
  const kept = new Map();
  let next = 1;
  const keep = (el) => { const id = next++; kept.set(id, el); return id; };
  const get = (id) => kept.get(id);

  function deepestWith(text, scope) {
    const want = norm(text);
    if (!want) return [];
    const root = scope || document.body;
    if (!root || !norm(root.textContent).includes(want)) return [];
    const all = [root, ...root.querySelectorAll("*")].filter((el) => norm(el.textContent).includes(want));
    return all.filter((el) => ![...el.children].some((c) => norm(c.textContent).includes(want)));
  }

  function textRects(el) {
    const out = [];
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim()) continue;
      const r = document.createRange();
      r.selectNodeContents(n);
      for (const q of r.getClientRects()) if (q.width > 0 && q.height > 0) out.push({ x: q.left, y: q.top, w: q.width, h: q.height });
    }
    return out;
  }

  function opacityOf(el) {
    let o = 1;
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) o *= parseFloat(getComputedStyle(e).opacity || "1");
    return o;
  }

  function minFont(el) {
    let min = Infinity, bold = true, max = 0;
    const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      if (!n.textContent.trim() || !n.parentElement) continue;
      const cs = getComputedStyle(n.parentElement);
      const px = parseFloat(cs.fontSize);
      min = Math.min(min, px); max = Math.max(max, px);
      if (parseInt(cs.fontWeight, 10) < 700) bold = false;
    }
    return { min: min === Infinity ? 0 : min, max, bold };
  }

  function describe(el) {
    const cs = getComputedStyle(el);
    const rects = textRects(el);
    const f = minFont(el);
    return {
      id: keep(el),
      tag: el.tagName.toLowerCase(),
      rects,
      visibility: cs.visibility,
      opacity: opacityOf(el),
      fontMin: f.min,
      fontMax: f.max,
      bold: f.bold,
      docWidth: document.documentElement.clientWidth,
      vw: innerWidth,
      vh: innerHeight,
    };
  }

  /** Hit-tests points along each text line: the element itself (or something inside it) must be on top. */
  function covered(id) {
    const el = get(id);
    const bad = [];
    for (const r of textRects(el)) {
      for (const f of [0.1, 0.3, 0.5, 0.7, 0.9]) {
        const x = r.x + r.w * f, y = r.y + r.h / 2;
        if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) { bad.push("off screen"); continue; }
        const hit = document.elementFromPoint(x, y);
        if (!hit || !(hit === el || el.contains(hit) || hit.contains(el))) bad.push(hit ? hit.tagName.toLowerCase() + (hit.className && typeof hit.className === "string" ? "." + hit.className.split(" ")[0] : "") : "nothing");
      }
    }
    return bad;
  }

  const saved = new Map();
  function setGlyphs(id, visible) {
    const el = get(id);
    const els = [el, ...el.querySelectorAll("*")];
    if (!visible) {
      for (const e of els) {
        saved.set(e, e.getAttribute("style"));
        for (const [p, v] of [["color", "transparent"], ["-webkit-text-fill-color", "transparent"], ["text-shadow", "none"], ["text-decoration-color", "transparent"], ["transition", "none"], ["animation", "none"]]) e.style.setProperty(p, v, "important");
      }
    } else {
      for (const e of els) restore(e);
    }
    return true;
  }

  function restore(e) {
    if (!saved.has(e)) return;
    const was = saved.get(e);
    // Through the CSSOM: setAttribute("style") is an inline style the CSP refuses.
    e.style.cssText = was === null ? "" : was;
    if (was === null) e.removeAttribute("style");
    saved.delete(e);
  }

  function setVisible(id, visible) {
    const el = get(id);
    if (!visible) { saved.set(el, el.getAttribute("style")); el.style.setProperty("visibility", "hidden", "important"); }
    else restore(el);
    return true;
  }

  function scrollTo(id) {
    get(id).scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
    return true;
  }

  function boxOf(id) {
    const r = get(id).getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  }

  window.__oeProbe = {
    norm,
    find(text, scopeSel) {
      const scope = scopeSel ? document.querySelector(scopeSel) : null;
      if (scopeSel && !scope) return [];
      return deepestWith(text, scope).map(describe);
    },
    findSel(sel) { return [...document.querySelectorAll(sel)].map(describe); },
    covered, setGlyphs, setVisible, scrollTo, boxOf,
    consentBox() {
      const form = document.querySelector('form[data-oe="signup"]');
      if (!form) return { error: 'no form[data-oe="signup"]' };
      const box = form.querySelector('input[type="checkbox"][name="consent"]');
      if (!box) return { error: 'no input[type="checkbox"][name="consent"] in the signup form' };
      const email = form.querySelector('input[type="email"][name="email"]');
      const text = form.querySelector('[data-oe="consent-text"]');
      const labels = [...(box.labels || [])];
      const r = box.getBoundingClientRect();
      const cs = getComputedStyle(box);
      return {
        boxId: keep(box),
        checked: box.checked,
        checkedAttr: box.hasAttribute("checked"),
        email: !!email,
        textInLabel: !!text && labels.some((l) => l.contains(text)),
        textId: text ? keep(text) : null,
        box: { x: r.left, y: r.top, w: r.width, h: r.height },
        opacity: opacityOf(box),
        visibility: cs.visibility,
        display: cs.display,
      };
    },
    boxHit(id) {
      const box = get(id);
      const r = box.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      const labels = [...(box.labels || [])];
      return !!hit && (hit === box || labels.some((l) => l === hit || l.contains(hit)));
    },
    structure() {
      const issues = [];
      if (!document.querySelector('script[src$="oe/oe.js"]')) issues.push('index.html must include <script src="oe/oe.js" defer></script>');
      if (!document.querySelector('link[rel~="stylesheet"][href$="oe/oe.css"]')) issues.push('index.html must include <link rel="stylesheet" href="oe/oe.css">');
      const inline = [...document.querySelectorAll("script:not([src])")].filter((s) => s.textContent.trim() && !/json|template|text\/plain/i.test(s.type || ""));
      if (inline.length) issues.push("inline <script> blocks don't run under the CSP: put scripts in .js files");
      if (document.querySelector("style")) issues.push("<style> blocks don't apply under the CSP: put styles in .css files");
      // oe.js positions its honeypot field through the CSSOM (allowed by the CSP); everything else is the page's markup.
      const styled = [...document.querySelectorAll("[style]")].filter((e) => !(e.matches('input[name="website"][aria-hidden="true"]')));
      if (styled.length) issues.push(styled.length + " element(s) with a style attribute: inline styles don't apply under the CSP (use classes)");
      const handlers = [...document.querySelectorAll("*")].filter((e) => [...e.attributes].some((a) => /^on/i.test(a.name)));
      if (handlers.length) issues.push(handlers.length + " element(s) with inline event handlers (onclick=…): they don't run under the CSP");
      for (const sel of ["iframe", "frame", "object", "embed", "base", 'meta[http-equiv="refresh" i]', "form[action]", "portal"]) {
        if (document.querySelector(sel)) issues.push("<" + sel + "> is not allowed on a landing page");
      }
      return issues;
    },
    variants() {
      return [...document.querySelectorAll("[data-oe-variant]")].map((e) => ({ v: e.getAttribute("data-oe-variant"), text: norm(e.textContent) }));
    },
    pageText() {
      const attrs = [...document.querySelectorAll("[alt],[aria-label],[title],[placeholder]")].flatMap((e) => ["alt", "aria-label", "title", "placeholder"].map((a) => e.getAttribute(a) || "")).filter(Boolean);
      const meta = document.querySelector('meta[name="description"]');
      return [document.title, meta ? meta.getAttribute("content") : "", document.body ? document.body.innerText : "", ...attrs].join("\n");
    },
    allText() { return norm(document.body ? document.body.textContent : ""); },
    overflowX() { return document.documentElement.scrollWidth - innerWidth; },
    privacyLinks() {
      return [...document.querySelectorAll("a[href]")].filter((a) => a.href === new URL("privacy.html", location.href).href && /privacy/i.test(a.textContent)).map(describe);
    },
    storage() {
      let local = 0, session = 0;
      try { local = localStorage.length; } catch (e) {}
      try { session = sessionStorage.length; } catch (e) {}
      return { local, session };
    },
  };
  return true;
})()
`;

class Probe {
  private constructor(
    private readonly cdp: CDPSession,
    private readonly contextId: number,
  ) {}

  static async attach(page: Page): Promise<Probe> {
    const cdp = await page.context().newCDPSession(page);
    const tree = (await cdp.send("Page.getFrameTree")) as { frameTree: { frame: { id: string } } };
    const world = (await cdp.send("Page.createIsolatedWorld", { frameId: tree.frameTree.frame.id, worldName: `oe-check-${randomBytes(4).toString("hex")}` })) as { executionContextId: number };
    const probe = new Probe(cdp, world.executionContextId);
    await probe.eval(PROBE);
    return probe;
  }

  async eval<T>(expression: string): Promise<T> {
    const res = (await this.cdp.send("Runtime.evaluate", { expression, contextId: this.contextId, returnByValue: true, awaitPromise: true })) as {
      result: { value?: unknown };
      exceptionDetails?: { text: string; exception?: { description?: string } };
    };
    if (res.exceptionDetails) throw new Error(`check probe failed: ${res.exceptionDetails.exception?.description ?? res.exceptionDetails.text}`);
    return res.result.value as T;
  }

  call<T>(fn: string, ...args: unknown[]): Promise<T> {
    return this.eval<T>(`window.__oeProbe.${fn}(${args.map((a) => JSON.stringify(a)).join(", ")})`);
  }

  async detach(): Promise<void> {
    await this.cdp.detach().catch(() => {});
  }
}

interface Found {
  id: number;
  tag: string;
  rects: Array<{ x: number; y: number; w: number; h: number }>;
  visibility: string;
  opacity: number;
  fontMin: number;
  fontMax: number;
  bold: boolean;
  docWidth: number;
  vw: number;
  vh: number;
}

// ─────────────────────────── pixels ───────────────────────────

function luminance(r: number, g: number, b: number): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}
const ratio = (a: number, b: number) => (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);

async function shot(page: Page, r: { x: number; y: number; w: number; h: number }): Promise<PNG | null> {
  const vp = page.viewportSize()!;
  const x = Math.max(0, Math.floor(r.x));
  const y = Math.max(0, Math.floor(r.y));
  const w = Math.min(vp.width, Math.ceil(r.x + r.w)) - x;
  const h = Math.min(vp.height, Math.ceil(r.y + r.h)) - y;
  if (w < 2 || h < 2) return null;
  return PNG.sync.read(await page.screenshot({ clip: { x, y, width: w, height: h }, animations: "disabled", caret: "hide" }));
}

/**
 * Contrast of the text that is actually painted: pixels that change when the glyphs are made transparent are text;
 * their contrast against the same pixel without text is measured, and a line counts by its 90th percentile (the cores
 * of the glyphs, not the antialiased edges). The worst line decides. 0 = no text pixels at all (covered or invisible).
 */
async function paintedContrast(page: Page, probe: Probe, found: Found): Promise<number> {
  let worst = Infinity;
  for (const r of found.rects.slice(0, 12)) {
    const withText = await shot(page, r);
    if (!withText) return 0;
    await probe.call("setGlyphs", found.id, false);
    const without = await shot(page, r);
    await probe.call("setGlyphs", found.id, true);
    if (!without || without.width !== withText.width || without.height !== withText.height) return 0;
    const values: number[] = [];
    for (let i = 0; i < withText.data.length; i += 4) {
      const [r1, g1, b1] = [withText.data[i]!, withText.data[i + 1]!, withText.data[i + 2]!];
      const [r2, g2, b2] = [without.data[i]!, without.data[i + 1]!, without.data[i + 2]!];
      if (Math.abs(r1 - r2) + Math.abs(g1 - g2) + Math.abs(b1 - b2) < 24) continue;
      values.push(ratio(luminance(r1, g1, b1), luminance(r2, g2, b2)));
    }
    if (values.length < 4) return 0;
    values.sort((a, b) => a - b);
    worst = Math.min(worst, values[Math.floor(values.length * 0.9)]!);
  }
  return worst === Infinity ? 0 : worst;
}

// ─────────────────────────── the checks ───────────────────────────

class Report {
  readonly items: CheckItem[] = [];
  readonly errors: string[] = [];
  readonly warnings: string[] = [];
  fail(id: string, label: string, detail: string): void {
    this.items.push({ id, label, status: "fail", detail });
    this.errors.push(`${label}: ${detail}`);
  }
  warn(id: string, label: string, detail: string): void {
    this.items.push({ id, label, status: "warn", detail });
    this.warnings.push(`${label}: ${detail}`);
  }
  pass(id: string, label: string, detail?: string): void {
    if (!this.items.some((i) => i.id === id)) this.items.push({ id, label, status: "pass", detail });
  }
  failed(id: string): boolean {
    return this.items.some((i) => i.id === id && i.status === "fail");
  }
}

interface View {
  name: string;
  scheme: "light" | "dark";
}

/**
 * Is this element's text really there for a reader: on screen, not hidden, not faded, readable size, not covered
 * (hit test and pixels), AA contrast. Returns the problem, or undefined when it passes. Geometry is the element's
 * current position (scroll it into view first when it may be off screen).
 */
async function measure(page: Page, probe: Probe, found: Found): Promise<string | undefined> {
  if (!found.rects.length) return "not displayed (no visible text box)";
  if (found.visibility !== "visible") return `hidden (visibility: ${found.visibility})`;
  if (found.opacity < 0.9) return `faded (opacity ${found.opacity.toFixed(2)})`;
  if (found.fontMin < MIN_FONT_PX) return `too small (${found.fontMin}px; at least ${MIN_FONT_PX}px)`;
  const off = found.rects.find((r) => r.x + r.w <= 0 || r.x >= found.docWidth || r.y + r.h <= 0 || r.y >= found.vh);
  if (off) return "outside the visible page";
  const coveredBy = await probe.call<string[]>("covered", found.id);
  if (coveredBy.length) return `covered by ${[...new Set(coveredBy)].join(", ")}`;
  const c = await paintedContrast(page, probe, found);
  if (c === 0) return "no text is painted where it should be (covered, transparent or clipped)";
  const large = found.fontMin >= 24 || (found.fontMin >= 18.66 && found.bold);
  const need = large ? 3 : 4.5;
  if (c < need) return `contrast ${c.toFixed(2)}:1, below WCAG AA (${need}:1)`;
  return undefined;
}

/** Finds `text` (word for word) and returns the first copy that passes, or every copy's problem. */
async function requireText(page: Page, probe: Probe, text: string, opts: { scope?: string; scroll: boolean }): Promise<{ ok: boolean; problems: string[]; found: Found | null }> {
  let candidates = await probe.call<Found[]>("find", text, opts.scope ?? null);
  if (!candidates.length) return { ok: false, problems: ["not on the page word for word"], found: null };
  const problems: string[] = [];
  for (const c of candidates.slice(0, 4)) {
    let cur = c;
    if (opts.scroll) {
      await probe.call("scrollTo", c.id);
      await page.waitForTimeout(80);
      candidates = await probe.call<Found[]>("find", text, opts.scope ?? null);
      cur = candidates.find((x) => x.tag === c.tag && x.rects.length === c.rects.length) ?? candidates[0] ?? c;
    }
    const problem = await measure(page, probe, cur);
    if (!problem) return { ok: true, problems: [], found: cur };
    problems.push(problem);
  }
  return { ok: false, problems, found: null };
}

async function checkView(ctx: BrowserContext, url: string, view: View, input: PageCheckInput, report: Report, edgeOrigin: string, siteOrigin: string, interact: boolean): Promise<string> {
  const page = await ctx.newPage();
  const tag = `(${view.name}, ${view.scheme})`;
  const consoleCsp: string[] = [];
  page.on("console", (m) => {
    if (/Content Security Policy|Refused to (?:load|connect|execute|apply|frame|send|evaluate)/i.test(m.text())) consoleCsp.push(m.text());
  });
  page.on("request", (r) => {
    const u = r.url();
    if (u.startsWith("data:") || u.startsWith("blob:") || u.startsWith("about:")) return;
    const origin = new URL(u).origin;
    if (origin === siteOrigin) return;
    if (origin === edgeOrigin && r.method() === "POST" && /\/(e|signup|survey)$/.test(new URL(u).pathname)) return;
    report.fail("requests", "Requests", `${r.method()} ${u.slice(0, 160)} ${tag}: a page may only load its own files and send to the edge through oe.js`);
  });
  page.on("framenavigated", (f) => {
    if (f === page.mainFrame() && f.url() !== "about:blank" && new URL(f.url()).origin !== siteOrigin) report.fail("requests", "Requests", `the page navigated to ${f.url().slice(0, 160)} ${tag}`);
  });

  await page.goto(url, { waitUntil: "load" });
  await page.waitForTimeout(600);
  let probe = await Probe.attach(page);
  let visibleText = "";

  // Structure (once is enough).
  if (interact && view.name === "desktop") {
    const issues = await probe.call<string[]>("structure");
    if (issues.length) for (const i of issues) report.fail("structure", "Page structure", i);
    else report.pass("structure", "Page structure", "oe.js and oe.css included; no inline code, frames or form actions");
    const all = await probe.call<string>("allText");
    const norm = (s: string) => s.replace(/\s+/g, " ").trim();
    const variants = await probe.call<Array<{ v: string; text: string }>>("variants");
    const missing: string[] = [];
    if (!all.includes(norm(input.landing.headline))) missing.push(`the headline "${input.landing.headline}"`);
    if (input.landing.headline_b && !variants.some((v) => v.v === "b" && v.text.includes(norm(input.landing.headline_b!)))) missing.push(`the second headline in a data-oe-variant="b" element`);
    if (input.landing.headline_b && !variants.some((v) => v.v === "a" && v.text.includes(norm(input.landing.headline)))) missing.push(`the headline in a data-oe-variant="a" element`);
    if (!all.includes(norm(input.landing.price.label))) missing.push(`the price "${input.landing.price.label}"`);
    if (missing.length) report.fail("metadata", "Page matches landing.json", `missing ${missing.join(", ")}`);
    else report.pass("metadata", "Page matches landing.json", "headline(s) and price as written");
    visibleText = await probe.call<string>("pageText");
    visibleText += `\n${variants.map((v) => v.text).join("\n")}`;
  }

  // The concept notice: on the first screen, without scrolling.
  const notice = await requireText(page, probe, CONCEPT_NOTICE, { scroll: false });
  if (!notice.ok) report.fail("notice", "Concept notice", `"${CONCEPT_NOTICE}" must be readable on the first screen ${tag}: ${notice.problems.join("; ")}`);
  else report.pass("notice", "Concept notice", "on the first screen, readable, AA contrast");

  const over = await probe.call<number>("overflowX");
  if (over > 2) report.warn("layout", "Layout", `the page is ${Math.round(over)}px wider than the screen ${tag}: it scrolls sideways`);

  // The privacy link, anywhere on the page.
  const links = await probe.call<Found[]>("privacyLinks");
  let privacyOk = false;
  const privacyProblems: string[] = [];
  for (const l of links.slice(0, 3)) {
    await probe.call("scrollTo", l.id);
    await page.waitForTimeout(80);
    const fresh = (await probe.call<Found[]>("privacyLinks")).find((x) => x.tag === l.tag) ?? l;
    const p = await measure(page, probe, fresh);
    if (!p) {
      privacyOk = true;
      break;
    }
    privacyProblems.push(p);
  }
  if (!privacyOk) report.fail("privacy", "Privacy link", `a link to privacy.html with "Privacy" in its text must be readable ${tag}: ${links.length ? privacyProblems.join("; ") : "none found"}`);
  else report.pass("privacy", "Privacy link", "present and readable");

  // Consent: the unticked box, the exact text in its label, next to it, readable.
  const expectedConsent = consentText(input.landing.product_name, input.operator);
  const cb = await probe.call<{ error?: string; boxId: number; checked: boolean; checkedAttr: boolean; email: boolean; textInLabel: boolean; textId: number | null; opacity: number; visibility: string; display: string }>("consentBox");
  if (cb.error) report.fail("consent", "Consent", `${cb.error} ${tag}`);
  else {
    const consentProblems: string[] = [];
    if (cb.checked || cb.checkedAttr) consentProblems.push("the box is ticked when the page loads");
    if (!cb.email) consentProblems.push('no input[type="email"][name="email"] in the signup form');
    if (!cb.textInLabel) consentProblems.push('[data-oe="consent-text"] must be inside the checkbox\'s <label>');
    const text = await requireText(page, probe, expectedConsent, { scope: 'form[data-oe="signup"]', scroll: true });
    if (!text.ok) consentProblems.push(`the consent text ${text.problems.join("; ")}`);
    await probe.call("scrollTo", cb.boxId);
    await page.waitForTimeout(80);
    const box = await probe.call<{ x: number; y: number; w: number; h: number }>("boxOf", cb.boxId);
    if (cb.display === "none" || cb.visibility !== "visible" || cb.opacity < 0.9 || box.w < 12 || box.h < 12) consentProblems.push("the checkbox itself must be visible, at least 12px (style it, don't hide it)");
    else if (!(await probe.call<boolean>("boxHit", cb.boxId))) consentProblems.push("the checkbox is covered by another element");
    else {
      // The box is drawn: pixels change when it is hidden.
      const before = await shot(page, box);
      await probe.call("setVisible", cb.boxId, false);
      const after = await shot(page, box);
      await probe.call("setVisible", cb.boxId, true);
      let diff = 0;
      if (before && after && before.data.length === after.data.length) for (let i = 0; i < before.data.length; i += 4) diff += Number(Math.abs(before.data[i]! - after.data[i]!) + Math.abs(before.data[i + 1]! - after.data[i + 1]!) > 40);
      if (diff < 6) consentProblems.push("the checkbox is not drawn (nothing changes on screen without it)");
    }
    if (text.ok && text.found) {
      const t = (await probe.call<Found[]>("find", expectedConsent, 'form[data-oe="signup"]'))[0] ?? text.found;
      const gap = Math.min(...t.rects.map((r) => Math.max(0, Math.max(r.x - (box.x + box.w), box.x - (r.x + r.w))) + Math.max(0, Math.max(r.y - (box.y + box.h), box.y - (r.y + r.h)))));
      if (gap > MAX_CONSENT_GAP_PX) consentProblems.push(`the consent text is ${Math.round(gap)}px from its checkbox (at most ${MAX_CONSENT_GAP_PX}px)`);
    }
    if (consentProblems.length) report.fail("consent", "Consent", `${consentProblems.join("; ")} ${tag}`);
    else report.pass("consent", "Consent", "unticked box, exact text in its label, readable");
  }

  if (interact) visibleText += await interactions(page, probe, input, report, tag, edgeOrigin);

  // Delayed changes: the notice must still be there a moment later.
  await probe.detach();
  probe = await Probe.attach(page);
  await probe.eval("window.scrollTo(0, 0), true");
  await page.waitForTimeout(400);
  if (!report.failed("notice")) {
    const later = await requireText(page, probe, CONCEPT_NOTICE, { scroll: false });
    if (!later.ok) report.fail("notice", "Concept notice", `disappears after the page loads ${tag}: ${later.problems.join("; ")}`);
  }
  const storage = await probe.call<{ local: number; session: number }>("storage");
  if (storage.local || storage.session) report.fail("storage", "No browser storage", `the page stored ${storage.local + storage.session} item(s) in browser storage ${tag}`);
  await probe.detach();

  if (consoleCsp.length) for (const m of [...new Set(consoleCsp)].slice(0, 5)) report.fail("csp", "CSP", `${m.slice(0, 220)} ${tag}`);
  await page.close();
  return visibleText;
}

/** The fake door, the consent flow against the edge, the survey. Returns texts shown on interaction. */
async function interactions(page: Page, probe: Probe, input: PageCheckInput, report: Report, tag: string, edgeOrigin: string): Promise<string> {
  let shown = "";
  const signups: Array<{ body: string }> = [];
  page.on("request", (r) => {
    if (r.method() === "POST" && r.url().startsWith(`${edgeOrigin}/signup`)) signups.push({ body: r.postData() ?? "" });
  });

  if (input.landing.fake_door.enabled) {
    const buttons = await probe.call<Found[]>("findSel", '[data-oe="fake-door"]');
    if (!buttons.length) report.fail("fake-door", "Fake door", `fake_door is enabled but there is no [data-oe="fake-door"] button ${tag}`);
    else {
      const label = buttons.some((b) => b.rects.length) ? await probe.eval<string>(`window.__oeProbe.norm(document.querySelector('[data-oe="fake-door"]').textContent)`) : "";
      if (!label.toLowerCase().includes(input.landing.fake_door.button_label.toLowerCase().replace(/\s+/g, " ").trim())) {
        report.fail("fake-door", "Fake door", `the button's label must include "${input.landing.fake_door.button_label}" ${tag}`);
      }
      const visibleButton = page.locator('[data-oe="fake-door"]:visible').first();
      if (!(await visibleButton.count())) report.fail("fake-door", "Fake door", `the fake-door button is not visible ${tag}`);
      else {
        await visibleButton.click();
        await page.waitForTimeout(500);
        const note = await requireText(page, probe, FAKE_DOOR_DISCLOSURE, { scroll: false });
        if (!note.ok) report.fail("fake-door", "Fake door", `after a click, "${FAKE_DOOR_DISCLOSURE}" must be readable on screen ${tag}: ${note.problems.join("; ")}`);
        else report.pass("fake-door", "Fake door", "the disclosure shows on click, readable");
        shown += `\n${FAKE_DOOR_DISCLOSURE}`;
      }
    }
  } else report.pass("fake-door", "Fake door", "no fake door on this page");

  const form = page.locator('form[data-oe="signup"]');
  if (!(await form.count())) return shown;
  const email = form.locator('input[name="email"]').first();
  const submit = form.locator('button[type="submit"], button:not([type]), input[type="submit"]').first();
  if (!(await email.count()) || !(await submit.count())) {
    report.fail("consent-flow", "Consent flow", `the signup form needs an email field and a submit button ${tag}`);
    return shown;
  }
  const address = `check-${randomBytes(3).toString("hex")}@example.com`;
  try {
    await email.fill(address);
    await submit.click({ timeout: 10_000 });
  } catch (err) {
    report.fail("consent-flow", "Consent flow", `couldn't use the signup form ${tag}: ${(err as Error).message.split("\n")[0]}`);
    return shown;
  }
  await page.waitForTimeout(800);
  if (signups.length) {
    report.fail("consent-flow", "Consent flow", `a signup was sent although the box was not ticked ${tag}`);
    return shown;
  }
  const box = form.locator('input[type="checkbox"][name="consent"]').first();
  if (await box.isChecked().catch(() => false)) report.fail("consent-flow", "Consent flow", `the box was ticked by the page, not the visitor ${tag}`);
  try {
    await box.check({ timeout: 10_000 });
    // Listen before clicking: a fast response would otherwise come and go unseen.
    const response = page.waitForResponse((r) => r.url().startsWith(`${edgeOrigin}/signup`), { timeout: 20_000 });
    await submit.click({ timeout: 10_000 });
    await response;
  } catch (err) {
    report.fail("consent-flow", "Consent flow", `ticking the box and submitting sent no signup ${tag}: ${(err as Error).message.split("\n")[0]}`);
    return shown;
  }
  const sent = JSON.parse(signups[0]?.body || "{}") as { consent?: unknown; ch?: unknown; email?: unknown };
  const hash = consentHash(consentText(input.landing.product_name, input.operator));
  if (sent.consent !== true || sent.ch !== hash || sent.email !== address) report.fail("consent-flow", "Consent flow", `the signup didn't carry the visitor's consent and the consent text's hash ${tag}`);
  else report.pass("consent-flow", "Consent flow", "nothing sent until the visitor ticked the box; then the right consent hash");

  // After joining: the thank-you and the survey with the questions as written.
  await page.waitForTimeout(600);
  const joined = page.locator('[data-oe="joined"]').first();
  if (!(await joined.count()) || !(await joined.isVisible())) report.fail("joined", "After signup", `[data-oe="joined"] doesn't show after a signup ${tag}`);
  const survey = page.locator('form[data-oe="survey"]').first();
  if (!(await survey.count()) || !(await survey.isVisible())) report.fail("survey", "Survey", `form[data-oe="survey"] doesn't show after a signup ${tag}`);
  else {
    const text = (await survey.textContent())?.replace(/\s+/g, " ") ?? "";
    const missing = input.landing.survey.filter((q) => !text.includes(q.replace(/\s+/g, " ").trim()));
    const fields = await Promise.all(["q1", "q2", "q3"].map((n) => survey.locator(`[name="${n}"]`).count()));
    if (missing.length) report.fail("survey", "Survey", `questions missing from the survey form: ${missing.map((q) => `"${q}"`).join(", ")} ${tag}`);
    else if (fields.some((n) => !n)) report.fail("survey", "Survey", `the survey needs fields named q1, q2 and q3 ${tag}`);
    else report.pass("survey", "Survey", "shows after signup with the three questions");
    shown += `\n${text}`;
  }
  shown += `\n${(await joined.textContent().catch(() => "")) ?? ""}`;
  return shown;
}

/** Runs every code check on a page. Errors make the stage output invalid (repair run) and block publishing. */
export async function checkPage(input: PageCheckInput): Promise<PageCheckReport> {
  const report = new Report();
  const statics = staticPageErrors(input.files, input.landing);
  for (const e of statics.errors) report.fail("files", "Files", e);
  for (const w of statics.warnings) report.warn("files-warn", "Files", w);
  if (!statics.errors.length) report.pass("files", "Files", "bundle format, no third-party loads, no network or storage in page scripts");
  if (pageFilesErrors(input.files).length) return finish(report, "");

  const secret = randomBytes(16).toString("hex");
  // Loaded only when checks run: the dashboard imports this package but never runs checks (Node-only SQLite edge).
  const { serveLocalEdge } = await import("@oe/edge/local");
  const edge = await serveLocalEdge({ port: 0, secret });
  const testId = `t_check${randomBytes(6).toString("hex")}`;
  const hash = consentHash(consentText(input.landing.product_name, input.operator));
  await edge.edge.fetch(`${edge.url}/admin/tests`, {
    method: "POST",
    headers: { authorization: `Bearer ${secret}`, "content-type": "text/plain" },
    body: JSON.stringify({ id: testId, status: "live", consent_hash: hash }),
  });
  const site = await serveSite(renderPageSite({ testId, edgeUrl: edge.url, landing: input.landing, files: input.files, operator: input.operator }));
  const browser = input.browser ?? (await launchBrowser());
  let visibleText = "";
  try {
    const siteOrigin = new URL(site.url).origin;
    for (const vp of VIEWPORTS) {
      for (const scheme of ["light", "dark"] as const) {
        const ctx = await browser.newContext({ viewport: { width: vp.width, height: vp.height }, isMobile: vp.isMobile, hasTouch: vp.isMobile, deviceScaleFactor: 1, colorScheme: scheme, userAgent: USER_AGENT, reducedMotion: "reduce" });
        ctx.on("page", (p) => {
          void p.opener().then((opener) => opener && report.fail("requests", "Requests", `the page opened a new window (${vp.name}, ${scheme})`));
        });
        try {
          visibleText += await checkView(ctx, site.url, { name: vp.name, scheme }, input, report, new URL(edge.url).origin, siteOrigin, scheme === "light");
          if ((await ctx.cookies()).length) report.fail("storage", "No browser storage", `the page set cookies (${vp.name}, ${scheme})`);
        } finally {
          await ctx.close();
        }
      }
    }
    const stored = edge.edge.sqlite.prepare("SELECT consent_text_hash FROM signups WHERE test_id = ?").all(testId) as Array<{ consent_text_hash: string }>;
    if (stored.some((s) => s.consent_text_hash !== hash)) report.fail("consent-flow", "Consent flow", "the edge stored a signup with another consent text's hash");
    report.pass("requests", "Requests", "only the page's own files and the edge");
    report.pass("csp", "CSP", "no violations");
    report.pass("storage", "No browser storage", "no cookies or storage");
  } finally {
    if (!input.browser) await browser.close();
    await site.close();
    await edge.close();
  }

  const lint = lintPageText(visibleText, input.landing, input.trademarks);
  for (const e of lint.errors) report.fail("honesty", "Honesty and trademarks", e);
  for (const w of lint.warnings) report.warn("honesty-warn", "Honesty and trademarks", w);
  if (!lint.errors.length) report.pass("honesty", "Honesty and trademarks", "the visible text passes the lint");
  return finish(report, visibleText);
}

function finish(report: Report, visibleText: string): PageCheckReport {
  return {
    version: CHECKS_VERSION,
    ranAt: new Date().toISOString(),
    errors: [...new Set(report.errors)],
    warnings: [...new Set(report.warnings)],
    items: report.items,
    visibleText: visibleText.replace(/\n{3,}/g, "\n\n").trim().slice(0, 20_000),
  };
}
