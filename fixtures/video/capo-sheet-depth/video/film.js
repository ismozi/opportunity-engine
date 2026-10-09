// Capo Sheet — midnight at the stand. A depth-diorama film on oe/fx.js: the camera drifts into a church at night
// (a generated still with its depth map), the chart's chords are rewritten in pencil, and on the drop a brass capo
// gathers out of the lamp's dust and clamps on: every chord flips to the new key. Every time comes from OE.music.
import { THREE, stage, texture, imagePlane, particles, post, frameAt } from "./oe/fx.js";

OE.define({ duration: 20 });

// ----- The cut list, read from the music it got (the plan's times when there is no track). -----
const M = OE.music;
const at = (name, planned) => (M ? M.section(name).start : planned);
const T = { pressure: at("pressure", 4.4), drop: at("drop", 9.4), end: at("end", 16.2) };
const beat = 60 / (M ? M.bpm : 96);
// The clamp lands on the first downbeat after the capo has had time to gather (or a bar into the drop).
T.clamp = M ? (M.downbeats.find((b) => b >= T.drop + 1.2) ?? T.drop + 4 * beat) : T.drop + 4 * beat;
window.CUTS = T;

// ----- The world: the church in depth, and the capo as dust. -----
const st = stage({ fov: 40, background: "#0d1626", z: 0 });
const standTex = texture("assets/stand.jpg");
const standDepth = texture("assets/stand.depth.png", { color: false });
const stand = imagePlane(standTex, { depth: standDepth, amount: 0.55, width: 2.4, segments: 200 });
st.scene.add(stand);

const capoTex = texture("assets/capo.cutout.png");
const capo = particles(capoTex, { columns: 190, width: 0.42, size: 0.0032, amount: 0, spread: 0.9 });
capo.material.uniforms.uStagger.value = 1;
capo.material.uniforms.uDir.value.set(0, 0.25, -0.3);
st.camera.add(capo);
st.scene.add(st.camera);

const fx = post(st, { bloom: 0.55, bloomThreshold: 0.62, bloomRadius: 1.4, grain: 0.32, vignette: 0.55, chroma: 1.2, saturation: 1.05, exposure: 0.9 });

// ----- Text layers. -----
const $ = (id) => document.getElementById(id);
const els = { hook: $("hook"), h1: $("h1"), h2: $("h2"), chart: $("chart"), retype: $("retype"), promise: $("promise"), end: $("end"), shade: $("shade"), key: $("key") };
const bars = [...document.querySelectorAll("#chart .bar")];
const ends = ["name", "tag", "cta", "notice"].map($);

/** In at a (rising from below on a spring), out at b (lifting away): opacity and transform for a text block. */
function block(el, t, a, b, rise = 70) {
  const inP = OE.spring(t, a, 0, 1, { freq: 2.4, damping: 0.8 });
  const outP = b === null ? 0 : OE.range(t, b, b + 0.3, OE.ease.inCubic);
  el.style.opacity = t < a ? 0 : Math.max(0, Math.min(1, OE.range(t, a, a + 0.25) - outP));
  el.style.transform = `translateY(${(1 - inP) * rise - outP * 60}px)`;
}
/** Pencil writing: a left-to-right reveal. */
const write = (el, p) => (el.style.clipPath = `inset(-20% ${(1 - OE.clamp(p)) * 100}% -20% 0)`);

OE.onFrame((t) => {
  const cam = st.camera;
  const view = frameAt(cam, 2);

  // Camera: always drifting in, an orbit once the band enters, a punch and a shake on the clamp, a lift for the end.
  const drift = OE.tween(t, [[0, 4.6], [T.drop, 3.25, OE.ease.inOutCubic], [T.end, 2.9, OE.ease.inOutCubic], [20, 3.15, OE.ease.inOutCubic]]);
  const punch = OE.spring(t, T.clamp, 0, 1, { freq: 3, damping: 0.45 }) * (t < T.end ? 1 : 0);
  const orbit = OE.range(t, T.drop, T.end, OE.ease.inOutCubic);
  const shake = OE.shake(t, T.clamp, { amp: 22, dur: 0.45 });
  const px = view.width / OE.width;
  cam.position.set(Math.sin(t * 0.45) * 0.06 + Math.sin(orbit * Math.PI) * 0.32 + shake.x * px, 0.05 + Math.cos(t * 0.37) * 0.04 + shake.y * px - OE.range(t, T.end, 20) * 0.12, drift - punch * 0.25);
  cam.lookAt(Math.sin(orbit * Math.PI) * 0.1, -0.05, 0);
  cam.rotation.z += shake.r * 0.004;

  // The church breathes with the music: dim and muffled before the drop, lit by the band after it.
  const lit = OE.range(t, T.clamp - 0.1, T.clamp + 0.6);
  const low = M ? M.band(t, "low") : 0.4;
  const u = stand.material.uniforms;
  u.uBrightness.value = 0.62 + 0.2 * OE.range(t, 0, 2) + lit * (0.18 + 0.22 * low) - OE.range(t, T.drop - 0.9, T.drop) * 0.25 * (1 - lit);
  u.uAmount.value = 0.55 + lit * 0.18 * (M ? M.bass(t) : 0.5);
  u.uTime.value = t;
  u.uRipple.value = 0.05 * Math.exp(-Math.max(0, t - T.clamp) * 3) * (t >= T.clamp ? 1 : 0);

  // The capo: dust in the light until the drop, gathering in a wave from the centre, whole on the clamp.
  const gather = OE.range(t, T.drop - 0.2, T.clamp, OE.ease.inOutCubic);
  const c = capo.material.uniforms;
  c.uDisperse.value = 1 - gather;
  c.uTime.value = t;
  c.uOpacity.value = OE.range(t, 0.2, 1.4) * (0.35 + 0.65 * OE.range(t, T.drop - 0.6, T.drop + 0.4));
  c.uBrightness.value = 1 + 0.5 * (M ? M.pulse(t, 5) : 0) * lit;
  // Over the chart's top edge on the clamp; up above the name on the end card.
  const yScreen = OE.tween(t, [[0, 820], [T.end, 860], [T.end + 0.8, 560, OE.ease.outCubic]]);
  capo.position.set(0, (0.5 - yScreen / OE.height) * view.height, -2);
  capo.rotation.z = OE.lerp(-0.5, -0.12, gather) + OE.range(t, T.end, T.end + 0.8, OE.ease.outCubic) * 0.12;
  const s = 1 + punch * 0.06;
  capo.scale.set(s, s, s);

  // Post: a flash and chroma burst on the clamp, the grain alive throughout.
  const flash = t >= T.clamp ? Math.exp(-(t - T.clamp) * 5) : 0;
  fx.set({
    exposure: 0.9 + 0.08 * OE.range(t, 0, 1.5) + flash * 0.9,
    chroma: 1.2 + flash * 9 + (M ? M.high(t) * 1.5 * lit : 0),
    bloom: 0.5 + flash * 1.2 + lit * 0.25 * low,
  });
  st.render(t);

  // ----- Words. -----
  block(els.hook, t, 0.1, T.pressure - 0.45);
  write(els.h1, OE.range(t, 0.1, 0.8));
  write(els.h2, OE.range(t, 0.9, 1.7));

  // The chart rises at once, gets rewritten in pencil, flips on the clamp, and drops away for the end card.
  const chartIn = OE.spring(t, 0.5, 0, 1, { freq: 2, damping: 0.85 });
  const chartOut = OE.range(t, T.end - 0.1, T.end + 0.25, OE.ease.inCubic);
  els.chart.style.opacity = Math.min(OE.range(t, 0.5, 0.9), 1 - chartOut);
  els.chart.style.transform = `perspective(1400px) translateY(${(1 - chartIn) * 220 + chartOut * 700}px) rotateX(${(1 - chartIn) * 18 + punch * 4}deg) scale(${1 + punch * 0.03})`;
  bars.forEach((bar, i) => {
    const pen = bar.querySelector(".pen");
    const old = bar.querySelector(".old");
    const neu = bar.querySelector(".new");
    const penAt = T.pressure + 0.5 + i * 2 * beat;
    if (pen) {
      write(pen, OE.range(t, penAt, penAt + 0.45));
      pen.style.opacity = 1 - OE.range(t, T.clamp - 0.05, T.clamp + 0.1);
    }
    const flip = OE.range(t, T.clamp + i * (beat / 4), T.clamp + i * (beat / 4) + 0.22, OE.ease.outCubic);
    old.style.opacity = (pen ? 1 - 0.55 * OE.range(t, penAt, penAt + 0.3) : 1) * (1 - flip);
    old.style.transform = `rotateX(${flip * 90}deg)`;
    neu.style.opacity = flip;
    neu.style.transform = `rotateX(${(1 - flip) * -90}deg)`;
  });
  els.key.textContent = t >= T.clamp ? "A" : "G";

  block(els.retype, t, T.pressure + 0.25, T.drop - 0.7);
  block(els.promise, t, T.clamp + 0.45, T.end - 0.45, 90);

  // The end card: same light, the capo above the name.
  els.end.style.opacity = t >= T.end - 0.05 ? 1 : 0;
  ends.forEach((el, i) => {
    const p = OE.spring(t, T.end + 0.25 + i * (beat / 2), 0, 1, { freq: 2.6, damping: 0.78 });
    el.style.opacity = OE.clamp(OE.range(t, T.end + 0.25 + i * (beat / 2), T.end + 0.5 + i * (beat / 2)));
    el.style.transform = `translateY(${(1 - p) * 60}px)`;
  });
  els.shade.style.background = `linear-gradient(180deg, rgba(5,8,16,${0.55 + OE.range(t, T.end - 0.2, T.end + 0.4) * 0.25}) 0%, rgba(5,8,16,${OE.range(t, T.end - 0.2, T.end + 0.4) * 0.55}) 50%, rgba(5,8,16,${0.5 + OE.range(t, T.end - 0.2, T.end + 0.4) * 0.3}) 100%)`;
});
