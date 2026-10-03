/**
 * Color math for landing page palettes: sRGB ⇄ OKLab/OKLCH (Björn Ottosson's matrices), WCAG 2 contrast, and
 * lightness adjustments that keep a color's hue while reaching a contrast target. Pure functions, no DOM.
 */

export type Rgb = [number, number, number];
export interface Oklch {
  l: number;
  c: number;
  h: number;
}

export function hexToRgb(hex: string): Rgb {
  const h = hex.replace(/^#/, "");
  const full = h.length === 3 ? [...h].map((c) => c + c).join("") : h;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) throw new Error(`not a hex color: ${hex}`);
  return [0, 2, 4].map((i) => parseInt(full.slice(i, i + 2), 16) / 255) as Rgb;
}

export function rgbToHex(rgb: Rgb): string {
  return `#${rgb
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`;
}

const toLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toGamma = (c: number) => (c <= 0.0031308 ? 12.92 * c : 1.055 * c ** (1 / 2.4) - 0.055);

function rgbToOklab([r, g, b]: Rgb): Rgb {
  const [lr, lg, lb] = [toLinear(r), toLinear(g), toLinear(b)];
  const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
  const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
  const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);
  return [
    0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s,
    1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s,
    0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s,
  ];
}

/** Linear-light sRGB, possibly out of [0, 1]. */
function oklabToLinear([L, a, b]: Rgb): Rgb {
  const l = (L + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (L - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (L - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return [
    4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s,
    -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s,
    -0.0041960863 * l - 0.7034186147 * m + 1.707614701 * s,
  ];
}

export function toOklch(hex: string): Oklch {
  const [L, a, b] = rgbToOklab(hexToRgb(hex));
  const c = Math.hypot(a, b);
  const h = c < 1e-4 ? 0 : ((Math.atan2(b, a) * 180) / Math.PI + 360) % 360;
  return { l: L, c, h };
}

const inGamut = (lin: Rgb) => lin.every((v) => v >= -1e-4 && v <= 1 + 1e-4);

/** OKLCH → hex. Out-of-gamut colors keep their lightness and hue and lose chroma until they fit. */
export function fromOklch({ l, c, h }: Oklch): string {
  const L = Math.min(1, Math.max(0, l));
  const lab = (chroma: number): Rgb => [L, chroma * Math.cos((h * Math.PI) / 180), chroma * Math.sin((h * Math.PI) / 180)];
  let lin = oklabToLinear(lab(c));
  if (!inGamut(lin)) {
    let lo = 0;
    let hi = c;
    for (let i = 0; i < 24; i++) {
      const mid = (lo + hi) / 2;
      if (inGamut(oklabToLinear(lab(mid)))) lo = mid;
      else hi = mid;
    }
    lin = oklabToLinear(lab(lo));
  }
  return rgbToHex(lin.map(toGamma) as Rgb);
}

export const oklch = (l: number, c: number, h: number) => fromOklch({ l, c, h });

/** WCAG 2 relative luminance. */
export function luminance(hex: string): number {
  const [r, g, b] = hexToRgb(hex).map(toLinear) as Rgb;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function contrast(a: string, b: string): number {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p) as [number, number];
  return (x + 0.05) / (y + 0.05);
}

/** Mixes two colors in OKLab (t = 0 → a, t = 1 → b). */
export function mix(a: string, b: string, t: number): string {
  const [p, q] = [rgbToOklab(hexToRgb(a)), rgbToOklab(hexToRgb(b))];
  return rgbToHex(oklabToLinear([0, 1, 2].map((i) => p[i]! + (q[i]! - p[i]!) * t) as Rgb).map(toGamma) as Rgb);
}

/**
 * The closest color to `fg` (same hue, lightness moved away from the backgrounds) whose contrast with every one of
 * `backgrounds` is at least `min`. Returns `fg` unchanged when it already passes.
 */
export function withContrast(fg: string, backgrounds: readonly string[], min: number): string {
  const passes = (c: string) => backgrounds.every((bg) => contrast(c, bg) >= min);
  if (passes(fg)) return fg;
  const base = toOklch(fg);
  const darkBg = backgrounds.reduce((s, bg) => s + luminance(bg), 0) / backgrounds.length < 0.18;
  // Search the lightness range on the side away from the backgrounds for the closest passing value.
  const target = darkBg ? 1 : 0;
  let lo = base.l;
  let hi = target;
  if (!passes(fromOklch({ ...base, l: target }))) return darkBg ? "#ffffff" : "#000000";
  for (let i = 0; i < 30; i++) {
    const mid = (lo + hi) / 2;
    if (passes(fromOklch({ ...base, l: mid }))) hi = mid;
    else lo = mid;
  }
  return fromOklch({ ...base, l: hi });
}

/** Black-ish or white text on a fill, whichever reads better. */
export function readableOn(fill: string, dark = "#111111", light = "#ffffff"): string {
  return contrast(dark, fill) >= contrast(light, fill) ? dark : light;
}
