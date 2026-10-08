/**
 * Craft checks on a rendered composition: what an agent writing blind gets wrong and a viewer notices at once. The
 * renderer samples the film every SAMPLE_STEP seconds (the visible text blocks with their measured extents, and a
 * small screenshot's hash); these pure functions read the samples:
 * - text that holds still while running off the frame (a sentence, not one huge word bleeding off on purpose);
 * - two texts of similar size held on top of each other;
 * - a sentence held too small to read on a phone;
 * - a stretch where nothing on screen changes (dead time), or an opening that doesn't move.
 * Thresholds are conservative: a check that fires sends the film to the repair run, so it must be a real flaw.
 */

export const SAMPLE_STEP = 0.25;
/** Nothing changes on screen for this long (outside the end card) → dead time. */
export const MAX_STILL_SEC = 2.5;
/** The last seconds may hold (the end card). */
export const END_HOLD_SEC = 4;
/** The opening must move within this time. */
export const OPENING_SEC = 0.75;
/** A held sentence smaller than this (px on the 1080-wide frame) is unreadable on a phone. */
export const MIN_TEXT_PX = 20;

export interface TextBox {
  /** Stable per element across samples. */
  id: number;
  text: string;
  /** Extents of the text itself (transforms included), clipped by overflow containers. */
  x: number;
  y: number;
  w: number;
  h: number;
  opacity: number;
  /** Effective font size (computed size × the element's transform scale). */
  px: number;
  /** Ids of the text blocks that contain this one. */
  anc: number[];
}

export interface Sample {
  t: number;
  texts: TextBox[];
  /** Hash of a small screenshot: equal hashes = nothing changed. */
  hash: string;
}

/**
 * Runs in the page (a string: this package is compiled without the DOM types, and tsx would add helpers a page can't
 * see). A text block is the nearest non-inline ancestor of a text node, so per-letter spans count as their word or
 * line. Blocks under a clip-path or mask, clipped away by overflow, or covered by something else are left out: they
 * aren't what the viewer sees.
 */
export const LAYOUT_PROBE = String.raw`(() => {
  const W = innerWidth, H = innerHeight;
  const blockOf = (el) => {
    while (el && el !== document.body && /^inline/.test(getComputedStyle(el).display)) el = el.parentElement;
    return el;
  };
  const owners = new Set();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (!n.textContent.trim() || !n.parentElement) continue;
    if (n.parentElement.closest("script,style,svg defs,title")) continue;
    const b = blockOf(n.parentElement);
    if (b && b !== document.body && b !== document.documentElement) owners.add(b);
  }
  let next = window.__oeProbeNext || 1;
  for (const el of owners) if (!el.__oeProbeId) el.__oeProbeId = next++;
  window.__oeProbeNext = next;
  const out = [];
  for (const el of owners) {
    let opacity = 1, masked = false, hidden = false;
    let clip = { l: 0, t: 0, r: W, b: H };
    const anc = [];
    for (let e = el; e && e.nodeType === 1; e = e.parentElement) {
      const s = getComputedStyle(e);
      opacity *= parseFloat(s.opacity || "1");
      if (s.display === "none" || s.visibility === "hidden") hidden = true;
      if ((s.clipPath && s.clipPath !== "none") || (s.maskImage && s.maskImage !== "none") || (s.webkitMaskImage && s.webkitMaskImage !== "none")) masked = true;
      if (e !== el) {
        if (e.__oeProbeId && owners.has(e)) anc.push(e.__oeProbeId);
        if (s.overflow !== "visible" || s.overflowX !== "visible" || s.overflowY !== "visible") {
          const r = e.getBoundingClientRect();
          clip = { l: Math.max(clip.l, r.left), t: Math.max(clip.t, r.top), r: Math.min(clip.r, r.right), b: Math.min(clip.b, r.bottom) };
        }
      }
    }
    if (hidden || masked || opacity < 0.05) continue;
    // The text's own extents: the union of its text nodes (an element's other children, a drawn pointer say, don't count).
    const range = document.createRange();
    const tr = { left: Infinity, top: Infinity, right: -Infinity, bottom: -Infinity, width: 0, height: 0 };
    const tw = document.createTreeWalker(el, NodeFilter.SHOW_TEXT);
    for (let n = tw.nextNode(); n; n = tw.nextNode()) {
      if (!n.textContent.trim()) continue;
      range.selectNodeContents(n);
      const q = range.getBoundingClientRect();
      if (q.width < 0.5 || q.height < 0.5) continue;
      tr.left = Math.min(tr.left, q.left); tr.top = Math.min(tr.top, q.top); tr.right = Math.max(tr.right, q.right); tr.bottom = Math.max(tr.bottom, q.bottom);
    }
    tr.width = tr.right - tr.left; tr.height = tr.bottom - tr.top;
    if (!(tr.width >= 1 && tr.height >= 1)) continue;
    // Extents: the text's own box, clipped by overflow containers (but not by the frame: running off it is the point).
    const fl = clip.l <= 0 ? tr.left : Math.max(tr.left, clip.l), fr = clip.r >= W ? tr.right : Math.min(tr.right, clip.r);
    const ft = clip.t <= 0 ? tr.top : Math.max(tr.top, clip.t), fb = clip.b >= H ? tr.bottom : Math.min(tr.bottom, clip.b);
    if (fr - fl < 1 || fb - ft < 1) continue;
    // Covered by something else? Probe a few points inside the visible part of the text.
    const pts = [[0.5, 0.5], [0.2, 0.5], [0.8, 0.5]].map(([a, b]) => [Math.min(W - 1, Math.max(0, fl + (fr - fl) * a)), Math.min(H - 1, Math.max(0, ft + (fb - ft) * b))]);
    // Only something opaque hides it: another text's transparent box on top doesn't (that's the overlap check's case).
    const opaque = (e) => {
      const s = getComputedStyle(e);
      const bg = s.backgroundColor.match(/[\d.]+/g);
      return (bg && bg.length >= 3 && (bg.length < 4 || parseFloat(bg[3]) > 0.5)) || s.backgroundImage !== "none" || /^(IMG|CANVAS|svg|VIDEO)$/i.test(e.tagName);
    };
    const seen = pts.some(([x, y]) => {
      const hit = document.elementFromPoint(x, y);
      if (!hit || el.contains(hit) || hit.contains(el)) return true;
      for (let e = hit; e && !e.contains(el); e = e.parentElement) if (opaque(e)) return false;
      return true;
    });
    if (!seen) continue;
    const r = el.getBoundingClientRect();
    const scale = el.offsetHeight ? r.height / el.offsetHeight : 1;
    const first = (() => { const w = document.createTreeWalker(el, NodeFilter.SHOW_TEXT); for (let n = w.nextNode(); n; n = w.nextNode()) if (n.textContent.trim()) return n.parentElement; return el; })();
    const px = parseFloat(getComputedStyle(first).fontSize) * (Number.isFinite(scale) && scale > 0 ? scale : 1);
    const text = (el.innerText || el.textContent || "").replace(/\s+/g, " ").trim();
    if (!text) continue;
    out.push({ id: el.__oeProbeId, text: text.slice(0, 200), x: fl, y: ft, w: fr - fl, h: fb - ft, opacity, px, anc });
  }
  return out;
})()`;

const words = (s: string) => s.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
const fmt = (t: number) => `${Number(t.toFixed(2))} s`;
const quote = (s: string) => `“${s.length > 60 ? `${s.slice(0, 57)}…` : s}”`;

/** Same element, same place, same opacity in two consecutive samples: a held text, not one in motion. */
function held(a: TextBox, b: TextBox | undefined): boolean {
  return !!b && Math.abs(a.x - b.x) < 2 && Math.abs(a.y - b.y) < 2 && Math.abs(a.w - b.w) < 2 && Math.abs(a.h - b.h) < 2 && Math.abs(a.opacity - b.opacity) < 0.05;
}

export function craftErrors(samples: readonly Sample[], duration: number, frame: { width: number; height: number }): string[] {
  const errors: string[] = [];
  const seenCut = new Set<number>();
  const seenSmall = new Set<number>();
  const seenOverlap = new Set<string>();

  for (let k = 0; k + 1 < samples.length; k++) {
    const s = samples[k]!;
    const nextById = new Map(samples[k + 1]!.texts.map((b) => [b.id, b]));
    const still = s.texts.filter((b) => held(b, nextById.get(b.id)));

    for (const b of still) {
      if (b.opacity < 0.9) continue;
      const n = words(b.text);
      const out = b.x < -6 || b.y < -6 || b.x + b.w > frame.width + 6 || b.y + b.h > frame.height + 6;
      const inside = b.x < frame.width && b.y < frame.height && b.x + b.w > 0 && b.y + b.h > 0;
      if (n >= 3 && out && inside && !seenCut.has(b.id)) {
        seenCut.add(b.id);
        errors.push(`at ${fmt(s.t)} ${quote(b.text)} runs off the frame while it holds still: make it fit (smaller, fewer words per line, or wrapped)`);
      }
      if (n >= 2 && b.px < MIN_TEXT_PX && !seenSmall.has(b.id)) {
        seenSmall.add(b.id);
        errors.push(`at ${fmt(s.t)} ${quote(b.text)} is ${Math.round(b.px)}px: too small to read on a phone (at least ${MIN_TEXT_PX}px for words; 48px and up for lines that matter)`);
      }
    }

    const solid = still.filter((b) => b.opacity >= 0.6 && b.text.replace(/\s/g, "").length >= 3);
    for (let i = 0; i < solid.length; i++) {
      for (let j = i + 1; j < solid.length; j++) {
        const a = solid[i]!;
        const b = solid[j]!;
        if (a.anc.includes(b.id) || b.anc.includes(a.id) || a.text === b.text) continue;
        const ratio = Math.max(a.px, b.px) / Math.max(1, Math.min(a.px, b.px));
        if (ratio > 2.5) continue; // a huge background word behind a line is layering, not a collision
        // A text's box includes its leading and descenders: tight display type (line-height under 1) makes stacked
        // lines' boxes touch. Compare the ink, roughly: trim a fifth of the font size off the top and the bottom.
        const [ay, ah] = [a.y + a.px * 0.2, Math.max(1, a.h - a.px * 0.4)];
        const [by, bh] = [b.y + b.px * 0.2, Math.max(1, b.h - b.px * 0.4)];
        const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const iy = Math.min(ay + ah, by + bh) - Math.max(ay, by);
        if (ix <= 0 || iy <= 0) continue;
        if ((ix * iy) / Math.min(a.w * ah, b.w * bh) < 0.25) continue;
        const key = [a.text, b.text].sort().join("\u0000");
        if (seenOverlap.has(key)) continue;
        seenOverlap.add(key);
        errors.push(`at ${fmt(s.t)} ${quote(a.text)} and ${quote(b.text)} sit on top of each other: give each its own time or place (one leaves before the next arrives)`);
      }
    }
  }

  // Dead time: identical frames for too long, outside the end card's hold.
  const holdFrom = duration - END_HOLD_SEC;
  for (let i = 0; i < samples.length; ) {
    let j = i;
    while (j + 1 < samples.length && samples[j + 1]!.hash === samples[i]!.hash) j++;
    const from = samples[i]!.t;
    const to = Math.min(samples[j]!.t, holdFrom);
    if (to - from >= MAX_STILL_SEC) errors.push(`nothing on screen changes from ${fmt(from)} to ${fmt(samples[j]!.t)}: cut sooner, or keep the frame alive (a slow push, a breath, a texture, the next element arriving)`);
    i = j + 1;
  }
  const opening = samples.filter((s) => s.t <= OPENING_SEC + 1e-6);
  if (opening.length >= 2 && opening.every((s) => s.hash === opening[0]!.hash)) {
    errors.push(`the first ${OPENING_SEC} s don't move: start in motion on the very first frame (the hook is the first second)`);
  }
  return errors.slice(0, 8);
}
