"use strict";

/*
 * Told — a 35-second vertical film for the waitlist. 96 BPM (a beat is 0.625 s, a bar 2.5 s); every cut lands on
 * the grid the score is written on. Scenes: hook (a recording starts) → the gap → Told. → the interview → the
 * bilingual memoir → the audiobook → three beats → end card.
 */

const DURATION = 35;
OE.define({ duration: DURATION });

const { range, ease, lerp, clamp, noise } = OE;
const $ = (s, root = document) => root.querySelector(s);
const $$ = (s, root = document) => [...root.querySelectorAll(s)];
const B = 60 / 96;

function put(el, { x = 0, y = 0, s = 1, sx, sy, r = 0, o, z } = {}) {
  const scale = sx !== undefined || sy !== undefined ? `scale(${sx ?? s}, ${sy ?? s})` : `scale(${s})`;
  el.style.transform = `translate(${x}px, ${y}px) ${scale} rotate(${r}deg)${z ? ` ${z}` : ""}`;
  if (o !== undefined) el.style.opacity = String(clamp(o));
}
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(Math.floor(sec % 60)).padStart(2, "0")}`;

// ───────────────────────── build the moving parts ─────────────────────────
const barsEl = $("#bars");
for (let i = 0; i < 30; i++) barsEl.appendChild(document.createElement("i"));
const bars = $$("i", barsEl);
const pwaveEl = $("#pwave");
for (let i = 0; i < 40; i++) pwaveEl.appendChild(document.createElement("i"));
const pbars = $$("i", pwaveEl);
const ringsEl = $("#rings");
for (let i = 0; i < 5; i++) ringsEl.appendChild(document.createElement("i"));
const rings = $$("i", ringsEl);

const quote = $("#quote");
const quoteWords = quote.textContent.trim().split(/\s+/);
quote.textContent = "";
quoteWords.forEach((w, i) => {
  const span = document.createElement("span");
  span.className = "qw";
  span.textContent = w;
  quote.append(span, i < quoteWords.length - 1 ? " " : "");
});
const qws = $$(".qw", quote);
const QUOTE_START = 13.3;
const QUOTE_STEP = 0.17;

const scenes = $$(".scene").map((el) => ({ el, from: Number(el.dataset.from), to: Number(el.dataset.to), cam: $(".cam", el) }));
const entrances = $$("[data-in]").map((el) => ({ el, at: Number(el.dataset.in), kind: el.classList.contains("w") ? "mask" : el.classList.contains("sw") ? "slam" : el.classList.contains("l") ? "letter" : "rise" }));

const s1 = { hook: $(".hook"), rec: $(".rec"), recDot: $(".s1 .rec-dot"), recTime: $(".s1 .rec-time"), path: $("#voice-path"), line: $(".voice-line") };
const s2 = { scene: $(".s2"), wipe: $(".s2 .wipe"), kicker: $(".kicker"), slam: $(".slam"), cam: $(".s2 .cam") };
const s3 = { burst: $(".s3 .burst:not(.b2)"), burst2: $(".s3 .b2"), brand: $(".s3 .brand"), bars: $$(".s3 .bar"), flag: $(".s3 .flag"), dot: $(".s3 .dot"), tagline: $(".tagline"), cam: $(".s3 .cam") };
const s4 = { scene: $(".s4"), card: $("#interview"), gloss: $("#gloss"), follow: $("#follow"), clock: $(".s4 .clock"), cap: $(".s4 .cap") };
const s5 = { book: $("#book"), pill: $(".pill-bg"), optFr: $(".opt.fr"), optEn: $(".opt.en"), en: $(".text.en"), fr: $(".text.fr"), cap: $(".s5 .cap"), scene: $(".s5") };
const s6 = { scene: $(".s6"), arc: $(".phones .arc"), cups: $$(".phones .cup"), phones: $(".phones"), player: $(".player"), fill: $("#pfill"), ptime: $("#ptime") };
const s7 = $$(".s7").map((el) => ({ el, from: Number(el.dataset.from), lines: $$(".punch span", el) }));
const s8 = { brand: $(".s8 .brand"), sub: $(".s8 .sub"), cta: $("#cta"), ring: $(".s8 .ring"), pointer: $("#pointer"), notice: $(".notice"), glow: $(".glow"), url: $(".s8 .url") };
const grain = $(".grain");

for (const p of [...s3.bars, s3.flag, s6.arc]) {
  const len = p.getTotalLength();
  p.style.strokeDasharray = `${len}`;
  p.dataset.len = String(len);
}
const draw = (p, progress) => (p.style.strokeDashoffset = String(Number(p.dataset.len) * (1 - progress)));

/** Speech-like loudness: syllables (fast noise) inside phrases (slow noise), gated to the speaking windows. */
function speech(t, windows, seed = 0) {
  let on = 0;
  for (const [a, b] of windows) on = Math.max(on, range(t, a, a + 0.12) * (1 - range(t, b - 0.15, b)));
  const syll = Math.pow(Math.abs(noise(t * 7.3, seed)), 0.7);
  const phrase = 0.55 + 0.45 * noise(t * 1.1, seed + 3);
  return on * syll * phrase;
}

// ───────────────────────── every frame ─────────────────────────
OE.onFrame((t) => {
  const frame = Math.round(t * 30);

  for (const sc of scenes) {
    const on = t >= sc.from && t < sc.to;
    sc.el.style.visibility = on ? "visible" : "hidden";
    if (on && sc.cam) put(sc.cam, { s: 1 + 0.035 * range(t, sc.from, sc.to) });
  }

  for (const e of entrances) {
    if (e.kind === "mask") {
      const p = range(t, e.at, e.at + 0.55, ease.outExpo);
      put(e.el, { y: lerp(190, 0, p), r: lerp(6, 0, p) });
    } else if (e.kind === "slam") {
      const p = range(t, e.at, e.at + 0.26, ease.outCubic);
      put(e.el, { s: lerp(1.7, 1, p), o: p, y: lerp(-40, 0, p) });
    } else if (e.kind === "letter") {
      const p = range(t, e.at, e.at + 0.5, ease.outBack);
      put(e.el, { y: lerp(160, 0, p), o: range(t, e.at, e.at + 0.12) });
    } else {
      const p = range(t, e.at, e.at + 0.5, ease.outCubic);
      put(e.el, { y: lerp(70, 0, p), o: p });
    }
  }

  // 1 · hook
  if (t < 3.8) {
    s1.recTime.textContent = mmss(t + 1);
    s1.recDot.style.opacity = String(0.55 + 0.45 * Math.cos(t * Math.PI * 2 * 0.8));
    const reach = 1080 * range(t, 0.05, 1.1, ease.outCubic);
    const amp = range(t, 0.1, 0.9);
    let d = "";
    for (let x = 0; x <= reach; x += 8) {
      const env = Math.sin((x / 1080) * Math.PI) * (0.35 + 0.65 * Math.abs(noise(x * 0.012 + t * 1.6, 2)));
      const y = 120 + amp * env * 95 * Math.sin(x * 0.055 + t * 9) * (0.6 + 0.4 * noise(t * 5 + x * 0.004, 5));
      d += `${x === 0 ? "M" : "L"}${x.toFixed(1)} ${y.toFixed(1)}`;
    }
    s1.path.setAttribute("d", d || "M0 120");
    const out = range(t, 3.35, 3.75, ease.inCubic);
    put(s1.hook, { y: lerp(0, -220, out), o: 1 - out });
    put(s1.line, { y: lerp(0, -120, out), o: 1 - out });
  }

  // 2 · the gap
  if (t >= 3.4 && t < 7.7) {
    const wipe = range(t, 3.45, 3.85, ease.inOutQuart);
    s2.wipe.style.clipPath = `inset(${(1 - wipe) * 100}% 0 0 0)`;
    put(s2.kicker, { y: lerp(60, 0, range(t, 3.9, 4.4, ease.outCubic)), o: range(t, 3.9, 4.3) * lerp(1, 0.55, range(t, 5, 5.3)) });
    const shake = Math.max(0, 1 - (t - 5) / 0.45) * (t >= 5 ? 1 : 0);
    const exit = range(t, 7.15, 7.55, ease.inCubic);
    put(s2.cam, { x: noise(t * 40, 7) * 18 * shake, y: noise(t * 40, 8) * 18 * shake, s: 1 + 0.03 * range(t, 3.45, 7.5) + exit * 0.5, o: 1 - exit });
    rings.forEach((ring, i) => {
      const age = (t - 3.9 - i * 0.62) / 3.1;
      const a = age - Math.floor(age);
      const size = 120 + a * 1500;
      ring.style.width = ring.style.height = `${size}px`;
      ring.style.marginLeft = ring.style.marginTop = `${-size / 2}px`;
      ring.style.opacity = String(t > 3.9 + i * 0.62 ? 0.11 * (1 - a) : 0);
    });
  }

  // 3 · Told.
  if (t >= 7.2 && t < 12.7) {
    put(s3.burst, { s: lerp(0, 125, range(t, 7.25, 7.6, ease.inOutCubic)) });
    put(s3.burst2, { s: lerp(0, 125, range(t, 7.5, 7.95, ease.inOutCubic)) });
    s3.bars.forEach((b, i) => draw(b, range(t, 7.62 + i * 0.07, 7.9 + i * 0.07, ease.outCubic)));
    draw(s3.flag, range(t, 7.84, 8.25, ease.inOutCubic));
    const dp = range(t, 8.1, 8.55, ease.outElastic);
    put(s3.dot, { s: dp, o: range(t, 8.1, 8.15) });
    const lift = range(t, 9.3, 9.85, ease.inOutCubic);
    const exit = range(t, 12.2, 12.55, ease.inOutQuart);
    put(s3.brand, { y: lerp(0, -330, lift), s: lerp(1, 0.78, lift), o: t < 7.55 ? 0 : 1 });
    put(s3.cam, { x: lerp(0, -560, exit), s: 1 + 0.03 * range(t, 7.5, 12.5) });
  }

  // 4 · the interview
  if (t >= 12.2 && t < 18.85) {
    const enter = range(t, 12.2, 12.55, ease.inOutQuart);
    s4.scene.style.clipPath = `inset(0 0 0 ${(1 - enter) * 100}%)`;
    const cp = range(t, 12.45, 13.05, ease.outBack);
    const flip = range(t, 18.4, 18.75, ease.inCubic);
    put(s4.card, { y: lerp(380, 0, cp), r: lerp(-5, 0, cp), o: range(t, 12.45, 12.6), z: `perspective(2400px) rotateY(${flip * -88}deg)` });
    put(s4.cap, { o: 1 - flip, y: -60 * flip });
    s4.clock.textContent = mmss(724 + Math.max(0, t - 12.5));
    const talk = speech(t, [[13.15, 15.55]], 1);
    const ai = speech(t, [[15.95, 17.4]], 9) * 0.75;
    bars.forEach((bar, i) => {
      const shape = 0.45 + 0.55 * Math.sin(((i + 0.5) / bars.length) * Math.PI);
      const jitter = 0.55 + 0.45 * Math.abs(noise(t * 9 + i * 0.73, i));
      const h = 10 + 160 * Math.max(talk, ai) * shape * jitter;
      bar.style.height = `${h.toFixed(1)}px`;
      bar.style.opacity = ai > talk ? "0.55" : "1";
    });
    qws.forEach((w, i) => (w.style.opacity = String(0.14 + 0.86 * range(t, QUOTE_START + i * QUOTE_STEP, QUOTE_START + i * QUOTE_STEP + 0.14))));
    put(s4.gloss, { y: lerp(24, 0, range(t, 15.2, 15.6, ease.outCubic)), o: range(t, 15.2, 15.6) });
    const fp = range(t, 15.9, 16.4, ease.outBack);
    put(s4.follow, { y: lerp(40, 0, fp), s: lerp(0.92, 1, fp), o: range(t, 15.9, 16.05) });
  }

  // 5 · the memoir
  if (t >= 18.75 && t < 23.9) {
    const bp = range(t, 18.75, 19.25, ease.outCubic);
    const out = range(t, 23.45, 23.8, ease.inCubic);
    s5.book.style.transformOrigin = "0 50%";
    put(s5.book, { y: lerp(0, 260, out), o: 1 - out, z: `rotateY(${lerp(75, 0, bp)}deg)` });
    put(s5.cap, { o: 1 - out });
    const sw = range(t, 21.25, 21.55, ease.inOutCubic);
    put(s5.pill, { x: lerp(452, 0, sw) });
    s5.optEn.style.color = sw < 0.5 ? "#fff" : "#172349";
    s5.optFr.style.color = sw < 0.5 ? "#172349" : "#fff";
    put(s5.en, { y: lerp(0, -30, sw), o: 1 - range(t, 21.25, 21.45) });
    put(s5.fr, { y: lerp(30, 0, sw), o: range(t, 21.35, 21.6) });
  }

  // 6 · the audiobook
  if (t >= 23.65 && t < 26.35) {
    const wipe = range(t, 23.7, 24.0, ease.inOutQuart);
    s6.scene.style.clipPath = `inset(0 0 ${(1 - wipe) * 100}% 0)`;
    draw(s6.arc, range(t, 23.9, 24.45, ease.inOutCubic));
    s6.cups.forEach((c, i) => {
      const p = range(t, 24.2 + i * 0.1, 24.55 + i * 0.1, ease.outBack);
      c.style.transformOrigin = "center";
      c.style.transformBox = "fill-box";
      put(c, { s: p });
    });
    const beat = Math.pow(Math.max(0, Math.cos(((t - 23.75) / B) * Math.PI)), 12);
    put(s6.phones, { y: -8 * beat, s: 1 + 0.02 * beat });
    const pp = range(t, 24.4, 24.9, ease.outCubic);
    put(s6.player, { y: lerp(90, 0, pp), o: pp });
    const voice = 0.25 * range(t, 24.5, 24.8) + 0.75 * speech(t, [[24.7, 26.4]], 4);
    pbars.forEach((bar, i) => {
      const jitter = 0.5 + 0.5 * Math.abs(noise(t * 8 + i * 0.61, i + 40));
      bar.style.height = `${(8 + 110 * voice * jitter * (0.5 + 0.5 * Math.sin(((i + 0.5) / pbars.length) * Math.PI))).toFixed(1)}px`;
    });
    s6.fill.style.width = `${(range(t, 24.6, 26.3) * 38).toFixed(2)}%`;
    s6.ptime.textContent = `0:0${Math.floor(Math.max(0, t - 24.6) * 1.5)}`;
  }

  // 7 · three beats
  for (const p of s7) {
    if (t < p.from - 0.05 || t > p.from + 1.4) continue;
    p.lines.forEach((line, i) => {
      const a = range(t, p.from + i * 0.12, p.from + i * 0.12 + 0.24, ease.outCubic);
      put(line, { s: lerp(1.35, 1, a), o: a, x: lerp(-30, 0, a) });
    });
    const shake = Math.max(0, 1 - (t - p.from) / 0.35);
    put($(".punch", p.el), { x: noise(t * 45, 11) * 14 * shake, y: noise(t * 45, 12) * 14 * shake, s: 1 + 0.04 * range(t, p.from, p.from + 1.25) });
  }

  // 8 · end card
  if (t >= 30) {
    put(s8.brand, { y: lerp(50, 0, range(t, 30.05, 30.5, ease.outCubic)), o: range(t, 30.05, 30.35) });
    put(s8.sub, { y: lerp(30, 0, range(t, 31.15, 31.6, ease.outCubic)), o: range(t, 31.15, 31.5) * 0.9 + 0.1 * range(t, 31.15, 31.5) });
    put(s8.notice, { y: lerp(30, 0, range(t, 31.0, 31.45, ease.outCubic)), o: range(t, 31.0, 31.35) });
    const press = range(t, 32.75, 32.85) * (1 - range(t, 32.9, 33.1));
    const cp = range(t, 31.4, 31.9, ease.outBack);
    put(s8.cta, { s: lerp(0.6, 1, cp) * (1 - 0.05 * press), y: 8 * press, o: range(t, 31.4, 31.5) });
    // a pulse every beat after the tap, a bigger one on the tap
    const since = t - 32.8;
    const pulseAge = since >= 0 ? (since % (2 * B)) / (2 * B) : 0;
    put(s8.ring, { s: 1 + 0.35 * pulseAge, o: since >= 0 ? 0.9 * (1 - pulseAge) : 0 });
    const pin = range(t, 32.0, 32.65, ease.outCubic);
    put(s8.pointer, { x: lerp(420, 0, pin), y: lerp(600, 0, pin), s: 1 - 0.15 * press, o: range(t, 32.0, 32.2) });
    put(s8.glow, { s: 1 + 0.06 * Math.sin((t - 30) * Math.PI * 2 / (4 * B)), o: 0.9 });
  }

  // film grain: a new pattern every other frame
  const g = Math.floor(frame / 2);
  put(grain, { x: ((g * 137) % 200) - 100, y: ((g * 89) % 200) - 100 });
});

// ───────────────────────── the score ─────────────────────────
OE.score(async (ctx, S) => {
  const bar = (n, beat = 0) => (n * 4 + beat) * B;
  const CH = {
    Bm: { bass: "B1", pad: ["B3", "D4", "F#4", "A4"], arp: ["B3", "F#4", "B4", "D5", "C#5", "B4", "F#4", "D5"] },
    G: { bass: "G1", pad: ["G3", "B3", "D4", "F#4"], arp: ["G3", "D4", "G4", "B4", "A4", "G4", "D4", "B4"] },
    D: { bass: "D2", pad: ["D4", "F#4", "A4", "C#5"], arp: ["D4", "A4", "D5", "F#5", "E5", "D5", "A4", "F#5"] },
    A: { bass: "A1", pad: ["A3", "C#4", "E4", "B4"], arp: ["A3", "E4", "A4", "C#5", "B4", "A4", "E4", "C#5"] },
    Em: { bass: "E2", pad: ["E3", "G3", "B3", "D4"], arp: ["E3", "B3", "E4", "G4", "F#4", "E4", "B3", "G4"] },
    Ac: { bass: "C#2", pad: ["A3", "C#4", "E4", "A4"], arp: ["C#4", "E4", "A4", "C#5", "B4", "A4", "E4", "C#5"] },
  };
  // one chord per bar; bar 2 and 11 split (first half, second half)
  const song = [["Bm"], ["G"], ["Em", "A"], ["D"], ["Ac"], ["Bm"], ["G"], ["D"], ["A"], ["Bm"], ["G"], ["Em", "A"], ["D"], ["G", "D"]];

  // Room tone under the opening.
  S.crackle(0, 7.6, { gain: 0.018 });

  song.forEach((chords, n) => {
    chords.forEach((name, half) => {
      const c = CH[name];
      const t0 = bar(n, half * (4 / chords.length));
      const len = (4 / chords.length) * B;
      const intro = n < 3;
      const intimate = n === 5 || n === 6;
      const ending = n === 13;
      // pad
      S.pad(t0, len + 0.1, c.pad, { gain: intro ? 0.018 : 0.055, cutoff: intro ? 900 : 2000, attack: intro ? 0.6 : 0.25, release: 0.9, wet: 0.55 });
      // felt-piano arpeggio in eighths
      const steps = chords.length === 1 ? 8 : 4;
      for (let k = 0; k < steps; k++) {
        if (ending && half === 1 && k > 0) break;
        const note = c.arp[(k + half * 4) % 8];
        const accent = k % 4 === 0 ? 1 : 0.7;
        S.keys(t0 + k * (B / 2), note, { gain: (intro ? 0.095 : intimate ? 0.15 : 0.13) * accent, dur: ending && half === 1 ? 5 : 2.2, wet: 0.4, pan: (k % 2 ? 0.25 : -0.25), bright: intro ? 0.8 : 1 });
      }
      if (n >= 3) {
        S.bass(t0, c.bass, { dur: len * 0.48, gain: 0.24 });
        if (chords.length === 1) S.bass(t0 + 2 * B, c.bass, { dur: len * 0.4, gain: 0.2 });
      }
    });
  });

  // Groove: half-time under the interview (bars 5–6), full elsewhere from the drop to the end card.
  for (let n = 3; n <= 12; n++) {
    const t0 = bar(n);
    const intimate = n === 5 || n === 6;
    if (n === 12) {
      S.kick(t0);
      S.kick(t0 + 2 * B, { gain: 0.6 });
      for (let k = 0; k < 8; k++) S.shaker(t0 + k * (B / 2), { gain: 0.03 });
      continue;
    }
    if (n >= 10 && n < 12) continue; // the punches carry their own hits
    S.kick(t0);
    if (!intimate) {
      S.kick(t0 + 2 * B, { gain: 0.7 });
      if (n % 2 === 0) S.kick(t0 + 3.5 * B, { gain: 0.45 });
      S.snare(t0 + B, { clap: true, gain: 0.2 });
      S.snare(t0 + 3 * B, { clap: true, gain: 0.22 });
    }
    for (let k = 0; k < 8; k++) {
      S.shaker(t0 + k * (B / 2), { gain: k % 2 ? 0.045 : 0.03 });
      if (!intimate && n >= 7 && k % 2) S.hat(t0 + k * (B / 2), { gain: 0.06 });
    }
  }
  // Bar 10 (the audiobook): keep a light pulse until the punches.
  S.kick(bar(10));
  S.snare(bar(10, 1), { clap: true, gain: 0.18 });

  // Mallet melody over the brand and the book.
  const melody = [
    [bar(3, 0), "F#5"], [bar(3, 1.5), "A5"], [bar(3, 2), "E5"], [bar(3, 3), "D5"],
    [bar(4, 0), "E5"], [bar(4, 1.5), "C#5"], [bar(4, 2), "A4"],
    [bar(7, 0), "F#5"], [bar(7, 1.5), "A5"], [bar(7, 2), "B5"], [bar(7, 3), "A5"],
    [bar(8, 0), "E5"], [bar(8, 1.5), "C#5"], [bar(8, 2.5), "E5"],
    [bar(9, 0), "D5"], [bar(9, 1.5), "F#5"], [bar(9, 2), "E5"], [bar(9, 3), "D5"],
    [bar(12, 0), "A5"], [bar(12, 1), "F#5"], [bar(12, 2), "E5"], [bar(12, 3), "D5"],
  ];
  for (const [t, n] of melody) S.pluck(t, n, { gain: 0.12, dur: 1.4, wet: 0.35, pan: 0.15 });

  // 1 · each word of the hook
  [0.15, 0.42, 0.8, 1.3, 1.58].forEach((t, i) => S.tick(t, { gain: 0.12, pitch: 1800 + i * 260 }));
  S.keys(2.05, "B2", { gain: 0.3, dur: 3 });
  S.chime(2.05, "F#5", { gain: 0.05, wet: 0.7 });

  // 2 · the wipe, the kicker, the slam
  S.whoosh(3.3, 0.55, { from: 300, to: 5000, gain: 0.25 });
  S.pop(3.9, { pitch: 420, gain: 0.08 });
  S.impact(5.0, { gain: 0.5 });
  S.duck(5.0, { depth: 0.6, release: 0.6 });
  S.keys(5.0, "E2", { gain: 0.35, dur: 3.5 });
  S.keys(5.0, "E3", { gain: 0.2, dur: 3 });
  S.riser(5.6, 1.9, { gain: 0.14 });
  S.swell(6.4, 1.1, { gain: 0.12 });

  // 3 · the iris, the mark, the dot
  S.whoosh(7.2, 0.4, { from: 600, to: 3000, gain: 0.18 });
  S.impact(7.5, { gain: 0.55 });
  S.duck(7.5, { depth: 0.5, release: 0.5 });
  [7.62, 7.69, 7.76, 7.84].forEach((t, i) => S.pop(t, { pitch: 420 + i * 120, gain: 0.07 }));
  S.chime(8.1, "D6", { gain: 0.12, wet: 0.6 });
  S.chime(8.1, "A6", { gain: 0.05, wet: 0.6, pan: 0.3 });
  S.whoosh(9.25, 0.55, { from: 900, to: 2400, gain: 0.08 });

  // 4 · the push, the card, the words, the follow-up
  S.whoosh(12.15, 0.45, { from: 400, to: 4500, gain: 0.22, pan: 0.3 });
  S.paper(12.5, { gain: 0.16 });
  qws.forEach((_, i) => S.tick(QUOTE_START + i * QUOTE_STEP, { gain: 0.05, pitch: 2600 + (i % 3) * 300, pan: -0.2 }));
  S.pop(15.9, { pitch: 600, gain: 0.12 });
  S.chime(15.95, "E6", { gain: 0.06, wet: 0.6, pan: 0.2 });

  // 5 · the page turn, the language switch
  S.paper(18.4, { gain: 0.22, dur: 0.4 });
  S.whoosh(18.6, 0.35, { from: 500, to: 3500, gain: 0.15 });
  S.tick(21.25, { gain: 0.1, pitch: 1800 });
  S.paper(21.28, { gain: 0.1, dur: 0.25 });
  S.whoosh(23.4, 0.4, { from: 3000, to: 400, gain: 0.16 });

  // 6 · the audiobook
  S.pop(24.2, { pitch: 380, gain: 0.1, pan: -0.4 });
  S.pop(24.3, { pitch: 470, gain: 0.1, pan: 0.4 });

  // 7 · three beats, then the build into the end card
  [26.25, 27.5, 28.75].forEach((t, i) => {
    S.impact(t, { gain: 0.38 + i * 0.06 });
    S.kick(t, { gain: 0.9 });
    S.duck(t, { depth: 0.55, release: 0.35 });
    S.keys(t, ["B2", "E2", "A2"][i], { gain: 0.3, dur: 1.6 });
    for (let k = 1; k < 4; k++) S.kick(t + k * (B / 2) * (i === 2 ? 0.5 : 1), { gain: 0.35 + k * 0.05, tone: 56 });
    for (let k = 0; k < 4; k++) S.hat(t + k * (B / 2), { gain: 0.05 + i * 0.015 });
  });
  S.riser(28.75, 1.25, { gain: 0.18 });
  S.swell(29.1, 0.9, { gain: 0.14 });

  // 8 · the end card: resolution, the button, the tap
  S.impact(30, { gain: 0.55 });
  S.duck(30, { depth: 0.4, release: 0.6 });
  S.chime(30.02, "D6", { gain: 0.1, wet: 0.7 });
  S.chime(30.02, "F#6", { gain: 0.05, wet: 0.7, pan: -0.3 });
  S.pad(30, 5, ["D3", "A3", "D4", "F#4", "A4"], { gain: 0.05, cutoff: 2400, attack: 0.05, release: 2.5, wet: 0.6 });
  S.pop(31.4, { pitch: 520, gain: 0.12 });
  S.tick(32.78, { gain: 0.14, pitch: 1500 });
  S.pop(32.8, { pitch: 700, gain: 0.14 });
  S.chime(32.82, "A6", { gain: 0.06, wet: 0.6 });
  S.keys(bar(13, 2), "D3", { gain: 0.22, dur: 4.5 });
  S.keys(bar(13, 2), "A3", { gain: 0.16, dur: 4.5 });
  S.fadeOut(34.1, 0.85);
});
