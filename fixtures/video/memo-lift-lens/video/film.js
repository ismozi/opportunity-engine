// Memo Lift, through the lens: a 2D canvas draws the handheld's screen flat (memo rows as pixels, tracker boxes), and
// one fragment shader films it with a virtual camera (a tilted plane, depth of field, a pixel grid in focus, chroma on
// every lock). Words stay HTML on top.
import { shader, post } from "./oe/fx.js";

const D = 18;
OE.define({ duration: D });

const W = 1080;
const H = 1920;
const CELL = 6;
const TURN = 8.6;
const END = 14.2;
const LOCKS = [5.0, 5.6, 6.2, 6.8, 7.4];
const LOCK_ROWS = [11, 17, 24, 31, 38];

// ---- The screen, drawn flat --------------------------------------------------------------------------------------
const flat = document.createElement("canvas");
flat.width = W;
flat.height = H;
const g = flat.getContext("2d");

const rand = OE.seeded(7);
const ROWS = 46;
const rowY = (r) => 70 + r * 39;
// Each memo row: "words" of glyph-like pixel clusters, 5 cells high, never letters.
const rows = [];
for (let r = 0; r < ROWS; r++) {
  const words = [];
  let x = 60 + Math.floor(rand() * 3) * CELL * 4;
  const end = 1020 - Math.floor(rand() * 40) * CELL;
  while (x < end) {
    const w = (2 + Math.floor(rand() * 7)) * 4;
    if (x + w * CELL > end) break;
    const bits = [];
    for (let i = 0; i < w * 5; i++) bits.push(rand() < 0.56);
    words.push({ x, w, bits });
    x += (w + 4) * CELL;
  }
  rows.push({ words, x0: words[0]?.x ?? 60, x1: x, bright: 0.65 + rand() * 0.35 });
}

// After the turn the rows settle into four files, two by two in the lower half (the words sit above).
const FILES = 4;
const PER_FILE = Math.ceil(ROWS / FILES);
const CARD_W = 360;
const CARD_H = 250;
const card = (k) => [150 + (k % 2) * 420, 1150 + Math.floor(k / 2) * 330];

/** One row as its own little canvas, in a colour: drawn once, moved and tinted per frame. */
function rowCanvas(row, color) {
  const c = document.createElement("canvas");
  c.width = W;
  c.height = 5 * CELL;
  const cg = c.getContext("2d");
  cg.fillStyle = color;
  for (const w of row.words) {
    for (let i = 0; i < w.bits.length; i++) {
      if (!w.bits[i]) continue;
      const col = i % w.w;
      const line = Math.floor(i / w.w);
      cg.fillRect(w.x + col * CELL, line * CELL, CELL - 1, CELL - 1);
    }
  }
  return c;
}
const greenRows = rows.map((r) => rowCanvas(r, "#9ee493"));
const warmRows = rows.map((r) => rowCanvas(r, "#ffb35c"));

function hatch(x, y, w, h, color, alpha) {
  g.save();
  g.beginPath();
  g.rect(x, y, w, h);
  g.clip();
  g.globalAlpha = alpha;
  g.strokeStyle = color;
  g.lineWidth = 3;
  for (let i = -h; i < w; i += 12) {
    g.beginPath();
    g.moveTo(x + i, y + h);
    g.lineTo(x + i + h, y);
    g.stroke();
  }
  g.restore();
}

/** Where the tracker sits at t: springing from row to row, locking at each LOCKS time. */
function tracker(t) {
  const box = (r) => {
    const row = rows[r];
    const w0 = row.words[1] || row.words[0];
    return [w0.x - 12, rowY(r) - 12, w0.w * CELL + 24, 5 * CELL + 24];
  };
  const keys = LOCKS.map((at, i) => [at - 0.35, i]);
  const idx = OE.springs(t, [[4.4, 0], ...keys.map(([at, i]) => [at, i])], { freq: 3.2, damping: 0.78 });
  const i0 = Math.max(0, Math.min(LOCK_ROWS.length - 1, Math.floor(idx)));
  const i1 = Math.min(LOCK_ROWS.length - 1, i0 + 1);
  const f = Math.max(0, Math.min(1, idx - i0));
  const a = box(LOCK_ROWS[i0]);
  const b = box(LOCK_ROWS[i1]);
  const rect = a.map((v, k) => OE.lerp(v, b[k], f));
  const lock = Math.max(...LOCKS.map((at) => (t >= at ? Math.exp(-(t - at) * 7) : 0)));
  return { rect, lock, row: LOCK_ROWS[i0] };
}

function drawScreen(t) {
  const warm = OE.range(t, TURN, TURN + 2.4, OE.ease.inOutCubic);
  g.fillStyle = OE.mix("#0b1a10", "#1d0b04", warm);
  g.fillRect(0, 0, W, H);
  // The faint rows of the LCD.
  g.fillStyle = OE.mix("#10261a", "#2a1206", warm);
  for (let r = 0; r < ROWS; r++) g.fillRect(40, rowY(r) - 4, W - 80, 5 * CELL + 8);
  // The files the memos become: four cards that appear as their rows arrive.
  const dim = 1 - 0.55 * OE.range(t, END, END + 0.6);
  for (let k = 0; k < FILES; k++) {
    const [cx, cy] = card(k);
    const shown = OE.range(t, TURN + 0.9 + k * 0.25, TURN + 1.3 + k * 0.25, OE.ease.outCubic);
    if (shown <= 0) continue;
    g.globalAlpha = shown * dim;
    g.fillStyle = "#2a1206";
    g.fillRect(cx - 16, cy - 16, CARD_W + 32, CARD_H + 32);
    g.strokeStyle = "#ff8a3a";
    g.lineWidth = 6;
    g.strokeRect(cx - 16, cy - 16, CARD_W + 32, CARD_H + 32);
    // A folded corner, the way a file looks.
    g.fillStyle = "#ff8a3a";
    g.beginPath();
    g.moveTo(cx + CARD_W + 16 - 44, cy - 16);
    g.lineTo(cx + CARD_W + 16, cy - 16 + 44);
    g.lineTo(cx + CARD_W + 16 - 44, cy - 16 + 44);
    g.fill();
  }
  // The memos: still until the turn, then each row lifts off the glass, warming as it goes, and settles into a file.
  for (let r = 0; r < ROWS; r++) {
    const start = TURN + 0.2 + (ROWS - 1 - r) * 0.035;
    const p = OE.range(t, start, start + 1.1, OE.ease.inOutCubic);
    const [cx, cy] = card(Math.floor(r / PER_FILE));
    const tx = cx;
    const ty = cy + (r % PER_FILE) * (CARD_H / PER_FILE);
    const arc = Math.sin(p * Math.PI) * 260;
    const s = OE.lerp(1, CARD_W / W, p);
    const x = OE.lerp(0, tx, p);
    const y = OE.lerp(rowY(r), ty, p) - arc;
    const flicker = t < TURN ? 0.85 + 0.15 * OE.noise(t * 3 + r, r) : 1;
    g.save();
    g.translate(x, y);
    g.scale(s, OE.lerp(1, 0.6, p));
    g.globalAlpha = rows[r].bright * flicker * (p > 0 ? dim : 1);
    g.drawImage(greenRows[r], 0, 0);
    if (warm > 0 || p > 0) {
      g.globalAlpha = rows[r].bright * Math.min(1, warm + p) * dim;
      g.drawImage(warmRows[r], 0, 0);
    }
    g.restore();
  }
  g.globalAlpha = 1;
  // The tracker hunts between 4.4 s and the turn: hatched in difference, solid red on a lock.
  if (t >= 4.4 && t < TURN + 0.2) {
    const { rect, lock } = tracker(t);
    const [x, y, w, h] = rect;
    g.globalCompositeOperation = "difference";
    hatch(x, y, w, h, "#ff4a3a", 0.85);
    g.globalCompositeOperation = "source-over";
    g.lineWidth = 5 + lock * 6;
    g.strokeStyle = lock > 0.2 ? "#ff2a1a" : "#ff7a6a";
    g.strokeRect(x, y, w, h);
    // The link from the last lock, with a dot travelling along it.
    const done = LOCKS.filter((at) => t >= at).length;
    if (done > 0) {
      const prev = rows[LOCK_ROWS[done - 1]];
      const px = (prev.words[1] || prev.words[0]).x - 12;
      const py = rowY(LOCK_ROWS[done - 1]) + 15;
      g.strokeStyle = "rgba(255,90,70,0.7)";
      g.lineWidth = 2;
      g.beginPath();
      g.moveTo(px, py);
      g.lineTo(x, y + h / 2);
      g.stroke();
      const p = (t * 1.6) % 1;
      g.fillStyle = "#ffd0c8";
      g.fillRect(OE.lerp(px, x, p) - 5, OE.lerp(py, y + h / 2, p) - 5, 10, 10);
    }
  }
}

// ---- The lens ----------------------------------------------------------------------------------------------------
const lens = shader(
  /* glsl */ `
uniform float uZoom, uTiltX, uTiltY, uRoll, uFocusOff, uAperture, uChroma, uGrid, uTear;
uniform vec2 uPan;
const float FL = 1.0;
const vec2 PLANE = vec2(1.0, 1.7777);

mat3 tilt() {
  float cx = cos(uTiltX), sx = sin(uTiltX), cy = cos(uTiltY), sy = sin(uTiltY);
  mat3 rx = mat3(1.0, 0.0, 0.0, 0.0, cx, sx, 0.0, -sx, cx);
  mat3 ry = mat3(cy, 0.0, -sy, 0.0, 1.0, 0.0, sy, 0.0, cy);
  return ry * rx;
}

// The point of the screen this ray hits (uv), and how far away it is.
vec3 hitPlane(vec2 p, mat3 R) {
  vec3 rd = normalize(vec3(p, -FL));
  vec3 n = R * vec3(0.0, 0.0, 1.0);
  vec3 c = vec3(0.0, 0.0, -uZoom);
  float d = dot(c, n) / dot(rd, n);
  vec3 local = transpose(R) * (rd * d - c);
  vec2 uv = vec2(local.x / PLANE.x + 0.5, 0.5 - local.y / PLANE.y) + uPan;
  return vec3(uv, d);
}

vec3 screenAt(vec2 uv) {
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return vec3(0.02, 0.03, 0.025);
  // uv runs from the canvas's top-left; channels are y-up like Shadertoy's.
  return texture(iChannel0, vec2(uv.x, 1.0 - uv.y)).rgb;
}

void mainImage(out vec4 fragColor, in vec2 fragCoord) {
  vec2 p = (fragCoord - 0.5 * iResolution.xy) / iResolution.y;
  p *= oeRot(uRoll);
  // A torn row slides sideways on a lock.
  float band = floor(fragCoord.y / 24.0);
  p.x += uTear * 0.04 * (oeHash(vec2(band, floor(iTime * 24.0))) - 0.5) * step(0.7, oeHash(vec2(band, 3.0 + floor(iTime * 24.0))));
  mat3 R = tilt();
  vec3 h = hitPlane(p, R);
  float focus = hitPlane(vec2(0.0), R).z + uFocusOff;
  float coc = uAperture * abs(h.z - focus) / h.z;
  // Depth of field: golden-angle taps, the three colours a little apart (more on a lock).
  vec2 dir = p * (0.002 + uChroma * 0.012);
  vec3 col = vec3(0.0);
  float wsum = 0.0;
  for (int i = 0; i < 24; i++) {
    float fi = float(i);
    float r = sqrt((fi + 0.5) / 24.0) * coc;
    vec2 o = vec2(cos(fi * 2.39996), sin(fi * 2.39996)) * r * vec2(1.0, 0.5625);
    vec3 s = vec3(screenAt(h.xy + o + dir).r, screenAt(h.xy + o).g, screenAt(h.xy + o - dir).b);
    float wgt = 1.0 + 2.0 * oeLuma(s);
    col += s * wgt;
    wsum += wgt;
  }
  col /= wsum;
  // The LCD's cell grid, only where the picture is sharp.
  vec2 cell = fract(h.xy * vec2(180.0, 320.0));
  float gridLine = smoothstep(0.0, 0.14, cell.x) * smoothstep(0.0, 0.14, cell.y);
  float sharp = 1.0 - smoothstep(0.0, 0.004, coc);
  col *= mix(1.0, 0.45 + 0.55 * gridLine, uGrid * sharp);
  col += col * col * 0.6 * sharp;
  fragColor = vec4(col, 1.0);
}`,
  {
    channels: [flat],
    uniforms: {
      uZoom: 1,
      uTiltX: 0,
      uTiltY: 0,
      uRoll: 0,
      uFocusOff: 0,
      uAperture: 0.02,
      uChroma: 0,
      uGrid: 1,
      uTear: 0,
      uPan: [0, 0],
    },
  },
);
const finish = post(lens, { bloom: 0.55, bloomThreshold: 0.55, grain: 0.32, vignette: 0.5 });

const U = lens.uniforms;
const spring = { freq: 2.4, damping: 0.8 };

OE.onFrame((t) => {
  drawScreen(t);
  const lock = Math.max(...LOCKS.map((at) => (t >= at ? Math.exp(-(t - at) * 7) : 0)));
  const hit = t >= TURN ? Math.exp(-(t - TURN) * 5) : 0;
  // The camera: macro and tilted, drifting along the rows; hunting with the tracker; pulled back flat on the turn.
  U.uZoom.value = OE.springs(t, [[0, 0.5], [4.4, 0.62], [TURN, 1.86], [END, 1.82]], spring);
  U.uTiltX.value = OE.springs(t, [[0, 0.78], [4.4, 0.6], [TURN, 0.0]], spring);
  U.uTiltY.value = OE.springs(t, [[0, -0.34], [4.4, -0.22], [TURN, 0.0]], spring);
  U.uRoll.value = OE.springs(t, [[0, 0.14], [4.4, 0.06], [TURN, 0.0]], spring) + OE.noise(t * 0.7, 2) * 0.01;
  let pan = [OE.lerp(-0.2, -0.04, OE.range(t, 0, 4.4, OE.ease.inOutCubic)), OE.lerp(-0.2, -0.12, OE.range(t, 0, 4.4))];
  if (t >= 4.4 && t < TURN) {
    const { rect } = tracker(t);
    pan = [(rect[0] + rect[2] / 2) / W - 0.5, (rect[1] + rect[3] / 2) / H - 0.5];
  }
  const back = OE.range(t, TURN, TURN + 0.9, OE.ease.outCubic);
  U.uPan.value.set(OE.lerp(pan[0], 0, back), OE.lerp(pan[1], 0, back));
  // Focus hunts before each lock and snaps onto it.
  const hunt = LOCKS.reduce((s, at) => s + (t > at - 0.4 && t < at ? Math.sin((t - at) * 30) * 0.06 : 0), 0);
  U.uFocusOff.value = (t < 4.4 ? Math.sin(t * 1.3) * 0.08 : hunt) * (1 - back);
  U.uAperture.value = OE.lerp(0.05, 0.012, back);
  U.uChroma.value = lock * 0.9 + hit * 1.4;
  U.uTear.value = lock * 0.8 + hit;
  U.uGrid.value = OE.lerp(1, 0.35, back);
  finish.set({ glitch: t < TURN ? lock * 0.18 : 0, exposure: 1 + hit * 0.5, bloom: 0.55 + hit * 0.8 });
  lens.render(t);

  for (const el of document.querySelectorAll(".cap")) {
    const from = Number(el.dataset.from);
    const to = Number(el.dataset.to);
    const on = t >= from && t < to;
    el.style.visibility = on ? "visible" : "hidden";
    if (!on) continue;
    const p = OE.range(t, from, from + 0.35, OE.ease.outCubic);
    el.style.filter = `blur(${(1 - p) * 14}px)`;
    el.style.transform = `translateY(${(1 - p) * 30}px) scale(${OE.spring(t, from, 1.08, 1, { freq: 3, damping: 0.7 })})`;
    el.style.opacity = String(Math.min(1, p * 1.6) * (1 - OE.range(t, to - 0.15, to)));
  }
  const end = document.getElementById("end");
  end.style.visibility = t >= END ? "visible" : "hidden";
  if (t >= END) {
    const p = OE.range(t, END, END + 0.5, OE.ease.outCubic);
    end.style.filter = `blur(${(1 - p) * 12}px)`;
    end.style.opacity = String(p);
    const box = end.querySelector(".cta span");
    const lockEnd = OE.range(t, END + 0.6, END + 0.9, OE.ease.outBack);
    box.style.borderColor = lockEnd >= 1 ? "#ff2a1a" : "#ff7a6a";
    box.style.transform = `scale(${OE.lerp(1.35, 1, lockEnd)})`;
  }
});
