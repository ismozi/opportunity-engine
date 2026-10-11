import { chmodSync, existsSync } from "node:fs";
import path from "node:path";
import {
  CONCEPT_NOTICE,
  VIDEO_DURATION,
  VideoOutputSchema,
  createVideo,
  eq,
  getOpportunity,
  getPitch,
  getVideo,
  lintPageText,
  notify,
  recentVideos,
  schema,
  systemEvent,
  trademarkTermsFor,
  type FilmBrief,
  type VideoOutput,
} from "@oe/core";
import { fontCatalog } from "../landing/fonts";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule, ValidateResult } from "../types";
import {
  ASSETS_DIR,
  CONTACT_SHEET,
  MUSIC_CUES_FILE,
  MUSIC_PICTURE,
  currentStudio,
  landingOf,
  mediaSummary,
  pitchFor,
  placeStudioFiles,
  renderFilm,
  renderKey,
  videoName,
} from "../video/film";
import { FILM_FORMS, dealForms, dealWildCards, filmFormsText, formOf, formsFor } from "../video/forms";
import { mediaBackendFor } from "../video/media";
import { musicProviderFor } from "../video/music";
import { readFxStatic, readVideoStatic, videoContract, videosDir, type VideoReport } from "../video/render";
import { PLAN_DIR, STUDIO_COMMAND, readStudioCommand, serveStudio, studioHelp, studioPrices, trackRequired } from "../video/studio";
import { briefOf } from "../videos";
import { opportunityBrief } from "./concept";
import { writeFilesInto } from "./page-common";

/**
 * Video: a short vertical motion film for a pitch, to stop someone scrolling and send them to the page's waitlist.
 *
 * One agent session makes the whole film, like a director with a crew: it reads the product card (the product in words,
 * never the page's design), finds the film (or builds the Film brief's), and works with the film studio (`./film`,
 * src/video/studio.ts) as often as it likes: it commissions images, sound effects and a music track (priced, within the film's budget, made by the worker: the agent never holds a key), renders the film
 * and looks at frames of the real MP4, and changes what it sees, until it is done. The prompt (`prompts/video.md`)
 * gives it the goal, the bar and the rules, not a sequence of steps.
 *
 * Validation renders the finished film once more with no tokens (or reuses the studio's last clean render when
 * nothing changed since) and checks it: render errors, the honesty lint on every text it shows, the concept notice on
 * the last frame, a real soundtrack, the craft checks. Errors go to the repair run, which has the studio too. No web
 * access in any run.
 */

export const VIDEO_DIR = "video";
/** What the film is about, in words only (no page files: the page's look must not become the film's). */
export const PRODUCT_CARD = "product.json";
export const RUNTIME_REF_DIR = "reference";
export { ASSETS_DIR, CONTACT_SHEET, MUSIC_CUES_FILE, MUSIC_PICTURE, videoName };

/** What this film can have generated, decided when its run starts (the studio re-checks on every call). */
export function filmMeans(ctx: StageContext): { images: boolean; music: boolean; paidMusic: boolean; whyNoImages: string; whyNoMusic: string } {
  const media = mediaBackendFor(ctx.settings);
  const music = musicProviderFor(ctx.settings);
  return {
    images: !!media.backend,
    music: !!music.provider,
    paidMusic: ctx.settings.videoMusic.provider === "elevenlabs" || ctx.settings.videoMusic.provider === "fal",
    whyNoImages: media.why,
    whyNoMusic: music.why,
  };
}

const KIT_SOUND = `- **Score this film's world** with the kit, not a stock jingle: choose instruments that belong there (a music box and
  plucks for paper, chip voices for pixels, strings and a drone for a title sequence, an 808 and stabs for a street
  poster, a choir for something vast). Not the same felt piano every time.
- **Shape**: a hook in the first bar, room in the intro (the music muffled until the drop works well), a turn or drop
  where the product appears, a build into the end card and a resolution on it. A key change at the turn lifts a
  film.
- **Sound on every visible hit**: a whoosh on a push, a pop when something appears, a scribble under a drawn line,
  ticks under typing, an impact (and a duck of the music) on a hard cut, a chime on the logo. Silence is a sound too.
- Keep levels sensible: the mix is normalised afterwards.`;

const MUSIC_SOUND = `- **Every film is cut to a real music track**: the film isn't finished without one. Compose it early (the
  picture is cut to it, and it comes first in the budget: images and sounds share what's left). Write its brief like
  a music supervisor and compose it with \`./film music\`. \`styles\` for the whole track: the genre, the instruments that belong to this world, the mood and
  the production, specific ("felt piano, close-miked", "brushed snare", "tape hiss", "a wordless choir", "distorted
  808, phonk cowbell") rather than "nice music"; \`avoid\` what would cheapen it. \`sections\` in order, each 3 s or
  more, adding up exactly to the film's length, named for what they do ("hook", "pressure", "silence", "drop",
  "end"), each saying what happens ("muffled, as if heard through a wall", "everything enters on the first beat").
  No sung lyrics. Then listen with your eyes: its cues (\`${MUSIC_CUES_FILE}\`) and spectrogram (\`${MUSIC_PICTURE}\`).
  If it doesn't serve the film, brief it again.
- **Cut on the music it got**: \`OE.music.section(name)\`, \`beats\`, \`downbeats\`, \`beat(i)\`, \`bar(i)\`,
  \`nearestBeat(t)\`, \`hits\`, \`quiet\`, \`level(t)\`, \`pulse(t, decay)\` and the spectrum (\`spectrum(t)\`,
  \`band(t, "bass")\`…). Read times from them, never hard-code one: cuts on bar lines, the reveal on its section, the end
  card on the last one. Let the picture play the music: something in the frame answers the kick, the bass or the
  highs, the way an instrument would. The film is exactly as long as its track.
- **Sound design on top, made for this film**: \`OE.score(async (ctx, S) => { … })\` with the track on the kit's music
  bus (\`S.duck(t)\` under a hit, \`S.pump\`, \`S.muffle\` / \`S.unmuffle\`, \`S.fadeOut\`, \`S.track.gain\`) and
  the picture's sounds on the frames they happen. The track is the only music: no notes or chords on top, neither the
  kit's instruments (\`S.pad\`, \`S.keys\`, \`S.pluck\`, \`S.chime\`, \`S.glass\`…, a render fails with them) nor
  your own oscillators. Generic synth tones next to a produced track sound cheap and fight its key. The signature
  sounds are generated for this world (\`./film sound\`): describe them like a foley artist, the material, the
  space, the distance, the tail ("a brass capo snapping shut on a guitar neck, close, dry"). Layer them (a close
  transient over a distant tail), vary each repeat (\`rate\`, \`offset\`, \`pan\`, \`reverse\`, two takes of the
  same sound), and let them change with the story (dry and close before the turn, open and wide after). A pitched
  moment you want (a ring at the reveal, a resonance on the end card) is a generated sound, or a section of the music
  brief. The kit's effects (whoosh, tick, pop, impact, thud) are for the small things in between.
- **If the music service fails** during the film (the studio says so), score it with the kit instead:
${KIT_SOUND.replace(/^/gm, "  ")}`;

/**
 * Figures: code draws type, geometry and interfaces well and anything figurative badly (a real film's hand-signing
 * icon, drawn as an SVG path, read as a scribble). With images, every figure comes from the image model; without them,
 * the film is made so it needs none.
 */
const FIGURES_LIST =
  "hands (signing and gestures above all), faces, bodies, animals, food, plants, tools, instruments, vehicles, any object people recognise by its detail";

const FIGURES_COMMISSION = `- **Figures come from the image model, never from code.** Code draws type, geometry, interfaces, diagrams,
  charts, patterns and flat simple shapes beautifully, and anything figurative badly: ${FIGURES_LIST}. An SVG path or
  canvas drawing of these looks crude and broken, however much it boils. Every figure or detailed object the film
  shows, even small (an icon on a card, a clip in a corner), is an image you generate: with \`--cutout\` when the code
  places, scales, animates and repeats it as a sprite on a graphic ground (one image can serve many shots: the same
  cutout on three cards, flipped, tinted, halftoned, revealed by a mask), or made inside its scene with \`--edit\`
  when it belongs to a photographed or painted place (below). Ask for the style the film needs ("a single-weight black ink
  line drawing on plain white", "a flat cut-paper shape", "a clay figure"). If the budget can't cover a figure,
  change the shot (a word, the product's interface, an abstract shape), never a rough drawing. Pixel art on a
  low-resolution grid and simple geometric characters (a shape with eyes) are fine in code.`;

const FIGURES_NO_IMAGES = `- **Figures**: no images can be generated for this film, so make one that needs no figures. Code draws type,
  geometry, interfaces, diagrams, charts, patterns and flat simple shapes beautifully, and anything figurative badly:
  ${FIGURES_LIST}. Never draw these in SVG or canvas: they look crude and break the film. Pixel art on a
  low-resolution grid and simple geometric characters (a shape with eyes) are fine; show anything else with a word,
  the product's interface or an abstract mark.`;

const IMAGE_CRAFT = `- **Images are raw material, not slides.** Write prompts like an art director briefing a photographer or an
  illustrator: subject and action, framing and camera ("low-angle close-up, 35 mm, shallow depth of field"), light
  ("hard window light at dusk"), palette, material and texture ("risograph grain", "wet asphalt"), medium or style
  ("ukiyo-e woodblock", "flat 2D vector", "editorial photograph", "3D clay"). Compose for the film: say where the
  subject sits and leave calm space where words will go; a single clear subject on a plain contrasting background
  for \`--cutout\`; a clear foreground, middle and background for \`--depth\`. One world: one palette and medium, and
  \`--style-of\` on later images to keep them in the style of the first. **Never words, letters, logos, screens with
  text or brand marks** in an image (every word in the film is HTML text, which the checks read). People: an
  illustrated or anonymous character from these people's world is fine; never a real person, a celebrity, a
  lookalike, or someone shown as a customer or giving a testimonial.
- **A subject inside a scene is made there, not pasted.** A cutout laid over a photograph or a painting reads as
  pasted: its light, shadows, contact with the floor, perspective, grain and edges don't match the place (a dog cut
  out and set on a hallway rug looks like a sticker). When a figure or object must sit in a real-looking place, make
  that picture with \`--edit\`: the scene and the subject as earlier images, and a prompt that says how they meet
  ("the dog from image 2 lying on the rug in image 1, lit by the hallway's night-vision light, same lens and grain").
  It also changes a scene for a later shot (another moment, the lights off, the same room empty) and keeps one world
  across shots. Cutouts stay the right tool for graphic worlds: collage, cut paper, sprites, particles, a subject on a
  flat colour. Pick by how the shot should look, and look at the result.
- **Look at every image you make** (open the file) before you build on it: it may differ from what you asked for.
  Build on what is there, or make it again, or leave it out. Give each image at least one move code makes possible:
  depth parallax, a cutout lifted off its background, a particle break, a re-light or palette shift on the beat, a
  dither or halftone that resolves into the full image, a crop that travels through it. A still that only pans is a
  slideshow.
- **Sound effects** are concrete, physical and short ("a heavy steel door slams in a concrete stairwell, short reverb
  tail", "a stack of paper dropped on a desk"): no music, no speech; a loop (\`--loop\`) for an ambience. A sound for
  every visible hit makes a film feel expensive; a sound of their world under the music makes it feel real.`;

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

/** What the studio can make for this film, in the prompt's words. */
function meansText(ctx: StageContext, means: ReturnType<typeof filmMeans>): string {
  const lines: string[] = [];
  if (means.images) lines.push("- **Images and sound effects** can be generated for this film.");
  else lines.push(`- **No images or sound effects** can be generated for this film (${means.whyNoImages}): the picture is made in code (shapes, type, SVG, canvas, WebGL) and the sound with the kit.`);
  if (means.music) lines.push("- **A music track** is composed for this film from your brief (every film has one).");
  else lines.push(`- **No music model** for this film (${means.whyNoMusic}): score it with the kit.`);
  if (means.images || means.music) lines.push("", "What they cost:", studioPrices(ctx, means));
  return lines.join("\n");
}

/** What every film run is given about the product and its means: the brief's run and the build's alike. */
export function filmMaterialVars(ctx: StageContext): Record<string, string> {
  const pitch = pitchFor(ctx);
  const opp = getOpportunity(ctx.db, pitch.opportunityId);
  if (!opp) throw new Error(`${ctx.job.stage} job #${ctx.job.id}: opportunity ${pitch.opportunityId} not found`);
  const landing = landingOf(pitch);
  const means = filmMeans(ctx);
  return {
    today: ctx.today,
    product_name: landing.product_name,
    opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
    product_card: JSON.stringify(productCard(pitch), null, 2),
    digest_json: JSON.stringify(pitch.digest, null, 2),
    notice: CONCEPT_NOTICE,
    min_sec: String(VIDEO_DURATION.min),
    max_sec: String(VIDEO_DURATION.max),
    trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
    means: meansText(ctx, means),
    figures: means.images ? FIGURES_COMMISSION : FIGURES_NO_IMAGES,
    fonts: fontCatalog(),
  };
}

/**
 * Where to find a film: one form dealt from the catalog and two wild cards from outside product films (both seeded by
 * the job, the form never one the recent films used), the recent films to stay away from, and the whole catalog.
 */
export function filmFormsVars(ctx: StageContext, means: ReturnType<typeof filmMeans> = filmMeans(ctx)): { dealt_forms: string; wild_cards: string; recent_films: string; film_forms: string } {
  const recent = recentFilms(ctx);
  const dealt = dealForms(ctx.job.id, recent.slice(0, RECENT_FORMS).map((f) => f.form), 1, { images: means.images, music: means.music });
  return {
    dealt_forms: dealt.map((f) => `**${f.name}** (\`${f.id}\`)`).join(", "),
    wild_cards: dealWildCards(ctx.job.id).map((w) => `*${w}*`).join("; "),
    recent_films: recentFilmsText(recent),
    film_forms: filmFormsText(formsFor({ images: means.images, music: means.music })),
  };
}

/** The page's words as a visitor reads them: from its code checks, or its HTML without the markup for older pitches. */
function pageWords(pitch: ReturnType<typeof pitchFor>): string {
  const shown = String((pitch.checks as { visibleText?: string } | null)?.visibleText ?? "").trim();
  if (shown) return shown.slice(0, 3_000);
  const html = pitch.site?.["index.html"];
  if (!html) return "";
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&rsquo;|&lsquo;/g, "'")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 3_000);
}

/**
 * What a film is about, in words only: the product, its promise, its people and what its page says. Never the page's
 * files, fonts or design notes: real films came out looking like their page (its palette, its type, its layout) even
 * when told the page was not a style guide, so the film's look starts from the product's world instead.
 */
export function productCard(pitch: ReturnType<typeof pitchFor>): Record<string, unknown> {
  const l = landingOf(pitch);
  const words = pageWords(pitch);
  return {
    product_name: l.product_name,
    headline: l.headline,
    promise: l.meta_description,
    who_it_is_for: l.brief.audience,
    planned_price: l.price.label,
    works_with: l.works_with,
    ...(words ? { what_the_page_says: words } : {}),
  };
}

/** Writes the product card into the workdir, read-only: what a film is made from. */
export function placeProductCard(ctx: StageContext, workdir: string): void {
  writeFilesInto(workdir, ".", { [PRODUCT_CARD]: JSON.stringify(productCard(pitchFor(ctx)), null, 2) }, true);
}

/** "Finding the film" when the build session finds it itself (no brief: `settings.videoStudio.brief` off). */
function ownDirection(forms: ReturnType<typeof filmFormsVars>): string {
  return `Before you build, find the film worth building. Who these people are, where they are and what they see and hear
when the problem bites: their world gives you the material (places, objects, textures, light, sounds, a way of
talking). Then find what this film is made of: the one material you will push to its limit, the camera's idea, and the
sound of that material.

Pitch yourself three concepts, one line each (the form, the material, the anchor, the hook, the turn), and keep the one
that only this product could have and that someone who follows the best artists working in code would repost. The
obvious one is usually the template. Put the others in \`brief.rejected\`.

Dealt for this film: ${forms.dealt_forms}, and two wild cards from outside product films: ${forms.wild_cards}. One
concept starts from the dealt form, one from a wild card, and one is a form of your own that is in no catalog. The
catalog below is a library of ideas, not a menu.

The most recent films (don't repeat their form, their look or their anchor):
${forms.recent_films}

All the forms. Each is a starting idea, not a template: bend it to this product.

${forms.film_forms}`;
}

/** The brief's file in the build's workdir (read-only): the same text as in the prompt, to come back to. */
export const BRIEF_FILE = "plan/brief.json";

/** "Finding the film" when a director already found it (the Film brief job): the brief is the build's goal. */
export function briefDirection(brief: FilmBrief): string {
  const form = formOf(brief.form.trim().toLowerCase());
  const formText = form ? `\n\nIts form, from the catalog (bend it to the brief, not the other way round):\n\n${filmFormsText([form])}` : "";
  return `The film has been found: a director pitched three concepts for this product, kept one and wrote the brief below (also
in \`${BRIEF_FILE}\`, read-only). It is your goal. Build that film: its form and its rule, its anchor, its hook,
its turn and its end card. Read it next to the product card until you see the film it describes.

\`\`\`json
${JSON.stringify(brief, null, 2)}
\`\`\`

It is a direction, not a shot list. The exact times, the words on screen, what to commission from the studio and
every detail of the craft are yours, and what you see in your renders should change them. Its \`generic_traps\` are
the films it would be easy to slide into instead: the safe default the director was steering away from. Check your
frames against them, and when a choice is between the brief's specific idea and a familiar look, keep the idea. Its
\`signature\`, when it has one, is the shot the film will be remembered for: spend your craft there first.

If part of it can't work (it needs what the studio can't make, or a beat breaks a rule below), change as little as you
can and keep its idea; say what you changed and why in \`brief.departures\`. In \`brief.concept\` describe the film as
built; in \`brief.rejected\`, the concepts the director rejected and why this one won.${formText}`;
}

export const videoStage: StageModule<VideoOutput> = {
  stage: "video",
  promptName: "video",
  schema: VideoOutputSchema,
  writesPage: true,
  siteDir: VIDEO_DIR,
  validatingNote: "Final check: rendering the film (headless Chromium frames, the soundtrack, ffmpeg) unless the studio's last clean render is this film as it is…",
  policy(outputFile) {
    const base = defaultPolicy("video", outputFile);
    return {
      ...base,
      web: "none",
      network: "none",
      // The shell runs the studio's command and nothing else: the studio does the work outside the agent.
      shell: true,
      allowedCommands: [`./${STUDIO_COMMAND}`],
      writePaths: [...base.writePaths, `${VIDEO_DIR}/**`, `${PLAN_DIR}/**`],
    };
  },

  setupWorkdir(ctx, workdir) {
    placeProductCard(ctx, workdir);
    const brief = briefOf(ctx.job);
    if (brief) writeFilesInto(workdir, ".", { [BRIEF_FILE]: JSON.stringify(brief, null, 2) }, true);
    // The runtime, to read (real runs went looking for it): the renderer adds the real ones as video/oe/*.js.
    writeFilesInto(workdir, RUNTIME_REF_DIR, { "oe-video.js": readVideoStatic(), "oe-fx.js": readFxStatic() }, true);
    writeFilesInto(workdir, ".", { [STUDIO_COMMAND]: readStudioCommand() }, true);
    chmodSync(path.join(workdir, STUDIO_COMMAND), 0o555);
    // A new workdir after a failover: what the studio already made for this film is there again, at no cost.
    const state = currentStudio(ctx.db, ctx.job.id);
    placeStudioFiles(workdir, state);
    if (state.images.length || state.sounds.length || state.music) {
      systemEvent(ctx.db, ctx.job.id, `Studio: ${state.images.length} image(s), ${state.sounds.length} sound(s)${state.music ? " and a music track" : ""} already made for this film are in the new workdir.`);
    }
  },

  serveTools(ctx, run) {
    return serveStudio(ctx, run);
  },

  promptVars(ctx) {
    const material = filmMaterialVars(ctx);
    const means = filmMeans(ctx);
    const brief = briefOf(ctx.job);
    const state = currentStudio(ctx.db, ctx.job.id);
    const made = [
      state.music ? `a ${state.music.durationSec} s music track (cues in ${MUSIC_CUES_FILE})` : "",
      state.images.length ? `images ${state.images.map((i) => `${ASSETS_DIR}/${i.name}.jpg`).join(", ")}` : "",
      state.sounds.length ? `sounds ${state.sounds.map((s) => s.name).join(", ")}` : "",
    ].filter(Boolean);
    return {
      ...material,
      direction: brief ? briefDirection(brief) : ownDirection(filmFormsVars(ctx, means)),
      already_made: made.length ? `An earlier attempt at this film already made ${made.join("; ")}: they are in your working directory and paid for. Use them or not.` : "",
      studio_help: studioHelp({ images: means.images, music: means.music }),
      max_renders: String(ctx.settings.videoStudio.maxRenders),
      image_craft: means.images ? IMAGE_CRAFT : "",
      sound_section: means.music ? MUSIC_SOUND : KIT_SOUND,
      video_contract: videoContract({ music: means.music, media: means.images }),
    };
  },

  async validate(ctx, output, { files, workdir }) {
    if (!files) return { errors: [`${VIDEO_DIR}/ is missing: write the composition into ${VIDEO_DIR}/`], warnings: [] };
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    const landing = landingOf(pitch);
    const trademarks = trademarkTermsFor(ctx.settings, opp);
    const warnings: string[] = [];
    const state = currentStudio(ctx.db, ctx.job.id);
    // New films run 25 s at most; a film on a track made before that limit (an older job's treatment) keeps its length.
    const oldTrack = state.music && state.music.durationSec > VIDEO_DURATION.max && Math.abs(state.music.durationSec - output.duration_sec) <= 0.05;
    const source = ctx.job.stage === "video_edit" ? getVideo(ctx.db, Number(ctx.job.payload?.sourceVideoId)) : undefined;
    const oldFilm = source && source.durationSec > VIDEO_DURATION.max && output.duration_sec <= source.durationSec;
    if (output.duration_sec > VIDEO_DURATION.max && !oldTrack && !oldFilm) return { errors: [`duration_sec: ${output.duration_sec} s is too long: a film runs ${VIDEO_DURATION.min}–${VIDEO_DURATION.max} s (OE.define and output.json)`], warnings: [] };
    if (output.music) warnings.push("music brief in output.json ignored: a track is made with ./film music");
    const noTrack = trackRequired(ctx, state, output.duration_sec);
    if (noTrack) return { errors: [noTrack], warnings };

    let report: VideoReport;
    const key = renderKey(files, output.fonts, output.duration_sec, state);
    const last = state.lastRender;
    if (last && last.key === key && last.report.file && existsSync(path.join(videosDir(), last.report.file))) {
      report = { ...last.report, warnings: [...last.report.warnings] };
      systemEvent(ctx.db, ctx.job.id, "Final check: the studio's last clean render is this film exactly as it is now: reused (no second render).");
    } else {
      report = (await renderFilm(ctx, output, files, { workdir })).report;
    }
    const caption = lintPageText(output.caption, landing, trademarks).errors.filter((e) => e.startsWith("page:")).map((e) => e.replace(/^page:/, "caption:"));
    if (/https?:\/\/|www\./i.test(output.caption)) caption.push("caption: no link (it is added when the page is published)");
    const errors = [...report.errors, ...caption];
    if (!errors.length && !report.file) errors.push("the video was not written (render produced no file)");
    if (errors.length && workdir) errors.push(`${CONTACT_SHEET} in your working directory shows the film as it rendered, one still per second: look at it before you fix anything`);
    warnings.push(...report.warnings);
    const form = output.form.trim().toLowerCase();
    if (!formOf(form) && !form.startsWith("own")) warnings.push(`form "${output.form}" is neither a listed form (${FILM_FORMS.map((f) => f.id).join(", ")}) nor "own: …"`);
    const brief = briefOf(ctx.job);
    if (brief && brief.form.trim().toLowerCase() !== form && !output.brief.departures) {
      warnings.push(`form "${output.form}" isn't the brief's ("${brief.form}") and brief.departures doesn't say why`);
    }
    const repeats = recentFilms(ctx).slice(0, RECENT_FORMS).filter((f) => f.form && f.form.trim().toLowerCase() === form);
    if (repeats.length && ctx.job.stage !== "video_edit") warnings.push(`form "${output.form}" repeats a recent film (${repeats.map((f) => f.product).join(", ")})`);
    if (state.music || state.images.length || state.sounds.length) (report as VideoReport & { media?: unknown }).media = mediaSummary(ctx.job.id, state);
    (report as VideoReport & { studio?: unknown }).studio = { renders: state.renders };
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
