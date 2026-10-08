"use strict";
/*
 * Capo Sheet — the score. A worship-band progression in G, heard through a wall, a singer's line that sinks too low,
 * the band dragging while chords get rewritten, then silence. The capo clamps on the downbeat of bar 4 and the whole
 * song comes back a whole step up in A: drums, an 808, a choir, the line now in her range.
 */
OE.score(async (ctx, S) => {
  const B = 60 / CUE.bpm;
  const V = {
    G: ["G3", "B3", "D4"], "D/F#": ["A3", "D4", "F#4"], Em: ["G3", "B3", "E4"], C: ["G3", "C4", "E4"],
    A: ["A3", "C#4", "E4"], "E/G#": ["B3", "E4", "G#4"], "F#m": ["A3", "C#4", "F#4"], D: ["A3", "D4", "F#4"], E: ["G#3", "B3", "E4"],
  };
  const ROOT = { G: "G2", "D/F#": "F#2", Em: "E2", C: "C3", A: "A2", "E/G#": "G#2", "F#m": "F#2", D: "D2", E: "E2" };
  const chord = (t, name, { gain = 0.16, bass = true, bright = 0.9 } = {}) => {
    V[name].forEach((n, i) => S.keys(t + i * 0.012, n, { gain, dur: 2.2, bright, pan: (i - 1) * 0.25 }));
    if (bass) S.bass(t, ROOT[name], { dur: B * 1.6, gain: 0.22 });
  };

  // ── G: Thursday night ──────────────────────────────────────────────────────────────────────────────────────
  S.muffle(0, 900);
  S.strings(0, 4.8, ["G3", "B3", "D4"], { gain: 0.05, attack: 0.3 });
  chord(0, "G", { gain: 0.14 });
  S.pluck(0.3, "D5", { gain: 0.08 });
  S.pluck(0.6, "B4", { gain: 0.07 });
  S.scribble(0.02, 0.75, { gain: 0.18 });
  S.scribble(1.2, 0.55, { gain: 0.18 });
  S.snap(CUE.underline, { gain: 0.16 });
  S.scribble(CUE.underline, 0.2, { gain: 0.2, pan: 0.2 });
  S.scribble(CUE.underline + 0.2, 0.2, { gain: 0.2, pan: 0.3 });
  // Bar 1: a chord per beat, highlighted as it's played; the singer's line sinks.
  ["G", "D/F#", "Em", "C"].forEach((c, i) => {
    const t = CUE.highlight[i];
    chord(t, c, { gain: 0.15 });
    S.paper(t, { gain: 0.1, dur: 0.16, pan: -0.3 + i * 0.2 });
  });
  S.scribble(2.1, 0.45, { gain: 0.1 });
  CUE.sing.forEach(([t, note], i) => {
    const last = i === CUE.sing.length - 1;
    S.choir(t, last ? 0.5 : 0.42, [note], { gain: last ? 0.1 : 0.17, vowel: "o", attack: 0.04, release: 0.25, wet: 0.35 });
    S.pop(t, { gain: 0.05, pitch: 900 - i * 60 });
  });
  S.boing(CUE.tooLow + 0.05, { pitch: 70, dur: 0.45, gain: 0.12 });
  S.scribble(CUE.tooLow, 0.3, { gain: 0.12, pan: -0.3 });

  // Bar 2: rewriting by hand. Muffled, dragging, a clock.
  S.muffle(CUE.rewrite, 420);
  S.strings(CUE.rewrite, 1.2, ["E3", "G3", "B3"], { gain: 0.06, attack: 0.2 });
  S.strings(CUE.rewrite + 1.2, 1.4, ["C3", "E3", "G3"], { gain: 0.06, attack: 0.2 });
  S.bass(CUE.rewrite, "E2", { dur: 1.1, gain: 0.18 });
  S.bass(CUE.rewrite + 1.2, "C2", { dur: 1.1, gain: 0.18 });
  for (let t = CUE.rewrite, i = 0; t < CUE.crossOut - 1e-6; t += B, i++) S.tick(t, { gain: 0.07, pitch: i % 2 ? 1150 : 1600 });
  S.scribble(CUE.rewrite, 0.6, { gain: 0.16 });
  S.scribble(CUE.rewrite2 + 0.3, 0.7, { gain: 0.16 });
  CUE.erase.forEach((t, i) => {
    S.scribble(t, 0.26, { gain: 0.24, pan: -0.4 + i * 0.3 });
    S.scribble(t + 0.24, 0.18, { gain: 0.14, pan: -0.3 + i * 0.3 });
  });

  // Bar 3: crossed out. Silence. The capo comes down, lifts, and…
  S.scribble(CUE.crossOut, 0.3, { gain: 0.26 });
  S.snap(CUE.crossOut, { gain: 0.2 });
  S.snap(CUE.crossOut + 0.16, { gain: 0.16 });
  S.fadeOut(CUE.silence - 0.25, 0.3);
  S.whoosh(CUE.capoIn, 0.7, { from: 300, to: 2200, gain: 0.16 });
  S.glass(CUE.capoIn + 0.55, "A6", { gain: 0.035, dur: 0.6 });
  S.heartbeat(8.15, { gain: 0.3 });
  S.heartbeat(8.75, { gain: 0.36 });
  S.swell(CUE.capoLift - 0.4, CUE.clamp - CUE.capoLift + 0.4, { gain: 0.12 });
  S.riser(CUE.capoLift, CUE.clamp - CUE.capoLift, { gain: 0.12 });

  // ── A: the clamp. Everything a whole step up. ─────────────────────────────────────────────────────────────
  const drop = CUE.clamp;
  S.buses.music.gain.setValueAtTime(1, drop);
  S.unmuffle(drop, 0.02);
  S.impact(drop, { gain: 0.55 });
  S.thud(drop, { gain: 0.45, pitch: 70 });
  S.glass(drop + 0.01, "A5", { gain: 0.08, dur: 1.4 });
  S.duck(drop, { depth: 0.5, release: 0.4 });
  const flipTicks = (t0) => { for (let i = 0; i < 8; i++) S.tick(t0 + i * 0.045, { gain: 0.05, pitch: 2200 + i * 110, pan: -0.5 + i * 0.14 }); };
  flipTicks(drop);

  const groove = { bars: 4 };
  S.pattern(drop, CUE.bpm, "x...x...x...x...", (t, v) => S.kick(t, { gain: 0.8 * v }), groove);
  S.pattern(drop, CUE.bpm, "....x.......x...", (t) => S.snare(t, { clap: true, gain: 0.3 }), groove);
  S.pattern(drop, CUE.bpm, "..x...x...x...x.", (t) => S.hat(t, { gain: 0.06 }), groove);
  S.pattern(drop, CUE.bpm, "o.o.o.o.o.o.o.o.", (t, v) => S.shaker(t, { gain: 0.03 * v }), groove);
  S.pump(drop, CUE.end, CUE.bpm, { depth: 0.35 });
  const bar = 4 * B;
  [["A", "A1"], ["E/G#", "G#1"], ["F#m", "F#1"], ["D", "D2"]].forEach(([c, low], k) => {
    const t = drop + k * bar;
    S.bass808(t, low, { dur: B * 1.8, gain: 0.42 });
    S.bass808(t + 2 * B, low, { dur: B * 1.6, gain: 0.34 });
    S.choir(t, bar, V[c], { gain: 0.05, vowel: "a", attack: 0.2, release: 0.6, wet: 0.7 });
    if (k !== 2) {
      chord(t, c, { gain: 0.12, bass: false, bright: 1.2 });
      chord(t + 2 * B, c, { gain: 0.1, bass: false, bright: 1.2 });
    }
  });
  S.chime(CUE.change, "E6", { gain: 0.05 });
  S.pop(CUE.change, { pitch: 320, gain: 0.12 });
  S.pop(CUE.change2, { pitch: 430, gain: 0.12 });
  S.whoosh(CUE.changeOut, 0.3, { from: 800, to: 5000, gain: 0.1 });
  // Bar 5: the same line, in her range now.
  S.scribble(CUE.scan, 0.45, { gain: 0.12 });
  S.scribble(CUE.scan + 0.6, 0.55, { gain: 0.12 });
  CUE.sing2.forEach(([t, note]) => S.choir(t, 0.42, [note], { gain: 0.17, vowel: "o", attack: 0.04, release: 0.25, wet: 0.35 }));
  S.glass(CUE.check, "C#6", { gain: 0.08 });
  S.scribble(CUE.check, 0.25, { gain: 0.14, pan: 0.4 });
  // Bar 6: no retyping; any key (the band follows the ring).
  S.thud(CUE.noRetype, { gain: 0.3 });
  S.snap(CUE.noRetype + 0.3, { gain: 0.18 });
  chord(CUE.noRetype, "F#m", { gain: 0.12, bass: false, bright: 1.2 });
  S.scribble(CUE.noRetype + 0.2, 0.3, { gain: 0.12 });
  CUE.keys.forEach(([t, k]) => {
    S.stab(t, V[k], { gain: 0.11, dur: 0.4, cutoff: 3600 });
    S.pop(t - 0.12, { pitch: 600, gain: 0.07 });
    flipTicks(t);
  });
  S.whoosh(CUE.noRetypeOut, 0.3, { from: 800, to: 5000, gain: 0.1 });
  // Bar 7: slash chords.
  S.scribble(CUE.slash, 0.5, { gain: 0.14 });
  S.scribble(CUE.slash + 0.6, 0.4, { gain: 0.14 });
  S.scribble(CUE.slash + 0.15, 0.3, { gain: 0.12, pan: 0.3 });
  S.scribble(CUE.slash + 0.45, 0.3, { gain: 0.12, pan: -0.3 });
  chord(CUE.slash + 2 * B, "E", { gain: 0.1, bass: false, bright: 1.2 });
  S.riser(CUE.slash + 1.2, CUE.end - CUE.slash - 1.2, { gain: 0.08 });

  // ── End card: the capo flies onto the logo; the band lands in A. ─────────────────────────────────────────────
  S.whoosh(CUE.end - 0.2, 0.55, { from: 3000, to: 250, gain: 0.14 });
  S.paper(CUE.end - 0.1, { gain: 0.16 });
  S.impact(CUE.end, { gain: 0.25 });
  S.strings(CUE.end, 2.4, ["A3", "C#4", "E4"], { gain: 0.06, attack: 0.1 });
  S.choir(CUE.end, 2.4, ["E4", "A4"], { gain: 0.05, vowel: "a", attack: 0.3 });
  S.bass(CUE.end, "A2", { dur: 2.2, gain: 0.24 });
  S.arp(CUE.end, 2.4, ["A3", "C#4", "E4", "A4"], { bpm: CUE.bpm, rate: 2, instrument: "keys", order: "updown", gain: 0.12 });
  S.whoosh(CUE.end + 0.05, 0.6, { from: 500, to: 3000, gain: 0.1 });
  S.scribble(CUE.end + 0.35, 0.8, { gain: 0.12 });
  S.chime(CUE.end + 1.05, "E6", { gain: 0.08 });
  for (let i = 0; i < 10; i++) S.tick(CUE.name + i * 0.04, { gain: 0.05, pitch: 1800 + i * 90 });
  S.scribble(CUE.promise, 0.6, { gain: 0.12 });
  S.pop(CUE.button, { pitch: 380, gain: 0.14 });
  S.scribble(CUE.ring, 0.45, { gain: 0.16 });
  [["D", 21.6], ["E", 22.2]].forEach(([c, t]) => {
    chord(t, c, { gain: 0.13 });
    S.kick(t, { gain: 0.5 });
  });
  const fin = CUE.resolve;
  chord(fin, "A", { gain: 0.16 });
  S.keys(fin + 0.02, "A4", { gain: 0.12, dur: 3 });
  S.strings(fin, 1.2, ["A3", "C#4", "E4", "A4"], { gain: 0.07, attack: 0.05, release: 0.8 });
  S.choir(fin, 1.2, ["C#4", "E4", "A4"], { gain: 0.06, vowel: "a", attack: 0.05, release: 0.8 });
  S.bass808(fin, "A1", { dur: 1.2, gain: 0.36 });
  S.chime(fin, "A5", { gain: 0.09, dur: 3 });
  S.glass(fin + 0.02, "E6", { gain: 0.05 });
  S.fadeOut(fin + 0.3, CUE.duration - fin - 0.35);
});
