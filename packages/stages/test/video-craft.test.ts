import { describe, expect, it } from "vitest";
import { FILM_FORMS, WILD_CARDS, craftErrors, dealForms, dealWildCards, filmFormsText, formOf, formsFor, type Sample, type TextBox } from "../src";

/**
 * The craft checks on sampled frames (pure: the renderer feeds them samples from the browser) and the film forms a
 * Video run is dealt.
 */

const FRAME = { width: 1080, height: 1920 };
let nextId = 1;
const box = (text: string, over: Partial<TextBox> = {}): TextBox => ({ id: nextId++, text, x: 100, y: 400, w: 600, h: 120, opacity: 1, px: 96, anc: [], ...over });

/** A film of `seconds` sampled every 0.25 s; each frame's hash changes unless `still` covers it. */
function film(seconds: number, texts: (t: number) => TextBox[], still: (t: number) => boolean = () => false): Sample[] {
  const out: Sample[] = [];
  for (let k = 0; k * 0.25 <= seconds; k++) {
    const t = k * 0.25;
    out.push({ t, texts: texts(t), hash: still(t) ? "same" : `h${k}` });
  }
  return out;
}

describe("craft checks", () => {
  it("pass a film whose text fits, takes turns and keeps moving", () => {
    const a = box("Every family has a story");
    const b = box("nobody wrote down", { y: 700 });
    expect(craftErrors(film(12, (t) => (t < 6 ? [a] : [b])), 12, FRAME)).toEqual([]);
  });

  it("fail a held sentence that runs off the frame, but not one huge word bleeding off on purpose", () => {
    const sentence = box("Keep your whole library safe", { x: 300, w: 1000 });
    const word = box("WAIT", { x: -200, w: 1500, px: 600 });
    const errors = craftErrors(film(12, () => [sentence, word]), 12, FRAME);
    expect(errors).toHaveLength(1);
    expect(errors[0]).toMatch(/“Keep your whole library safe” runs off the frame/);
    // In motion (sliding in), it is not held: no error.
    const sliding = film(12, (t) => [box("Keep your whole library safe", { id: 999, x: 1080 - t * 100, w: 1000 })]);
    expect(craftErrors(sliding, 12, FRAME)).toEqual([]);
  });

  it("fail two similar-size texts held on top of each other, not a line over a giant background word or its own parent", () => {
    const a = box("Not what happened next", { id: 501 });
    const b = box("You know how it begins", { id: 502, y: 430 });
    expect(craftErrors(film(12, () => [a, b]), 12, FRAME).join("\n")).toMatch(/sit on top of each other/);
    const giant = box("FLOOR", { id: 503, x: 0, y: 300, w: 1080, h: 500, px: 400 });
    expect(craftErrors(film(12, () => [a, giant]), 12, FRAME)).toEqual([]);
    const child = box("happened", { id: 504, x: 300, w: 200, anc: [501] });
    expect(craftErrors(film(12, () => [a, child]), 12, FRAME)).toEqual([]);
    const faded = box("You know how it begins", { id: 505, y: 430, opacity: 0.3 });
    expect(craftErrors(film(12, () => [a, faded]), 12, FRAME)).toEqual([]);
  });

  it("fail words held too small to read on a phone", () => {
    const small = box("works on your own computer", { px: 16 });
    expect(craftErrors(film(12, () => [small]), 12, FRAME).join("\n")).toMatch(/16px: too small to read on a phone/);
    expect(craftErrors(film(12, () => [box("REC", { px: 16 })]), 12, FRAME)).toEqual([]);
  });

  it("fail a stall, but let a held beat, a still opening and the ending hold", () => {
    const frozen = craftErrors(film(20, () => [], (t) => t >= 5 && t <= 11), 20, FRAME);
    expect(frozen.join("\n")).toMatch(/nothing on screen changes from 5 s to 11 s/);
    expect(craftErrors(film(20, () => [], (t) => t >= 5 && t <= 8), 20, FRAME)).toEqual([]); // a 3 s held beat
    expect(craftErrors(film(20, () => [], (t) => t <= 1.5), 20, FRAME)).toEqual([]); // a still opening
    expect(craftErrors(film(20, () => [], (t) => t >= 15), 20, FRAME)).toEqual([]);
  });
});

describe("film forms", () => {
  it("have unique ids and complete entries, all in the prompt's catalog", () => {
    expect(new Set(FILM_FORMS.map((f) => f.id)).size).toBe(FILM_FORMS.length);
    expect(FILM_FORMS.length).toBeGreaterThanOrEqual(15);
    const text = filmFormsText();
    for (const f of FILM_FORMS) {
      for (const k of ["name", "idea", "fits", "build", "sound", "trap"] as const) expect(f[k].length, `${f.id}.${k}`).toBeGreaterThan(k === "name" ? 4 : 20);
      expect(text).toContain(`(\`${f.id}\`)`);
    }
    expect(formOf(" Pixel-Sprite ")?.name).toBe("Pixel-art sprite story");
    expect(formOf("own: a paper opera")).toBeUndefined();
  });

  it("deal three different forms per job, the same on a retry, never one the recent films used", () => {
    const recent = ["continuous-zoom", "one-shape", "ink-doodle", "pixel-sprite"];
    const hand = dealForms(42, recent);
    expect(hand).toHaveLength(3);
    expect(new Set(hand.map((f) => f.id)).size).toBe(3);
    expect(hand.some((f) => recent.includes(f.id))).toBe(false);
    expect(dealForms(42, recent).map((f) => f.id)).toEqual(hand.map((f) => f.id));
    // Different jobs get different hands, and over many jobs every form the film can be made in comes up.
    const seen = new Set<string>();
    for (let job = 1; job <= 60; job++) for (const f of dealForms(job, [])) seen.add(f.id);
    expect(seen.size).toBe(formsFor({ images: false, music: false }).length);
    expect(dealForms(7, []).map((f) => f.id)).not.toEqual(dealForms(8, []).map((f) => f.id));
    const all = new Set<string>();
    for (let job = 1; job <= 80; job++) for (const f of dealForms(job, [], 3, { images: true, music: true })) all.add(f.id);
    expect(all.size).toBe(FILM_FORMS.length);
  });

  it("deal two wild cards per job, the same on a retry, and a single form left to chance", () => {
    const cards = dealWildCards(42);
    expect(cards).toHaveLength(2);
    expect(new Set(cards).size).toBe(2);
    expect(dealWildCards(42)).toEqual(cards);
    const seen = new Set<string>();
    for (let job = 1; job <= 60; job++) for (const c of dealWildCards(job)) seen.add(c);
    expect(seen.size).toBe(WILD_CARDS.length);
    // One dealt form isn't forced to be a media form, so films with media don't all start from one.
    const kinds = new Set<boolean>();
    for (let job = 1; job <= 40; job++) kinds.add(!!dealForms(job, [], 1, { images: true, music: true })[0]!.needs?.length);
    expect(kinds).toEqual(new Set([true, false]));
  });

  it("deal forms that need generated media only to films that have it, and at least one of them when they do", () => {
    const needs = (id: string) => FILM_FORMS.find((f) => f.id === id)!.needs ?? [];
    for (let job = 1; job <= 40; job++) {
      expect(dealForms(job, []).every((f) => !f.needs?.length)).toBe(true);
      const music = dealForms(job, [], 3, { images: false, music: true });
      expect(music.every((f) => !needs(f.id).includes("images"))).toBe(true);
      expect(music.some((f) => f.needs?.length)).toBe(true);
      expect(dealForms(job, [], 3, { images: true, music: true }).some((f) => f.needs?.length)).toBe(true);
    }
    expect(filmFormsText(formsFor({ images: false, music: false }))).not.toContain("depth-diorama");
  });
});
