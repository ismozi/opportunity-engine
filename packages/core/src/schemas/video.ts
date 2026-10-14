import { z } from "zod";

const text = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

/** A new film's length in seconds (the prompts and the stage hold new films to it; 25 s max since 2026-10-09). */
export const VIDEO_DURATION = { min: 12, max: 25 } as const;
/** What a stored film, a treatment already made or a sample film may be: films made before the 25 s limit ran to 45 s. */
export const VIDEO_DURATION_ACCEPTED = { min: 12, max: 45 } as const;

/** Feedback coordinates are fractions of the video frame, independent of the player's size. */
export const VideoCircleSchema = z.object({
  x: z.number().min(0).max(1),
  y: z.number().min(0).max(1),
  width: z.number().positive().max(1),
  height: z.number().positive().max(1),
}).strict().refine((c) => c.x + c.width <= 1.000001 && c.y + c.height <= 1.000001, "Circle must fit inside the video frame");
export const VideoFeedbackSchema = z.object({
  at_sec: z.number().min(0).max(VIDEO_DURATION_ACCEPTED.max),
  comment: text(2000, "The requested change at this time in the source video."),
  circle: VideoCircleSchema.optional(),
}).strict();
export const VideoEditRequestSchema = z.object({
  videoId: z.number().int().positive(),
  notes: z.array(VideoFeedbackSchema).min(1).max(30),
}).strict();
export type VideoCircle = z.infer<typeof VideoCircleSchema>;
export type VideoFeedback = z.infer<typeof VideoFeedbackSchema>;

/** A section of a music brief: the music model holds each to its length (milliseconds, 3–120 s). */
export const MUSIC_SECTION_SEC = { min: 3, max: 120 } as const;

const style = z.string().trim().min(1).max(80);

/**
 * The soundtrack as a brief for a music model (packages/stages/src/video/music.ts): the agent describes the track
 * section by section, with lengths that add up to the film's; the pipeline generates it, analyses it (beats, bars,
 * hits, quiet) and the composition syncs its picture to the result through `OE.music`.
 */
export const MusicBriefSchema = z.object({
  styles: z
    .array(style)
    .min(3)
    .max(12)
    .meta({ description: "Styles for the whole track, in English: genre, instruments, mood, production (e.g. \"felt piano\", \"warm tape saturation\"). The tempo comes from tempo_bpm." }),
  avoid: z.array(style).max(8).default([]).meta({ description: "Styles the track must not have (e.g. \"lyrics\", \"EDM drop\")." }),
  sections: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(40).meta({ description: 'A short unique name the composition looks up with OE.music.section(name) (e.g. "intro", "drop", "end").' }),
        duration_sec: z.number().min(MUSIC_SECTION_SEC.min).max(MUSIC_SECTION_SEC.max).meta({ description: `Its length in seconds (${MUSIC_SECTION_SEC.min}–${MUSIC_SECTION_SEC.max}); all sections add up to duration_sec.` }),
        styles: z.array(style).min(1).max(10).meta({ description: "What this section sounds like and does (e.g. \"muffled, as if through a wall\", \"full band enters on the first beat\", \"near silence\")." }),
        avoid: z.array(style).max(6).default([]),
      }),
    )
    .min(1)
    .max(12)
    .meta({ description: "The track in order, section by section." }),
});
export type MusicBrief = z.infer<typeof MusicBriefSchema>;

// Seen in a real run: the start time written as "time" / "start" instead of "at_sec". Accepted, not repaired.
const StoryboardItemSchema = z.preprocess((v) => {
  if (!v || typeof v !== "object" || "at_sec" in v) return v;
  const o = v as Record<string, unknown>;
  const at = o.time ?? o.start ?? o.start_sec ?? o.at ?? o.t;
  return at === undefined ? v : { ...o, at_sec: typeof at === "string" ? Number.parseFloat(at) : at };
}, z.object({ at_sec: z.number().min(0), scene: text(220, "What happens on screen and how it moves."), sound: text(160, "What the viewer hears at that moment.") }));

/** Generated media for a film: the image models (packages/stages/src/video/media.ts has their endpoints and prices). */
export const FILM_IMAGE_MODELS = ["krea-2", "krea-2-large", "krea-2-turbo", "flux-3-edit"] as const;
/** The image models that make a new image from earlier ones (`edit_of`); the first is the default for an edit. */
export const FILM_EDIT_MODELS = ["flux-3-edit"] as const;
export const MAX_EDIT_REFS = 4;
export const FILM_ASPECTS = ["9:16", "2:3", "4:5", "1:1", "3:2", "16:9", "2.35:1"] as const;
/** A generated file's name: the composition loads it as `assets/<name>.png` (and `<name>.cutout.png`, `<name>.depth.png`). */
export const ASSET_NAME = /^[a-z][a-z0-9-]{0,31}$/;
const assetName = (description: string) => z.string().trim().regex(ASSET_NAME, "lowercase letters, digits and dashes, starting with a letter (at most 32)").meta({ description });

export const FilmImageSchema = z.object({
  name: assetName("Its file name without extension (e.g. \"hero\", \"night-street\"): the composition loads assets/<name>.png."),
  role: text(200, "What it is in the film: where it appears and what the code does with it (e.g. \"the opening world, a depth plane the camera pushes into\")."),
  model: z.enum(FILM_IMAGE_MODELS).default("krea-2").meta({ description: "krea-2 (the default: illustration, painting, anime, graphic and artistic looks), krea-2-large (photographic, editorial, raw textured looks), krea-2-turbo (cheap: textures, backgrounds, frames of a sequence), flux-3-edit (an image made from earlier ones, with edit_of; the default when edit_of is given)." }),
  prompt: z.string().trim().min(20).max(1500).meta({ description: "The image, specific: subject, composition and framing, camera and lens, light, palette, material and texture, medium or style. In English. Never words, letters or logos in the image." }),
  aspect: z.enum(FILM_ASPECTS).default("9:16"),
  creativity: z.enum(["raw", "low", "medium", "high"]).default("medium").meta({ description: "How freely the model interprets the prompt (krea-2 and krea-2-large; high drifts furthest)." }),
  style_of: assetName("The name of an image listed before this one whose style this one follows (a style reference: one world across shots).").optional(),
  edit_of: z
    .array(assetName("An earlier image."))
    .min(1)
    .max(MAX_EDIT_REFS)
    .optional()
    .meta({ description: `Earlier images (1–${MAX_EDIT_REFS}, by name) this one is made from, with an edit model: the prompt says what to change or how to combine them ("put the dog from image 2 on the rug in image 1, lit by its lamp"). Image 1 is the first name.` }),
  cutout: z.boolean().default(false).meta({ description: "Also make assets/<name>.cutout.png: the subject with a transparent background (layers, collage, particles from the subject only)." }),
  depth: z.boolean().default(false).meta({ description: "Also make assets/<name>.depth.png: a depth map (white = near), for parallax, displacement and 3D." }),
});
export type FilmImage = z.infer<typeof FilmImageSchema>;
export const isEditModel = (model: FilmImage["model"]) => (FILM_EDIT_MODELS as readonly string[]).includes(model);
/** What an image's fields can't be together, as a message (null when they fit): an edit needs `edit_of` and no style reference. */
export function filmImageProblem(img: FilmImage): string | null {
  if (isEditModel(img.model) && !img.edit_of?.length) return `${img.model} makes an image from earlier ones: give edit_of (--edit <image>[,<image>…])`;
  if (!isEditModel(img.model) && img.edit_of?.length) return `edit_of needs an edit model (${FILM_EDIT_MODELS.join(", ")}), not ${img.model}`;
  if (img.edit_of?.length && img.style_of) return "an edit takes no style_of: list the style image in edit_of and say in the prompt what to take from it";
  if (img.edit_of?.includes(img.name)) return `${img.name} can't be made from itself: give the new image its own name`;
  return null;
}

export const FilmSoundSchema = z.object({
  name: assetName("Its name in the score: S.sample(\"<name>\", t)."),
  prompt: z.string().trim().min(3).max(300).meta({ description: "The sound, concrete and physical (e.g. \"a heavy steel door slams in a concrete stairwell, short reverb tail\"). No music, no speech." }),
  duration_sec: z.number().min(0.5).max(10).meta({ description: "Its length in seconds (0.5–10)." }),
  loop: z.boolean().default(false).meta({ description: "A seamless loop (ambience, a hum), played for as long as the score asks." }),
});
export type FilmSound = z.infer<typeof FilmSoundSchema>;

/**
 * A film's plan with what to generate for it: the music brief, the images and the sound effects. Films were once made
 * from it in two runs (a treatment, then production; until 2026-10-10, older jobs' payloads still hold one); now the
 * agent orders the same items from the film studio one by one. Sample films on generated media keep their list in a
 * `treatment.json` in this shape (`pnpm video:render`, the demo recording).
 */
export const FilmPlanSchema = z.object({
  title: text(80, "A working title for the film (for you, not shown in it)."),
  duration_sec: z.number().min(VIDEO_DURATION_ACCEPTED.min).max(VIDEO_DURATION_ACCEPTED.max).meta({ description: `Length in seconds (${VIDEO_DURATION.min}–${VIDEO_DURATION.max}).` }),
  concepts: z
    .array(z.object({ form: text(80, "Its form (an id from the forms list, or \"own: <name>\")."), line: text(300, "The concept in one line: the anchor, the hook, the turn.") }))
    .min(3)
    .max(3)
    .meta({ description: "The three concepts you pitched yourself, in three different forms." }),
  chosen: z.number().int().min(0).max(2).meta({ description: "The index (0–2) of the concept you keep." }),
  why: text(400, "Why this one: what only this product could have, and what would surprise someone who has seen a hundred product films."),
  form: text(80, 'The kept film\'s form: an id from the forms list, or "own: <a short name>".'),
  visual_anchor: text(200, "The one object or gesture from these people's world that carries the film from the first frame to the end card."),
  look: text(240, "The look in one line: palette, material, texture, type."),
  tempo_bpm: z.number().min(40).max(200).meta({ description: "The tempo of the grid the cuts and the music share." }),
  hook: text(140, "What the first second shows, the reason someone stops scrolling."),
  storyboard: z.array(StoryboardItemSchema).min(3).max(14).meta({ description: "The scenes in order, with their planned start times." }),
  music: MusicBriefSchema.optional().meta({ description: "The soundtrack brief for the music model (older films; a track is now composed with ./film music)." }),
  images: z.array(FilmImageSchema).max(8).default([]).meta({ description: "The images to generate, in order (a style_of reference must come earlier). Each costs money: only what the film needs." }),
  sounds: z.array(FilmSoundSchema).max(16).default([]).meta({ description: "The sound effects to generate (foley and design, not music)." }),
});
export type FilmPlan = z.infer<typeof FilmPlanSchema>;

/**
 * The film brief (stage `film_brief`, prompts/film-brief.md): a director finds the film before anyone builds it. It
 * runs before the Video job, so the creative call can be made by a stronger model than the one that builds the film
 * (each stage has its own model on the Harnesses page). The Video job gets it as its goal: the concept, the form and
 * its rule, the anchor, the hook, the turn, the end card and the traps to stay out of. It is a direction, not a shot
 * list: what to commission, the exact timings and the craft stay with the builder, who reports any departure.
 */
export const FilmBriefSchema = z.object({
  product_name: text(40, "A short working product name for the film's ending, based on the product card. Never a third-party name. Keep an established name when the card supplies one.").optional(),
  concepts: z
    .array(
      z.object({
        form: text(80, 'Its form: an id from the forms list, or "own: <a short name>".'),
        anchor: text(200, "Its visual anchor: an object or gesture from these people's world."),
        hook: text(200, "What its first second shows."),
        turn: text(240, "How the product arrives."),
      }),
    )
    .min(3)
    .max(3)
    .meta({ description: "The three concepts you pitched yourself, in three different forms." }),
  chosen: z.number().int().min(0).max(2).meta({ description: "The index (0–2) of the concept you keep." }),
  why: text(600, "Why this one: what only this product could have, and what would surprise someone who has seen a hundred product films."),
  form: text(80, 'The kept film\'s form: an id from the forms list, or "own: <a short name>".'),
  formal_rule: text(200, "The one rule the whole film obeys (e.g. \"the camera never cuts\", \"everything is torn paper\")."),
  visual_anchor: text(200, "The one object or gesture from these people's world that appears early and returns, changed, at the end."),
  hook: text(240, "The first second: what the viewer sees (and reads, if anything) that stops the scroll."),
  turn: text(300, "The turn: the moment the product arrives, what it looks like on screen and why it is the biggest moment."),
  signature: text(300, "The signature shot: the one moment people will screenshot or rewind for, and the technique that makes it (the shader, the camera move, the transformation).")
    .optional(),
  end_card: text(300, "The ending, inside the film's world: how it ends (a punchline, a loop, a cut to black…) and how the name and the notice appear. No app-ad end card; the caption carries the waitlist."),
  look: text(400, "The look: what the film is made of and how far it is pushed, the palette (two to four colours and the accent), texture, type, and how the camera sees it."),
  sound: text(400, "The sound: the music's world and shape (or the kit's instruments), and what each kind of event on screen sounds like, heard as the same idea as the picture."),
  duration_sec: z.number().min(VIDEO_DURATION.min).max(VIDEO_DURATION.max).meta({ description: `The planned length in seconds (${VIDEO_DURATION.min}–${VIDEO_DURATION.max}).` }),
  beats: z.array(StoryboardItemSchema).min(3).max(12).meta({ description: "The film beat by beat, with planned start times (the builder sets the exact ones)." }),
  material: z
    .array(text(300, "One piece of material and what it is for."))
    .max(12)
    .default([])
    .meta({ description: "What the film is made of that the builder will need to commission or make (an image, a cutout, a sound), each with its use. Leave out what code draws." }),
  generic_traps: z
    .array(text(240, "One trap, specific to this product."))
    .min(2)
    .max(8)
    .meta({ description: "The obvious, template versions of this film for this product, that a builder could slide into: name each concretely so it can be checked against the frames." }),
});
export type FilmBrief = z.infer<typeof FilmBriefSchema>;

export const ReelDecisionSchema = z.object({ videoId: z.number().int().positive(), reason: z.string().trim().max(2000) });
export const FilmRerunSchema = z.object({ videoId: z.number().int().positive(), mode: z.enum(["build", "film"]) });

/**
 * Video stage output (with the composition in video/): a short vertical motion film that sells the idea's page and
 * sends people to its waitlist. The renderer (packages/stages/src/video) turns the composition into an MP4.
 */
export const VideoOutputSchema = z.object({
  title: text(80, "A working title for the film (for you, not shown in it)."),
  duration_sec: z.number().min(VIDEO_DURATION_ACCEPTED.min).max(VIDEO_DURATION_ACCEPTED.max).meta({ description: `Length in seconds (${VIDEO_DURATION.min}–${VIDEO_DURATION.max}); the same number your script passes to OE.define.` }),
  fonts: z.array(z.string().trim().min(1)).max(3).meta({ description: "Font families from the font list the film uses (at most 3)." }),
  form: text(80, 'The film\'s form: an id from the forms list (e.g. "continuous-zoom"), or "own: <a short name>" for a form of your own.'),
  visual_anchor: text(200, "The one object or gesture from these people's world that carries the film from the first frame to the end card."),
  look: text(240, "The look in one line: palette, material, texture, type."),
  tempo_bpm: z.number().min(40).max(200).meta({ description: "The tempo of the grid the cuts and the score share, in beats per minute." }),
  hook: text(140, "What the first second shows, the reason someone stops scrolling."),
  storyboard: z.array(StoryboardItemSchema).min(3).max(14).meta({ description: "The scenes in order, with their start times." }),
  music: MusicBriefSchema.optional().meta({ description: "Leave it out: a track is composed with ./film music in the studio (kept so older outputs still read)." }),
  caption: text(300, "The post text to publish with the film: plain, honest, no hashtag lists, no link (it is added when the page is published). It carries the invitation to join the waitlist."),
  brief: z.object({
    concept: text(600, "The visual and sound idea and where it comes from (the product, its people, the page)."),
    rejected: text(400, "The other concepts you pitched yourself (their forms) and why this one won."),
    departures: text(600, "With a director's brief only: where the film departs from it and why (leave it out when it doesn't).").optional(),
  }),
});
export type VideoOutput = z.infer<typeof VideoOutputSchema>;

/** The first stored films predate form/anchor/look/tempo metadata. Edits still write the full current contract. */
export const VideoSourceOutputSchema = VideoOutputSchema.partial({ form: true, visual_anchor: true, look: true, tempo_bpm: true });

/** A review round's verdict on the film it just looked at (the round's output.json carries it next to the film's). */
export const FilmReviewSchema = z.object({
  seen: text(1500, "What you saw in the frames, honestly: what works, and what a demanding viewer would notice first."),
  changes: z.array(text(300, "One change, in a sentence.")).max(20).meta({ description: "What you changed in the film this round (empty if nothing)." }),
  satisfied: z.boolean().meta({ description: "true when the film is as good as you can make it and you would put it at the front of your showreel: no more rounds. false when you made changes you need to see rendered." }),
  look_closer: z.array(z.number().min(0).max(VIDEO_DURATION_ACCEPTED.max)).max(12).default([]).meta({ description: "Times in seconds you want full-size frames of next round (besides the usual ones)." }),
});
export type FilmReview = z.infer<typeof FilmReviewSchema>;

/** A review round's output: the film's output.json, kept in step with the film, plus the round's verdict. */
export const VideoReviewOutputSchema = VideoOutputSchema.extend({ review: FilmReviewSchema });
export type VideoReviewOutput = z.infer<typeof VideoReviewOutputSchema>;
