/**
 * Renders the sample landing pages into data/landing-gallery/ (one folder per page, plus an index), the way
 * publishing would, but sending nothing. The samples are handwritten agent-style pages in fixtures/landing/<name>/
 * (landing.json + site/), the same format the Assets, Pitch and Design stages write.
 *   pnpm landing:gallery                    # every sample, desktop and 375 px thumbnails
 *   pnpm landing:gallery --checks           # also run the code checks on each (headless Chromium, a few seconds each)
 *   pnpm landing:gallery --legacy           # also the old template samples (fixtures/landing-template), which still
 *                                           # render bundles from before agent-written pages
 *   pnpm landing:gallery --legacy --all-directions   # … in every art direction and scheme
 *   pnpm landing:gallery --out <dir>        # somewhere else than data/landing-gallery
 *   pnpm landing:gallery --serve            # then serve it on http://127.0.0.1:3300 (OE_GALLERY_PORT), each page with
 *                                           # the production CSP (scoped to its folder) and sandboxed, like a preview
 */
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { DIRECTIONS, DIRECTION_KEYS, LandingCopySchema, PageLandingSchema, repoRoot, type Direction, type LandingCopy, type PageLanding } from "@oe/core";
import { CONTENT_TYPES, checkPage, dashboardPageHeaders, esc, launchBrowser, readSiteDir, renderPageSite, renderSite, type PageCheckReport, type SiteFiles } from "@oe/stages";

const OPERATOR = { name: "Sample Operator", email: "hello@example.com", mailingAddress: "123 Example Street, Montreal QC H2X 1Y4, Canada", brand: "" };
const TRADEMARKS = ["Garmin", "BaseCamp", "Apple", "macOS", "Palm"];
const root = repoRoot();
const arg = (name: string) => process.argv.includes(name);
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 && process.argv[outAt + 1] ? path.resolve(process.argv[outAt + 1]!) : path.join(root, "data", "landing-gallery");

interface Card {
  dir: string;
  title: string;
  meta: string;
  concept: string;
  checks?: PageCheckReport;
}

function write(dir: string, files: SiteFiles): void {
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(out, dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
}

rmSync(out, { recursive: true, force: true });
const cards: Card[] = [];

// Agent-written pages.
const samples = readdirSync(path.join(root, "fixtures", "landing"))
  .filter((d) => statSync(path.join(root, "fixtures", "landing", d)).isDirectory())
  .sort()
  .map((name) => {
    const dir = path.join(root, "fixtures", "landing", name);
    const landing: PageLanding = PageLandingSchema.parse(JSON.parse(readFileSync(path.join(dir, "landing.json"), "utf8")));
    const { files, errors } = readSiteDir(path.join(dir, "site"));
    if (errors.length) throw new Error(`${name}: ${errors.join("; ")}`);
    return { name, landing, files };
  });
const browser = arg("--checks") ? await launchBrowser() : undefined;
for (const s of samples) {
  write(s.name, renderPageSite({ testId: "gallery", edgeUrl: null, landing: s.landing, files: s.files, operator: OPERATOR, preview: true }));
  const checks = browser ? await checkPage({ landing: s.landing, files: s.files, operator: OPERATOR, trademarks: TRADEMARKS, browser }) : undefined;
  if (checks) console.log(`${checks.errors.length ? "✗" : "✓"} ${s.name}: ${checks.errors.length} error(s), ${checks.warnings.length} warning(s)${checks.errors.map((e) => `\n    ${e}`).join("")}`);
  cards.push({ dir: s.name, title: s.landing.product_name, meta: `${s.landing.fonts.join(" + ") || "system fonts"} · ${Object.keys(s.files).length} files`, concept: s.landing.brief.concept, checks });
}
await browser?.close();

// The old template, for bundles from before agent-written pages.
const legacy: Card[] = [];
if (arg("--legacy")) {
  const dir = path.join(root, "fixtures", "landing-template");
  for (const f of readdirSync(dir).filter((x) => x.endsWith(".json")).sort()) {
    const name = f.replace(/\.json$/, "");
    const landing: LandingCopy = LandingCopySchema.parse(JSON.parse(readFileSync(path.join(dir, f), "utf8")));
    const variants: Array<[string, LandingCopy, string]> = [[`template-${name}`, landing, "as designed"]];
    if (arg("--all-directions")) {
      for (const direction of DIRECTION_KEYS) {
        for (const scheme of DIRECTIONS[direction].schemes) {
          if (direction === landing.design.direction && scheme === landing.design.scheme) continue;
          variants.push([`template-${name}--${direction}-${scheme}`, { ...landing, design: { ...landing.design, direction: direction as Direction, scheme } }, "restyled"]);
        }
      }
    }
    for (const [d, l, label] of variants) {
      write(d, renderSite({ testId: "gallery", edgeUrl: null, landing: l, operator: OPERATOR, preview: true }));
      legacy.push({ dir: d, title: l.product_name, meta: `${DIRECTIONS[l.design.direction].name} · ${l.design.scheme}${label === "restyled" ? " (restyled)" : ""}`, concept: l.design.brief.concept });
    }
  }
}

const card = (c: Card) => {
  const status = c.checks
    ? `<span class="chk ${c.checks.errors.length ? "bad" : "ok"}">${c.checks.errors.length ? `✗ ${c.checks.errors.length} check(s) failing` : "✓ code checks pass"}</span>`
    : "";
  return `<li><a href="${esc(c.dir)}/index.html"><span class="shots"><span class="shot desk"><iframe src="${esc(c.dir)}/index.html" sandbox="allow-scripts allow-forms" loading="lazy" tabindex="-1" aria-hidden="true" title=""></iframe></span><span class="shot phone"><iframe src="${esc(c.dir)}/index.html" sandbox="allow-scripts allow-forms" loading="lazy" tabindex="-1" aria-hidden="true" title=""></iframe></span></span><strong>${esc(c.title)}</strong><span>${esc(c.meta)}</span>${status}<em>${esc(c.concept)}</em></a></li>`;
};
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Landing page gallery</title>
<style>:root{color-scheme:light dark;--bg:#f6f5f2;--card:#fff;--fg:#1b1b1d;--fg2:#55555c;--line:#e3e1db}@media (prefers-color-scheme:dark){:root{--bg:#141413;--card:#1d1d1b;--fg:#f2f1ec;--fg2:#b0afa8;--line:#34332f}}
body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:var(--bg);color:var(--fg)}h1{margin:0 0 6px}h2{margin:40px 0 12px}p{margin:0 0 24px;color:var(--fg2)}ul{list-style:none;margin:0;padding:0;display:grid;gap:14px;grid-template-columns:repeat(auto-fill,minmax(320px,1fr))}a{display:grid;gap:4px;padding:12px 12px 16px;border-radius:12px;background:var(--card);border:1px solid var(--line);color:inherit;text-decoration:none}a:hover{border-color:var(--fg)}span{font-size:14px;color:var(--fg2)}em{font-size:13.5px;color:var(--fg2)}
.shots{display:grid;grid-template-columns:1fr 92px;gap:8px;margin-bottom:8px}.shot{display:block;position:relative;overflow:hidden;border-radius:8px;background:#eee;border:1px solid var(--line)}.desk{aspect-ratio:16/10}.phone{aspect-ratio:375/760}.shot iframe{position:absolute;top:0;left:0;border:0;transform-origin:0 0;pointer-events:none}.desk iframe{width:1440px;height:900px;transform:scale(var(--k,.2))}.phone iframe{width:375px;height:760px;transform:scale(var(--p,.24))}
.chk{font-weight:600}.chk.ok{color:#0a7a2a}.chk.bad{color:#b42318}@media (prefers-color-scheme:dark){.chk.ok{color:#5fd07f}.chk.bad{color:#ff8a80}}
@media (min-width:700px){ul{grid-template-columns:repeat(auto-fill,minmax(420px,1fr))}}</style>
<script>addEventListener("DOMContentLoaded",()=>{const fit=()=>{document.querySelectorAll(".desk").forEach(s=>s.style.setProperty("--k",String(s.clientWidth/1440)));document.querySelectorAll(".phone").forEach(s=>s.style.setProperty("--p",String(s.clientWidth/375)))};fit();addEventListener("resize",fit)})</script></head>
<body><h1>Landing page gallery</h1><p>${cards.length} agent-style sample pages from fixtures/landing/, rendered as published (oe.js in preview mode: nothing is sent). Desktop and 375 px.</p><ul>
${cards.map(card).join("\n")}
</ul>${legacy.length ? `<h2>Old template</h2><p>${legacy.length} pages from fixtures/landing-template/: how bundles from before agent-written pages still render.</p><ul>\n${legacy.map(card).join("\n")}\n</ul>` : ""}</body></html>
`,
);
console.log(`rendered ${cards.length + legacy.length} page(s) into ${path.relative(root, out)}/`);

if (arg("--serve")) {
  const port = Number(process.env.OE_GALLERY_PORT ?? 3300);
  createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url ?? "/", "http://gallery").pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(out, rel);
    if (!file.startsWith(out + path.sep) || !existsSync(file) || !statSync(file).isFile() || path.basename(file) === "_headers") {
      res.writeHead(404).end("not found");
      return;
    }
    const type = CONTENT_TYPES[path.extname(file)] ?? "application/octet-stream";
    const page = rel.split("/").filter(Boolean)[0];
    // The index is ours; every page is served like a dashboard preview: the production CSP scoped to its folder, sandboxed.
    const headers = rel === "/index.html" ? { "content-type": type, "cache-control": "no-store" } : dashboardPageHeaders(file, type, { base: `http://${req.headers.host}/${page}/` });
    res.writeHead(200, headers);
    res.end(readFileSync(file));
  }).listen(port, "127.0.0.1", () => console.log(`gallery on http://127.0.0.1:${port}/`));
}
