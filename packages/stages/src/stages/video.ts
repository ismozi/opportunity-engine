import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  CONCEPT_NOTICE,
  PageLandingSchema,
  VIDEO_DURATION,
  VideoOutputSchema,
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
  type PageLanding,
  type Pitch,
  type VideoOutput,
} from "@oe/core";
import { fontCatalog } from "../landing/fonts";
import { defaultPolicy } from "../prompt";
import type { StageContext, StageModule } from "../types";
import { FILM_FORMS, dealForms, filmFormsText, formOf } from "../video/forms";
import { MusicServiceError, ensureMusic, musicBriefErrors, musicProviderFor, trackPcm } from "../video/music";
import { readVideoStatic, renderVideo, videoContract, type RenderVideoInput, type VideoReport } from "../video/render";
import { opportunityBrief } from "./concept";
import { writeFilesInto } from "./page-common";

/**
 * Video: a short vertical motion film for a pitch, to stop someone scrolling and send them to the page's waitlist.
 * The agent writes a composition in `video/` (HTML, CSS, JS on the oe/video.js runtime, with a Web Audio score) from
 * the idea and its pitch page (copied read-only into `page/`); validation renders it to an MP4 with no tokens
 * (headless Chromium, ffmpeg) and checks it: render errors, the honesty lint on every text it shows, the concept
 * notice on the last frame, a real soundtrack. Errors go to the repair run. No web access.
 *
 * Music: when a music model is available (settings.videoMusic, a key in .env, under the daily cap) the agent writes a
 * music brief instead of a synth score; validation generates the track (cached by its request), analyses it and the
 * composition syncs its picture to the cues (OE.music), with the kit for sound effects on top. Decided once per job.
 */

export const VIDEO_DIR = "video";
export const PAGE_REF_DIR = "page";
export const RUNTIME_REF_DIR = "reference";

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

/** Whether this job's film gets a generated music track: decided on its first run and kept in its payload. */
export function musicPlan(ctx: StageContext): { on: boolean; why: string } {
  const stored = ctx.job.payload?.music as { on?: unknown; why?: unknown } | undefined;
  if (stored && typeof stored.on === "boolean") return { on: stored.on, why: String(stored.why ?? "") };
  const { provider, why } = musicProviderFor(ctx.settings);
  const plan = { on: !!provider, why };
  const payload = { ...(ctx.job.payload ?? {}), music: plan };
  ctx.db.update(schema.jobs).set({ payload }).where(eq(schema.jobs.id, ctx.job.id)).run();
  ctx.job = { ...ctx.job, payload };
  systemEvent(ctx.db, ctx.job.id, plan.on ? `Music: a ${ctx.settings.videoMusic.provider} track will be generated from the agent's brief.` : `Music: scored with the synth kit (${why}).`);
  return plan;
}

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

const MUSIC_SOUND = `## Sound

This film gets a real music track. A music model composes it from your brief (\`music\` in output.json), the
pipeline analyses what it made, and your picture syncs to that through \`OE.music\`.

- **Write the brief like a music supervisor.** \`styles\` for the whole track: the genre, the instruments that belong
  to this world, the mood and the production, specific ("felt piano, close-miked", "brushed snare", "tape hiss", "a
  wordless choir") rather than "nice music". Not the same felt piano every time. \`avoid\`: what would cheapen it.
  Then \`sections\` in order, each 3 s or more, their lengths adding up exactly to \`duration_sec\`. Name them for
  what they do in the film ("hook", "chore", "silence", "drop", "end") and say in their \`styles\` what happens:
  "muffled, as if heard through a wall", "near silence, one held note", "the full band enters on the first beat,
  euphoric", "a big sustained final chord, no fade-out". \`tempo_bpm\` is the track's tempo. No sung lyrics.
- **Shape**: a hook in the first bar, room before the turn, a drop or a key change where the product appears, a build
  into the end card and a resolution on it (ask for "no fade-out" when the end card needs the last chord).
- **Sync the picture to the music it gets, not to your plan.** The model holds each section to its length, but the
  beats fall where they fall. Read the cues from \`OE.music\` when your script loads:
  - \`OE.music.section("drop")\` → \`{ name, start, end }\`: where each of your sections landed (snapped to a beat);
  - \`OE.music.beats\`, \`OE.music.downbeats\` (the first beat of each bar), \`OE.music.beat(i)\`, \`OE.music.bar(i)\`
    (a negative i counts from the end), \`OE.music.nearestBeat(t)\`, \`OE.music.nextBeat(t)\`, \`OE.music.bpm\`;
  - \`OE.music.hits\` (\`{ t, strength }\`, the strongest accents: an entry, a drop), \`OE.music.quiet\` (\`{ start, end }\`
    spans of near silence), \`OE.music.level(t)\` (loudness 0..1), \`OE.music.pulse(t, decay)\` (1 on each beat, then
    falling: a throb).
  Build the cut list from them (\`const drop = OE.music.section("drop").start\`, the bars inside a section…): cuts on
  bar lines, big moves on downbeats, the product's reveal on its section, the end card on the last one. Never
  hard-code a time the music decides; the storyboard's times are your plan.
- **Sound design on top, with the kit**: \`OE.score(async (ctx, S) => { … })\` at the times your picture uses (read
  from \`OE.music\` too): a whoosh on a push, a pop when something appears, a scribble under a drawn line, ticks under
  typing, an impact on a hard cut, a chime on the logo. The track plays on the kit's music bus, so \`S.duck(t)\` under
  a hit, \`S.pump\`, \`S.muffle\` / \`S.unmuffle\` and \`S.fadeOut\` move it, and \`S.track.gain\` is its level. No
  kit instruments over the track unless the picture shows one (a music box on screen).
- You can't hear the track: never rely on an instrument, a mood or a moment you didn't ask for in the brief. If the
  film comes back to you for a fix, \`${MUSIC_CUES_FILE}\` in your working directory has the cues as analysed.`;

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

export const videoStage: StageModule<VideoOutput> = {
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

  setupWorkdir(ctx, workdir) {
    const pitch = pitchFor(ctx);
    if (pitch.site) writeFilesInto(workdir, PAGE_REF_DIR, pitch.site, true);
    writeFilesInto(workdir, PAGE_REF_DIR, { "landing.json": JSON.stringify(pitch.landing, null, 2) }, true);
    // The runtime, to read (real runs went looking for it): the renderer adds the real one as video/oe/video.js.
    writeFilesInto(workdir, RUNTIME_REF_DIR, { "oe-video.js": readVideoStatic() }, true);
  },

  promptVars(ctx) {
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    if (!opp) throw new Error(`video job #${ctx.job.id}: opportunity ${pitch.opportunityId} not found`);
    const landing = landingOf(pitch);
    const recent = recentFilms(ctx);
    const dealt = dealForms(ctx.job.id, recent.slice(0, RECENT_FORMS).map((f) => f.form));
    return {
      today: ctx.today,
      product_name: landing.product_name,
      opportunity_json: JSON.stringify(opportunityBrief(opp), null, 2),
      landing_json: JSON.stringify(pitch.landing, null, 2),
      digest_json: JSON.stringify(pitch.digest, null, 2),
      page_dir: pitch.site ? `${PAGE_REF_DIR}/ (index.html and its files, plus landing.json)` : `${PAGE_REF_DIR}/landing.json (this pitch has no page files)`,
      video_contract: videoContract({ music: musicPlan(ctx).on }),
      sound_section: musicPlan(ctx).on ? MUSIC_SOUND : KIT_SOUND,
      fonts: fontCatalog(),
      notice: CONCEPT_NOTICE,
      min_sec: String(VIDEO_DURATION.min),
      max_sec: String(VIDEO_DURATION.max),
      trademarks: trademarkTermsFor(ctx.settings, opp).join(", "),
      film_forms: filmFormsText(),
      dealt_forms: dealt.map((f) => `**${f.name}** (\`${f.id}\`)`).join(", "),
      recent_films: recentFilmsText(recent),
    };
  },

  async validate(ctx, output, { files, workdir }) {
    if (!files) return { errors: [`${VIDEO_DIR}/ is missing: write the composition into ${VIDEO_DIR}/`], warnings: [] };
    const pitch = pitchFor(ctx);
    const opp = getOpportunity(ctx.db, pitch.opportunityId);
    const landing = landingOf(pitch);
    const trademarks = trademarkTermsFor(ctx.settings, opp);
    const plan = musicPlan(ctx);
    const warnings: string[] = [];
    let music: RenderVideoInput["music"];
    if (plan.on && output.music) {
      const briefErrors = musicBriefErrors(output.music, output.duration_sec);
      if (briefErrors.length) return { errors: briefErrors, warnings: [] };
      // The job was planned with music: the daily cap counted it then, so it isn't checked again here.
      const { provider, why } = musicProviderFor({ ...ctx.settings, videoMusic: { ...ctx.settings.videoMusic, maxPerDay: Number.MAX_SAFE_INTEGER } });
      if (!provider) throw new MusicServiceError(`Music was planned for this film but is not available now: ${why}`);
      const track = await ensureMusic(provider, { brief: output.music, bpm: output.tempo_bpm, durationSec: output.duration_sec }, { jobId: ctx.job.id });
      systemEvent(ctx.db, ctx.job.id, `Music: ${track.generated ? "generated" : "reused"} ${track.provider} track ${track.hash} (${track.cues.bpm} BPM; ${track.cues.sections.map((x) => `${x.name} ${x.start}s`).join(", ")}).`);
      if (workdir) {
        mkdirSync(path.join(workdir, path.dirname(MUSIC_CUES_FILE)), { recursive: true });
        writeFileSync(path.join(workdir, MUSIC_CUES_FILE), JSON.stringify(track.cues, null, 2));
      }
      music = { cues: track.cues, track: trackPcm(track.file, output.duration_sec), provider: track.provider, hash: track.hash, generated: track.generated };
    } else if (plan.on) warnings.push("no music brief: the film is scored with the kit only");
    else if (output.music) warnings.push(`music brief ignored (${plan.why}): the film is scored with the kit`);
    const report = await (ctx.renderVideo ?? renderVideo)({
      files,
      music,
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
    if (errors.length && workdir) errors.push(`${CONTACT_SHEET} in your working directory shows the film as it rendered, one still per second: look at it before you fix anything`);
    warnings.push(...report.warnings);
    const form = output.form.trim().toLowerCase();
    if (!formOf(form) && !form.startsWith("own")) warnings.push(`form "${output.form}" is neither a listed form (${FILM_FORMS.map((f) => f.id).join(", ")}) nor "own: …"`);
    const repeats = recentFilms(ctx).slice(0, RECENT_FORMS).filter((f) => f.form && f.form.trim().toLowerCase() === form);
    if (repeats.length) warnings.push(`form "${output.form}" repeats a recent film (${repeats.map((f) => f.product).join(", ")})`);
    return { errors, warnings, extra: { video: report } };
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
    return { videoId: video.id, pitchId: pitch.id, file: report.file, seconds: report.durationSec, renderMs: report.renderMs };
  },
};
