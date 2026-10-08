"use strict";
/* Memo Lift — the picture: one 180×320 canvas redrawn from t, on whole pixels, plus Silkscreen captions on the grid. */

OE.define({ duration: CUE.duration });
const { range, ease, lerp, clamp } = OE;
const W = 180;
const H = 320;
const PX = 6;
const KEY = "#d9612b";
const cv = document.getElementById("lcd");
const c = cv.getContext("2d");
c.imageSmoothingEnabled = false;
const grid = OE.grid(CUE.bpm);

// Palettes: the handheld's four greens, and the colors the notes find on the way up (stepped, one per floor).
const LCD = { bg: "#c6d1a3", lt: "#adbb8a", md: "#6f7f4c", dk: "#3c4a26", ink: "#1b2310", paper: "#e2e9c6" };
const NOW = { bg: "#f4efe1", lt: "#cfe2ee", md: "#7fa8c9", dk: "#2f4c66", ink: "#1b1007", paper: "#ffffff" };
const palCache = {};
function palette(level) {
  if (palCache[level]) return palCache[level];
  const p = {};
  for (const k of Object.keys(LCD)) p[k] = level === 0 ? LCD[k] : level === 3 ? NOW[k] : OE.mix(LCD[k], NOW[k], level / 3);
  const tile = document.createElement("canvas");
  tile.width = tile.height = 4;
  const tc = tile.getContext("2d");
  tc.fillStyle = p.bg;
  tc.fillRect(0, 0, 4, 4);
  tc.fillStyle = p.lt;
  tc.fillRect(1, 1, 1, 1);
  tc.fillRect(3, 3, 1, 1);
  p.pattern = c.createPattern(tile, "repeat");
  p.map = { o: p.ink, w: p.paper, m: p.md, d: p.dk, l: p.lt, k: KEY };
  return (palCache[level] = p);
}
const levelAt = (t) => (t >= CUE.end ? 3 : CUE.stops.slice(0, 3).filter((s) => t >= s).length);

const rect = (x, y, w, h, col) => {
  c.fillStyle = col;
  c.fillRect(Math.round(x), Math.round(y), Math.round(w), Math.round(h));
};
function spr(rows, x, y, P, scale = 1) {
  x = Math.round(x);
  y = Math.round(y);
  for (let r = 0; r < rows.length; r++) {
    const row = rows[r];
    for (let k = 0; k < row.length; k++) {
      const ch = row[k];
      if (ch === ".") continue;
      c.fillStyle = P.map[ch];
      c.fillRect(x + k * scale, y + r * scale, scale, scale);
    }
  }
}
const Z = 2; // screen pixels per sprite pixel
const SIZE = { 0: [22, 24], 1: [24, 16], 2: [24, 20] };
const look = (kind, face) => (kind === 1 ? SPRITES.contact : kind === 2 ? SPRITES.calendar : SPRITES.memo[face]);
/** A hop along a parabola from a to b. */
function hop(t, t0, dur, a, b, peak = 20) {
  const p = range(t, t0, t0 + dur);
  return { x: lerp(a[0], b[0], p), y: lerp(a[1], b[1], p) - Math.sin(p * Math.PI) * peak, p };
}

const GROUND = 228;
const LIFT = { x: 64, y: GROUND - 68, w: 52, h: 68 };
const INSIDE = [79, 182];
const DOOR1 = 148; // INSTALL, on the right
const DOOR2 = 4; // EXPORT, on the left
const FOOT = GROUND - 24;

function heroAt(t) {
  if (t < 4) return { x: bounce(THINGS[0][0], THINGS[0][2], t, BOX.x0, BOX.x1), y: bounce(THINGS[0][1], THINGS[0][3], t, BOX.y0, BOX.y1), face: "happy" };
  const b4 = [bounce(THINGS[0][0], THINGS[0][2], 4, BOX.x0, BOX.x1), bounce(THINGS[0][1], THINGS[0][3], 4, BOX.y0, BOX.y1)];
  const run = (from, to, t0, t1) => ({ x: lerp(from, to, range(t, t0, t1)), y: FOOT - ((OE.steps(t, 12) * 12) % 2) * 2 });
  if (t < 4.25) return { x: lerp(b4[0], 76, range(t, 4, 4.25, ease.outQuad)), y: lerp(b4[1], FOOT, range(t, 4, 4.25, ease.inQuad)), face: "sad" };
  if (t < CUE.jump1) return { ...run(76, 120, 4.25, CUE.jump1), face: "sad" };
  if (t < CUE.bonk1) return { ...hop(t, CUE.jump1, 0.2, [120, FOOT], [125, FOOT - 10], 12), face: "sad" };
  if (t < 5.5) return { ...hop(t, CUE.bonk1, 0.5, [125, FOOT - 10], [106, FOOT], 12), face: "ouch" };
  if (t < CUE.run2[0]) return { x: 106, y: FOOT, face: "ouch" };
  if (t < CUE.jump2) return { ...run(106, 38, CUE.run2[0], CUE.jump2), face: "sad" };
  if (t < CUE.bonk2) return { ...hop(t, CUE.jump2, 0.2, [38, FOOT], [33, FOOT - 10], 12), face: "sad" };
  if (t < 7.5) return { ...hop(t, CUE.bonk2, 0.5, [33, FOOT - 10], [46, FOOT], 12), face: "ouch" };
  return { x: 46, y: FOOT, face: t < CUE.dim + 0.5 ? "sad" : t < CUE.ding ? "asleep" : "happy" };
}

// Captions: slammed in on the beat in whole pixels, cut out on their end (games cut).
const caps = [...document.querySelectorAll(".cap")].map((el) => ({ el, from: +el.dataset.from, to: +el.dataset.to, blink: !!el.dataset.blink, lines: [...el.querySelectorAll("p")] }));
const tags = { install: document.getElementById("tag-install"), export: document.getElementById("tag-export"), floor: document.getElementById("tag-floor") };
const end = { el: document.getElementById("end"), parts: [...document.querySelectorAll("#end p")] };
const FLOOR_TAGS = ["TXT", "CSV · VCF", "ICS"];
const snap = (v) => Math.round(v / PX) * PX;
function place(el, x, y, on) {
  el.style.visibility = on ? "visible" : "hidden";
  el.style.transform = `translate(${snap(x)}px, ${snap(y)}px)`;
}

OE.onFrame((t) => {
  const lv = levelAt(t);
  const P = palette(lv);
  const scroll = Math.round(OE.tween(t, [
    [0, 0], [CUE.stops[0] - CUE.travel, 0], [CUE.stops[0], 120], [CUE.stops[1] - CUE.travel, 120], [CUE.stops[1], 240],
    [CUE.stops[2] - CUE.travel, 240], [CUE.stops[2], 360], [CUE.stops[3] - CUE.travel, 360], [CUE.stops[3], 480],
  ]));

  // Screen and world.
  c.fillStyle = P.pattern;
  c.fillRect(0, 0, W, H);
  // Power on: the screen draws in from the top in the first moments.
  const powered = Math.round(range(t, 0, 0.35, ease.outQuad) * H);
  if (t < CUE.end) {
    const riding = t >= CUE.close;
    for (let k = 0; k <= 4; k++) {
      if (k > 0 && !riding) continue;
      const y = GROUND - 120 * k + scroll;
      if (y < -10 || y > H + 10) continue;
      rect(0, y, W, 2, P.ink);
      for (let x = 0; x < W; x += 2) rect(x + ((y >> 1) % 2), y + 3, 1, 1, P.md);
      if (k === 0) for (let yy = y + 6; yy < H; yy += 3) for (let x = (yy % 2) * 2; x < W; x += 4) rect(x, yy, 1, 1, P.md);
    }
    // Riding: speed marks beside the shaft.
    const moving = CUE.stops.some((s) => t > s - CUE.travel && t < s);
    if (moving) for (let y = (scroll * 3) % 24; y < H; y += 24) { rect(LIFT.x - 8, Math.max(104, y), 1, 8, P.md); rect(LIFT.x + LIFT.w + 8, Math.max(104, y + 12), 1, 8, P.md); }

    // The two doors of the first level (scroll away with the ground).
    const doorShake = (at) => (t >= at && t < at + 0.3 ? Math.round(Math.sin((t - at) * 70) * 2) : 0);
    if (t >= 4 && scroll < 200) {
      for (const [x, at] of [[DOOR1, CUE.bonk1], [DOOR2, CUE.bonk2]]) {
        spr(SPRITES.door, x + doorShake(at), GROUND - 44 + scroll, P, Z);
        if (t < at) continue;
        for (let i = 0; i < 20; i += 2) { rect(x + 4 + i, GROUND - 40 + i + scroll, 2, 2, P.ink); rect(x + 22 - i, GROUND - 40 + i + scroll, 2, 2, P.ink); }
      }
    }
    place(tags.install, (DOOR1 + 14) * PX - tags.install.offsetWidth / 2, (GROUND - 54 + scroll) * PX, t >= 4 && t < CUE.close + 0.5);
    place(tags.export, (DOOR2 + 14) * PX - tags.export.offsetWidth / 2, (GROUND - 54 + scroll) * PX, t >= 4 && t < CUE.close + 0.5);

    // Folders on the floors above, and the computer on the top floor.
    if (riding) {
      CUE.stops.slice(0, 3).forEach((s, k) => {
        const y = GROUND - 120 * (k + 1) + scroll;
        if (y < -30 || y > H + 30) return;
        const bump = t >= s + 0.6 && t < s + 0.8 ? -2 : 0;
        spr(SPRITES.folder, 128, y - 20 + bump, P, Z);
      });
      const topY = GROUND - 480 + scroll;
      if (t > CUE.stops[2] + 1.2 && topY > -80 && topY < H + 80) {
        rect(124, topY - 68, 54, 52, P.ink);
        rect(128, topY - 64, 46, 42, P.paper);
        rect(146, topY - 16, 12, 10, P.ink);
        rect(136, topY - 6, 32, 4, P.ink);
        if (t >= CUE.stops[3] + 0.6) {
          spr(SPRITES.memo.happy, 131, topY - 61, P, Z);
          for (let i = 0; i < 6; i++) {
            const w = [14, 10, 15, 8, 12, 13][i];
            if (t >= CUE.stops[3] + 0.75 + i * 0.12) rect(156, topY - 60 + i * 6, Math.min(w, 16), 2, P.md);
          }
        }
      }
    }

    // The six things: bouncing, trapped; the others slow down while the hero tries the doors and freeze when
    // everyone falls asleep; then they hop into the lift and out again at their floor.
    THINGS.forEach(([x0, y0, vx, vy, kind], i) => {
      const [, h] = SIZE[kind];
      let x;
      let y;
      let face = t < 4 ? "happy" : t < CUE.ding ? "sad" : "happy";
      if (i === 0) ({ x, y, face } = heroAt(t));
      else {
        const u = Math.min(othersTime(t), othersTime(CUE.hops[i - 1]));
        x = bounce(x0, vx, u, BOX.x0, BOX.x1);
        y = bounce(y0, vy, u, BOX.y0, BOX.y1 + (24 - h));
        if (t >= CUE.over && t < CUE.ding) face = "asleep";
      }
      const order = i === 0 ? 5 : i - 1;
      const at = CUE.hops[order];
      if (t >= at) {
        const j = hop(t, at, 0.25, [x, y], INSIDE);
        if (j.p >= 1) {
          // Inside the lift: out again at its floor (memos at TXT, the card at CSV, the calendar at ICS, the hero on top).
          const stop = i === 0 ? 3 : kind === 0 ? 0 : kind === 1 ? 1 : 2;
          const s = CUE.stops[stop];
          const out0 = s + 0.3 + (stop === 0 ? (i % 3) * 0.12 : 0);
          if (t < out0) return;
          const target = stop === 3 ? [131, GROUND - 61] : [132, GROUND - 22];
          const o = hop(t, out0, 0.3, INSIDE, target, 20);
          if (o.p >= 1) return;
          x = o.x;
          y = o.y;
          face = "happy";
        } else {
          x = j.x;
          y = j.y;
        }
      }
      spr(look(kind, face), x, y, P, Z);
    });
    // The floor's tag.
    const stopNow = CUE.stops.slice(0, 3).findIndex((s) => t >= s && t < s + 1.5);
    if (stopNow >= 0 && tags.floor.textContent !== FLOOR_TAGS[stopNow]) tags.floor.textContent = FLOOR_TAGS[stopNow];
    place(tags.floor, 144 * PX - tags.floor.offsetWidth / 2, (GROUND - 32) * PX, stopNow >= 0 && t >= CUE.stops[stopNow] + 0.15);

    // Game over: the screen dims in a dither.
    const dim = t >= CUE.dim && t < CUE.ding ? (t < CUE.over ? 1 : 2) : 0;
    if (dim) for (let y = 0; y < H; y++) for (let x = (y % 2) * (dim === 2 ? 1 : 0); x < W; x += dim === 2 ? 2 : 4) if (dim === 2 || y % 2 === 0) rect(x, y, 1, 1, P.dk);

    // The lift: the only color in the green world. Drops in on the downbeat, opens, takes everyone up.
    if (t >= CUE.fall) {
      const ly = t < CUE.ding ? lerp(-80, LIFT.y, range(t, CUE.fall, CUE.ding, ease.inQuad)) : LIFT.y - Math.round(Math.max(0, OE.spring(t, CUE.ding, 6, 0, { freq: 4, damping: 0.4 })));
      const opens = [[CUE.open, CUE.close], ...CUE.stops.map((s, k) => [s + 0.1, k === 3 ? CUE.iris : s + 1.1])];
      let open = 0;
      for (const [a, b] of opens) open = Math.max(open, range(t, a, a + 0.15) * (1 - range(t, b, b + 0.15)));
      const cx = LIFT.x + LIFT.w / 2;
      if (ly > 104) rect(cx, 104, 2, ly - 104, P.ink);
      rect(LIFT.x, ly, LIFT.w, LIFT.h, KEY);
      rect(LIFT.x + 4, ly + 8, LIFT.w - 8, LIFT.h - 8, P.dk);
      const half = (LIFT.w - 8) / 2;
      const gap = Math.round(open * half / 2) * 2;
      rect(LIFT.x + 4, ly + 8, half - gap, LIFT.h - 8, P.md);
      rect(LIFT.x + 4 + half + gap, ly + 8, half - gap, LIFT.h - 8, P.md);
      rect(LIFT.x + 4 + half - gap - 2, ly + 8, 2, LIFT.h - 8, P.ink);
      rect(LIFT.x + 4 + half + gap, ly + 8, 2, LIFT.h - 8, P.ink);
      if (grid.index(t) % 2 === 0) { rect(cx - 2, ly + 2, 4, 2, P.paper); rect(cx - 4, ly + 4, 8, 2, P.paper); }
      if (t >= CUE.ding && t < CUE.ding + 0.45) {
        const r = OE.seeded(9);
        for (let i = 0; i < 18; i++) {
          const a = r() * Math.PI;
          const d = (t - CUE.ding) * (40 + r() * 50);
          rect(cx + Math.cos(a) * d * (r() > 0.5 ? 1 : -1), GROUND - 2 - Math.sin(a) * d * 0.5, 2, 2, P.ink);
        }
      }
    }
  } else {
    // End card: the lift, three times bigger, doors shut, the button on the doors. The hero waves beside it.
    place(tags.floor, 0, 0, false);
    rect(0, 216, W, 2, P.ink);
    for (let x = 0; x < W; x += 2) rect(x, 219, 1, 1, P.md);
    rect(51, 120, 78, 96, KEY);
    rect(55, 128, 70, 88, P.dk);
    rect(56, 129, 34, 87, P.md);
    rect(90, 129, 34, 87, P.md);
    rect(89, 129, 2, 87, P.ink);
    if (grid.index(t) % 2 === 0) { rect(88, 122, 4, 1, P.paper); rect(87, 123, 6, 2, P.paper); }
    const wave = (OE.steps(t, 8) * 8) % 2;
    spr(SPRITES.memo.happy, 140, 192 - (grid.phase(t) < 0.25 ? 4 : 0), P, Z);
    rect(162, 196 - wave * 4, 4, 2, P.ink);
  }

  // Iris out of the level, into the end card.
  if (t >= CUE.iris && t < CUE.end + 0.3) {
    const r = t < CUE.end ? lerp(200, 0, range(t, CUE.iris, CUE.end - 0.05, ease.inQuad)) : lerp(0, 200, range(t, CUE.end, CUE.end + 0.3, ease.outQuad));
    for (let y = 0; y < H; y++) {
      const dy = y - 170;
      const hw = r > Math.abs(dy) ? Math.round(Math.sqrt(r * r - dy * dy)) : 0;
      if (!hw) rect(0, y, W, 1, "#1b1007");
      else {
        rect(0, y, Math.max(0, 90 - hw), 1, "#1b1007");
        rect(90 + hw, y, Math.max(0, W - 90 - hw), 1, "#1b1007");
      }
    }
  }
  if (powered < H) rect(0, powered, W, H - powered, LCD.dk);

  // Captions.
  for (const cap of caps) {
    const on = t >= cap.from && t < cap.to && (!cap.blink || grid.index(t) % 2 === 0);
    cap.el.style.visibility = on ? "visible" : "hidden";
    cap.lines.forEach((line, i) => {
      const at = cap.from + i * 0.5;
      const p = range(t, at, at + 0.12);
      line.style.visibility = t >= at ? "inherit" : "hidden";
      line.style.transform = `translateY(${snap((1 - p) * -48)}px)`;
    });
  }
  end.el.style.visibility = t >= CUE.end ? "visible" : "hidden";
  end.parts.forEach((el, i) => {
    const at = [CUE.end, CUE.sub, CUE.button, CUE.notice][i];
    const p = range(t, at, at + 0.12);
    el.style.visibility = t >= at ? "inherit" : "hidden";
    const press = i === 2 && t > CUE.notice ? (grid.phase(t) < 0.2 ? PX : 0) : 0;
    el.style.transform = `translateY(${snap((1 - p) * -36) + press}px)`;
  });

  // The frame shakes on whole pixels when something hits.
  const sh = [CUE.bonk1, CUE.bonk2, CUE.ding].map((at) => OE.shake(t, at, { amp: 3, dur: 0.3 })).reduce((a, s) => ({ x: a.x + s.x, y: a.y + s.y }), { x: 0, y: 0 });
  document.getElementById("cam").style.transform = `translate(${Math.round(sh.x) * PX}px, ${Math.round(sh.y) * PX}px)`;
});
