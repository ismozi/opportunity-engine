import { z } from "zod";

const text = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

/** A video's length in seconds (the renderer holds the composition to it). */
export const VIDEO_DURATION = { min: 12, max: 45 } as const;

/**
 * Video stage output (with the composition in video/): a short vertical motion film that sells the idea's page and
 * sends people to its waitlist. The renderer (packages/stages/src/video) turns the composition into an MP4.
 */
export const VideoOutputSchema = z.object({
  title: text(80, "A working title for the film (for you, not shown in it)."),
  duration_sec: z.number().min(VIDEO_DURATION.min).max(VIDEO_DURATION.max).meta({ description: `Length in seconds (${VIDEO_DURATION.min}–${VIDEO_DURATION.max}); the same number your script passes to OE.define.` }),
  fonts: z.array(z.string().trim().min(1)).max(3).meta({ description: "Font families from the font list the film uses (at most 3)." }),
  hook: text(140, "What the first two seconds show, the reason someone stops scrolling."),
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
  caption: text(300, "The post text to publish with the film: plain, honest, no hashtag lists, no link (it is added when the page is published)."),
  brief: z.object({
    concept: text(600, "The visual and sound idea and where it comes from (the product, its people, the page)."),
    rejected: text(300, "The other directions you considered and why you left them."),
  }),
});
export type VideoOutput = z.infer<typeof VideoOutputSchema>;
