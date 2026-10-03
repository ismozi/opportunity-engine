import { z } from "zod";
import { LandingCopySchema } from "./concept-assets";

const HttpUrl = z.url({ protocol: /^https?$/ });
const text = (max: number, description: string) => z.string().trim().min(1).max(max).meta({ description });

/**
 * The research behind an idea, compressed for a first look. Shown to you next to the pitch page, never on it.
 * Each signal cites one of the opportunity's sources; one that cites anything else is dropped (with a warning).
 */
export const PitchDigestSchema = z.object({
  tldr: text(220, "One sentence a busy reader gets in five seconds: what it would be, for whom, and why now."),
  signals: z
    .array(
      z.object({
        text: text(170, "One concrete sign that people need this, in plain words (who, what they said or did, when)."),
        source_url: HttpUrl.meta({ description: "The URL of the source this comes from, copied exactly from the source list." }),
      }),
    )
    .min(1)
    .max(4)
    .meta({ description: "The strongest signs that people need this, strongest first, each from a listed source." }),
  why_now: text(220, "What changed recently that opens this up, in one sentence."),
  catch: text(220, "The biggest reason it might not work, said plainly, in one sentence."),
});
export type PitchDigest = z.infer<typeof PitchDigestSchema>;

/** Pitch stage output: the landing page this idea would have, and the digest. */
export const PitchOutputSchema = z.object({ landing: LandingCopySchema, digest: PitchDigestSchema });
export type PitchOutput = z.infer<typeof PitchOutputSchema>;
