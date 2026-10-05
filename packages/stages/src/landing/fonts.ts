import path from "node:path";
import { repoRoot } from "@oe/core";

/**
 * Fonts a landing page may use: open-licence files (SIL OFL 1.1) from @fontsource packages pinned in package.json,
 * latin subset, served from the page's own site (`fonts/`, `font-src 'self'`): no font service ever sees a visitor.
 * An agent-written page names the families it wants (`landing.fonts`); the pipeline copies the files in and writes
 * the @font-face rules into `oe/oe.css`. The old template's art directions use the same table.
 */

export interface Face {
  pkg: string;
  file: string;
  weight: string;
  style?: "normal" | "italic";
  stretch?: string;
}
export interface Font {
  family: string;
  fallback: string;
  /** What it is and what it suits, for the page prompt's font list. */
  kind: "serif" | "sans" | "mono" | "display" | "handwriting" | "pixel";
  note: string;
  faces: Face[];
}

const v = (name: string) => `@fontsource-variable/${name}`;
export const FONTS = {
  fraunces: {
    kind: "serif",
    note: "soft, old-style display serif with optical sizes; warm editorial headlines",
    family: "Fraunces",
    fallback: 'Georgia, "Times New Roman", serif',
    faces: [
      { pkg: v("fraunces"), file: "fraunces-latin-opsz-normal.woff2", weight: "100 900" },
      { pkg: v("fraunces"), file: "fraunces-latin-opsz-italic.woff2", weight: "100 900", style: "italic" },
    ],
  },
  newsreader: { kind: "serif",
    note: "readable text serif made for long reading; essays, newsletters, authors",
    family: "Newsreader", fallback: 'Georgia, "Times New Roman", serif', faces: [{ pkg: v("newsreader"), file: "newsreader-latin-wght-normal.woff2", weight: "200 800" }] },
  spaceGrotesk: { kind: "sans",
    note: "geometric grotesk with quirky details; technical but friendly",
    family: "Space Grotesk", fallback: "system-ui, sans-serif", faces: [{ pkg: v("space-grotesk"), file: "space-grotesk-latin-wght-normal.woff2", weight: "300 700" }] },
  jetbrainsMono: {
    kind: "mono",
    note: "clear coding monospace; developer tools, terminals, data",
    family: "JetBrains Mono",
    fallback: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    faces: [{ pkg: v("jetbrains-mono"), file: "jetbrains-mono-latin-wght-normal.woff2", weight: "100 800" }],
  },
  archivo: { kind: "sans",
    note: "grotesk with widths from condensed to wide; utilitarian, forms, case files",
    family: "Archivo", fallback: '"Arial Narrow", Arial, sans-serif', faces: [{ pkg: v("archivo"), file: "archivo-latin-standard-normal.woff2", weight: "100 900", stretch: "62% 125%" }] },
  courierPrime: {
    kind: "mono",
    note: "typewriter monospace; paperwork, letters, dossiers",
    family: "Courier Prime",
    fallback: '"Courier New", Courier, monospace',
    faces: [
      { pkg: "@fontsource/courier-prime", file: "courier-prime-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/courier-prime", file: "courier-prime-latin-700-normal.woff2", weight: "700" },
    ],
  },
  bigShoulders: { kind: "display",
    note: "tall condensed display caps; signage, outdoors, loud headlines",
    family: "Big Shoulders Display", fallback: '"Arial Narrow", Impact, sans-serif', faces: [{ pkg: v("big-shoulders-display"), file: "big-shoulders-display-latin-wght-normal.woff2", weight: "100 900" }] },
  figtree: { kind: "sans",
    note: "clean, friendly geometric sans; calm everyday text",
    family: "Figtree", fallback: "system-ui, sans-serif", faces: [{ pkg: v("figtree"), file: "figtree-latin-wght-normal.woff2", weight: "300 900" }] },
  fredoka: { kind: "display",
    note: "rounded, bubbly; beginners, crafts, playful products",
    family: "Fredoka", fallback: '"Arial Rounded MT Bold", system-ui, sans-serif', faces: [{ pkg: v("fredoka"), file: "fredoka-latin-standard-normal.woff2", weight: "300 700", stretch: "75% 125%" }] },
  nunito: { kind: "sans",
    note: "rounded sans for text; gentle and approachable",
    family: "Nunito", fallback: "system-ui, sans-serif", faces: [{ pkg: v("nunito"), file: "nunito-latin-wght-normal.woff2", weight: "200 1000" }] },
  caveat: { kind: "handwriting",
    note: "handwritten marker; margin notes and annotations only, never body text",
    family: "Caveat", fallback: '"Comic Sans MS", cursive', faces: [{ pkg: v("caveat"), file: "caveat-latin-wght-normal.woff2", weight: "400 700" }] },
  anton: { kind: "display",
    note: "heavy condensed poster caps; protest, urgency, big statements",
    family: "Anton", fallback: 'Impact, "Arial Narrow", sans-serif', faces: [{ pkg: "@fontsource/anton", file: "anton-latin-400-normal.woff2", weight: "400" }] },
  inter: { kind: "sans",
    note: "neutral UI sans; interfaces, settings, numbers",
    family: "Inter", fallback: "system-ui, sans-serif", faces: [{ pkg: v("inter"), file: "inter-latin-wght-normal.woff2", weight: "100 900" }] },
  instrumentSans: { kind: "sans",
    note: "crisp contemporary grotesk with width axis; product and studio pages",
    family: "Instrument Sans", fallback: "system-ui, sans-serif", faces: [{ pkg: v("instrument-sans"), file: "instrument-sans-latin-standard-normal.woff2", weight: "400 700", stretch: "75% 100%" }] },
  geist: { kind: "sans",
    note: "precise modern sans; developer and design-tool products",
    family: "Geist", fallback: "system-ui, sans-serif", faces: [{ pkg: v("geist"), file: "geist-latin-wght-normal.woff2", weight: "100 900" }] },
  instrumentSerif: {
    kind: "serif",
    note: "elegant condensed display serif with italic; refined headlines",
    family: "Instrument Serif",
    fallback: 'Georgia, "Times New Roman", serif',
    faces: [
      { pkg: "@fontsource/instrument-serif", file: "instrument-serif-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/instrument-serif", file: "instrument-serif-latin-400-italic.woff2", weight: "400", style: "italic" },
    ],
  },
  bricolage: {
    family: "Bricolage Grotesque",
    fallback: "system-ui, sans-serif",
    kind: "sans",
    note: "characterful grotesk with ink traps; indie products, makers, a bit of attitude",
    faces: [{ pkg: v("bricolage-grotesque"), file: "bricolage-grotesque-latin-wght-normal.woff2", weight: "200 800" }],
  },
  dmSerifDisplay: {
    family: "DM Serif Display",
    fallback: 'Georgia, "Times New Roman", serif',
    kind: "display",
    note: "high-contrast display serif with italic; headlines only, classic and confident",
    faces: [
      { pkg: "@fontsource/dm-serif-display", file: "dm-serif-display-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/dm-serif-display", file: "dm-serif-display-latin-400-italic.woff2", weight: "400", style: "italic" },
    ],
  },
  zillaSlab: {
    family: "Zilla Slab",
    fallback: 'Rockwell, "Courier New", serif',
    kind: "serif",
    note: "friendly slab serif; manuals, workshops, hobby gear, sturdy and practical",
    faces: [
      { pkg: "@fontsource/zilla-slab", file: "zilla-slab-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/zilla-slab", file: "zilla-slab-latin-400-italic.woff2", weight: "400", style: "italic" },
      { pkg: "@fontsource/zilla-slab", file: "zilla-slab-latin-700-normal.woff2", weight: "700" },
    ],
  },
  plexMono: {
    family: "IBM Plex Mono",
    fallback: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    kind: "mono",
    note: "engineered monospace with italic; specs, logs, technical labels",
    faces: [
      { pkg: "@fontsource/ibm-plex-mono", file: "ibm-plex-mono-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/ibm-plex-mono", file: "ibm-plex-mono-latin-400-italic.woff2", weight: "400", style: "italic" },
      { pkg: "@fontsource/ibm-plex-mono", file: "ibm-plex-mono-latin-600-normal.woff2", weight: "600" },
    ],
  },
  plexSans: {
    family: "IBM Plex Sans",
    fallback: "system-ui, sans-serif",
    kind: "sans",
    note: "engineered sans; dependable, institutional, technical documentation",
    faces: [
      { pkg: "@fontsource/ibm-plex-sans", file: "ibm-plex-sans-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/ibm-plex-sans", file: "ibm-plex-sans-latin-400-italic.woff2", weight: "400", style: "italic" },
      { pkg: "@fontsource/ibm-plex-sans", file: "ibm-plex-sans-latin-600-normal.woff2", weight: "600" },
      { pkg: "@fontsource/ibm-plex-sans", file: "ibm-plex-sans-latin-700-normal.woff2", weight: "700" },
    ],
  },
  sourceSerif: {
    family: "Source Serif 4",
    fallback: 'Georgia, "Times New Roman", serif',
    kind: "serif",
    note: "sober text serif with italic; reference, research, careful long reads",
    faces: [
      { pkg: v("source-serif-4"), file: "source-serif-4-latin-wght-normal.woff2", weight: "200 900" },
      { pkg: v("source-serif-4"), file: "source-serif-4-latin-wght-italic.woff2", weight: "200 900", style: "italic" },
    ],
  },
  literata: {
    family: "Literata",
    fallback: 'Georgia, "Times New Roman", serif',
    kind: "serif",
    note: "bookish text serif with italic; reading, books, writers",
    faces: [
      { pkg: v("literata"), file: "literata-latin-wght-normal.woff2", weight: "200 900" },
      { pkg: v("literata"), file: "literata-latin-wght-italic.woff2", weight: "200 900", style: "italic" },
    ],
  },
  playfair: {
    family: "Playfair Display",
    fallback: 'Georgia, "Times New Roman", serif',
    kind: "display",
    note: "high-contrast didone with italic; fashion, food, events, luxury",
    faces: [
      { pkg: v("playfair-display"), file: "playfair-display-latin-wght-normal.woff2", weight: "400 900" },
      { pkg: v("playfair-display"), file: "playfair-display-latin-wght-italic.woff2", weight: "400 900", style: "italic" },
    ],
  },
  manrope: { family: "Manrope", fallback: "system-ui, sans-serif", kind: "sans", note: "modern open sans; finance, productivity, clean dashboards", faces: [{ pkg: v("manrope"), file: "manrope-latin-wght-normal.woff2", weight: "200 800" }] },
  outfit: { family: "Outfit", fallback: "system-ui, sans-serif", kind: "sans", note: "round geometric sans; consumer apps, wellness, light and airy", faces: [{ pkg: v("outfit"), file: "outfit-latin-wght-normal.woff2", weight: "100 900" }] },
  spaceMono: {
    family: "Space Mono",
    fallback: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
    kind: "mono",
    note: "retro-futurist monospace with character; zines, synths, hacker hobbies",
    faces: [
      { pkg: "@fontsource/space-mono", file: "space-mono-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/space-mono", file: "space-mono-latin-700-normal.woff2", weight: "700" },
    ],
  },
  silkscreen: {
    family: "Silkscreen",
    fallback: 'ui-monospace, "Courier New", monospace',
    kind: "pixel",
    note: "pixel font; retro games, emulators, old devices; short labels only",
    faces: [
      { pkg: "@fontsource/silkscreen", file: "silkscreen-latin-400-normal.woff2", weight: "400" },
      { pkg: "@fontsource/silkscreen", file: "silkscreen-latin-700-normal.woff2", weight: "700" },
    ],
  },
} satisfies Record<string, Font>;
export type FontKey = keyof typeof FONTS;

const stagesModules = () => path.join(repoRoot(), "packages", "stages", "node_modules");

/** Where a face's woff2 file is on disk. */
export const fontPath = (face: Face) => path.join(stagesModules(), face.pkg, "files", face.file);

/** @font-face rules for some fonts, with `prefix` before each file name (relative to the stylesheet). */
export function fontFaceRules(keys: readonly FontKey[], prefix: string): string {
  return [...new Set(keys)]
    .flatMap((k) =>
      (FONTS[k].faces as readonly Face[]).map(
        (face) =>
          `@font-face { font-family: "${FONTS[k].family}"; src: url(${prefix}${face.file}) format("woff2"); font-weight: ${face.weight}; font-style: ${face.style ?? "normal"};${face.stretch ? ` font-stretch: ${face.stretch};` : ""} font-display: swap; }`,
      ),
    )
    .join("\n");
}

/** The font a page asked for by family name (case and spacing don't matter), or undefined. */
export function fontByFamily(name: string): FontKey | undefined {
  const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");
  return (Object.keys(FONTS) as FontKey[]).find((k) => norm(FONTS[k].family) === norm(name));
}

/** The font list as the page prompts show it. */
export function fontCatalog(): string {
  return (Object.keys(FONTS) as FontKey[])
    .map((k) => {
      const f = FONTS[k] as Font;
      const weights = [...new Set(f.faces.map((x) => x.weight))].join(", ");
      const italic = f.faces.some((x) => x.style === "italic") ? ", italic" : "";
      return `- ${f.family} (${f.kind}; weights ${weights}${italic}): ${f.note}. Fallback: ${f.fallback}`;
    })
    .join("\n");
}
