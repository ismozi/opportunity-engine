import { z } from "zod";
import { DistributionKitSchema } from "./concept-assets";
import { PitchDigestSchema } from "./pitch";

/**
 * Agent-written landing pages (test pages and pitches). The agent designs the whole page itself: HTML, CSS,
 * JavaScript and inline SVG in `site/` in its workdir, its own layout, its own signup form. Safety comes from what the
 * server sends (a strict CSP from response headers), from the code checks that run on the page in a real browser and
 * from the audit, before your approval. This module holds the bundle format the files must follow and the metadata
 * the agent writes beside them (in output.json).
 */

/** Must appear word for word, visible, on the first screen at desktop width and at 375 px. */
export const CONCEPT_NOTICE = "In development. Coming soon.";

export const PAGE_LIMITS = {
  maxFiles: 20,
  maxFileBytes: 200_000,
  maxTotalBytes: 600_000,
  maxDepth: 2,
} as const;

/** File types an agent page may contain: text only. Raster images can't be made without tools; SVG covers drawings. */
export const PAGE_FILE_TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".svg": "image/svg+xml",
};

/**
 * Paths the agent may not write: our generated pages and files, and anything Cloudflare Pages treats as
 * configuration or server code (`_headers` would replace the CSP, `_worker.js` and `functions/` would deploy code).
 */
export const RESERVED_PAGE_FILES = ["privacy.html", "your-data.html", "robots.txt"] as const;
export const RESERVED_PAGE_DIRS = ["oe/", "fonts/", "functions/"] as const;

const PATH = /^(?:[a-z0-9][a-z0-9_-]{0,40}\/){0,2}[a-z0-9][a-z0-9_.-]{0,60}$/;

/** Problems with one path (empty when it is allowed). */
export function pagePathErrors(p: string): string[] {
  if ((RESERVED_PAGE_FILES as readonly string[]).includes(p) || RESERVED_PAGE_DIRS.some((d) => p.startsWith(d)) || p.split("/").some((seg) => seg.startsWith("_"))) {
    return [`${p}: reserved for files the pipeline generates (${[...RESERVED_PAGE_FILES, ...RESERVED_PAGE_DIRS, "anything starting with _"].join(", ")})`];
  }
  const out: string[] = [];
  if (!PATH.test(p) || p.includes("..")) out.push(`${p}: use lowercase letters, digits, "-", "_" and "." only, at most ${PAGE_LIMITS.maxDepth} folders deep`);
  const ext = p.includes(".") ? p.slice(p.lastIndexOf(".")) : "";
  if (!PAGE_FILE_TYPES[ext]) out.push(`${p}: only ${Object.keys(PAGE_FILE_TYPES).join(", ")} files are allowed`);
  else if (ext === ".html" && p !== "index.html") out.push(`${p}: the page is one file, index.html (privacy and your-data pages are generated for you)`);
  return out;
}

/** The agent's page files: path → text content. */
export type PageFiles = Record<string, string>;

/** Checks the bundle format: allowed paths and types, sizes, text only, index.html present. */
export function pageFilesErrors(files: PageFiles): string[] {
  const errors: string[] = [];
  const paths = Object.keys(files).sort();
  if (files["index.html"] === undefined) errors.push("site/index.html is missing: the page must be site/index.html");
  else if (!files["index.html"].trim()) errors.push("site/index.html is empty");
  if (paths.length > PAGE_LIMITS.maxFiles) errors.push(`site/ has ${paths.length} files; at most ${PAGE_LIMITS.maxFiles}`);
  let total = 0;
  for (const p of paths) {
    errors.push(...pagePathErrors(p).map((e) => `site/${e}`));
    const bytes = Buffer.byteLength(files[p]!, "utf8");
    total += bytes;
    if (bytes > PAGE_LIMITS.maxFileBytes) errors.push(`site/${p} is ${Math.round(bytes / 1000)} KB; at most ${PAGE_LIMITS.maxFileBytes / 1000} KB per file`);
    if (files[p]!.includes("\u0000") || files[p]!.includes("�")) errors.push(`site/${p} is not UTF-8 text`);
  }
  if (total > PAGE_LIMITS.maxTotalBytes) errors.push(`site/ totals ${Math.round(total / 1000)} KB; at most ${PAGE_LIMITS.maxTotalBytes / 1000} KB (fonts are added for you and don't count)`);
  return errors;
}

export const PageFilesSchema = z.record(z.string(), z.string()).superRefine((files, ctx) => {
  for (const message of pageFilesErrors(files)) ctx.addIssue({ code: "custom", message });
});

const short = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

/**
 * What the agent says about its page, in output.json. The code checks hold the page to it: the headline, the price
 * label, the fake-door button label and the survey questions must be on the page as written here.
 */
export const PageLandingSchema = z.object({
  product_name: z.string().min(2).max(40).meta({ description: "Product name. Never contains a third-party brand or product name." }),
  headline: short(140, "The page's main headline, exactly as it appears on the page."),
  headline_b: short(140, "Optional second headline for an A/B test, exactly as on the page (marked data-oe-variant=\"b\").").nullish(),
  meta_description: short(170, "The page's meta description (search result snippet)."),
  price: z.object({
    amount_usd: z.number().positive(),
    label: short(60, 'Planned launch price as shown on the page, e.g. "$39 one-time".'),
  }),
  fake_door: z.object({
    enabled: z.boolean(),
    button_label: z.string().max(40).meta({ description: 'Label of the fake-door button as on the page, e.g. "Reserve launch pricing". Never "Buy now" or "Download".' }),
  }),
  survey: z.tuple([z.string().min(5).max(200), z.string().min(5).max(200), z.string().min(5).max(200)]).meta({ description: "The 3 survey questions shown after signup, exactly as on the page." }),
  works_with: z.array(z.string().max(120)).max(6).meta({ description: 'Factual compatibility notes on the page, e.g. "Imports files exported from X". Nominative use only. Empty if none.' }),
  fonts: z.array(z.string().min(1).max(40)).max(3).meta({ description: "Font families from the font list that the page uses (they are added to the page for you). Empty for system fonts only." }),
  brief: z
    .object({
      audience: short(300, "Who the page is for, concretely: what they do, what they already use, what they are tired of."),
      feeling: short(200, "What the page should feel like to them, and why."),
      concept: short(600, "The visual idea of the page: what in the product and its people's world it comes from, why it could only belong to this product, and the other directions you left behind."),
    })
    .meta({ description: "Your design reasoning, for the developer. Not on the page." }),
});
export type PageLanding = z.infer<typeof PageLandingSchema>;

/** Assets stage output (with the page in site/): the page's metadata and the distribution kit. */
export const PageAssetsOutputSchema = z.object({ landing: PageLandingSchema, distribution: DistributionKitSchema });
export type PageAssetsOutput = z.infer<typeof PageAssetsOutputSchema>;

/** Pitch stage output (with the page in site/): the page's metadata and the digest of the research. */
export const PagePitchOutputSchema = z.object({ landing: PageLandingSchema, digest: PitchDigestSchema });
export type PagePitchOutput = z.infer<typeof PagePitchOutputSchema>;

/** Design stage output (with the new page in site/): a new page for the same product; the kit stays. */
export const PageDesignOutputSchema = z.object({ landing: PageLandingSchema });
export type PageDesignOutput = z.infer<typeof PageDesignOutputSchema>;
