/**
 * Writes the landing page textures (packages/stages/src/landing/static/textures/*.svg). They are CSS masks: the
 * shapes' alpha is what shows, painted in the page's --texture color. Run after changing a texture:
 *   pnpm tsx scripts/make-landing-textures.ts
 */
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import { repoRoot } from "@oe/core";

const dir = path.join(repoRoot(), "packages", "stages", "src", "landing", "static", "textures");
mkdirSync(dir, { recursive: true });
const svg = (w: number, h: number, body: string) => `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>\n`;

// Fine noise, alpha only.
writeFileSync(
  path.join(dir, "grain.svg"),
  svg(
    220,
    220,
    `<filter id="n" x="0" y="0" width="100%" height="100%"><feTurbulence type="fractalNoise" baseFrequency="0.85" numOctaves="3" stitchTiles="stitch"/><feColorMatrix values="0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 1.8 0 0 0 -0.62"/></filter><rect width="220" height="220" filter="url(#n)"/>`,
  ),
);
// Graph paper: a major line every tile, minor lines every quarter.
writeFileSync(
  path.join(dir, "grid.svg"),
  svg(96, 96, `<g shape-rendering="crispEdges"><path d="M24.5 0V96M48.5 0V96M72.5 0V96M0 24.5H96M0 48.5H96M0 72.5H96" stroke="#000" stroke-opacity=".38" fill="none"/><path d="M.5 0V96M0 .5H96" stroke="#000" fill="none"/></g>`),
);
writeFileSync(path.join(dir, "dots.svg"), svg(22, 22, `<circle cx="11" cy="11" r="1.4"/>`));
writeFileSync(path.join(dir, "lines.svg"), svg(8, 34, `<rect y="33" width="8" height="1"/>`));
writeFileSync(path.join(dir, "scanlines.svg"), svg(4, 4, `<rect width="4" height="2"/>`));

// Topographic contours: a smooth periodic height field (sums of sines with whole-number frequencies, so the tile
// repeats seamlessly), traced with marching squares and joined into polylines. Every fifth line is an index contour.
const T = 640;
const N = 80;
const terms: Array<[number, number, number, number]> = [
  [1, 0, 1.0, 0.3],
  [0, 1, 0.9, 1.7],
  [1, 1, 0.7, 2.4],
  [1, -1, 0.6, 0.9],
  [2, 1, 0.45, 4.1],
  [1, 2, 0.4, 5.2],
  [2, -1, 0.35, 3.3],
  [3, 1, 0.22, 1.1],
  [1, 3, 0.2, 2.8],
  [3, -2, 0.12, 0.4],
];
const height = (x: number, y: number) => terms.reduce((s, [p, q, a, phi]) => s + a * Math.sin((2 * Math.PI * (p * x + q * y)) / T + phi), 0);
const step = T / N;
const grid: number[][] = [];
for (let j = 0; j <= N; j++) {
  grid.push([]);
  for (let i = 0; i <= N; i++) grid[j]!.push(height(i * step, j * step));
}
const values = grid.flat();
const [lo, hi] = [Math.min(...values), Math.max(...values)];
const LEVELS = 22;
const round = (n: number) => Math.round(n * 10) / 10;

function trace(level: number): Array<Array<[number, number]>> {
  const segs: Array<[[number, number], [number, number]]> = [];
  const lerp = (a: number, b: number) => (level - a) / (b - a);
  for (let j = 0; j < N; j++) {
    for (let i = 0; i < N; i++) {
      const v = [grid[j]![i]!, grid[j]![i + 1]!, grid[j + 1]![i + 1]!, grid[j + 1]![i]!];
      const code = v.reduce((c, val, k) => c | ((val > level ? 1 : 0) << k), 0);
      if (code === 0 || code === 15) continue;
      const x = i * step;
      const y = j * step;
      const edge = [
        (): [number, number] => [x + step * lerp(v[0]!, v[1]!), y],
        (): [number, number] => [x + step, y + step * lerp(v[1]!, v[2]!)],
        (): [number, number] => [x + step * lerp(v[3]!, v[2]!), y + step],
        (): [number, number] => [x, y + step * lerp(v[0]!, v[3]!)],
      ];
      const table: Record<number, Array<[number, number]>> = {
        1: [[3, 0]], 2: [[0, 1]], 3: [[3, 1]], 4: [[1, 2]], 5: [[3, 0], [1, 2]], 6: [[0, 2]], 7: [[3, 2]],
        8: [[2, 3]], 9: [[0, 2]], 10: [[0, 1], [2, 3]], 11: [[1, 2]], 12: [[1, 3]], 13: [[0, 1]], 14: [[3, 0]],
      };
      for (const [a, b] of table[code] ?? []) segs.push([edge[a]!(), edge[b]!()]);
    }
  }
  // Join segments that share endpoints into polylines.
  const key = ([px, py]: [number, number]) => `${round(px)},${round(py)}`;
  const byEnd = new Map<string, number[]>();
  segs.forEach(([a, b], idx) => {
    for (const p of [a, b]) byEnd.set(key(p), [...(byEnd.get(key(p)) ?? []), idx]);
  });
  const used = new Set<number>();
  const lines: Array<Array<[number, number]>> = [];
  for (let s = 0; s < segs.length; s++) {
    if (used.has(s)) continue;
    used.add(s);
    const line: Array<[number, number]> = [segs[s]![0], segs[s]![1]];
    for (const forward of [true, false]) {
      for (;;) {
        const end = forward ? line[line.length - 1]! : line[0]!;
        const next = (byEnd.get(key(end)) ?? []).find((idx) => !used.has(idx));
        if (next === undefined) break;
        used.add(next);
        const [a, b] = segs[next]!;
        const p = key(a) === key(end) ? b : a;
        if (forward) line.push(p);
        else line.unshift(p);
      }
    }
    lines.push(line);
  }
  return lines;
}

const path2d = (lines: Array<Array<[number, number]>>) =>
  lines
    .filter((l) => l.length > 2)
    .map((l) => `M${l.map(([px, py]) => `${round(px)} ${round(py)}`).join("L")}`)
    .join("");
const minor: string[] = [];
const major: string[] = [];
for (let k = 1; k < LEVELS; k++) (k % 5 === 0 ? major : minor).push(path2d(trace(lo + ((hi - lo) * k) / LEVELS)));
writeFileSync(
  path.join(dir, "contours.svg"),
  svg(T, T, `<g fill="none" stroke="#000" stroke-linejoin="round"><path stroke-width="1" stroke-opacity=".7" d="${minor.join("")}"/><path stroke-width="1.8" d="${major.join("")}"/></g>`),
);
console.log(`wrote textures to ${path.relative(repoRoot(), dir)}`);
