"use strict";
/*
 * Capo Sheet — sound design over the generated track (the music itself comes from the brief in output.json). The
 * track plays on the kit's music bus, so the mix moves shape it: heard through a wall until the capo, cut to near
 * silence before it (whatever the model played there), back in full on the clamp, ducked under the impacts. Every
 * effect sits on a time from the cue sheet, which is already moved onto the track.
 */
OE.score(async (ctx, S) => {
  // ── The hook and the chore: the band through a wall, pencil on paper. ────────────────────────────────────────
  S.muffle(0, 900);
  S.scribble(0.02, 0.75, { gain: 0.18 });
  S.scribble(CUE.hook2, 0.55, { gain: 0.18 });
  S.snap(CUE.underline, { gain: 0.16 });
  S.scribble(CUE.underline, 0.2, { gain: 0.2, pan: 0.2 });
  S.scribble(CUE.underline + 0.2, 0.2, { gain: 0.2, pan: 0.3 });
  CUE.highlight.forEach((t, i) => S.paper(t, { gain: 0.1, dur: 0.16, pan: -0.3 + i * 0.2 }));
  CUE.sing.forEach(([t], i) => S.pop(t, { gain: 0.05, pitch: 900 - i * 60 }));
  S.boing(CUE.tooLow + 0.05, { pitch: 70, dur: 0.45, gain: 0.12 });
  S.scribble(CUE.tooLow, 0.3, { gain: 0.12, pan: -0.3 });

  S.muffle(CUE.rewrite, 420);
  const beat = 60 / CUE.bpm;
  for (let t = CUE.rewrite, i = 0; t < CUE.crossOut - 1e-6; t += beat, i++) S.tick(t, { gain: 0.07, pitch: i % 2 ? 1150 : 1600 });
  S.scribble(CUE.rewrite, 0.6, { gain: 0.16 });
  S.scribble(CUE.rewrite2 + 0.3, 0.7, { gain: 0.16 });
  CUE.erase.forEach((t, i) => {
    S.scribble(t, 0.26, { gain: 0.24, pan: -0.4 + i * 0.3 });
    S.scribble(t + 0.24, 0.18, { gain: 0.14, pan: -0.3 + i * 0.3 });
  });

  // ── Crossed out. Silence. The capo comes down, lifts, and… ───────────────────────────────────────────────────
  S.scribble(CUE.crossOut, 0.3, { gain: 0.26 });
  S.snap(CUE.crossOut, { gain: 0.2 });
  S.snap(CUE.crossOut + 0.16, { gain: 0.16 });
  S.fadeOut(CUE.silence - 0.25, 0.3);
  S.whoosh(CUE.capoIn, 0.7, { from: 300, to: 2200, gain: 0.16 });
  S.glass(CUE.capoIn + 0.55, "A6", { gain: 0.035, dur: 0.6 });
  S.heartbeat(CUE.capoIn + 0.25, { gain: 0.3 });
  S.heartbeat(CUE.capoIn + 0.85, { gain: 0.36 });
  S.swell(CUE.capoLift - 0.4, CUE.clamp - CUE.capoLift + 0.4, { gain: 0.12 });
  S.riser(CUE.capoLift, CUE.clamp - CUE.capoLift, { gain: 0.12 });

  // ── The clamp: the band in full, a whole step up. ───────────────────────────────────────────────────────────
  const drop = CUE.clamp;
  S.buses.music.gain.setValueAtTime(1, drop);
  S.unmuffle(drop, 0.02);
  S.impact(drop, { gain: 0.55 });
  S.thud(drop, { gain: 0.45, pitch: 70 });
  S.glass(drop + 0.01, "A5", { gain: 0.08, dur: 1.4 });
  S.duck(drop, { depth: 0.5, release: 0.4 });
  const flipTicks = (t0) => {
    for (let i = 0; i < 8; i++) S.tick(t0 + i * 0.045, { gain: 0.05, pitch: 2200 + i * 110, pan: -0.5 + i * 0.14 });
  };
  flipTicks(drop);
  S.chime(CUE.change, "E6", { gain: 0.05 });
  S.pop(CUE.change, { pitch: 320, gain: 0.12 });
  S.pop(CUE.change2, { pitch: 430, gain: 0.12 });
  S.whoosh(CUE.changeOut, 0.3, { from: 800, to: 5000, gain: 0.1 });
  S.scribble(CUE.scan, 0.45, { gain: 0.12 });
  S.scribble(CUE.scan + 0.6, 0.55, { gain: 0.12 });
  S.glass(CUE.check, "C#6", { gain: 0.08 });
  S.scribble(CUE.check, 0.25, { gain: 0.14, pan: 0.4 });
  S.thud(CUE.noRetype, { gain: 0.3 });
  S.snap(CUE.noRetype + 0.3, { gain: 0.18 });
  S.scribble(CUE.noRetype + 0.2, 0.3, { gain: 0.12 });
  CUE.keys.forEach(([t]) => {
    S.pop(t - 0.12, { pitch: 600, gain: 0.07 });
    flipTicks(t);
  });
  S.whoosh(CUE.noRetypeOut, 0.3, { from: 800, to: 5000, gain: 0.1 });
  S.scribble(CUE.slash, 0.5, { gain: 0.14 });
  S.scribble(CUE.slash + 0.6, 0.4, { gain: 0.14 });
  S.scribble(CUE.slash + 0.15, 0.3, { gain: 0.12, pan: 0.3 });
  S.scribble(CUE.slash + 0.45, 0.3, { gain: 0.12, pan: -0.3 });
  S.riser(CUE.slash + 1.2, CUE.end - CUE.slash - 1.2, { gain: 0.08 });

  // ── End card: the capo flies onto the logo. ─────────────────────────────────────────────────────────────────
  S.whoosh(CUE.end - 0.2, 0.55, { from: 3000, to: 250, gain: 0.14 });
  S.paper(CUE.end - 0.1, { gain: 0.16 });
  S.impact(CUE.end, { gain: 0.25 });
  S.duck(CUE.end, { depth: 0.35, release: 0.5 });
  S.whoosh(CUE.end + 0.05, 0.6, { from: 500, to: 3000, gain: 0.1 });
  S.scribble(CUE.end + 0.35, 0.8, { gain: 0.12 });
  S.chime(CUE.end + 1.05, "E6", { gain: 0.08 });
  for (let i = 0; i < 10; i++) S.tick(CUE.name + i * 0.04, { gain: 0.05, pitch: 1800 + i * 90 });
  S.scribble(CUE.promise, 0.6, { gain: 0.12 });
  S.pop(CUE.button, { pitch: 380, gain: 0.14 });
  S.scribble(CUE.ring, 0.45, { gain: 0.16 });
  S.chime(CUE.resolve, "A5", { gain: 0.09, dur: 3 });
  S.glass(CUE.resolve + 0.02, "E6", { gain: 0.05 });
  S.fadeOut(CUE.resolve + 0.3, CUE.duration - CUE.resolve - 0.35);
});
