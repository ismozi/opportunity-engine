"use strict";
/*
 * Memo Lift — the score, all chip voices. A minor and a little sad while the notes are trapped, the classic falling
 * "game over" line, silence; then the lift's DING and the same tune in A major with drums, a ding at every floor,
 * a coin for every note that gets out, a fanfare on the doors.
 */
OE.score(async (ctx, S) => {
  const B = 60 / CUE.bpm;
  const bar = 4 * B;
  const lead = (t, n, d = B * 0.9, o = {}) => S.chip(t, n, { wave: "pulse", dur: d, gain: 0.07, ...o });
  const bassLine = (t0, notes, bars = 1) => { for (let i = 0; i < bars * 8; i++) S.chip(t0 + i * B / 2, notes[Math.floor(i / 8) % notes.length], { wave: "triangle", dur: B / 2 * 0.9, gain: 0.12 }); };

  // Trapped (A minor): power on, an arpeggio, every wall the hero hits.
  S.zap(0, { from: 140, to: 1700, dur: 0.3, gain: 0.06 });
  S.arp(0, 4 * B * 2, ["A4", "C5", "E5"], { bpm: CUE.bpm, rate: 4, instrument: "chip", order: "updown", gain: 0.035 });
  bassLine(0, ["A2", "A2", "F2", "G2"], 2);
  for (const t of wallHits(4)) S.tick(t, { gain: 0.08, pitch: 700 });
  for (const at of [0, 0.5, 2, 2.5]) { S.chip(at, "A3", { wave: "square", slide: -12, dur: 0.22, gain: 0.08 }); S.thud(at, { gain: 0.2, pitch: 110 }); }
  S.pattern(0, CUE.bpm, "x.......x.......", (t) => S.kick(t, { gain: 0.45 }), { bars: 2 });
  S.pattern(0, CUE.bpm, "....o.......o...", (t) => S.snare(t, { gain: 0.12 }), { bars: 2 });

  // Two doors, two bonks.
  [["A4", "C5", "E5", "D5"], ["G4", "B4", "D5", "B4"]].forEach((m, k) => {
    const t0 = 4 + k * bar;
    m.forEach((n, i) => lead(t0 + i * B, n));
    bassLine(t0, [k ? "G2" : "F2"]);
  });
  for (const [a, b] of [CUE.run1, CUE.run2]) for (let t = a; t < b; t += 1 / 6) S.tick(t, { gain: 0.05, pitch: 1300 });
  for (const t of [CUE.jump1, CUE.jump2]) S.chip(t, "C5", { wave: "square", slide: 12, dur: 0.18, gain: 0.06 });
  for (const t of [CUE.bonk1, CUE.bonk2]) {
    S.zap(t, { from: 900, to: 90, dur: 0.3, gain: 0.08 });
    S.thud(t, { gain: 0.4 });
    S.duck(t);
  }
  for (const t of [4, 4.5, 6, 6.5]) S.chip(t, "E3", { wave: "square", slide: -5, dur: 0.15, gain: 0.06 });

  // Game over?
  S.muffle(CUE.dim, 1600);
  ["E5", "D#5", "D5", "C#5"].forEach((n, i) => lead(CUE.dim + i * 0.25, n, 0.22, { gain: 0.08 }));
  S.chip(CUE.dim + 1, "A3", { wave: "triangle", dur: 0.9, gain: 0.12, vibrato: 25 });
  S.whoosh(CUE.fall - 0.05, 0.25, { from: 3000, to: 300, gain: 0.12 });

  // DING. The same tune, A major, with drums.
  const up = CUE.ding;
  S.unmuffle(up);
  S.chime(up, "E6", { gain: 0.16, dur: 2.2 });
  S.glass(up + 0.01, "B6", { gain: 0.06 });
  S.impact(up, { gain: 0.35 });
  S.thud(up, { gain: 0.4, pitch: 80 });
  CUE.hops.forEach((t) => S.coin(t + 0.2, { gain: 0.05 }));
  S.thud(CUE.close + 0.12, { gain: 0.2, pitch: 140 });
  const ride = CUE.stops[3] - up;
  const groove = { bars: ride / bar };
  S.pattern(up, CUE.bpm, "x...x...x...x...", (t) => S.kick(t, { gain: 0.7 }), groove);
  S.pattern(up, CUE.bpm, "....x.......x...", (t) => S.snare(t, { gain: 0.22 }), groove);
  S.pattern(up, CUE.bpm, "x.x.x.x.x.x.x.x.", (t, v) => S.hat(t, { gain: 0.05 * v }), groove);
  S.pump(up, CUE.stops[3], CUE.bpm, { depth: 0.25 });
  const PROG = [["A2", ["A4", "C#5", "E5"]], ["E2", ["G#4", "B4", "E5"]], ["F#2", ["A4", "C#5", "F#5"]], ["D2", ["A4", "D5", "F#5"]]];
  const HOOK = [["A5", "E5", "C#5", "E5"], ["B5", "G#5", "E5", "G#5"], ["C#6", "A5", "F#5", "A5"], ["D6", "A5", "F#5", "E5"]];
  for (let k = 0; k < ride / bar; k++) {
    const t0 = up + k * bar;
    const [root, triad] = PROG[k % 4];
    bassLine(t0, [root]);
    S.arp(t0, bar, triad, { bpm: CUE.bpm, rate: 4, instrument: "chip", gain: 0.03 });
    if (k >= 1) HOOK[k % 4].forEach((n, i) => lead(t0 + i * B, n, B * 0.8));
  }
  // A ding at every floor, a riser on the way, a coin for each one who gets out.
  CUE.stops.forEach((s, k) => {
    S.riser(s - CUE.travel, CUE.travel, { gain: 0.06 });
    S.chime(s, k === 3 ? "A6" : "E6", { gain: 0.12, dur: 1.6 });
    const outs = k === 0 ? 3 : 1;
    for (let i = 0; i < outs; i++) S.coin(s + 0.3 + i * 0.12 + 0.3, { gain: 0.05 });
    S.pop(s + 0.65, { pitch: 400, gain: 0.06 });
  });
  for (let i = 0; i < 5; i++) S.typewriter(CUE.stops[3] + 0.75 + i * 0.12, { gain: 0.08 });

  // Iris, then the fanfare on the doors.
  S.whoosh(CUE.iris, 0.3, { from: 4000, to: 400, gain: 0.1 });
  S.chime(CUE.end, "A5", { gain: 0.1 });
  ["A4", "C#5", "E5", "A5"].forEach((n, i) => lead(CUE.end + i * B / 2, n, B / 2 * 0.9, { gain: 0.08 }));
  bassLine(CUE.end, ["A2"]);
  S.pop(CUE.sub, { pitch: 500, gain: 0.08 });
  S.coin(CUE.button);
  S.thud(CUE.notice, { gain: 0.15, pitch: 160 });
  ["E5", "F#5", "G#5"].forEach((n, i) => lead(CUE.resolve - 0.5 + i * B / 3, n, B / 3 * 0.9, { gain: 0.07 }));
  S.chip(CUE.resolve, "A5", { wave: "pulse", dur: 1.4, gain: 0.08, vibrato: 18 });
  S.chip(CUE.resolve, "E5", { wave: "square", dur: 1.4, gain: 0.04 });
  S.chip(CUE.resolve, "A2", { wave: "triangle", dur: 1.6, gain: 0.14 });
  S.choir(CUE.resolve, 1.8, ["A3", "C#4", "E4"], { gain: 0.05, vowel: "o", attack: 0.1 });
  S.kick(CUE.resolve, { gain: 0.6 });
  S.chime(CUE.resolve, "E6", { gain: 0.1, dur: 2.5 });
  S.fadeOut(CUE.resolve + 0.6, CUE.duration - CUE.resolve - 0.65);
});
