import { readFileSync } from "node:fs";
import path from "node:path";
import { DIRECTIONS, repoRoot, type Direction, type LandingDesign, type Texture } from "@oe/core";
import { contrast, mix, oklch, readableOn, toOklch, withContrast, type Oklch } from "./color";

/**
 * What each art direction is made of: fonts (self-hosted, OFL, from @fontsource packages), paper and ink recipes per
 * scheme, a default second accent, and the texture defaults. The page CSS lives in static/base.css plus
 * static/directions/<direction>.css; this module turns an agent's choices into the tokens those files use.
 */

import { FONTS, fontFaceRules, fontPath, type Face, type FontKey } from "./fonts";

export { FONTS, type FontKey };

export type Scheme = "light" | "dark";

/** Page neutrals before contrast correction. `h` is the accent's hue, for directions whose paper takes a tint. */
interface Neutrals {
  paper: string;
  paper2: string;
  card: string;
  ink: string;
  ink2: string;
  line: string;
  texture: string;
}

export interface DirectionSpec {
  fonts: { display: FontKey; body: FontKey; label: FontKey; accent?: FontKey };
  /** Used for bundles without a design, and as the suggestion in the prompt. */
  texture: Texture;
  neutrals: (scheme: Scheme, h: number) => Neutrals;
  /** Second accent when the agent gives none. */
  accent2: (accent: Oklch, scheme: Scheme) => string;
}

const hueNear = (h: number, target: number, within: number) => Math.abs(((h - target + 540) % 360) - 180) <= within;

export const DIRECTION_SPECS: Record<Direction, DirectionSpec> = {
  editorial: {
    fonts: { display: "fraunces", body: "newsreader", label: "newsreader" },
    texture: "grain",
    neutrals: (s) =>
      s === "light"
        ? { paper: oklch(0.972, 0.012, 85), paper2: oklch(0.948, 0.016, 82), card: oklch(0.985, 0.008, 85), ink: oklch(0.2, 0.012, 60), ink2: oklch(0.43, 0.014, 60), line: oklch(0.84, 0.016, 78), texture: oklch(0.5, 0.02, 70) }
        : { paper: oklch(0.175, 0.01, 60), paper2: oklch(0.205, 0.012, 60), card: oklch(0.2, 0.011, 60), ink: oklch(0.93, 0.016, 85), ink2: oklch(0.76, 0.016, 80), line: oklch(0.34, 0.012, 70), texture: oklch(0.9, 0.02, 80) },
    accent2: (a) => oklch(Math.min(0.62, a.l), Math.min(a.c, 0.16), a.h),
  },
  blueprint: {
    fonts: { display: "spaceGrotesk", body: "spaceGrotesk", label: "jetbrainsMono" },
    texture: "grid",
    neutrals: (s) =>
      s === "light"
        ? { paper: oklch(0.985, 0.007, 250), paper2: oklch(0.962, 0.014, 250), card: "#ffffff", ink: oklch(0.24, 0.05, 262), ink2: oklch(0.45, 0.045, 258), line: oklch(0.84, 0.035, 250), texture: oklch(0.72, 0.07, 248) }
        : { paper: oklch(0.31, 0.085, 258), paper2: oklch(0.275, 0.08, 258), card: oklch(0.34, 0.085, 258), ink: oklch(0.975, 0.01, 250), ink2: oklch(0.86, 0.035, 250), line: oklch(0.52, 0.08, 255), texture: oklch(0.62, 0.09, 250) },
    accent2: () => oklch(0.72, 0.17, 55),
  },
  dossier: {
    fonts: { display: "archivo", body: "archivo", label: "courierPrime" },
    texture: "grain",
    neutrals: () => ({ paper: oklch(0.905, 0.045, 86), paper2: oklch(0.875, 0.052, 83), card: oklch(0.985, 0.012, 95), ink: oklch(0.2, 0.018, 60), ink2: oklch(0.38, 0.03, 62), line: oklch(0.72, 0.045, 78), texture: oklch(0.45, 0.05, 70) }),
    // Rubber-stamp red, or a dark blue-black ink stamp when the accent is already red.
    accent2: (a) => (hueNear(a.h, 27, 35) && a.c > 0.06 ? oklch(0.36, 0.09, 262) : oklch(0.52, 0.19, 27)),
  },
  topo: {
    fonts: { display: "bigShoulders", body: "figtree", label: "figtree" },
    texture: "contours",
    neutrals: (s) =>
      s === "light"
        ? { paper: oklch(0.958, 0.024, 95), paper2: oklch(0.928, 0.03, 110), card: oklch(0.987, 0.012, 95), ink: oklch(0.25, 0.035, 155), ink2: oklch(0.43, 0.03, 140), line: oklch(0.82, 0.03, 100), texture: oklch(0.7, 0.06, 75) }
        : { paper: oklch(0.205, 0.026, 162), paper2: oklch(0.24, 0.03, 160), card: oklch(0.25, 0.03, 160), ink: oklch(0.945, 0.022, 95), ink2: oklch(0.79, 0.03, 110), line: oklch(0.37, 0.035, 155), texture: oklch(0.42, 0.05, 150) },
    accent2: (a) => (hueNear(a.h, 50, 40) ? oklch(0.62, 0.12, 200) : oklch(0.68, 0.17, 50)),
  },
  soft: {
    fonts: { display: "fredoka", body: "nunito", label: "nunito", accent: "caveat" },
    texture: "dots",
    neutrals: (_s, h) => ({ paper: oklch(0.975, 0.016, h), paper2: oklch(0.945, 0.03, h), card: "#ffffff", ink: oklch(0.28, 0.035, h), ink2: oklch(0.45, 0.035, h), line: oklch(0.89, 0.03, h), texture: oklch(0.82, 0.06, h) }),
    accent2: (a) => oklch(0.82, 0.12, (a.h + 75) % 360),
  },
  poster: {
    fonts: { display: "anton", body: "inter", label: "inter" },
    texture: "halftone",
    neutrals: (s) =>
      s === "light"
        ? { paper: oklch(0.965, 0.014, 95), paper2: oklch(0.93, 0.018, 95), card: "#ffffff", ink: oklch(0.15, 0.005, 60), ink2: oklch(0.36, 0.005, 60), line: oklch(0.15, 0.005, 60), texture: oklch(0.15, 0.005, 60) }
        : { paper: oklch(0.15, 0.006, 270), paper2: oklch(0.19, 0.008, 270), card: oklch(0.2, 0.008, 270), ink: oklch(0.97, 0.008, 95), ink2: oklch(0.82, 0.008, 95), line: oklch(0.97, 0.008, 95), texture: oklch(0.97, 0.008, 95) },
    accent2: (a) => (hueNear(a.h, 100, 30) ? oklch(0.7, 0.2, 350) : oklch(0.9, 0.17, 100)),
  },
  swiss: {
    fonts: { display: "instrumentSans", body: "instrumentSans", label: "instrumentSans" },
    texture: "none",
    neutrals: (s, h) =>
      s === "light"
        ? { paper: oklch(0.992, 0.002, h), paper2: oklch(0.968, 0.005, h), card: "#ffffff", ink: oklch(0.17, 0.006, h), ink2: oklch(0.45, 0.008, h), line: oklch(0.89, 0.005, h), texture: oklch(0.85, 0.005, h) }
        : { paper: oklch(0.155, 0.006, h), paper2: oklch(0.19, 0.008, h), card: oklch(0.185, 0.008, h), ink: oklch(0.965, 0.004, h), ink2: oklch(0.76, 0.008, h), line: oklch(0.3, 0.008, h), texture: oklch(0.3, 0.008, h) },
    accent2: (a) => oklch(a.l, a.c, a.h),
  },
  terminal: {
    fonts: { display: "jetbrainsMono", body: "jetbrainsMono", label: "jetbrainsMono" },
    texture: "scanlines",
    neutrals: (_s, h) => ({ paper: oklch(0.145, 0.012, h), paper2: oklch(0.175, 0.014, h), card: oklch(0.185, 0.016, h), ink: oklch(0.91, 0.045, h), ink2: oklch(0.74, 0.04, h), line: oklch(0.33, 0.03, h), texture: oklch(0.05, 0, 0) }),
    accent2: (a) => (hueNear(a.h, 75, 35) ? oklch(0.8, 0.16, 150) : oklch(0.82, 0.16, 75)),
  },
  studio: {
    fonts: { display: "geist", body: "geist", label: "geist", accent: "instrumentSerif" },
    texture: "grain",
    neutrals: (s, h) =>
      s === "dark"
        ? { paper: oklch(0.135, 0.012, h), paper2: oklch(0.165, 0.014, h), card: oklch(0.19, 0.016, h), ink: oklch(0.975, 0.004, h), ink2: oklch(0.75, 0.012, h), line: oklch(0.3, 0.016, h), texture: oklch(0.9, 0.01, h) }
        : { paper: oklch(0.985, 0.004, h), paper2: oklch(0.963, 0.008, h), card: "#ffffff", ink: oklch(0.17, 0.012, h), ink2: oklch(0.45, 0.014, h), line: oklch(0.9, 0.008, h), texture: oklch(0.4, 0.01, h) },
    accent2: (a) => oklch(Math.max(a.l, 0.6), Math.min(0.2, a.c + 0.02), (a.h + 40) % 360),
  },
};

/** The design a bundle written before art direction existed renders with. */
export const LEGACY_DIRECTION: Direction = "swiss";

export function schemeFor(direction: Direction, scheme: Scheme): Scheme {
  const offered: readonly Scheme[] = DIRECTIONS[direction].schemes;
  return offered.includes(scheme) ? scheme : offered[0]!;
}

export type Palette = Record<string, string>;

/**
 * Turns the agent's colors into the page's tokens. Every text color reaches WCAG AA on every surface it sits on (ink
 * reaches AAA), buttons get the readable one of dark and light text, and form-field borders reach 3:1.
 */
export function palette(direction: Direction, schemeIn: Scheme, accentHex: string, accent2Hex?: string | null): Palette {
  const scheme = schemeFor(direction, schemeIn);
  const spec = DIRECTION_SPECS[direction];
  const a = toOklch(accentHex);
  const n = spec.neutrals(scheme, a.h);
  const surfaces = [n.paper, n.paper2, n.card];
  const ink = withContrast(n.ink, surfaces, 7);
  const ink2 = withContrast(n.ink2, surfaces, 4.5);

  // A filled color keeps its hue; its lightness moves only as far as its label needs to reach 4.5:1.
  const fill = (hex: string) => {
    const on = readableOn(hex, scheme === "light" ? ink : n.paper, "#ffffff");
    const color = contrast(on, hex) >= 4.5 ? hex : withContrast(hex, [on], 4.5);
    return { color, on };
  };
  const a1 = fill(accentHex);
  const a2 = fill(accent2Hex ?? spec.accent2(a, scheme));
  const softT = scheme === "light" ? 0.16 : 0.24;
  const tone = (l: number, c: number, h: number) => {
    const base = scheme === "light" ? oklch(l, c, h) : oklch(0.8, c * 0.9, h);
    return { ink: withContrast(base, surfaces, 4.5), soft: mix(n.card, base, scheme === "light" ? 0.13 : 0.2) };
  };
  const good = tone(0.5, 0.13, 150);
  const bad = tone(0.52, 0.18, 27);
  const warn = tone(0.55, 0.13, 70);
  return {
    paper: n.paper,
    "paper-2": n.paper2,
    card: n.card,
    ink,
    "ink-2": ink2,
    line: n.line,
    "line-strong": withContrast(n.line, [n.card, n.paper], 3),
    accent: a1.color,
    "on-accent": a1.on,
    "accent-ink": withContrast(accentHex, surfaces, 4.5),
    "accent-soft": mix(n.paper, a1.color, softT),
    "accent-2": a2.color,
    "on-accent-2": a2.on,
    "accent-2-ink": withContrast(a2.color, surfaces, 4.5),
    "accent-2-soft": mix(n.paper, a2.color, softT),
    good: good.ink,
    "good-soft": good.soft,
    bad: bad.ink,
    "bad-soft": bad.soft,
    warn: warn.ink,
    "warn-soft": warn.soft,
    texture: n.texture,
  };
}

/** Font files a direction needs: [file name in the site's assets/fonts/, absolute source path]. */
export function fontFiles(direction: Direction): Array<[string, string]> {
  const f = DIRECTION_SPECS[direction].fonts;
  const keys = [...new Set([f.display, f.body, f.label, ...(f.accent ? [f.accent] : [])])];
  return keys.flatMap((k) => (FONTS[k].faces as readonly Face[]).map((face): [string, string] => [face.file, fontPath(face)]));
}

export function fontFaceCss(direction: Direction): string {
  const f = DIRECTION_SPECS[direction].fonts;
  return fontFaceRules([f.display, f.body, f.label, ...(f.accent ? [f.accent] : [])], "fonts/");
}

export const fontStack = (k: FontKey) => `"${FONTS[k].family}", ${FONTS[k].fallback}`;

/** The display face, preloaded so the headline doesn't swap late. */
export function preloadFont(direction: Direction): string {
  return FONTS[DIRECTION_SPECS[direction].fonts.display].faces[0]!.file;
}

export const TEXTURE_FILES: Record<Texture, { file: string | null; size: string }> = {
  none: { file: null, size: "auto" },
  grain: { file: "grain.svg", size: "220px 220px" },
  grid: { file: "grid.svg", size: "96px 96px" },
  dots: { file: "dots.svg", size: "22px 22px" },
  contours: { file: "contours.svg", size: "640px 640px" },
  lines: { file: "lines.svg", size: "100% 34px" },
  scanlines: { file: "scanlines.svg", size: "4px 4px" },
  halftone: { file: "dots.svg", size: "14px 14px" },
};

/** The CSS custom properties for a design: colors, fonts and texture. */
export function tokensCss(design: Pick<LandingDesign, "direction" | "scheme" | "accent" | "accent_2" | "texture">): string {
  const scheme = schemeFor(design.direction, design.scheme);
  const p = palette(design.direction, scheme, design.accent, design.accent_2);
  const f = DIRECTION_SPECS[design.direction].fonts;
  const tex = TEXTURE_FILES[design.texture];
  const lines = [
    ...Object.entries(p).map(([k, val]) => `  --${k}: ${val};`),
    `  --font-display: ${fontStack(f.display)};`,
    `  --font-body: ${fontStack(f.body)};`,
    `  --font-label: ${fontStack(f.label)};`,
    `  --font-accent: ${fontStack(f.accent ?? f.display)};`,
    `  --texture-image: ${tex.file ? `url(textures/${tex.file})` : "none"};`,
    `  --texture-size: ${tex.size};`,
    `  color-scheme: ${scheme};`,
  ];
  return `:root {\n${lines.join("\n")}\n}`;
}

export function readStatic(rel: string): string {
  return readFileSync(path.join(repoRoot(), "packages", "stages", "src", "landing", "static", rel), "utf8");
}
