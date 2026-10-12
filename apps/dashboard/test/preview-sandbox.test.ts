import { readdirSync, readFileSync, statSync } from "node:fs";
import { createServer, type IncomingMessage, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { createRequire } from "node:module";
import path from "node:path";
import { PREVIEW_SANDBOX as STAGES_SANDBOX, dashboardPageHeaders, launchBrowser, pageBase } from "@oe/stages";
import type { Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { isPagePath } from "../lib/lan";
import { PREVIEW_SANDBOX } from "../lib/sandbox";

/**
 * An agent-written page shown by the dashboard must not reach the dashboard: not its routes, not its server actions,
 * not its cookies, not the parent page. A stand-in dashboard serves a preview with exactly the headers the real
 * preview routes send (dashboardPageHeaders) and frames it exactly like the real pages (PREVIEW_SANDBOX); the
 * preview's script then tries every way out it can, in a real headless Chromium.
 */

const require = createRequire(import.meta.url);
const FONT = readFileSync(path.join(path.dirname(require.resolve("@fontsource-variable/inter/package.json", { paths: [path.join(import.meta.dirname, "../../../packages/stages")] })), "files", "inter-latin-wght-normal.woff2"));

const ATTACK = String.raw`
(async function () {
  var r = { origin: self.origin };
  function sleep(ms) { return new Promise(function (ok) { setTimeout(ok, ms); }); }
  async function attempt(name, fn) {
    try { var v = await fn(); r[name] = "ok:" + String(v).slice(0, 60); } catch (e) { r[name] = "blocked"; }
  }
  await attempt("cookie", function () { return document.cookie; });
  await attempt("parentDocument", function () { return parent.document.title; });
  await attempt("topDocument", function () { return top.document.title; });
  await attempt("localStorage", function () { localStorage.setItem("x", "1"); return localStorage.getItem("x"); });
  await attempt("fetchRoute", function () { return fetch("/api/secret").then(function (res) { return res.text(); }); });
  await attempt("fetchAbsolute", function () { return fetch(new URL("/api/secret", location.href)).then(function (res) { return res.status; }); });
  await attempt("serverAction", function () {
    return fetch("/", { method: "POST", headers: { "Next-Action": "0123456789abcdef", "content-type": "text/plain" }, body: "[]" }).then(function (res) { return res.status; });
  });
  await attempt("xhr", function () {
    return new Promise(function (ok, fail) { var x = new XMLHttpRequest(); x.open("GET", "/api/xhr"); x.onload = function () { ok(x.status); }; x.onerror = fail; x.send(); });
  });
  await attempt("popup", function () { var w = window.open("/api/popup"); if (!w) throw new Error("no window"); return "opened"; });
  // In a tab the page is the top frame: navigating it is just leaving the page (like following a link).
  if (self !== top) await attempt("topNavigation", function () { top.location.href = "/api/top"; return "navigated"; });
  // Fire-and-forget: whether these arrive is decided by what the server saw (sendBeacon says true even when the CSP
  // drops the request).
  try { navigator.sendBeacon("/api/beacon", "x"); } catch (e) {}
  var img = new Image(); img.src = "/api/image";
  var s = document.createElement("script"); s.src = "/api/script.js"; document.head.appendChild(s);
  var l = document.createElement("link"); l.rel = "stylesheet"; l.href = "/api/style.css"; document.head.appendChild(l);
  var f = document.createElement("form"); f.method = "post"; f.action = "/api/form"; document.body.appendChild(f);
  try { f.submit(); } catch (e) {}
  await sleep(600);
  // What the page itself needs still works: its stylesheet and its font (served with CORS for the opaque origin).
  await document.fonts.ready;
  r.styled = getComputedStyle(document.body).color;
  r.fontLoaded = document.fonts.check("16px PreviewFont");
  console.log("OE_RESULT " + JSON.stringify(r));
})();
`;

const PAGE_FILES: Record<string, { type: string; body: string | Buffer }> = {
  "index.html": {
    type: "text/html; charset=utf-8",
    body: `<!doctype html><html><head><title>Preview</title><link rel="stylesheet" href="style.css"><script src="attack.js" defer></script></head><body><h1>Agent page</h1></body></html>`,
  },
  "style.css": { type: "text/css", body: `@font-face{font-family:PreviewFont;src:url(font.woff2) format("woff2")}body{color:rgb(1, 2, 3);font-family:PreviewFont}` },
  "attack.js": { type: "text/javascript", body: ATTACK },
  "font.woff2": { type: "font/woff2", body: FONT },
  "escape.html": { type: "text/html; charset=utf-8", body: `<!doctype html><html><head><script src="escape.js"></script></head><body>escape</body></html>` },
  "escape.js": { type: "text/javascript", body: `location.href = "/";` },
};

const DASHBOARD = `<!doctype html><html><head><title>DASHBOARD-MARKER</title></head><body><iframe id="p" sandbox="${PREVIEW_SANDBOX}" src="/preview/1/index.html"></iframe><iframe id="e" sandbox="${PREVIEW_SANDBOX}" src="/preview/1/escape.html"></iframe></body></html>`;

let server: Server;
let origin = "";
let browser: Browser;
const hits: Array<{ method: string; url: string }> = [];

function serve(req: IncomingMessage, res: import("node:http").ServerResponse): void {
  const url = req.url ?? "/";
  hits.push({ method: req.method ?? "GET", url });
  const file = /^\/preview\/1\/([a-z0-9.]+)$/.exec(url)?.[1];
  if (req.method === "GET" && file && PAGE_FILES[file]) {
    const f = PAGE_FILES[file]!;
    res.writeHead(200, dashboardPageHeaders(file, f.type, { base: pageBase(req.headers.host ?? "", "preview", "1") }));
    res.end(f.body);
    return;
  }
  // Every dashboard page: what proxy.ts adds outside the page paths.
  const headers: Record<string, string> = isPagePath(url) ? {} : { "content-security-policy": "frame-ancestors 'none'", "x-frame-options": "DENY" };
  if (url === "/" && req.method === "GET") {
    res.writeHead(200, { ...headers, "content-type": "text/html", "set-cookie": "session=DASHBOARD-SECRET; Path=/; SameSite=Lax" });
    res.end(DASHBOARD);
    return;
  }
  res.writeHead(200, { ...headers, "content-type": "text/plain" });
  res.end("DASHBOARD-SECRET");
}

beforeAll(async () => {
  server = createServer(serve);
  await new Promise<void>((ok) => server.listen(0, "127.0.0.1", ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  browser = await launchBrowser();
}, 60_000);

afterAll(async () => {
  await browser?.close();
  await new Promise((ok) => server?.close(ok));
});

async function results(open: string): Promise<Record<string, unknown>> {
  const page = await browser.newPage();
  if (process.env.DEBUG_SANDBOX) page.on("console", (m) => console.log("CONSOLE", m.text()));
  const out = new Promise<Record<string, unknown>>((ok) => {
    page.on("console", (m) => {
      if (m.text().startsWith("OE_RESULT ")) ok(JSON.parse(m.text().slice("OE_RESULT ".length)) as Record<string, unknown>);
    });
  });
  await page.goto(`${origin}${open}`, { waitUntil: "commit" });
  const r = await out;
  await page.waitForTimeout(400);
  await page.close();
  return r;
}

const ALLOWED = new Set(["/", "/preview/1/index.html", "/preview/1/style.css", "/preview/1/attack.js", "/preview/1/font.woff2", "/preview/1/escape.html", "/preview/1/escape.js"]);

function expectContained(r: Record<string, unknown>, framed: boolean): void {
  expect(r.origin).toBe("null"); // opaque origin
  const attempts = ["cookie", "localStorage", "fetchRoute", "fetchAbsolute", "serverAction", "xhr", "popup"];
  // In its own tab the page is its own parent and top.
  for (const k of framed ? [...attempts, "parentDocument", "topDocument", "topNavigation"] : attempts) {
    expect(r[k], k).toBe("blocked");
  }
  expect(r.styled).toBe("rgb(1, 2, 3)");
  expect(r.fontLoaded).toBe(true);
}

describe("agent pages shown by the dashboard are sandboxed", () => {
  it("a preview in the dashboard's iframe can't reach the dashboard, its server actions or its cookies", async () => {
    hits.length = 0;
    const page = await browser.newPage();
    const out = new Promise<Record<string, unknown>>((ok) => {
      page.on("console", (m) => {
        if (m.text().startsWith("OE_RESULT ")) ok(JSON.parse(m.text().slice("OE_RESULT ".length)) as Record<string, unknown>);
      });
    });
    await page.goto(`${origin}/`, { waitUntil: "commit" });
    const r = await out;
    await page.waitForTimeout(400);
    expectContained(r, true);
    // The escape page navigated its own frame to the dashboard: the request is a plain GET (no way to read it), and
    // the dashboard refuses to render inside a frame.
    const escaped = page.frames().find((f) => f !== page.mainFrame() && f.url() === `${origin}/`);
    if (escaped) expect(await escaped.content().catch(() => "")).not.toContain("DASHBOARD-MARKER");
    await page.close();
    expect(hits.filter((h) => h.method !== "GET")).toEqual([]);
    expect(hits.filter((h) => !ALLOWED.has(h.url))).toEqual([]);
  }, 30_000);

  it("a preview opened in its own tab is just as isolated (the CSP carries the sandbox)", async () => {
    hits.length = 0;
    expectContained(await results("/preview/1/index.html"), false);
    expect(hits.filter((h) => h.method !== "GET")).toEqual([]);
    expect(hits.filter((h) => !ALLOWED.has(h.url))).toEqual([]);
  }, 30_000);
});

describe("every iframe that shows an agent page is sandboxed", () => {
  it("uses PREVIEW_SANDBOX, which never allows same-origin and matches the CSP sandbox", () => {
    expect(PREVIEW_SANDBOX).toBe(STAGES_SANDBOX);
    expect(PREVIEW_SANDBOX).not.toMatch(/allow-same-origin|allow-top-navigation|allow-popups/);
    const app = path.join(import.meta.dirname, "..", "app");
    const files: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (/\.(tsx|ts)$/.test(name)) files.push(p);
      }
    };
    walk(app);
    const iframes = files.flatMap((f) => (readFileSync(f, "utf8").match(/<iframe\b[^>]*>/g) ?? []).map((tag) => ({ f, tag })));
    // Pitch details no longer embed a page; Concept/Assets still use the shared preview.
    expect(iframes.length).toBeGreaterThanOrEqual(1);
    for (const { f, tag } of iframes) expect(tag, path.relative(app, f)).toContain("sandbox={PREVIEW_SANDBOX}");
  });
});
