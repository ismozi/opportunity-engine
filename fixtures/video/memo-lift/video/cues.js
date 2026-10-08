"use strict";
/*
 * Memo Lift — "The last level". 24 s at 120 BPM (a beat is 0.5 s, a bar 2 s). The screen of an old handheld,
 * 180×320 pixels. Bars: 0–1 the notes bounce trapped in the backup · 2–3 the hero memo tries two doors and bonks ·
 * 4 game over? · 5 DING: an orange lift drops in, everyone hops aboard · 6–8 floors TXT, CSV, ICS, the palette gains
 * color as they rise · 9 the top floor: a computer · 10–11 end card on the lift's doors.
 */
const CUE = {
  bpm: 120,
  duration: 24,
  run1: [4.0, 4.8], jump1: 4.8, bonk1: 5.0,
  run2: [6.0, 6.8], jump2: 6.8, bonk2: 7.0,
  dim: 8.0, over: 8.5, silence: 9.5,
  fall: 9.8, ding: 10.0, open: 10.25,
  hops: [10.45, 10.6, 10.75, 10.9, 11.05, 11.2],
  close: 11.4,
  stops: [12, 14, 16, 18],
  travel: 0.5,
  iris: 19.75,
  end: 20, sub: 20.5, button: 21, notice: 21.5, resolve: 22,
};
/** The six things trapped in the backup: [x0, y0, vx, vy, kind]. Kind 0 = memo, 1 = contact card, 2 = calendar. */
const THINGS = [[30, 150, 41, -33, 0], [120, 120, 32, 27, 0], [70, 150, -36, 24, 0], [140, 140, -29, -38, 1], [20, 112, 23, 31, 2], [100, 130, -44, -19, 0]];
/** Where the sprites' top-left corners bounce (sprites are drawn at 2 screen pixels per sprite pixel). */
const BOX = { x0: 4, x1: 154, y0: 104, y1: 156 };
/** The others' clock: half speed once the hero leaves them, frozen while everyone sleeps (game over). */
const othersTime = (t) => (t < 4 ? t : t < 8.5 ? 4 + (t - 4) * 0.5 : 6.25);
/** A coordinate bouncing between lo and hi (a triangle wave): a pure function of t. */
function bounce(p0, v, t, lo, hi) {
  const span = hi - lo;
  let p = (p0 - lo + v * t) % (2 * span);
  if (p < 0) p += 2 * span;
  return lo + (p < span ? p : 2 * span - p);
}
/** The times the hero (thing 0) hits a wall before t1, for the score. */
function wallHits(t1) {
  const [x0, y0, vx, vy] = THINGS[0];
  const out = [];
  for (const [p0, v, lo, hi] of [[x0, vx, BOX.x0, BOX.x1], [y0, vy, BOX.y0, BOX.y1]]) {
    const span = hi - lo;
    const first = v > 0 ? (hi - p0) / v : (p0 - lo) / -v;
    for (let t = first; t < t1; t += span / Math.abs(v)) out.push(t);
  }
  return out.sort((a, b) => a - b);
}
