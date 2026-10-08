"use strict";
/*
 * Capo Sheet — "The key change". 24 s at 100 BPM (a beat is 0.6 s, a bar 2.4 s). One cue sheet for the picture and
 * the score. Bars: 0 hook · 1 the line is too low · 2 rewriting by hand · 3 crossed out, silence, the capo · 4 CLAMP:
 * every chord and the music move up a whole step · 5 the scan you were sent · 6 no retyping, any key · 7 slash chords
 * · 8–9 end card.
 */
const CUE = {
  bpm: 100,
  duration: 24,
  hook1: 0,
  hook2: 1.2,
  underline: 1.8,
  highlight: [2.4, 3.0, 3.6, 4.2],
  hookOut: 3.6,
  // The sung line in G: [time, note, staff y]. The last one sits under her range (the dashed line).
  sing: [[2.4, "B4", 108], [3.0, "G4", 132], [3.6, "E4", 156], [3.9, "D4", 168], [4.2, "B3", 192], [4.5, "A3", 204]],
  tooLow: 4.5,
  rewrite: 4.8,
  rewrite2: 5.4,
  erase: [5.4, 6.0, 6.6],
  crossOut: 7.2,
  silence: 7.8,
  capoIn: 7.9,
  capoLift: 9.0,
  clamp: 9.6,
  change: 10.2,
  change2: 10.5,
  changeOut: 11.75,
  scan: 12.0,
  // The same line a whole step up (A major): it lands on her range.
  sing2: [[12.0, "C#5", 96], [12.6, "A4", 120], [13.2, "F#4", 144], [13.5, "E4", 156], [13.8, "C#4", 180], [14.1, "B3", 192]],
  check: 14.1,
  scanOut: 14.15,
  noRetype: 14.4,
  keys: [[15.0, "D"], [15.6, "E"], [16.2, "A"]],
  noRetypeOut: 16.55,
  slash: 16.8,
  slashOut: 18.95,
  end: 19.2,
  name: 19.8,
  promise: 20.4,
  button: 21.0,
  ring: 21.3,
  notice: 21.6,
  resolve: 22.8,
};
const CHARTS = {
  G: ["G", "D/F#", "Em", "C", "G/B", "Am7", "Dsus4", "D"],
  A: ["A", "E/G#", "F#m", "D", "A/C#", "Bm7", "Esus4", "E"],
  D: ["D", "A/C#", "Bm", "G", "D/F#", "Em7", "Asus4", "A"],
  E: ["E", "B/D#", "C#m", "A", "E/G#", "F#m7", "Bsus4", "B"],
};
/** [time, key]: the chart's key from that time on. */
const KEY_CHANGES = [[0, "G"], [CUE.clamp, "A"], ...CUE.keys];
