/**
 * Renders every sample landing page in fixtures/landing/ into data/landing-gallery/ (one folder per sample, plus an
 * index), the way publishing would, but sending nothing. For reviewing the art directions:
 *   pnpm landing:gallery                      # every sample as designed
 *   pnpm landing:gallery --all-directions     # also every sample in every direction and scheme
 *   pnpm landing:gallery --out <dir>          # somewhere else than data/landing-gallery
 *   pnpm landing:gallery --serve              # then serve it on http://127.0.0.1:3300 (OE_GALLERY_PORT)
 * Then open data/landing-gallery/index.html (or serve the folder).
 */
import { createReadStream, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import path from "node:path";
import { DIRECTIONS, DIRECTION_KEYS, LandingCopySchema, lintAssets, repoRoot, type Direction, type LandingCopy } from "@oe/core";
import { esc, renderSite } from "@oe/stages";

const OPERATOR = { name: "Sample Operator", email: "hello@example.com", mailingAddress: "123 Example Street, Montreal QC H2X 1Y4, Canada", brand: "" };
const root = repoRoot();
const outAt = process.argv.indexOf("--out");
const out = outAt > 0 && process.argv[outAt + 1] ? path.resolve(process.argv[outAt + 1]!) : path.join(root, "data", "landing-gallery");
const all = process.argv.includes("--all-directions");

const samples = readdirSync(path.join(root, "fixtures", "landing"))
  .filter((f) => f.endsWith(".json"))
  .sort()
  .map((f) => {
    const name = f.replace(/\.json$/, "");
    const parsed = LandingCopySchema.safeParse(JSON.parse(readFileSync(path.join(root, "fixtures", "landing", f), "utf8")));
    if (!parsed.success) throw new Error(`${f}: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`);
    const lint = lintAssets(
      {
        landing: parsed.data,
        distribution: {
          threads: [{ url: "https://example.com/t", title: "t", platform: "p", published_at: "2026-09-01", why_relevant: "w", reply_draft: "An answer first. Disclosure: I'm building a tool for this: {link}" }],
          seo_article: { title: "t", slug: "t", target_queries: ["q"], meta_description: "m", markdown: "x".repeat(200) },
        },
      },
      [],
    );
    for (const e of lint.errors) console.error(`✗ ${name}: ${e}`);
    for (const w of lint.warnings) if (!w.startsWith("No second headline")) console.warn(`! ${name}: ${w}`);
    return { name, landing: parsed.data };
  });

rmSync(out, { recursive: true, force: true });
const rendered: Array<{ dir: string; landing: LandingCopy; label: string }> = [];
function render(dir: string, landing: LandingCopy, label: string) {
  const files = renderSite({ testId: "gallery", edgeUrl: null, landing, operator: OPERATOR });
  for (const [rel, content] of Object.entries(files)) {
    const file = path.join(out, dir, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, content);
  }
  rendered.push({ dir, landing, label });
}
for (const s of samples) render(s.name, s.landing, "as designed");
for (const s of all ? samples : []) {
  for (const direction of DIRECTION_KEYS) {
    for (const scheme of DIRECTIONS[direction].schemes) {
      if (direction === s.landing.design.direction && scheme === s.landing.design.scheme) continue;
      render(`${s.name}--${direction}-${scheme}`, { ...s.landing, design: { ...s.landing.design, direction: direction as Direction, scheme } }, `${DIRECTIONS[direction].name}, ${scheme}`);
    }
  }
}

// Each card shows the top of the page live (a scaled-down frame) so directions can be compared at a glance.
const cards = rendered
  .map(
    (r) => `<li><a href="${esc(r.dir)}/index.html"><span class="shot"><iframe src="${esc(r.dir)}/index.html" sandbox="allow-scripts allow-forms" loading="lazy" tabindex="-1" aria-hidden="true" title=""></iframe></span><strong>${esc(r.landing.product_name)}</strong><span>${esc(DIRECTIONS[r.landing.design.direction].name)} · ${esc(r.landing.design.scheme)}${r.label === "as designed" ? "" : " (restyled)"}</span><em>${esc(r.landing.design.brief.concept)}</em></a></li>`,
  )
  .join("\n");
writeFileSync(
  path.join(out, "index.html"),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Landing page gallery</title>
<style>body{font:16px/1.5 system-ui,sans-serif;margin:0;padding:32px 20px;background:#f6f5f2;color:#1b1b1d}h1{margin:0 0 6px}p{margin:0 0 24px;color:#55555c}ul{list-style:none;margin:0;padding:0;display:grid;gap:12px;grid-template-columns:repeat(auto-fill,minmax(300px,1fr))}a{display:grid;gap:4px;padding:12px 12px 16px;border-radius:12px;background:#fff;border:1px solid #e3e1db;color:inherit;text-decoration:none}a:hover{border-color:#1b1b1d}span{font-size:14px;color:#55555c}em{font-size:13.5px;color:#55555c}
.shot{display:block;position:relative;aspect-ratio:16/10;overflow:hidden;border-radius:8px;margin-bottom:8px;background:#eee;border:1px solid #e3e1db}.shot iframe{position:absolute;top:0;left:0;width:1440px;height:900px;border:0;transform:scale(var(--k,.25));transform-origin:0 0;pointer-events:none}
@media (min-width:700px){ul{grid-template-columns:repeat(auto-fill,minmax(360px,1fr))}}</style>
<script>addEventListener("DOMContentLoaded",()=>{const fit=()=>document.querySelectorAll(".shot").forEach(s=>s.style.setProperty("--k",String(s.clientWidth/1440)));fit();addEventListener("resize",fit)})</script></head>
<body><h1>Landing page gallery</h1><p>${rendered.length} pages rendered from fixtures/landing/ with the publishing template. Nothing is sent anywhere.</p><ul>
${cards}
</ul></body></html>
`,
);
console.log(`rendered ${rendered.length} page(s) into ${path.relative(root, out)}/`);

if (process.argv.includes("--serve")) {
  const port = Number(process.env.OE_GALLERY_PORT ?? 3300);
  const types: Record<string, string> = { ".html": "text/html; charset=utf-8", ".css": "text/css; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".svg": "image/svg+xml", ".woff2": "font/woff2" };
  createServer((req, res) => {
    let rel = decodeURIComponent(new URL(req.url ?? "/", "http://gallery").pathname);
    if (rel.endsWith("/")) rel += "index.html";
    const file = path.join(out, rel);
    if (!file.startsWith(out + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end("not found");
      return;
    }
    res.writeHead(200, { "content-type": types[path.extname(file)] ?? "application/octet-stream", "cache-control": "no-store" });
    createReadStream(file).pipe(res);
  }).listen(port, "127.0.0.1", () => console.log(`gallery on http://127.0.0.1:${port}/`));
}
