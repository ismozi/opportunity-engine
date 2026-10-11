import { FilmBriefSchema, lintPageText, trademarkTermsFor, type FilmBrief } from "@oe/core";
import { filmLanding, filmOpportunity } from "../video/product-card";
import { defaultPolicy } from "../prompt";
import type { StageModule } from "../types";
import { FILM_FORMS, formOf } from "../video/forms";
import { requestFilmBuild, filmJobObsolete } from "../videos";
import { filmFormsVars, filmMaterialVars, placeProductCard } from "./video";

/**
 * Film brief: the creative call on a pitch film, made before anyone builds it (`settings.videoStudio.brief`).
 *
 * One run reads the product card (the product in words, never the page's design), pitches itself three concepts (one
 * from a form dealt from the catalog, one from a wild card, one of its own, away from the recent films) and writes the
 * brief of the one it keeps: the form and its rule, the anchor, the hook, the turn, the end card, the look, the sound, rough beats, the material to commission and the generic films to stay out of. Its
 * `apply` queues the Video job that builds it in the film studio with the brief as its goal. Being its own stage, it
 * has its own harness and model on the Harnesses page (a strong model to find the film, a cheaper one to build it).
 *
 * No studio, no render, no paid call, no web access: it only reads the product card and writes output.json.
 */
export const filmBriefStage: StageModule<FilmBrief> = {
  stage: "film_brief",
  promptName: "film-brief",
  schema: FilmBriefSchema,
  policy(outputFile) {
    return defaultPolicy("film_brief", outputFile);
  },

  setupWorkdir(ctx, workdir) {
    placeProductCard(ctx, workdir);
  },

  promptVars(ctx) {
    return { ...filmMaterialVars(ctx), ...filmFormsVars(ctx) };
  },

  validate(ctx, output) {
    const warnings: string[] = [];
    const errors = output.product_name ? lintPageText("", { ...filmLanding(ctx), product_name: output.product_name }, trademarkTermsFor(ctx.settings, filmOpportunity(ctx))).errors : [];
    const form = output.form.trim().toLowerCase();
    if (!formOf(form) && !form.startsWith("own")) warnings.push(`form "${output.form}" is neither a listed form (${FILM_FORMS.map((f) => f.id).join(", ")}) nor "own: …"`);
    const kept = output.concepts[output.chosen];
    if (kept && kept.form.trim().toLowerCase() !== form) warnings.push(`form "${output.form}" isn't the chosen concept's ("${kept.form}")`);
    const last = output.beats.at(-1);
    if (last && last.at_sec >= output.duration_sec) return { errors: [`beats: the last beat starts at ${last.at_sec} s, at or after the film's end (${output.duration_sec} s)`], warnings };
    return { errors, warnings };
  },

  apply(tx, ctx, output) {
    if (filmJobObsolete(tx, ctx.job)) return { skipped: "the idea or film changed while its brief was written" };
    const { job, created } = requestFilmBuild(tx, ctx.job, output);
    return { videoJobId: job.id, ...(created ? {} : { skipped: "already applied" }), form: output.form };
  },
};
