import { z } from "zod";

const text = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

/** A video's length in seconds (the renderer holds the composition to it). */
export const VIDEO_DURATION = { min: 12, max: 45 } as const;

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

/**
 * Video stage output (with the composition in video/): a short vertical motion film that sells the idea's page and
 * sends people to its waitlist. The renderer (packages/stages/src/video) turns the composition into an MP4.
 */
export const VideoOutputSchema = z.object({
  title: text(80, "A working title for the film (for you, not shown in it)."),
  duration_sec: z.number().min(VIDEO_DURATION.min).max(VIDEO_DURATION.max).meta({ description: `Length in seconds (${VIDEO_DURATION.min}–${VIDEO_DURATION.max}); the same number your script passes to OE.define.` }),
  fonts: z.array(z.string().trim().min(1)).max(3).meta({ description: "Font families from the font list the film uses (at most 3)." }),
  form: text(80, 'The film\'s form: an id from the forms list (e.g. "continuous-zoom"), or "own: <a short name>" for a form of your own.'),
  visual_anchor: text(200, "The one object or gesture from these people's world that carries the film from the first frame to the end card."),
  look: text(240, "The look in one line: palette, material, texture, type."),
  tempo_bpm: z.number().min(40).max(200).meta({ description: "The tempo of the grid the cuts and the score share, in beats per minute." }),
  hook: text(140, "What the first second shows, the reason someone stops scrolling."),
  storyboard: z
    .array(
      // Seen in a real run: the start time written as "time" / "start" instead of "at_sec". Accepted, not repaired.
      z.preprocess((v) => {
        if (!v || typeof v !== "object" || "at_sec" in v) return v;
        const o = v as Record<string, unknown>;
        const at = o.time ?? o.start ?? o.start_sec ?? o.at ?? o.t;
        return at === undefined ? v : { ...o, at_sec: typeof at === "string" ? Number.parseFloat(at) : at };
      }, z.object({ at_sec: z.number().min(0), scene: text(220, "What happens on screen and how it moves."), sound: text(160, "What the viewer hears at that moment.") })),
    )
    .min(3)
    .max(12)
    .meta({ description: "The scenes in order, with their start times." }),
  music: MusicBriefSchema.optional().meta({ description: "The soundtrack brief for the music model, when the Sound section asks for one; leave it out otherwise." }),
  caption: text(300, "The post text to publish with the film: plain, honest, no hashtag lists, no link (it is added when the page is published)."),
  brief: z.object({
    concept: text(600, "The visual and sound idea and where it comes from (the product, its people, the page)."),
    rejected: text(400, "The other concepts you pitched yourself (their forms) and why this one won."),
  }),
});
export type VideoOutput = z.infer<typeof VideoOutputSchema>;
