"use strict";
/* Capo Sheet — the picture. Every value below is computed from t and the cue sheet (cues.js). */

OE.define({ duration: CUE.duration, motionBlur: 2 });

const { range, ease, lerp, clamp, noise, spring, springs, tween } = OE;
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];
const grid = OE.grid(CUE.bpm);

function put(el, { x = 0, y = 0, s = 1, sx, sy, r = 0, o } = {}) {
  el.style.transform = `translate(${x}px, ${y}px) scale(${sx ?? s}, ${sy ?? s}) rotate(${r}deg)`;
  if (o !== undefined) el.style.opacity = String(clamp(o));
}
/** Pencil write-on: letters arrive one after another, a little rotated, and settle. */
function writeOn(chars, t, start, dur, { lift = 22 } = {}) {
  const step = dur / Math.max(1, chars.length);
  chars.forEach((c, i) => {
    const p = range(t, start + i * step, start + i * step + 0.2, ease.outCubic);
    c.style.opacity = String(p);
    c.style.transform = `translateY(${(1 - p) * lift}px) rotate(${(1 - p) * -9}deg) scale(${0.82 + 0.18 * p})`;
  });
}
/** A block's life: hidden before `from`, whipped up and out from `out`. Line boil while it's on screen. */
function block(el, t, from, out, channel) {
  const gone = range(t, out, out + 0.32, ease.inCubic);
  const on = t >= from - 0.01 && t < out + 0.35;
  el.style.visibility = on ? "visible" : "hidden";
  put(el, { x: OE.boil(t, channel, 1.6), y: OE.boil(t, channel + 7, 1.6) - gone * 760, o: 1 - gone, r: -gone * 4 });
}

// ── build ─────────────────────────────────────────────────────────────────────────────────────────────────────
const cam = $("#cam");
const hook = { el: $("#hook"), l1: OE.split($("#hook1")), l2: [...OE.split($("#h2a")), ...OE.split($("#h2b"))], ul: [$("#ul1"), $("#ul2")] };
const rewrite = { el: $("#rewrite"), l1: OE.split($("#rw1")), l2: OE.split($("#rw2")), x: [$("#x1"), $("#x2")] };
const change = { el: $("#change"), l1: $("#ch1"), l2: $("#ch2") };
const scan = { el: $("#scan"), l1: OE.split($("#sc1")), l2: OE.split($("#sc2")) };
const noRetype = { el: $("#noretype"), l1: $("#nr1"), l2: $("#nr2") };
const slash = { el: $("#slash"), l1: OE.split($("#sl1")), l2: OE.split($("#sl2")) };

const SVGNS = "http://www.w3.org/2000/svg";
const NOTE_X = [200, 330, 460, 560, 680, 800];
const notes = CUE.sing.map(([, , y], i) => {
  const g = document.createElementNS(SVGNS, "g");
  const head = document.createElementNS(SVGNS, "ellipse");
  head.setAttribute("rx", "16");
  head.setAttribute("ry", "11");
  head.setAttribute("transform", "rotate(-20)");
  const stem = document.createElementNS(SVGNS, "path");
  stem.setAttribute("d", "M14 -4 V -72");
  g.append(stem, head);
  $("#notes").append(g);
  return { g, x: NOTE_X[i], y0: y, y1: CUE.sing2[i][2] };
});
const staffLines = $$("#staff path");
const chordEls = $$(".chord");
const hls = $$(".hl");
const pens = $$(".pen");
const zigzags = $$("#erase path");
const pills = $$(".pill");
const pillX = Object.fromEntries(pills.map((p) => [p.textContent.trim(), p.offsetLeft + p.offsetWidth / 2 - 64]));
const capo = $("#capo");
const end = { el: $("#end"), name: OE.split($("#name")), promise: OE.split($("#promise")), cta: $("#cta"), ring: $("#ctaring"), notice: $("#notice"), logo: ["#lg1", "#lg2", "#lg3", "#lg4"].map((s) => $(s)) };

function chordAt(t, i) {
  let key = "G";
  let prev = "G";
  let start = -1;
  for (let k = 1; k < KEY_CHANGES.length; k++) {
    const s = KEY_CHANGES[k][0] + i * 0.045;
    if (t >= s) {
      prev = KEY_CHANGES[k - 1][1];
      key = KEY_CHANGES[k][1];
      start = s;
    }
  }
  if (start < 0) return { text: CHARTS.G[i], angle: 0, y: 0 };
  const local = t - start;
  if (local < 0.12) return { text: CHARTS[prev][i], angle: (local / 0.12) * 90, y: -local * 60 };
  return { text: CHARTS[key][i], angle: spring(local, 0.12, -90, 0, { freq: 2.6, damping: 0.5 }), y: spring(local, 0.12, -8, 0, { freq: 2.6, damping: 0.5 }) };
}
const keyAt = (t) => KEY_CHANGES.reduce((k, [at, key]) => (t >= at ? key : k), "G");

// ── frame ─────────────────────────────────────────────────────────────────────────────────────────────────────
OE.onFrame((t) => {
  // Camera: a push onto the stand from the first frame, a slow drift, a punch and a shake when the capo lands.
  const open = tween(t, [[0, 1.16], [2.4, 1, ease.outCubic]]);
  const punch = t >= CUE.clamp ? spring(t, CUE.clamp, 1.08, 1, { freq: 1.3, damping: 0.5 }) : 1;
  const hit = OE.shake(t, CUE.clamp, { amp: 28, dur: 0.5 });
  const hit2 = OE.shake(t, CUE.noRetype, { amp: 9, dur: 0.25 });
  const pull = tween(t, [[CUE.end - 0.2, 1], [CUE.end + 1, 0.97]]);
  cam.style.transform = `translate(${noise(t * 0.35, 1) * 10 + hit.x + hit2.x}px, ${noise(t * 0.3, 2) * 12 + hit.y + hit2.y}px) scale(${open * punch * pull}) rotate(${noise(t * 0.22, 3) * 0.35 + hit.r}deg)`;

  // Hook.
  block(hook.el, t, 0, CUE.hookOut, 1);
  writeOn(hook.l1, t, CUE.hook1, 0.75);
  writeOn(hook.l2, t, CUE.hook2, 0.55);
  OE.draw(hook.ul[0], range(t, CUE.underline, CUE.underline + 0.22, ease.outCubic));
  OE.draw(hook.ul[1], range(t, CUE.underline + 0.2, CUE.underline + 0.42, ease.outCubic));

  // Rewriting by hand, then crossed out.
  block(rewrite.el, t, CUE.rewrite, CUE.silence + 1.5, 2);
  writeOn(rewrite.l1, t, CUE.rewrite, 0.6);
  writeOn(rewrite.l2, t, CUE.rewrite2 + 0.3, 0.7);
  OE.draw(rewrite.x[0], range(t, CUE.crossOut, CUE.crossOut + 0.16, ease.outQuad));
  OE.draw(rewrite.x[1], range(t, CUE.crossOut + 0.14, CUE.crossOut + 0.3, ease.outQuad));
  rewrite.el.style.opacity = String((1 - range(t, CUE.silence + 1.5, CUE.silence + 1.82, ease.inCubic)) * (t > CUE.crossOut + 0.3 ? 0.55 : 1));

  // Change the key (the drop), then the scan, then no retyping, then slash chords.
  block(change.el, t, CUE.change, CUE.changeOut, 3);
  put(change.l1, { y: spring(t, CUE.change, 260, 0, { freq: 2.4, damping: 0.6 }), o: range(t, CUE.change, CUE.change + 0.08) });
  put(change.l2, { y: spring(t, CUE.change2, 260, 0, { freq: 2.4, damping: 0.6 }), o: range(t, CUE.change2, CUE.change2 + 0.08), r: spring(t, CUE.change2, -6, -1.5, { freq: 2, damping: 0.5 }) });
  block(scan.el, t, CUE.scan, CUE.scanOut + 0.15, 4);
  writeOn(scan.l1, t, CUE.scan, 0.45);
  writeOn(scan.l2, t, CUE.scan + 0.6, 0.55);
  block(noRetype.el, t, CUE.noRetype, CUE.noRetypeOut, 5);
  put(noRetype.l1, { s: spring(t, CUE.noRetype, 1.6, 1, { freq: 2.6, damping: 0.55 }), o: range(t, CUE.noRetype, CUE.noRetype + 0.06) });
  put(noRetype.l2, { s: spring(t, CUE.noRetype + 0.3, 1.6, 1, { freq: 2.6, damping: 0.55 }), o: range(t, CUE.noRetype + 0.3, CUE.noRetype + 0.36), r: -1.5 });
  block(slash.el, t, CUE.slash, CUE.slashOut, 6);
  writeOn(slash.l1, t, CUE.slash, 0.5);
  writeOn(slash.l2, t, CUE.slash + 0.6, 0.4);

  // The sung line: staff, notes in G (the last under her range), then a whole step up onto it.
  const melodyOut = range(t, CUE.end - 0.25, CUE.end + 0.2, ease.inCubic);
  $("#melody").style.opacity = String(1 - melodyOut);
  staffLines.forEach((p, i) => OE.draw(p, range(t, 2.1 + i * 0.05, 2.5 + i * 0.05, ease.outCubic)));
  notes.forEach((n, i) => {
    const [at] = CUE.sing[i];
    const pop = t < at ? 0 : spring(t, at, 0, 1, { freq: 3, damping: 0.45 });
    const sung = CUE.sing2[i][0];
    const bump = t >= sung ? 1 + 0.25 * Math.exp(-(t - sung) * 8) : 1;
    const y = springs(t, [[0, n.y0], [CUE.clamp + 0.1 + i * 0.05, n.y1]], { freq: 2.4, damping: 0.55 });
    n.g.setAttribute("transform", `translate(${n.x + OE.boil(t, 20 + i, 1.2)} ${y}) scale(${pop * bump})`);
  });
  $("#led1").style.opacity = String(range(t, CUE.sing[4][0], CUE.sing[4][0] + 0.1));
  $("#led2").style.opacity = String(range(t, CUE.sing[5][0], CUE.sing[5][0] + 0.1) * (1 - range(t, CUE.clamp + 0.2, CUE.clamp + 0.5)));
  OE.draw($("#range"), range(t, CUE.tooLow - 0.2, CUE.tooLow + 0.15, ease.outCubic));
  OE.draw($("#check"), range(t, CUE.check, CUE.check + 0.25, ease.outCubic));
  const tooLow = $("#toolow");
  const tl = range(t, CUE.tooLow, CUE.tooLow + 0.25, ease.outCubic);
  put(tooLow, { x: OE.boil(t, 30, 1.5), y: (1 - tl) * 20 + melodyOut * -200, r: -3, o: tl * (t > CUE.rewrite && t < CUE.check ? 0.5 : 1) * (1 - melodyOut) });
  OE.draw($("#arrowp"), range(t, CUE.tooLow + 0.1, CUE.tooLow + 0.4, ease.outCubic));
  $("#arrow").style.opacity = String((t > CUE.rewrite && t < CUE.check ? 0.5 : 1) * (1 - melodyOut));
  OE.draw($("#strikep"), range(t, CUE.check + 0.05, CUE.check + 0.25, ease.outQuad));
  $("#strike").style.opacity = String(1 - melodyOut);

  // The chart: slides onto the stand, highlights the chords as they're played, gets scribbled on, then every chord
  // flips to the new key (down the bars, a 16th note apart), and drops away for the end card.
  const chartIn = spring(t, 0, 160, 0, { freq: 1.6, damping: 0.7 });
  const chartOut = range(t, CUE.end - 0.25, CUE.end + 0.35, ease.inCubic);
  const thud = t >= CUE.clamp ? spring(t, CUE.clamp, 26, 0, { freq: 3, damping: 0.4 }) : 0;
  put($("#chart"), { y: chartIn + thud + chartOut * 1500, r: -1.2 + noise(t * 0.2, 9) * 0.3 + chartOut * 12 });
  chordEls.forEach((el, i) => {
    const c = chordAt(t, i);
    if (el.textContent !== c.text) el.textContent = c.text;
    el.style.transform = `translateY(${c.y}px) rotateX(${c.angle}deg)`;
  });
  hls.forEach((el, i) => {
    const first = i < 4 ? range(t, CUE.highlight[i], CUE.highlight[i] + 0.14, ease.outCubic) * (1 - range(t, CUE.rewrite, CUE.rewrite + 0.3)) : 0;
    const again = i < 4 ? range(t, CUE.sing2[[0, 1, 2, 4][i]][0], CUE.sing2[[0, 1, 2, 4][i]][0] + 0.14, ease.outCubic) * (1 - range(t, CUE.noRetype, CUE.noRetype + 0.3)) : 0;
    el.style.transform = `scaleX(${Math.max(first, again)})`;
  });
  const penOff = 1 - range(t, CUE.clamp + 0.05, CUE.clamp + 0.3);
  pens.forEach((el, i) => {
    const p = range(t, CUE.erase[i] + 0.22, CUE.erase[i] + 0.42, ease.outCubic);
    put(el, { x: OE.boil(t, 40 + i, 1.5), y: (1 - p) * 14, r: -6, o: p * penOff });
  });
  zigzags.slice(0, 3).forEach((p, i) => {
    OE.draw(p, range(t, CUE.erase[i], CUE.erase[i] + 0.24, ease.outQuad));
    p.style.opacity = String(penOff);
  });
  const slashOff = 1 - range(t, CUE.slashOut - 0.2, CUE.slashOut + 0.1);
  OE.draw($("#circ1"), range(t, CUE.slash + 0.15, CUE.slash + 0.45, ease.outCubic));
  OE.draw($("#circ2"), range(t, CUE.slash + 0.45, CUE.slash + 0.75, ease.outCubic));
  $("#circ1").style.opacity = $("#circ2").style.opacity = String(slashOff);
  const key = keyAt(t);
  const badge = $("#keyname");
  if (badge.textContent !== key) badge.textContent = key;
  const lastChange = KEY_CHANGES.reduce((a, [at]) => (t >= at ? at : a), -10);
  put(badge, { s: t - lastChange < 1 ? spring(t, lastChange, 1.5, 1, { freq: 3, damping: 0.45 }) : 1 });
  // The key picker: a red pencil ring that jumps to each key a beat before the chords move.
  const pick = $("#pick");
  OE.draw(pick.querySelector("ellipse"), range(t, CUE.noRetype + 0.2, CUE.noRetype + 0.5, ease.outCubic));
  const px = springs(t, [[0, pillX.A], ...CUE.keys.map(([at, k]) => [at - 0.12, pillX[k]])], { freq: 3, damping: 0.6 });
  put(pick, { x: px, r: OE.boil(t, 50, 2), o: 1 - range(t, CUE.slashOut - 0.2, CUE.slashOut) });

  // The capo: hovers in during the silence, lifts (anticipation), slams onto the chart on the downbeat, stays
  // clamped, and at the end flies onto the logo's neck.
  let cy;
  let squash = 1;
  if (t < CUE.capoLift) cy = t < CUE.capoIn ? -400 : spring(t, CUE.capoIn, -400, 720, { freq: 1.1, damping: 0.55 });
  else if (t < CUE.clamp - 0.15) cy = lerp(720, 650, range(t, CUE.capoLift, CUE.clamp - 0.15, ease.outCubic));
  else if (t < CUE.clamp) cy = lerp(650, 902, range(t, CUE.clamp - 0.15, CUE.clamp, ease.inCubic));
  else {
    cy = 902;
    squash = spring(t, CUE.clamp, 0.78, 1, { freq: 3.2, damping: 0.4 });
  }
  const fly = range(t, CUE.end + 0.05, CUE.end + 0.75, ease.inOutCubic);
  const arc = Math.sin(fly * Math.PI) * -160;
  const capoSway = t < CUE.clamp ? noise(t * 0.9, 60) * 3 : 0;
  put(capo, {
    x: lerp(0, 31, fly),
    y: lerp(cy, 302, fly) + arc,
    sx: lerp(1, 0.21, fly),
    sy: lerp(squash * (t > CUE.capoLift && t < CUE.clamp ? 1.05 : 1), 0.21, fly),
    r: lerp(capoSway, -9.5, fly),
  });

  // End card: the same paper. Logo drawn in ink under the capo, the name, the promise in pencil, the button
  // circled in red pencil, the notice. The button breathes with the beat.
  end.el.style.visibility = t >= CUE.end - 0.05 ? "visible" : "hidden";
  end.logo.forEach((p, i) => OE.draw(p, range(t, CUE.end + 0.35 + i * 0.12, CUE.end + 0.85 + i * 0.12, ease.outCubic)));
  end.name.forEach((c, i) => {
    const at = CUE.name + i * 0.04;
    c.style.opacity = String(range(t, at, at + 0.06));
    c.style.transform = `translateY(${spring(t, at, 120, 0, { freq: 2.6, damping: 0.55 })}px)`;
  });
  writeOn(end.promise, t, CUE.promise, 0.6);
  const ctaIn = t < CUE.button ? 0 : spring(t, CUE.button, 0.5, 1, { freq: 2.8, damping: 0.5 });
  put(end.cta, { s: ctaIn * (1 + 0.025 * grid.pulse(t, { decay: 0.35 }) * (t > CUE.notice ? 1 : 0)), o: range(t, CUE.button, CUE.button + 0.08) });
  OE.draw(end.ring, range(t, CUE.ring, CUE.ring + 0.45, ease.outCubic));
  const ni = range(t, CUE.notice, CUE.notice + 0.3, ease.outCubic);
  end.notice.style.opacity = String(ni);
  end.notice.style.transform = `translate(-50%, ${(1 - ni) * 40}px)`;
});
