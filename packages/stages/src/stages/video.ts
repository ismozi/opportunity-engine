import { copyFileSync, chmodSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import {
  CONCEPT_NOTICE,
  FilmPlanSchema,
  PageLandingSchema,
  VIDEO_DURATION,
  VideoOutputSchema,
  VideoReviewOutputSchema,
  createVideo,
  eq,
  getOpportunity,
  getPitch,
  lintPageText,
  notify,
  recentVideos,
  schema,
  systemEvent,
  trademarkTermsFor,
  type FilmPlan,
  type PageLanding,
  type Pitch,
  type VideoOutput,
  type VideoReviewOutput,
} from "@oe/core";
import { preludeOf } from "../prelude";
import { fontCatalog } from "../landing/fonts";
import { defaultPolicy } from "../prompt";
import type { PreludeModule, ReviewModule, StageContext, StageModule, ValidateResult } from "../types";
import { FILM_FORMS, dealForms, filmFormsText, formOf, formsFor } from "../video/forms";
import {
  estimateFilm,
  filmAssetFiles,
  mediaBackendFor,
  mediaCatalogText,
  produceFilmMedia,
  soundPcm,
  spentForJob,
  spentToday,
  usd,
  writeSpectrogram,
  type FilmMedia,
} from "../video/media";
import { MusicServiceError, ensureMusic, musicBriefErrors, musicPriceText, musicProviderFor, musicTrackUsd, trackByHash, trackPcm, type MusicCues } from "../video/music";
import { readFxStatic, readVideoStatic, renderVideo, videoContract, videosDir, type FilmMediaInput, type RenderVideoInput, type VideoReport } from "../video/render";
import { REVIEW_INDEX, keepRender, readReviewIndex, restoreRender, writeReviewMaterial } from "../video/review";
import { opportunityBrief } from "./concept";
import { writeFilesInto } from "./page-common";

/**
 * Video: a short vertical motion film for a pitch, to stop someone scrolling and send them to the page's waitlist.
 *
 * With generated media (a music model and/or images and sounds on fal.ai, settings.videoMusic / videoMedia), a film
 * takes two agent runs. The treatment (`prompts/film-treatment.md`, FilmPlanSchema) finds the film and lists what to
 * generate: the music brief, the images (Krea 2, with cutouts and depth maps) and the sound effects. The pipeline
 * generates them within the film's budget (never an agent action, cached, priced, capped) and the production run
 * (`prompts/film-production.md`) builds the composition in `video/` with the real files in `assets/` and the real
 * music cues in front of it. Without any media service, one run writes the film as before (`prompts/video.md`).
 *
 * Validation renders the composition to an MP4 with no tokens (headless Chromium, ffmpeg) and checks it: render
 * errors, the honesty lint on every text it shows, the concept notice on the last frame, a real soundtrack, the craft
 * checks. Errors go to the repair run. No web access in any run.
 */

export const VIDEO_DIR = "video";
export const PAGE_REF_DIR = "page";
export const RUNTIME_REF_DIR = "reference";
export const ASSETS_DIR = "assets";
/** The treatment as the production run reads it (in the workdir, read-only). */
export const TREATMENT_FILE = "treatment.json";

function pitchFor(ctx: StageContext): Pitch {
  const id = Number(ctx.job.payload?.pitchId);
  const pitch = Number.isInteger(id) ? getPitch(ctx.db, id) : undefined;
  if (!pitch) throw new Error(`video job #${ctx.job.id} has no pitch`);
  return pitch;
}

const landingOf = (pitch: Pitch): PageLanding => PageLandingSchema.parse(pitch.landing);

/** The render's base name in the videos dir: one per job, so a retry overwrites its own file only. */
export const videoName = (jobId: number) => `job-${jobId}`;

/** Where the checks leave one still per second for the repair run (in the workdir, next to video/). */
export const CONTACT_SHEET = "review/contact-sheet.png";

/** Where the repair run finds the music's cues as analysed (in the workdir). */
export const MUSIC_CUES_FILE = "review/music.json";
/** The track's spectrogram, for the production run to see the music's shape. */
export const MUSIC_PICTURE = "review/music.png";
/** The generated images and sounds as listed for the production run. */
export const MEDIA_FILE = "review/media.json";

/** Whether this job's film gets a generated music track: decided on its first run and kept in its payload. */
export function musicPlan(ctx: StageContext): { on: boolean; why: string } {
  const stored = ctx.job.payload?.music as { on?: unknown; why?: unknown } | undefined;
  if (stored && typeof stored.on === "boolean") return { on: stored.on, why: String(stored.why ?? "") };
  const { provider, why } = musicProviderFor(ctx.settings);
  const plan = { on: !!provider, why };
  savePayload(ctx, { music: plan });
  systemEvent(ctx.db, ctx.job.id, plan.on ? `Music: a ${ctx.settings.videoMusic.provider} track will be generated from the agent's brief.` : `Music: scored with the synth kit (${why}).`);
  return plan;
}

/** Whether this job's film gets generated images and sounds: decided on its first run and kept in its payload. */
export function mediaPlan(ctx: StageContext): { on: boolean; why: string } {
  const stored = ctx.job.payload?.media as { on?: unknown; why?: unknown } | undefined;
  if (stored && typeof stored.on === "boolean") return { on: stored.on, why: String(stored.why ?? "") };
  const { backend, why } = mediaBackendFor(ctx.settings);
  const plan = { on: !!backend, why };
  savePayload(ctx, { media: plan });
  systemEvent(
    ctx.db,
    ctx.job.id,
    plan.on ? `Media: images and sounds from ${ctx.settings.videoMedia.provider}, within ${usd(ctx.settings.videoMedia.budgetUsd)} for the film.` : `Media: no generated images or sounds (${why}).`,
  );
  return plan;
}

function savePayload(ctx: StageContext, patch: Record<string, unknown>): void {
  const payload = { ...(ctx.job.payload ?? {}), ...patch };
  ctx.db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, ctx.job.id)).run();
  ctx.job = { ...ctx.job, payload };
}

/** What the treatment's media became (the prelude's `produced`), when this job had one. */
interface Produced {
  music?: { hash: string; provider: string; generated: boolean; usd: number; spectrogram: string | null };
  media?: FilmMedia;
  skipped: string[];
  spentUsd: number;
}

const producedOf = (ctx: StageContext): { plan: FilmPlan; produced: Produced } | null => {
  const rec = preludeOf(ctx.job);
  if (!rec) return null;
  return { plan: FilmPlanSchema.parse(rec.output), produced: rec.produced as unknown as Produced };
};

const KIT_SOUND = `## Sound

- **Score this film's world**, not a stock jingle: choose instruments from the kit that belong there (a music box and
  plucks for paper, chip voices for pixels, strings and a drone for a title sequence, an 808 and stabs for a street
  poster, a choir for something vast). Not the same felt piano every time.
- **Shape**: a hook in the first bar, room in the intro (the music muffled until the drop works well), a turn or drop
  where the product appears, a build into the end card and a resolution on it. A key change at the turn lifts a
  film.
- **Sound on every visible hit**: a whoosh on a push, a pop when something appears, a scribble under a drawn line,
  ticks under typing, an impact (and a duck of the music) on a hard cut, a chime on the logo. Silence is a sound too.
- Keep levels sensible: the mix is normalised afterwards.
- Leave \`music\` out of output.json: this film is scored with the kit.`;

/** The treatment's sound section: the music brief to write, or the kit the production run will score with. */
const TREATMENT_MUSIC = `## Music

This film gets a real music track, composed by a music model from your brief (\`music\`) before the film is built.
Write it like a music supervisor:

- \`styles\` for the whole track: the genre, the instruments that belong to this world, the mood and the production,
  specific ("felt piano, close-miked", "brushed snare", "tape hiss", "a wordless choir", "distorted 808, phonk
  cowbell", "granular glitch, broken vinyl") rather than "nice music". Not the same felt piano every time. \`avoid\`:
  what would cheapen it.
- \`sections\` in order, each 3 s or more, their lengths adding up exactly to \`duration_sec\`. Name them for what they
  do in the film ("hook", "pressure", "silence", "drop", "end") and say in their \`styles\` what happens: "muffled, as
  if heard through a wall", "near silence, one held note", "everything enters on the first beat, euphoric", "a big
  sustained final chord, no fade-out". \`tempo_bpm\` is the track's tempo. No sung lyrics.
- Shape it for a feed: a hook in the first bar, room before the turn, a drop where the product appears, a build into
  the end card and a resolution on it. The picture will follow the music, beat for beat: a section where something
  big happens should sound big.`;

const TREATMENT_KIT = `## Music

There is no music model for this film: the production run scores it with the built-in synth kit (instruments, drums,
effects). Leave \`music\` out, and plan a score in the storyboard's \`sound\`.`;

/**
 * Figures: code draws type, geometry and interfaces well and anything figurative badly (a real film's hand-signing
 * icon, drawn as an SVG path, read as a scribble). With images, every figure is commissioned from the image model;
 * without them, the film is planned so it needs none.
 */
const FIGURES_LIST =
  "hands (signing and gestures above all), faces, bodies, animals, food, plants, tools, instruments, vehicles, any object people recognise by its detail";

const FIGURES_COMMISSION = `### Figures: generate them, never draw them in code

Code draws type, geometry, interfaces, diagrams, charts, patterns and flat simple shapes beautifully, and anything
figurative badly: ${FIGURES_LIST}. An SVG path or canvas drawing of these looks crude and broken, however much it
boils. Go through your storyboard: every figure or detailed object that appears, even small (an icon on a card, a clip
in a corner), is an image you commission here, usually with \`cutout: true\` so the code can place, scale, animate
and repeat it as a sprite (a krea-2-turbo image with a cutout costs a few cents). One image can serve many shots: the
same cutout on three cards, flipped, tinted, halftoned, revealed by a mask. Ask for the style the film needs ("a
single-weight black ink line drawing on plain white", "a flat cut-paper shape", "a clay figure"): a hand-made form
still looks hand-made, but the drawing comes from the image model. If the budget can't cover a figure, change the
shot (a word, the product's interface, an abstract shape), never a rough drawing.`;

const FIGURES_NO_IMAGES = `### Figures

No images can be generated for this film, so plan one that needs no figures. Code draws type, geometry, interfaces,
diagrams, charts, patterns and flat simple shapes beautifully, and anything figurative badly: ${FIGURES_LIST}. Never
draw these in SVG or canvas: they look crude and break the film. Pixel art on a low-resolution grid and simple
geometric characters (a shape with eyes) are fine; show anything else with a word, the product's interface or an
abstract mark.`;

/** The figures rule for the production run: only the generated images may show a figure. */
const figuresProduction = (images: boolean) => `- **Figures come from the images, never from code**: ${FIGURES_LIST} drawn in SVG or canvas look crude and
  break the film. ${images ? "When a shot needs one, use the generated image that shows it (a cutout can be placed, scaled, tinted and\n  repeated as often as you like); when none does, change the shot" : "This film has no generated images: show them another way"} (a word, the product's interface, an
  abstract mark), never a rough drawing. Pixel art and simple geometric characters (a shape with eyes) are fine.`;

/** How many recent films a new one is kept apart from (their forms aren't dealt, and the prompt lists them). */
const RECENT_FILMS = 6;
const RECENT_FORMS = 4;

interface RecentFilm {
  product: string;
  form: string;
  look: string;
  anchor: string;
  concept: string;
}

function recentFilms(ctx: StageContext): RecentFilm[] {
  return recentVideos(ctx.db, RECENT_FILMS).map((v) => {
    const meta = (v.meta ?? {}) as Partial<VideoOutput>;
    const pitch = getPitch(ctx.db, v.pitchId);
    const product = (pitch?.landing as { product_name?: string } | undefined)?.product_name ?? `pitch #${v.pitchId}`;
    return { product, form: meta.form ?? "", look: meta.look ?? "", anchor: meta.visual_anchor ?? "", concept: meta.brief?.concept ?? "" };
  });
}

function recentFilmsText(films: readonly RecentFilm[]): string {
  if (!films.length) return "None yet: this is the first film.";
  return films
    .map((f) => {
      const form = f.form ? (formOf(f.form)?.name ?? f.form) : "form not recorded";
      const rest = f.look || f.concept.slice(0, 160);
      return `- ${f.product}: ${form}${rest ? `. ${rest}` : ""}${f.anchor ? ` (anchor: ${f.anchor})` : ""}`;
    })
    .join("\n");
}

/** What every run of a film is told about the idea and its page. */
function ideaVars(ctx: StageContext): Record<string, string> {
  const pitch = pitchFor(ctx);
  const opp = getOpportunity(ctx.db, pitch.opportunityId);
  if (!opp) throw new Error(`video job #${ctx.job.id}: opportunity ${pitch.opportunityId} not found`);
  const landing = landingOf(pitch);
  return {
    today: ctx.today,
    product_name: landing.product_name,
    opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
    landing_json: JSON.stringify(pitch.landing, null, 2),
    digest_json: JSON.stringify(pitch.digest, null, 2),
    page_dir: pitch.site ? `${PAGE_REF_DIR}/ (index.html and its files, plus landing.json)` : `${PAGE_REF_DIR}/landing.json (this pitch has no page files)`,
    notice: CONCEPT_NOTICE,
    min_sec: String(VIDEO_DURATION.min),
    max_sec: String(VIDEO_DURATION.max),
    trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
  };
}

function formVars(ctx: StageContext): Record<string, string> {
  const recent = recentFilms(ctx);
  const means = { images: mediaPlan(ctx).on, music: musicPlan(ctx).on };
  const dealt = dealForms(ctx.job.id, recent.slice(0, RECENT_FORMS).map((f) => f.form), 3, means);
  return {
    film_forms: filmFormsText(formsFor(means)),
    dealt_forms: dealt.map((f) => `**${f.name}** (\`${f.id}\`)`).join(", "),
    recent_films: recentFilmsText(recent),
  };
}

/** Whether a paid music track counts in this film's budget (a fake one costs nothing). */
const paidMusic = (ctx: StageContext) => musicPlan(ctx).on && (ctx.settings.videoMusic.provider === "elevenlabs" || ctx.settings.videoMusic.provider === "fal");
const paidMedia = (ctx: StageContext) => mediaPlan(ctx).on && ctx.settings.videoMedia.provider === "fal";

function treatmentErrors(ctx: StageContext, plan: FilmPlan): { errors: string[]; warnings: string[] } {
  const errors: string[] = [];
  const warnings: string[] = [];
  const music = musicPlan(ctx);
  const media = mediaPlan(ctx);
  if (plan.duration_sec > VIDEO_DURATION.max) errors.push(`duration_sec: ${plan.duration_sec} s is too long: a film runs ${VIDEO_DURATION.min}–${VIDEO_DURATION.max} s`);
  if (music.on) {
    if (!plan.music) errors.push("music: this film gets a music track: write its brief (see Music)");
    else errors.push(...musicBriefErrors(plan.music, plan.duration_sec));
  } else if (plan.music) warnings.push(`music brief ignored (${music.why}): the film is scored with the kit`);
  if (!media.on && (plan.images.length || plan.sounds.length)) warnings.push(`images and sounds ignored (${media.why})`);
  const seen = new Set<string>();
  for (const img of plan.images) {
    if (seen.has(img.name)) errors.push(`images: "${img.name}" is listed twice: names must be unique`);
    if (img.style_of && !seen.has(img.style_of)) errors.push(`images.${img.name}.style_of: "${img.style_of}" must be an image listed before it`);
    if (img.style_of && img.model === "krea-2-turbo") errors.push(`images.${img.name}: krea-2-turbo takes no style reference (use krea-2, or drop style_of)`);
    seen.add(img.name);
  }
  const sounds = new Set<string>();
  for (const s of plan.sounds) {
    if (sounds.has(s.name)) errors.push(`sounds: "${s.name}" is listed twice: names must be unique`);
    sounds.add(s.name);
  }
  const pitch = pitchFor(ctx);
  const marks = trademarkTermsFor(ctx.settings, getOpportunity(ctx.db, pitch.opportunityId)).map((t) => t.toLowerCase());
  for (const item of [...plan.images.map((i) => ({ name: `images.${i.name}`, text: i.prompt })), ...plan.sounds.map((s) => ({ name: `sounds.${s.name}`, text: s.prompt }))]) {
    const hit = marks.find((m) => m && new RegExp(`\\b${m.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`, "i").test(item.text));
    if (hit) errors.push(`${item.name}: "${hit}" is a third-party name: no brands, logos or products of others in generated media`);
  }
  const trackUsd = musicTrackUsd(ctx.settings, plan.duration_sec);
  const cost = estimateFilm(media.on ? plan : { ...plan, images: [], sounds: [] }, { musicUsd: music.on ? trackUsd : null });
  const paid = estimateFilm(paidMedia(ctx) ? plan : { ...plan, images: [], sounds: [] }, { musicUsd: paidMusic(ctx) ? trackUsd : null }).total;
  const budget = ctx.settings.videoMedia.budgetUsd;
  if (paid > budget + 1e-9) {
    errors.push(`budget: this treatment costs ${usd(paid)}, over the film's ${usd(budget)}: cut images (krea-2-turbo is cheaper), cutouts, depth maps or sound seconds. ${cost.lines.map((l) => `${l.item} ${usd(l.usd)}`).join("; ")}`);
  }
  return { errors, warnings };
}

/** The treatment: the film's first run (see the file comment). */
const treatment: PreludeModule<FilmPlan> = {
  promptName: "film-treatment",
  schema: FilmPlanSchema as unknown as PreludeModule<FilmPlan>["schema"],
  policy(outputFile) {
    return { ...defaultPolicy("video", outputFile), web: "none", network: "none" };
  },
  promptVars(ctx) {
    const music = musicPlan(ctx);
    const media = mediaPlan(ctx);
    return {
      ...ideaVars(ctx),
      ...formVars(ctx),
      music_section: music.on ? TREATMENT_MUSIC : TREATMENT_KIT,
      figures: media.on ? FIGURES_COMMISSION : FIGURES_NO_IMAGES,
      media_catalog: mediaCatalogText({
        images: media.on,
        music: paidMusic(ctx) ? { usd: musicTrackUsd(ctx.settings, 25), price: musicPriceText(ctx.settings) } : null,
        budgetUsd: ctx.settings.videoMedia.budgetUsd,
        durationHint: 25,
      }),
      media_note: media.on
        ? "Images and sound effects are available for this film (below)."
        : `No images or sound effects can be generated for this film (${media.why}): leave \`images\` and \`sounds\` empty and plan a film made in code (shapes, type, SVG, canvas, WebGL).`,
    };
  },
  validate(ctx, plan) {
    return treatmentErrors(ctx, plan);
  },
  producingNote: "Generating the film's media (music, images, sounds) within its budget…",
  async produce(ctx, plan) {
    const produced: Produced = { skipped: [], spentUsd: 0 };
    const budget = ctx.settings.videoMedia.budgetUsd;
    const music = musicPlan(ctx);
    if (music.on && plan.music) {
      const cost = paidMusic(ctx) ? musicTrackUsd(ctx.settings, plan.duration_sec) : 0;
      if (spentForJob(ctx.job.id) + cost > budget + 1e-9) produced.skipped.push(`music: over the film's budget (${usd(cost)})`);
      else {
        // The job was planned with music: the daily cap counted it then, so it isn't checked again here.
        const { provider, why } = musicProviderFor({ ...ctx.settings, videoMusic: { ...ctx.settings.videoMusic, maxPerDay: Number.MAX_SAFE_INTEGER } });
        if (!provider) throw new MusicServiceError(`Music was planned for this film but is not available now: ${why}`);
        systemEvent(ctx.db, ctx.job.id, `Music: composing the track (${provider.id}, ${plan.duration_sec} s)…`);
        const track = await ensureMusic(provider, { brief: plan.music, bpm: plan.tempo_bpm, durationSec: plan.duration_sec }, { jobId: ctx.job.id, usd: cost });
        const spectrogram = track.file.replace(/\.[a-z0-9]+$/i, ".spectrogram.png");
        let picture: string | null = spectrogram;
        if (!existsSync(spectrogram)) {
          try {
            writeSpectrogram(track.file, spectrogram);
          } catch {
            picture = null;
          }
        }
        produced.music = { hash: track.hash, provider: track.provider, generated: track.generated, usd: track.generated ? cost : 0, spectrogram: picture };
        systemEvent(ctx.db, ctx.job.id, `Music: ${track.generated ? "generated" : "reused"} ${track.provider} track ${track.hash} (${track.cues.bpm} BPM; ${track.cues.sections.map((x) => `${x.name} ${x.start}s`).join(", ")}).`);
      }
    }
    const media = mediaPlan(ctx);
    if (media.on && (plan.images.length || plan.sounds.length)) {
      const { backend, why } = mediaBackendFor({ ...ctx.settings, videoMedia: { ...ctx.settings.videoMedia, maxUsdPerDay: Number.MAX_SAFE_INTEGER } });
      if (!backend) produced.skipped.push(`images and sounds: ${why}`);
      else if (backend.paid && spentToday() >= ctx.settings.videoMedia.maxUsdPerDay) produced.skipped.push(`images and sounds: today's ${usd(ctx.settings.videoMedia.maxUsdPerDay)} is spent`);
      else {
        const made = await produceFilmMedia(backend, plan, {
          jobId: ctx.job.id,
          budgetUsd: budget,
          onProgress: (note) => systemEvent(ctx.db, ctx.job.id, `Media: ${note}…`),
        });
        produced.media = made;
        produced.skipped.push(...made.skipped);
      }
    }
    produced.spentUsd = spentForJob(ctx.job.id);
    const m = produced.media;
    systemEvent(
      ctx.db,
      ctx.job.id,
      `Media ready: ${produced.music ? "a music track, " : ""}${m?.images.length ?? 0} image(s), ${m?.sounds.length ?? 0} sound(s). Spent for this film: ${usd(produced.spentUsd)} of ${usd(budget)}.${produced.skipped.length ? ` Skipped: ${produced.skipped.join("; ")}.` : ""}`,
      produced.skipped.length ? "warn" : "info",
    );
    return produced as unknown as Record<string, unknown>;
  },
};

/** The cues as the production run reads them: the structure, without the per-frame curves. */
function cuesForAgent(cues: MusicCues): Record<string, unknown> {
  const { level: _level, spectrum: _spectrum, ...rest } = cues;
  return { ...rest, note: "OE.music has these at render time, plus level(t), pulse(t), spectrum(t) and band(t, …)." };
}

/** The generated media as the production run's prompt lists it. */
function mediaText(produced: Produced, cues: MusicCues | null): string {
  const lines: string[] = [];
  if (cues) {
    lines.push(
      `**Music** (${produced.music!.provider}): ${cues.duration} s at ${cues.bpm} BPM. Sections as they landed: ${cues.sections.map((s) => `${s.name} ${s.start}–${s.end} s`).join(", ")}. Strongest hits: ${cues.hits
        .filter((h) => h.strength >= 0.5)
        .map((h) => `${h.t} s`)
        .join(", ") || "none"}. Quiet: ${cues.quiet.map((q) => `${q.start}–${q.end} s`).join(", ") || "none"}. Its spectrogram is \`${MUSIC_PICTURE}\` (time left to right): look at it.${
        produced.music!.provider.startsWith("fal-") ? " This model takes only the total length: the section times are where the music audibly changes near your plan, so trust the hits, the quiet spans and the spectrogram over the plan." : ""
      }`,
    );
  } else lines.push("**Music**: none generated; score the film with the synth kit (`OE.score`).");
  const imgs = produced.media?.images ?? [];
  if (imgs.length) {
    lines.push("", "**Images** (in `assets/`; open each one and look at it before you plan a shot):");
    for (const i of imgs) {
      const extra = [i.cutout ? `\`assets/${i.name}.cutout.png\`` : "", i.depth ? `\`assets/${i.name}.depth.png\`` : ""].filter(Boolean).join(", ");
      lines.push(`- \`assets/${i.name}.jpg\` ${i.width}×${i.height}, colours ${i.palette.join(" ")}${extra ? `; also ${extra}` : ""}. Planned as: ${i.role}`);
    }
  } else lines.push("", "**Images**: none. Build the picture in code.");
  const snds = produced.media?.sounds ?? [];
  if (snds.length) lines.push("", `**Sounds** (\`S.sample(t, name)\`): ${snds.map((s) => `\`${s.name}\` ${s.durationSec} s${s.loop ? " (loop)" : ""}`).join(", ")}.`);
  if (produced.skipped.length) lines.push("", `**Not made** (work without them): ${produced.skipped.join("; ")}.`);
  return lines.join("\n");
}

/** Copies a file into the workdir, read-only (rewritten on a second run in the same workdir). */
function copyReadOnly(from: string, to: string): void {
  mkdirSync(path.dirname(to), { recursive: true });
  if (existsSync(to)) chmodSync(to, 0o644);
  copyFileSync(from, to);
  chmodSync(to, 0o444);
}

/** The media for the renderer, from what the treatment produced. */
function renderMedia(produced: Produced): FilmMediaInput | undefined {
  const m = produced.media;
  if (!m || (!m.images.length && !m.sounds.length)) return undefined;
  return {
    files: filmAssetFiles(m),
    assets: Object.fromEntries(m.images.map((i) => [i.name, { width: i.width, height: i.height, cutout: !!i.cutout, depth: !!i.depth }])),
    sounds: soundPcm(m.sounds),
  };
}

/** What the build run is told about the review that follows it. */
const reviewNote = (ctx: StageContext) =>
  ctx.settings.videoReview.maxRounds > 0
    ? "Once it renders cleanly, you will see frames of the real render and refine it over review rounds, so get the idea and the structure right now rather than polishing blind."
    : "";

/** The material a review round looks at, as the prompt lists it. */
function reviewMaterialText(workdir: string): string {
  const index = readReviewIndex(workdir);
  const lines = [`- \`${CONTACT_SHEET}\`: the whole film at a glance, one still per second.`];
  if (!index) return [...lines, "- (No frames could be taken from the render this time: judge from the contact sheet.)"].join("\n");
  lines.push(`- Frames of the film as it rendered (540 px wide, from the MP4 a viewer gets), in \`${path.dirname(index.frames[0]?.file ?? "review/frames/x")}/\`:`);
  for (const f of index.frames) lines.push(`  - \`${f.file}\`: ${f.t.toFixed(2)} s, ${f.why}`);
  if (index.cuts.length) {
    lines.push("- Every cut as a strip of 9 frames, 0.1 s apart, left to right (the motion through it):");
    for (const c of index.cuts) lines.push(`  - \`${c.file}\`: ${c.from}–${c.to} s, the cut at ${c.t} s`);
  }
  if (index.loudness_per_sec.length) lines.push(`- The soundtrack's loudness per second as rendered (dBFS): ${index.loudness_per_sec.map((v) => v.toFixed(0)).join(", ")}.`);
  lines.push(`- \`${REVIEW_INDEX}\` lists the same.`);
  return lines.join("\n");
}

/** What the earlier rounds of this review saw and changed. */
function previousRoundsText(previous: unknown[]): string {
  if (!previous.length) return "This is the first look at the rendered film.";
  return previous
    .map((p, i) => {
      const r = (p as Partial<VideoReviewOutput>).review;
      return `Round ${i + 1}: saw: ${r?.seen ?? "?"}\n  changed: ${r?.changes?.length ? r.changes.join("; ") : "nothing"}`;
    })
    .join("\n");
}

/** The self-review: the agent looks at frames of the real render and improves the film until it is satisfied. */
const review: ReviewModule<VideoReviewOutput> = {
  promptName: "film-review",
  schema: VideoReviewOutputSchema as unknown as ReviewModule<VideoReviewOutput>["schema"],
  maxRounds: (ctx) => ctx.settings.videoReview.maxRounds,
  promptVars(ctx, round) {
    const done = producedOf(ctx);
    const track = done?.produced.music ? trackByHash(done.produced.music.hash) : null;
    const media = !!(done?.produced.media?.images.length || done?.produced.media?.sounds.length);
    const sources = done
      ? `Your treatment is in \`${TREATMENT_FILE}\`, the generated files in \`${ASSETS_DIR}/\` (listed in \`${MEDIA_FILE}\`)${track ? `, the music's cues in \`${MUSIC_CUES_FILE}\` and its picture in \`${MUSIC_PICTURE}\`` : ""}.`
      : "The film was made in code and scored with the kit (no generated files).";
    return {
      ...ideaVars(ctx),
      round: String(round.round),
      max_rounds: String(round.maxRounds),
      rounds_left: String(round.maxRounds - round.round),
      review_material: reviewMaterialText(round.workdir),
      previous_rounds: previousRoundsText(round.previous),
      film_sources: sources,
      video_contract: videoContract({ music: !!track, media }),
      figures: figuresProduction(!!done?.produced.media?.images.length),
      fonts: fontCatalog(),
    };
  },
  satisfied: (o) => o.review.satisfied,
  summary: (o) => (o.review.changes.length ? o.review.changes.join("; ") : "no changes").slice(0, 600),
  keep(_ctx, run, workdir) {
    const r = run.extra?.video as VideoReport | undefined;
    keepRender(workdir, r?.file, r?.poster);
  },
  restore(_ctx, run, workdir) {
    const r = run.extra?.video as VideoReport | undefined;
    restoreRender(workdir, r?.file, r?.poster);
  },
};

export const videoStage: StageModule<VideoOutput> = {
  review: review as unknown as ReviewModule,
  stage: "video",
  promptName: "video",
  schema: VideoOutputSchema,
  writesPage: true,
  siteDir: VIDEO_DIR,
  validatingNote: "Rendering the video (headless Chromium frames, the Web Audio score, ffmpeg) and checking it…",
  policy(outputFile) {
    const base = defaultPolicy("video", outputFile);
    return { ...base, web: "none", network: "none", writePaths: [...base.writePaths, `${VIDEO_DIR}/**`] };
  },

  prelude(ctx) {
    if (preludeOf(ctx.job)) return treatment;
    return musicPlan(ctx).on || mediaPlan(ctx).on ? treatment : null;
  },

  promptFor(ctx) {
    return preludeOf(ctx.job) ? "film-production" : "video";
  },

  setupWorkdir(ctx, workdir) {
    const pitch = pitchFor(ctx);
    if (pitch.site) writeFilesInto(workdir, PAGE_REF_DIR, pitch.site, true);
    writeFilesInto(workdir, PAGE_REF_DIR, { "landing.json": JSON.stringify(pitch.landing, null, 2) }, true);
    // The runtime, to read (real runs went looking for it): the renderer adds the real ones as video/oe/*.js.
    writeFilesInto(workdir, RUNTIME_REF_DIR, { "oe-video.js": readVideoStatic(), "oe-fx.js": readFxStatic() }, true);
    const done = producedOf(ctx);
    if (!done) return;
    writeFilesInto(workdir, ".", { [TREATMENT_FILE]: JSON.stringify(done.plan, null, 2) }, true);
    for (const [name, file] of Object.entries(filmAssetFiles(done.produced.media ?? { images: [] }))) copyReadOnly(file, path.join(workdir, ASSETS_DIR, name));
    const track = done.produced.music ? trackByHash(done.produced.music.hash) : null;
    if (track) writeFilesInto(workdir, ".", { [MUSIC_CUES_FILE]: JSON.stringify(cuesForAgent(track.cues), null, 2) }, false);
    if (done.produced.music?.spectrogram && existsSync(done.produced.music.spectrogram)) copyReadOnly(done.produced.music.spectrogram, path.join(workdir, MUSIC_PICTURE));
    if (done.produced.media) {
      const { images, sounds } = done.produced.media;
      writeFilesInto(workdir, ".", { [MEDIA_FILE]: JSON.stringify({ images: images.map(({ file: _f, cutout, depth, ...i }) => ({ ...i, cutout: !!cutout, depth: !!depth })), sounds: sounds.map(({ file: _f, ...s }) => s) }, null, 2) }, false);
    }
  },

  promptVars(ctx) {
    const done = producedOf(ctx);
    if (done) {
      const track = done.produced.music ? trackByHash(done.produced.music.hash) : null;
      const media = !!(done.produced.media?.images.length || done.produced.media?.sounds.length);
      return {
        ...ideaVars(ctx),
        treatment_json: JSON.stringify(done.plan, null, 2),
        treatment_file: TREATMENT_FILE,
        duration_sec: String(done.plan.duration_sec),
        media_list: mediaText(done.produced, track?.cues ?? null),
        video_contract: videoContract({ music: !!track, media }),
        sound_section: track ? PRODUCTION_MUSIC : PRODUCTION_KIT,
        figures: figuresProduction(!!done.produced.media?.images.length),
        review_note: reviewNote(ctx),
        fonts: fontCatalog(),
      };
    }
    // One run, made in code and scored with the kit: a film with any generated media has a treatment first.
    return {
      ...ideaVars(ctx),
      ...formVars(ctx),
      video_contract: videoContract(),
      sound_section: KIT_SOUND,
      figures: figuresProduction(false),
      review_note: reviewNote(ctx),
      fonts: fontCatalog(),
    };
  },

  async validate(ctx, output, { files, workdir }) {
    if (!files) return { errors: [`${VIDEO_DIR}/ is missing: write the composition into ${VIDEO_DIR}/`], warnings: [] };
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    const landing = landingOf(pitch);
    const trademarks = trademarkTermsFor(ctx.settings, opp);
    const warnings: string[] = [];
    let music: RenderVideoInput["music"];
    let media: FilmMediaInput | undefined;
    const done = producedOf(ctx);
    // New films run 25 s at most; a production run keeps the length its treatment already set (older ones ran longer).
    if (!done && output.duration_sec > VIDEO_DURATION.max) return { errors: [`duration_sec: ${output.duration_sec} s is too long: a film runs ${VIDEO_DURATION.min}–${VIDEO_DURATION.max} s (OE.define and output.json)`], warnings: [] };
    if (done) {
      const errors: string[] = [];
      if (output.music) warnings.push("music brief in output.json ignored: the track was made from the treatment");
      const track = done.produced.music ? trackByHash(done.produced.music.hash) : null;
      if (done.produced.music && !track) throw new MusicServiceError(`the film's music track ${done.produced.music.hash} is missing from ${"data/videos/music"}`);
      if (track) {
        if (Math.abs(output.duration_sec - track.cues.duration) > 0.05) errors.push(`duration_sec is ${output.duration_sec} but the music track is ${track.cues.duration} s: the film is exactly as long as its track`);
        music = { cues: track.cues, track: trackPcm(track.file, track.cues.duration), provider: track.provider, hash: track.hash, generated: false };
      }
      if (errors.length) return { errors, warnings };
      media = renderMedia(done.produced);
    } else if (output.music) warnings.push(`music brief ignored (${musicPlan(ctx).why || "no music model"}): the film is scored with the kit`);
    const report = await (ctx.renderVideo ?? renderVideo)({
      files,
      music,
      media,
      fonts: output.fonts,
      landing,
      trademarks,
      durationSec: output.duration_sec,
      name: videoName(ctx.job.id),
      contactSheet: workdir ? path.join(workdir, CONTACT_SHEET) : undefined,
    });
    const caption = lintPageText(output.caption, landing, trademarks).errors.filter((e) => e.startsWith("page:")).map((e) => e.replace(/^page:/, "caption:"));
    if (/https?:\/\/|www\./i.test(output.caption)) caption.push("caption: no link (it is added when the page is published)");
    const errors = [...report.errors, ...caption];
    if (!errors.length && !report.file) errors.push("the video was not written (render produced no file)");
    // A clean render gets looked at: frames of the real MP4 for the review rounds.
    if (!errors.length && report.file && workdir && ctx.settings.videoReview.maxRounds > 0) {
      try {
        writeReviewMaterial(workdir, path.join(videosDir(), report.file), {
          durationSec: report.durationSec ?? output.duration_sec,
          scenes: output.storyboard.map((s) => s.at_sec),
          closer: (output as Partial<VideoReviewOutput>).review?.look_closer,
          loudness: report.audio?.perSec,
        });
      } catch (err) {
        warnings.push(`review frames not written: ${(err as Error).message.slice(0, 200)}`);
      }
    }
    if (errors.length && workdir) errors.push(`${CONTACT_SHEET} in your working directory shows the film as it rendered, one still per second: look at it before you fix anything`);
    warnings.push(...report.warnings);
    const form = output.form.trim().toLowerCase();
    if (!formOf(form) && !form.startsWith("own")) warnings.push(`form "${output.form}" is neither a listed form (${FILM_FORMS.map((f) => f.id).join(", ")}) nor "own: …"`);
    const repeats = recentFilms(ctx).slice(0, RECENT_FORMS).filter((f) => f.form && f.form.trim().toLowerCase() === form);
    if (repeats.length) warnings.push(`form "${output.form}" repeats a recent film (${repeats.map((f) => f.product).join(", ")})`);
    if (done) {
      const m = done.produced.media;
      (report as VideoReport & { media?: unknown }).media = {
        provider: m?.provider ?? null,
        images: m?.images.map((i) => i.name) ?? [],
        sounds: m?.sounds.map((s) => s.name) ?? [],
        skipped: done.produced.skipped,
        spentUsd: spentForJob(ctx.job.id),
      };
    }
    const result: ValidateResult = { errors, warnings, extra: { video: report } };
    return result;
  },

  apply(tx, ctx, output, run) {
    const existing = tx.select({ id: schema.videos.id }).from(schema.videos).where(eq(schema.videos.jobId, ctx.job.id)).get();
    if (existing) return { skipped: "already applied", videoId: existing.id };
    const pitch = pitchFor(ctx);
    const report = run.extra?.video as VideoReport | undefined;
    if (!report?.file) throw new Error("no rendered video to store");
    const video = createVideo(tx, {
      opportunityId: pitch.opportunityId,
      pitchId: pitch.id,
      output,
      files: run.files ?? {},
      report: report as unknown as Record<string, unknown>,
      file: report.file,
      poster: report.poster ?? null,
      durationSec: report.durationSec ?? output.duration_sec,
      jobId: ctx.job.id,
      runId: run.runId,
    });
    notify(tx, {
      kind: "info",
      title: "New pitch videos to watch",
      body: `“${landingOf(pitch).product_name}”: ${output.title}`,
      link: "/pitches",
      dedupeKey: "videos:new",
    });
    const spent = (report as VideoReport & { media?: { spentUsd?: number } }).media?.spentUsd;
    return { videoId: video.id, pitchId: pitch.id, file: report.file, seconds: report.durationSec, renderMs: report.renderMs, ...(spent !== undefined ? { mediaUsd: spent } : {}) };
  },
};

const PRODUCTION_MUSIC = `## Sound

The music is made: build the picture on it. \`OE.music\` has its cues at render time (\`${MUSIC_CUES_FILE}\` has the
same structure, and \`${MUSIC_PICTURE}\` shows it).

- **Cut on the music it got**: \`OE.music.section(name)\` (\`{ name, start, end }\`), \`beats\`, \`downbeats\`,
  \`beat(i)\`, \`bar(i)\` (negative i counts from the end), \`nearestBeat(t)\`, \`nextBeat(t)\`, \`hits\` (\`{ t, strength }\`),
  \`quiet\` (\`{ start, end }\`), \`level(t)\`, \`pulse(t, decay)\`, and the spectrum (\`spectrum(t)\`, \`band(t, "bass")\`…).
  Read times from them, never hard-code one: cuts on bar lines, big moves on downbeats, the reveal on its section, the
  end card on the last one, a freeze or a flash on the strongest hits.
- **Let the picture play the music**: something in the frame answers the kick, the bass or the highs (a pulse, a
  displacement, a light, the grain), the way an instrument would. One answer per layer, with intent.
- **Sound design on top**: \`OE.score(async (ctx, S) => { … })\` with the film's generated sounds (\`S.sample\`) and the
  kit's effects, at the times your picture uses. The track plays on the kit's music bus: \`S.duck(t)\` under a hit,
  \`S.pump\`, \`S.muffle\` / \`S.unmuffle\`, \`S.fadeOut\`, \`S.track.gain\`. No kit instruments over the track unless the
  picture shows one.
- Leave \`music\` out of output.json: the track is made. \`duration_sec\` is the track's length.`;

const PRODUCTION_KIT = `## Sound

There is no music track: score the film with \`OE.score(async (ctx, S) => { … })\` and the kit (instruments that belong
to this world, a hook in the first bar, a turn where the product appears, a resolution on the end card), plus the
film's generated sounds with \`S.sample(t, name)\` on the picture's hits. Silence is a sound too. Leave \`music\` out
of output.json.`;
