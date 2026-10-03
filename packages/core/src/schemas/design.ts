import { z } from "zod";

/**
 * Art direction for a landing page (SPEC stage 4). The agent acts as art director by choosing from what the template
 * implements (packages/stages/src/landing): a direction, a scheme, colors, a texture, icons, and a hero "concept
 * sketch" made of typed blocks. Every field is an enum, a validated color, a number or plain text that the renderer
 * escapes. Agents never write HTML, CSS or scripts.
 */

/** The art directions the template implements. `looks`/`fits` are shown to the agent; the first scheme is the default. */
export const DIRECTIONS = {
  editorial: {
    name: "Editorial",
    looks: "a magazine feature: a large serif headline with an italic accent, a drop cap, hairline rules, a captioned figure",
    fits: "writers, authors, academics, readers, heritage crafts, considered purchases by people who read carefully",
    schemes: ["light", "dark"],
  },
  blueprint: {
    name: "Blueprint",
    looks: "a technical spec sheet: graph-paper grid, monospace labels in brackets, crop marks, rulers and figure tags",
    fits: "developers, engineers, makers, file-format and data tools, GPS and hardware hobbyists who trust precision",
    schemes: ["light", "dark"],
  },
  dossier: {
    name: "Case file",
    looks: "an evidence folder: manila paper, typewriter labels, rubber stamps, exhibit tabs, a condensed bold headline",
    fits: "disputes, claims, appeals, refunds, consumer rights: people who feel wronged and want proof and leverage",
    schemes: ["light"],
  },
  topo: {
    name: "Field guide",
    looks: "a trail map: contour lines, condensed signage type, steps as numbered waypoints on a trail, earthy colors",
    fits: "hikers, riders, sailors, travelers, outdoor and map users, nature and gardening",
    schemes: ["light", "dark"],
  },
  soft: {
    name: "Friendly",
    looks: "warm and rounded: soft cards, sticker icons, hand-written notes, gentle color",
    fits: "hobbyists, crafters, teachers, parents, volunteers, beginners, anyone nervous about technology",
    schemes: ["light"],
  },
  poster: {
    name: "Poster",
    looks: "loud and graphic: huge condensed capitals, color blocks, thick outlines, hard shadows, a ticker band",
    fits: "young and online audiences, creators, gamers, fed-up consumers: products that need to stop the scroll",
    schemes: ["light", "dark"],
  },
  swiss: {
    name: "Swiss",
    looks: "calm precision: strict grid, big section numbers, hairlines, generous white space, one strong accent",
    fits: "professionals, money and paperwork, deadlines and admin: people who want competence and calm",
    schemes: ["light", "dark"],
  },
  terminal: {
    name: "Terminal",
    looks: "a command line: monospace type, window chrome, prompts and comments, a phosphor accent on black",
    fits: "developers, sysadmins, retro-computing fans, data recovery, command-line power users",
    schemes: ["dark"],
  },
  studio: {
    name: "Studio",
    looks: "a premium app launch: a soft glow in the accent color, glass cards, an app-window mockup, serif italic accents",
    fits: "Mac and iPhone power users, creative professionals, prosumer tools, design-conscious buyers",
    schemes: ["dark", "light"],
  },
} as const satisfies Record<string, { name: string; looks: string; fits: string; schemes: readonly ("light" | "dark")[] }>;
export type Direction = keyof typeof DIRECTIONS;
export const DIRECTION_KEYS = Object.keys(DIRECTIONS) as [Direction, ...Direction[]];

export const TEXTURES = {
  none: "no texture",
  grain: "fine paper grain",
  grid: "graph-paper grid",
  dots: "dot grid",
  contours: "topographic contour lines",
  lines: "ruled notebook lines",
  scanlines: "CRT scanlines",
  halftone: "halftone dots fading out from a corner",
} as const;
export type Texture = keyof typeof TEXTURES;
export const TEXTURE_KEYS = Object.keys(TEXTURES) as [Texture, ...Texture[]];

/**
 * Icons the template can draw (Lucide, packages/stages/src/landing/icons.ts is generated from this list by
 * `scripts/make-landing-icons.ts`). No stars, hearts or quote marks: they read as ratings and testimonials.
 */
export const LANDING_ICONS = [
  // documents and files
  "file-text", "files", "file-check", "file-search", "file-input", "file-output", "file-pen", "file-stack", "folder",
  "folder-open", "folder-tree", "archive", "clipboard-check", "clipboard-list", "notebook-pen", "book-open", "book",
  "book-marked", "library", "scroll-text", "receipt", "stamp", "paperclip", "printer", "mail", "send", "inbox",
  "signature", "sticky-note",
  // checking and evidence
  "scan", "scan-line", "scan-search", "scan-eye", "search", "eye", "camera", "image", "images", "frame", "crop", "ruler",
  "ruler-dimension-line", "scale", "gavel", "shield-check", "shield", "badge-check", "circle-check", "list-checks",
  "check-check", "triangle-alert", "circle-alert", "octagon-x", "ban", "flag", "target", "crosshair", "microscope",
  // time
  "calendar", "calendar-clock", "calendar-check", "clock", "alarm-clock", "hourglass", "timer", "history", "bell",
  // money
  "credit-card", "wallet", "banknote", "piggy-bank", "hand-coins", "coins", "landmark", "percent", "tag", "ticket",
  "chart-line", "chart-column", "trending-down", "trending-up", "gauge",
  // places, travel and outdoors
  "map", "map-pin", "route", "navigation", "compass", "mountain", "mountain-snow", "tent", "backpack", "binoculars",
  "footprints", "trees", "tree-pine", "sun", "snowflake", "waves", "globe", "bike", "car", "car-front", "fuel", "bus",
  "train-front", "plane", "plane-takeoff", "sailboat", "ship", "anchor", "hotel", "bed-double",
  // technology
  "monitor", "laptop", "smartphone", "watch", "cpu", "hard-drive", "database", "server", "cloud", "cloud-upload",
  "upload", "refresh-cw", "arrow-right-left", "git-compare", "replace", "terminal", "code", "braces", "binary", "bug",
  "plug", "usb", "keyboard", "mouse-pointer-click", "app-window", "layout-grid", "grid-3x3", "table", "layers",
  "blocks", "component", "puzzle", "settings", "sliders-horizontal", "wrench", "hammer",
  // making and crafts
  "scissors", "spool", "shirt", "pencil", "pen-line", "pen-tool", "highlighter", "palette", "brush", "spline",
  "wand-sparkles", "sparkles", "type", "languages", "feather",
  // people, places and everyday life
  "music", "mic", "film", "gamepad-2", "dice-5", "graduation-cap", "school", "church", "baby", "heart-handshake",
  "users", "user", "house", "store", "package", "truck", "box", "key-round", "lock", "lightbulb", "zap", "leaf",
  "sprout", "flower", "dog", "cat", "utensils", "chef-hat", "coffee", "dumbbell", "message-square", "messages-square",
  "megaphone", "phone",
] as const;
export type LandingIcon = (typeof LANDING_ICONS)[number];
const ICON_SET = new Set<string>(LANDING_ICONS);
export const isLandingIcon = (name: string): name is LandingIcon => ICON_SET.has(name);

export const TONES = ["neutral", "good", "bad", "warn", "accent"] as const;
export type Tone = (typeof TONES)[number];

const text = (max: number, description?: string) => {
  const s = z.string().trim().min(1).max(max);
  return description ? s.meta({ description }) : s;
};

/** "#abc" or "#aabbcc" → "#aabbcc" (lowercase). */
export function normalizeHex(hex: string): string {
  const h = hex.trim().toLowerCase().replace(/^#/, "");
  return `#${h.length === 3 ? [...h].map((c) => c + c).join("") : h}`;
}
const HexColor = z
  .string()
  .trim()
  .regex(/^#(?:[0-9a-fA-F]{3}){1,2}$/, "must be a hex color like #1f6feb")
  .transform(normalizeHex);

/** Unknown names don't fail the run: the renderer draws a fallback icon and lint warns. Optional fields below accept
 *  null as well: models often write null for "not set", and that shouldn't cost a repair run. */
const IconName = z.string().trim().min(1).max(40).meta({ description: "An icon name from the icon list in the instructions." });
const Tone = z.enum(TONES);

const FileRef = z.object({ name: text(32, 'A file name with its extension, e.g. "Alps 2024.gpx".'), meta: text(20).nullish() });
const Side = z.object({ label: text(22), value: text(28), note: text(44).nullish() });

export const VisualBlockSchema = z.discriminatedUnion("type", [
  z
    .object({ type: z.literal("fields"), rows: z.array(z.object({ label: text(24), value: text(36), tone: Tone.nullish() })).min(1).max(5) })
    .meta({ description: "Label/value rows, like a report or a form." }),
  z
    .object({ type: z.literal("checklist"), items: z.array(z.object({ text: text(60), state: z.enum(["done", "todo", "flag"]) })).min(2).max(5) })
    .meta({ description: "A checklist; flag marks an item that needs attention." }),
  z
    .object({ type: z.literal("files"), from: z.array(FileRef).min(1).max(3), to: z.array(FileRef).min(1).max(3) })
    .meta({ description: "Files going in and files coming out, for conversions and exports." }),
  z
    .object({
      type: z.literal("timeline"),
      events: z.array(z.object({ label: text(30), when: text(20), state: z.enum(["past", "now", "next", "deadline"]) })).min(2).max(5),
    })
    .meta({ description: "Dates or steps in order, with today and deadlines marked." }),
  z
    .object({ type: z.literal("compare"), left: Side, right: Side, verdict: text(60).nullish(), tone: Tone.nullish() })
    .meta({ description: "Two things side by side (before/after, claimed/measured), with an optional verdict." }),
  z
    .object({ type: z.literal("meter"), label: text(30), value: z.number().min(0).max(100), caption: text(48).nullish(), tone: Tone.nullish() })
    .meta({ description: "A bar filled to `value` percent, with its meaning in the caption." }),
  z
    .object({
      type: z.literal("tree"),
      items: z.array(z.object({ label: text(32), depth: z.number().int().min(0).max(3), icon: IconName.nullish(), meta: text(16).nullish() })).min(2).max(8),
    })
    .meta({ description: "A nested list, like folders or a library." }),
  z.object({ type: z.literal("excerpt"), label: text(28).nullish(), text: text(180) }).meta({ description: "A few lines of a document the product would produce, like the start of a letter." }),
  z.object({ type: z.literal("note"), text: text(110) }).meta({ description: "A short annotation pointing out what matters." }),
]);
export type VisualBlock = z.infer<typeof VisualBlockSchema>;

export const HeroVisualSchema = z
  .object({
    frame: z.enum(["document", "window", "card", "phone"]).meta({ description: "What the sketch is drawn as: a paper document, a desktop window, a card, or a phone screen." }),
    title: text(44),
    meta: text(56).nullish().meta({ description: "A small line under the title, e.g. a file name or a date." }),
    stamp: z.object({ text: text(18), tone: Tone }).nullish().meta({ description: "An optional stamp or badge across the sketch, e.g. a verdict." }),
    blocks: z.array(VisualBlockSchema).min(1).max(3),
    caption: text(100).nullish().meta({ description: "One line under the sketch saying what it shows." }),
  })
  .meta({
    description:
      "A sketch of what the product will produce, drawn by the template next to the headline and labelled \"Concept sketch · example data\". Realistic example data from the visitor's world; only features in the MVP scope.",
  });
export type HeroVisual = z.infer<typeof HeroVisualSchema>;

export const LandingDesignSchema = z.object({
  brief: z
    .object({
      audience: text(600, "Who lands on this page, from where, and in what state of mind: what they want, fear and distrust."),
      feeling: text(200, "What the page should make them feel in the first five seconds."),
      concept: text(300, "The visual idea in one sentence: the world the page borrows from, and why it fits this audience and product."),
    })
    .meta({ description: "Your reasoning as art director. Shown to the developer next to the preview, never on the page." }),
  direction: z.enum(DIRECTION_KEYS),
  scheme: z.enum(["light", "dark"]),
  accent: HexColor.meta({ description: "Brand color from the product's world, as #rrggbb. Contrast is corrected automatically." }),
  accent_2: HexColor.nullish().meta({ description: "Optional second color for highlights, stamps and markers, as #rrggbb." }),
  texture: z.enum(TEXTURE_KEYS),
  logo_icon: IconName,
  kicker: text(48, 'Eyebrow above the headline naming who it is for, e.g. "For renters with a scanner damage bill".'),
  highlight: text(40).nullish().meta({ description: "A short phrase copied exactly from the headline, set in the accent style." }),
  highlight_b: text(40).nullish().meta({ description: "The same for the second headline, if there is one." }),
  section_titles: z
    .object({ problem: text(60), benefits: text(60), how: text(60), faq: text(60) })
    .meta({ description: 'Section headings in the visitor\'s language, e.g. "What happened at the return lane".' }),
  benefit_icons: z.array(IconName).min(1).max(5).meta({ description: "One icon per benefit, in the same order." }),
  hero_visual: HeroVisualSchema,
});
export type LandingDesign = z.infer<typeof LandingDesignSchema>;

/** The text a design puts on the page (the brief is not on the page). Used by the honesty lint. */
export function designPageText(d: LandingDesign): string[] {
  const v = d.hero_visual;
  const blocks = v.blocks.flatMap((b): string[] => {
    switch (b.type) {
      case "fields":
        return b.rows.flatMap((r) => [r.label, r.value]);
      case "checklist":
        return b.items.map((i) => i.text);
      case "files":
        return [...b.from, ...b.to].flatMap((f) => [f.name, f.meta ?? ""]);
      case "timeline":
        return b.events.flatMap((e) => [e.label, e.when]);
      case "compare":
        return [b.left, b.right].flatMap((s) => [s.label, s.value, s.note ?? ""]).concat(b.verdict ?? "");
      case "meter":
        return [b.label, b.caption ?? ""];
      case "tree":
        return b.items.flatMap((i) => [i.label, i.meta ?? ""]);
      case "excerpt":
        return [b.label ?? "", b.text];
      case "note":
        return [b.text];
    }
  });
  return [d.kicker, ...Object.values(d.section_titles), v.title, v.meta ?? "", v.stamp?.text ?? "", v.caption ?? "", ...blocks].filter(Boolean);
}
