"use strict";
/*
 * oe/video.js: the runtime of a motion-video composition (Opportunity Engine). Loaded before the composition's own
 * scripts. The renderer drives it in headless Chromium: it seeks the timeline frame by frame and captures each frame,
 * then renders the soundtrack in an OfflineAudioContext. A frame depends only on its time:
 * - CSS animations and transitions are paused and set to the frame's time (all run on one timeline from 0 s);
 * - functions registered with OE.onFrame(fn) get the time in seconds for anything computed (counters, canvas, SVG);
 * - Math.random is seeded and the clocks are frozen, so two renders are identical.
 * Without the renderer (opened in a browser) it plays the timeline in real time, without sound, for a quick look.
 */
(() => {
  /*OE_CONFIG*/ const CONFIG = { width: 1080, height: 1920, fps: 30, url: null, music: null, sounds: {}, assets: {} };

  // Seeded randomness (mulberry32) and frozen clocks.
  let seed = 0x5eed1234;
  const random = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  Math.random = random;
  let now = 0;
  const wallClock = Date.now;
  const EPOCH = Date.UTC(2026, 0, 1);
  Date.now = () => EPOCH + now * 1000;
  performance.now = () => now * 1000;

  const frameHooks = [];
  /** Promises the first frame waits for (textures, images): OE.ready(p). */
  const readyList = [];
  /** Generated sound effects (16-bit PCM from the renderer), by name: S.sample(t, name). */
  let samplePcm = {};
  let scoreFn = null;
  let duration = null;
  let motionBlur = 1;

  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v));
  const lerp = (a, b, p) => a + (b - a) * p;
  const ease = {
    linear: (p) => p,
    inQuad: (p) => p * p,
    outQuad: (p) => 1 - (1 - p) * (1 - p),
    inOutQuad: (p) => (p < 0.5 ? 2 * p * p : 1 - Math.pow(-2 * p + 2, 2) / 2),
    inCubic: (p) => p * p * p,
    outCubic: (p) => 1 - Math.pow(1 - p, 3),
    inOutCubic: (p) => (p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2),
    outQuart: (p) => 1 - Math.pow(1 - p, 4),
    inOutQuart: (p) => (p < 0.5 ? 8 * p ** 4 : 1 - Math.pow(-2 * p + 2, 4) / 2),
    outExpo: (p) => (p >= 1 ? 1 : 1 - Math.pow(2, -10 * p)),
    inOutExpo: (p) => (p <= 0 ? 0 : p >= 1 ? 1 : p < 0.5 ? Math.pow(2, 20 * p - 10) / 2 : (2 - Math.pow(2, -20 * p + 10)) / 2),
    outBack: (p) => 1 + 2.70158 * Math.pow(p - 1, 3) + 1.70158 * Math.pow(p - 1, 2),
    outElastic: (p) => (p <= 0 ? 0 : p >= 1 ? 1 : Math.pow(2, -10 * p) * Math.sin((p * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1),
  };
  /** Progress of t through [a, b], 0..1, eased. */
  const range = (t, a, b, fn = ease.linear) => fn(clamp((t - a) / (b - a)));
  /** Smooth value noise in -1..1 (seeded, stable per channel). */
  const noise = (x, channel = 0) => {
    const h = (n) => {
      const s = Math.sin(n * 127.1 + channel * 311.7) * 43758.5453;
      return s - Math.floor(s);
    };
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(h(i), h(i + 1), u) * 2 - 1;
  };

  // ---------------------------------------------------------------------------------------------------------------
  // Motion helpers. All are pure functions of time, so seeking anywhere gives the same frame.
  // ---------------------------------------------------------------------------------------------------------------
  /**
   * A damped spring released at `at`, moving from → to (closed-form step response). freq: oscillations per second
   * (higher is snappier); damping: 1 = no overshoot, 0.7 = a small one, 0.4 = bouncy.
   */
  function spring(t, at, from, to, { freq = 2.2, damping = 0.72 } = {}) {
    const tau = t - at;
    if (!(tau > 0)) return from;
    const w = 2 * Math.PI * freq;
    const z = Math.max(0.05, damping);
    let x;
    if (z >= 1) x = (1 + w * tau) * Math.exp(-w * tau);
    else {
      const wd = w * Math.sqrt(1 - z * z);
      x = Math.exp(-z * w * tau) * (Math.cos(wd * tau) + ((z * w) / wd) * Math.sin(wd * tau));
    }
    return to + (from - to) * x;
  }
  /**
   * A value that springs to a new target at each key: keys = [[t0, v0], [t1, v1], …] (v0 is the value before t1).
   * It is the sum of one spring per change, so a change in mid-flight carries its momentum.
   */
  function springs(t, keys, opts) {
    if (!keys.length) return 0;
    let v = keys[0][1];
    for (let i = 1; i < keys.length; i++) v += spring(t, keys[i][0], 0, keys[i][1] - keys[i - 1][1], opts);
    return v;
  }
  /** Keyframes: keys = [[t, value], …] with an easing per segment (the default, or a function as the 3rd item of the key it moves to). */
  function tween(t, keys, fn = ease.inOutCubic) {
    if (!keys.length) return 0;
    if (t <= keys[0][0]) return keys[0][1];
    for (let i = 1; i < keys.length; i++) {
      const [t1, v1, f] = keys[i];
      const [t0, v0] = keys[i - 1];
      if (t < t1) return lerp(v0, v1, (f || fn)(clamp((t - t0) / Math.max(1e-6, t1 - t0))));
    }
    return keys[keys.length - 1][1];
  }
  /** A tempo grid: g.at(bar, beat), g.index(t) (beats since the offset), g.phase(t) (0..1 in the beat), g.pulse(t) (1 on each beat, decaying). */
  function grid(bpm, { offset = 0, beatsPerBar = 4 } = {}) {
    const beat = 60 / bpm;
    return {
      bpm,
      beat,
      bar: beat * beatsPerBar,
      at: (bar, b = 0) => offset + (bar * beatsPerBar + b) * beat,
      index: (t) => Math.floor((t - offset) / beat + 1e-6),
      phase: (t) => {
        const x = (t - offset) / beat;
        return x - Math.floor(x);
      },
      /** 1 on every `every`-th beat, falling off exponentially (decay = seconds to ~5%). 0 before the offset. */
      pulse: (t, { decay = 0.25, every = 1 } = {}) => {
        if (t < offset) return 0;
        const period = beat * every;
        const since = (t - offset) % period;
        return Math.exp((-3 * since) / decay);
      },
    };
  }
  /** Progress (0..1) of the i-th item of a staggered entrance. */
  const stagger = (t, start, i, { step = 0.06, dur = 0.5, fn = ease.outCubic } = {}) => range(t, start + i * step, start + i * step + dur, fn);
  /** Where t is in a scene: { on, p (0..1 through it), local (seconds since it began) }. */
  const scene = (t, from, to) => ({ on: t >= from && t < to, p: clamp((t - from) / (to - from)), local: t - from });
  /** Time stepped to a lower frame rate, for stop-motion and hand-drawn feels: OE.steps(t, 12) moves "on twos". */
  const steps = (t, fps = 12) => Math.floor(t * fps + 1e-6) / fps;
  /** Hand-drawn line boil: a jitter in -amp..amp that holds for 1/fps s, then jumps (seeded per channel). */
  const boil = (t, channel = 0, amp = 2, fps = 8) => {
    const s = Math.sin((Math.floor(t * fps + 1e-6) + 1) * 12.9898 + channel * 78.233) * 43758.5453;
    return ((s - Math.floor(s)) * 2 - 1) * amp;
  };
  /** A decaying shake that starts at `at`: { x, y, r } offsets in px and degrees. */
  function shake(t, at, { amp = 18, dur = 0.35, freq = 26 } = {}) {
    const tau = t - at;
    if (tau < 0 || tau > dur) return { x: 0, y: 0, r: 0 };
    const k = Math.pow(1 - tau / dur, 2) * amp;
    return { x: noise(tau * freq, 11) * k, y: noise(tau * freq, 23) * k, r: noise(tau * freq, 37) * k * 0.08 };
  }
  /** An independent seeded generator (mulberry32): OE.seeded(42)() → 0..1, the same sequence on every render. */
  function seeded(s) {
    let a = s | 0;
    return () => {
      a = (a + 0x6d2b79f5) | 0;
      let r = Math.imul(a ^ (a >>> 15), 1 | a);
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r;
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
    };
  }
  /** Mixes two colors ("#rgb", "#rrggbb" or "rgb(…)") → "rgb(r, g, b)". */
  function mix(a, b, p) {
    const parse = (c) => {
      const s = String(c).trim();
      if (s[0] === "#") {
        const h = s.length === 4 ? s.slice(1).split("").map((x) => x + x).join("") : s.slice(1, 7);
        return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16));
      }
      const m = s.match(/[\d.]+/g);
      if (!m || m.length < 3) throw new Error(`OE.mix: not a color: ${c}`);
      return m.slice(0, 3).map(Number);
    };
    const [x, y] = [parse(a), parse(b)];
    return `rgb(${x.map((v, i) => Math.round(lerp(v, y[i], clamp(p)))).join(", ")})`;
  }
  /**
   * Splits an element's text into spans, one per character ("chars") or word ("words"), and returns them (call it
   * once, when the script loads, not inside onFrame). Spaces stay text, so the words still read as words. Calling it
   * again on the same element returns the same spans.
   */
  function split(el, by = "chars") {
    if (!el) throw new Error("OE.split: no element");
    if (el.__oeSplit) return el.__oeSplit;
    const text = el.textContent;
    el.textContent = "";
    const out = [];
    const parts = text.split(/(\s+)/);
    for (const part of parts) {
      if (!part) continue;
      if (/^\s+$/.test(part)) {
        el.append(part);
        continue;
      }
      if (by === "words") {
        const s = document.createElement("span");
        s.className = "oe-word";
        s.style.display = "inline-block";
        s.textContent = part;
        el.append(s);
        out.push(s);
      } else {
        const w = document.createElement("span");
        w.className = "oe-word";
        w.style.display = "inline-block";
        w.style.whiteSpace = "nowrap";
        for (const ch of part) {
          const s = document.createElement("span");
          s.className = "oe-char";
          s.style.display = "inline-block";
          s.textContent = ch;
          w.append(s);
          out.push(s);
        }
        el.append(w);
      }
    }
    el.__oeSplit = out;
    return out;
  }
  /** Draws an SVG path, line, circle… on: p = 0 hidden, 1 fully drawn (stroke-dash). from: 0..1 to erase from the start. */
  function draw(el, p, from = 0) {
    if (!el) return;
    if (el.__oeLen === undefined) el.__oeLen = typeof el.getTotalLength === "function" ? el.getTotalLength() : 1000;
    const len = el.__oeLen;
    const a = clamp(from) * len;
    const b = clamp(p) * len;
    el.style.strokeDasharray = `0 ${a} ${Math.max(0, b - a)} ${len + 1}`;
    el.style.strokeDashoffset = "0";
    // A zero-length dash still paints a dot with round caps: hide the stroke until there is something to draw.
    el.style.visibility = b - a > 0.01 ? "" : "hidden";
  }

  function seek(t) {
    now = t;
    for (const a of document.getAnimations()) {
      a.pause();
      a.currentTime = t * 1000;
    }
    for (const fn of frameHooks) fn(t);
  }

  // ---------------------------------------------------------------------------------------------------------------
  // Sound kit. Everything is scheduled on an OfflineAudioContext at absolute times in seconds.
  // ---------------------------------------------------------------------------------------------------------------
  const NOTE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
  /** "A4" → 440, "F#3", "Bb2"; numbers pass through as Hz. */
  function hz(n) {
    if (typeof n === "number") return n;
    const m = /^([A-Ga-g])([#b]?)(-?\d)$/.exec(String(n).trim());
    if (!m) throw new Error(`OE sound: not a note: ${n}`);
    const semis = NOTE[m[1].toUpperCase()] + (m[2] === "#" ? 1 : m[2] === "b" ? -1 : 0) + (Number(m[3]) + 1) * 12;
    return 440 * Math.pow(2, (semis - 69) / 12);
  }

  function makeKit(ctx) {
    const sr = ctx.sampleRate;
    const noiseBuf = ctx.createBuffer(2, sr * 2, sr);
    for (let c = 0; c < 2; c++) {
      const d = noiseBuf.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = random() * 2 - 1;
    }
    // Master: a gentle glue compressor, then a limiter-ish compressor.
    const glue = ctx.createDynamicsCompressor();
    glue.threshold.value = -14;
    glue.ratio.value = 2.5;
    glue.attack.value = 0.01;
    glue.release.value = 0.2;
    const limit = ctx.createDynamicsCompressor();
    limit.threshold.value = -3;
    limit.knee.value = 0;
    limit.ratio.value = 20;
    limit.attack.value = 0.002;
    limit.release.value = 0.08;
    glue.connect(limit).connect(ctx.destination);
    const master = ctx.createGain();
    master.gain.value = 0.4;
    master.connect(glue);

    // Buses: music (can duck), fx, and a shared reverb.
    const music = ctx.createGain();
    const duckGain = ctx.createGain();
    // The music bus's own low-pass (open by default): S.muffle / S.unmuffle, the "underwater until the drop" move.
    const musicLp = ctx.createBiquadFilter();
    musicLp.type = "lowpass";
    musicLp.frequency.value = 20000;
    musicLp.Q.value = 0.9;
    music.connect(musicLp).connect(duckGain).connect(master);
    const fx = ctx.createGain();
    fx.connect(master);
    const reverb = ctx.createConvolver();
    reverb.buffer = impulse(3.2, 2.6);
    const reverbOut = ctx.createGain();
    reverbOut.gain.value = 0.9;
    reverb.connect(reverbOut).connect(master);

    function impulse(seconds, decay) {
      const len = Math.floor(sr * seconds);
      const buf = ctx.createBuffer(2, len, sr);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        for (let i = 0; i < len; i++) d[i] = (random() * 2 - 1) * Math.pow(1 - i / len, decay);
      }
      return buf;
    }

    /** A gain node routed to a bus with an optional reverb send and stereo pan. */
    const sampleBuffers = {};
    function sampleBuffer(name, reverse) {
      const pcm = samplePcm[name];
      if (!pcm) {
        const names = Object.keys(samplePcm);
        throw new Error(`S.sample: no sound "${name}"${names.length ? ` (this film has ${names.map((n) => `"${n}"`).join(", ")})` : " (this film has no generated sounds)"}`);
      }
      const key = `${name}:${reverse ? 1 : 0}`;
      if (sampleBuffers[key]) return sampleBuffers[key];
      const frames = Math.floor(pcm.samples.length / pcm.channels);
      const buf = ctx.createBuffer(2, Math.max(1, frames), pcm.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        const src = Math.min(c, pcm.channels - 1);
        for (let i = 0; i < frames; i++) d[reverse ? frames - 1 - i : i] = pcm.samples[i * pcm.channels + src] / 32768;
      }
      return (sampleBuffers[key] = buf);
    }

    function voice(bus, { gain = 1, wet = 0, pan = 0 } = {}) {
      const g = ctx.createGain();
      g.gain.value = gain;
      const p = ctx.createStereoPanner();
      p.pan.value = clamp(pan, -1, 1);
      g.connect(p).connect(bus);
      if (wet > 0) {
        const s = ctx.createGain();
        s.gain.value = wet;
        p.connect(s).connect(reverb);
      }
      return g;
    }
    /** Attack/hold/release envelope on a gain param. */
    function env(param, t, { attack = 0.01, hold = 0, release = 0.3, peak = 1, curve = "exp" } = {}) {
      param.setValueAtTime(0.0001, t);
      param.linearRampToValueAtTime(peak, t + attack);
      param.setValueAtTime(peak, t + attack + hold);
      if (curve === "exp") param.exponentialRampToValueAtTime(0.0001, t + attack + hold + release);
      else param.linearRampToValueAtTime(0.0001, t + attack + hold + release);
      return t + attack + hold + release;
    }
    function noiseSrc(t, dur) {
      const s = ctx.createBufferSource();
      s.buffer = noiseBuf;
      s.loop = true;
      s.start(t, random() * 1.5);
      s.stop(t + dur + 0.05);
      return s;
    }
    function osc(type, f, t, dur, detune = 0) {
      const o = ctx.createOscillator();
      o.type = type;
      o.frequency.value = f;
      o.detune.value = detune;
      o.start(t);
      o.stop(t + dur + 0.05);
      return o;
    }
    const filter = (type, f, q = 0.7) => {
      const b = ctx.createBiquadFilter();
      b.type = type;
      b.frequency.value = f;
      b.Q.value = q;
      return b;
    };

    let lpAt = 20000;
    const driveCurve = (k) => {
      const c = new Float32Array(1024);
      for (let i = 0; i < c.length; i++) {
        const x = (i / (c.length - 1)) * 2 - 1;
        c[i] = Math.tanh(k * x) / Math.tanh(k);
      }
      return c;
    };
    let pulse = null;
    const pulseWave = () => {
      if (pulse) return pulse;
      const n = 64;
      const real = new Float32Array(n);
      const imag = new Float32Array(n);
      for (let i = 1; i < n; i++) real[i] = (2 / (i * Math.PI)) * Math.sin(i * Math.PI * 0.25);
      return (pulse = ctx.createPeriodicWave(real, imag));
    };

    const S = {
      ctx,
      hz,
      random,
      buses: { music, fx, master, reverb },
      /** Seconds per beat at a tempo; S.at(bpm, bar, beat) → seconds (bars and beats from 0, 4/4). */
      beat: (bpm) => 60 / bpm,
      at: (bpm, bar, beat = 0) => (bar * 4 + beat) * (60 / bpm),

      /** Warm sustained chord: detuned saws through a slowly opening low-pass. */
      pad(t, dur, notes, { gain = 0.08, cutoff = 1400, attack = 0.8, release = 1.2, wet = 0.5, open = 1.6 } = {}) {
        const out = voice(music, { gain, wet });
        const lp = filter("lowpass", cutoff / open, 0.5);
        lp.frequency.setValueAtTime(cutoff / open, t);
        lp.frequency.linearRampToValueAtTime(cutoff, t + Math.min(dur, attack * 3));
        const amp = ctx.createGain();
        env(amp.gain, t, { attack, hold: Math.max(0, dur - attack), release, curve: "lin" });
        lp.connect(amp).connect(out);
        notes.forEach((n, i) => {
          for (const d of [-7, 7]) osc("sawtooth", hz(n), t, dur + release, d + (i % 2 ? 3 : -3)).connect(lp);
        });
      },
      /** Felt-piano-like key: soft hammer, harmonic partials with fast-decaying highs. */
      keys(t, note, { gain = 0.22, dur = 2.2, wet = 0.35, pan = 0, bright = 1 } = {}) {
        const f = hz(note);
        const out = voice(music, { gain, wet, pan });
        const lp = filter("lowpass", Math.min(9000, f * 6 * bright + 600), 0.4);
        lp.connect(out);
        [[1, 1, 1], [2, 0.42, 0.55], [3, 0.18, 0.35], [4, 0.09, 0.25], [6, 0.04, 0.15]].forEach(([mult, amp, life]) => {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.004, release: dur * life, peak: amp });
          osc("sine", f * mult * (1 + (mult - 1) * 0.0007), t, dur * life, mult === 1 ? 0 : 2).connect(g).connect(lp);
        });
        const thump = ctx.createGain();
        env(thump.gain, t, { attack: 0.002, release: 0.05, peak: 0.12 });
        noiseSrc(t, 0.08).connect(filter("bandpass", f * 2, 1.2)).connect(thump).connect(lp);
      },
      /** Plucked, bell-ish lead (mallet / kalimba). */
      pluck(t, note, { gain = 0.16, dur = 1.0, wet = 0.3, pan = 0 } = {}) {
        const f = hz(note);
        const out = voice(music, { gain, wet, pan });
        [[1, 1, 1], [4.0, 0.25, 0.25], [2.0, 0.3, 0.5]].forEach(([mult, amp, life]) => {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.002, release: dur * life, peak: amp });
          osc(mult === 1 ? "triangle" : "sine", f * mult, t, dur * life).connect(g).connect(out);
        });
      },
      /** Round sub/bass note. */
      bass(t, note, { gain = 0.28, dur = 0.6, cutoff = 420, wet = 0 } = {}) {
        const out = voice(music, { gain, wet });
        const lp = filter("lowpass", cutoff, 0.8);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.01, hold: dur * 0.6, release: dur * 0.5 });
        lp.connect(g).connect(out);
        osc("sine", hz(note), t, dur * 1.2).connect(lp);
        const tri = ctx.createGain();
        tri.gain.value = 0.35;
        osc("triangle", hz(note) * 2, t, dur * 1.2).connect(tri).connect(lp);
      },
      kick(t, { gain = 0.85, tone = 52, punch = 1 } = {}) {
        const out = voice(music, { gain });
        const o = osc("sine", tone * 3.2, t, 0.6);
        o.frequency.setValueAtTime(tone * 3.2 * punch, t);
        o.frequency.exponentialRampToValueAtTime(tone, t + 0.09);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.002, hold: 0.02, release: 0.38 });
        o.connect(g).connect(out);
        const click = ctx.createGain();
        env(click.gain, t, { attack: 0.001, release: 0.015, peak: 0.25 });
        noiseSrc(t, 0.03).connect(filter("highpass", 2500)).connect(click).connect(out);
      },
      /** Snare / clap: tone + noise body. */
      snare(t, { gain = 0.35, wet = 0.25, clap = false } = {}) {
        const out = voice(music, { gain, wet });
        const n = ctx.createGain();
        if (clap) {
          n.gain.setValueAtTime(0.0001, t);
          [0, 0.012, 0.024].forEach((d) => {
            n.gain.setValueAtTime(0.9, t + d);
            n.gain.exponentialRampToValueAtTime(0.2, t + d + 0.01);
          });
          n.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
        } else env(n.gain, t, { attack: 0.002, release: 0.18 });
        noiseSrc(t, 0.3).connect(filter("bandpass", clap ? 1400 : 2200, 0.8)).connect(n).connect(out);
        if (!clap) {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.002, release: 0.09, peak: 0.6 });
          const o = osc("triangle", 210, t, 0.12);
          o.frequency.exponentialRampToValueAtTime(150, t + 0.08);
          o.connect(g).connect(out);
        }
      },
      hat(t, { gain = 0.08, open = false, pan = 0.15 } = {}) {
        const out = voice(music, { gain, pan });
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.001, release: open ? 0.25 : 0.045 });
        noiseSrc(t, 0.3).connect(filter("highpass", 7500)).connect(g).connect(out);
      },
      shaker(t, { gain = 0.05, pan = -0.2 } = {}) {
        const out = voice(music, { gain, pan });
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.02, release: 0.07, curve: "lin" });
        noiseSrc(t, 0.12).connect(filter("bandpass", 6000, 1.5)).connect(g).connect(out);
      },
      /** Air moving past: band-passed noise sweeping from → to Hz. */
      whoosh(t, dur = 0.6, { gain = 0.22, from = 400, to = 4000, wet = 0.3, pan = 0 } = {}) {
        const out = voice(fx, { gain, wet, pan });
        const bp = filter("bandpass", from, 1.4);
        bp.frequency.setValueAtTime(from, t);
        bp.frequency.exponentialRampToValueAtTime(to, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(1, t + dur * 0.65);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        noiseSrc(t, dur).connect(bp).connect(g).connect(out);
      },
      /** Tension builder that ends exactly at t + dur. */
      riser(t, dur = 2, { gain = 0.16, wet = 0.4 } = {}) {
        const out = voice(fx, { gain, wet });
        const hp = filter("highpass", 200, 0.9);
        hp.frequency.setValueAtTime(200, t);
        hp.frequency.exponentialRampToValueAtTime(6000, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(1, t + dur);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.03);
        noiseSrc(t, dur).connect(hp).connect(g).connect(out);
        const o = osc("sawtooth", 180, t, dur);
        o.frequency.exponentialRampToValueAtTime(720, t + dur);
        const og = ctx.createGain();
        og.gain.value = 0.12;
        o.connect(filter("lowpass", 2400)).connect(og).connect(g);
      },
      /** Reverse-cymbal swell into t + dur. */
      swell(t, dur = 1.5, { gain = 0.14, wet = 0.6 } = {}) {
        const out = voice(fx, { gain, wet });
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.exponentialRampToValueAtTime(1, t + dur);
        g.gain.linearRampToValueAtTime(0.0001, t + dur + 0.02);
        noiseSrc(t, dur).connect(filter("highpass", 3000, 0.5)).connect(g).connect(out);
      },
      /** Cinematic hit: sub drop, body and a noise burst into the reverb. */
      impact(t, { gain = 0.5, wet = 0.6 } = {}) {
        const out = voice(fx, { gain, wet });
        const o = osc("sine", 110, t, 1.6);
        o.frequency.exponentialRampToValueAtTime(32, t + 1.2);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.003, release: 1.5 });
        o.connect(g).connect(out);
        const n = ctx.createGain();
        env(n.gain, t, { attack: 0.002, release: 0.35, peak: 0.5 });
        noiseSrc(t, 0.5).connect(filter("lowpass", 1800)).connect(n).connect(out);
      },
      /** Bell / notification chime (inharmonic partials). */
      chime(t, note = "E6", { gain = 0.12, wet = 0.5, dur = 2.4, pan = 0 } = {}) {
        const f = hz(note);
        const out = voice(fx, { gain, wet, pan });
        [[1, 1, 1], [2.76, 0.4, 0.5], [5.4, 0.2, 0.25], [8.93, 0.08, 0.12]].forEach(([mult, amp, life]) => {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.002, release: dur * life, peak: amp });
          osc("sine", f * mult, t, dur * life).connect(g).connect(out);
        });
      },
      /** Tiny interface tick (typing, a word landing). */
      tick(t, { gain = 0.08, pitch = 2400, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan });
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.0008, release: 0.025 });
        noiseSrc(t, 0.04).connect(filter("bandpass", pitch, 3)).connect(g).connect(out);
      },
      /** Soft bubble pop (something appears). */
      pop(t, { gain = 0.14, pitch = 520, wet = 0.15, pan = 0 } = {}) {
        const out = voice(fx, { gain, wet, pan });
        const o = osc("sine", pitch, t, 0.15);
        o.frequency.exponentialRampToValueAtTime(pitch * 2.2, t + 0.06);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.003, release: 0.1 });
        o.connect(g).connect(out);
      },
      /** Paper: a page turn or a card sliding. */
      paper(t, { gain = 0.2, dur = 0.35, wet = 0.2, pan = 0 } = {}) {
        const out = voice(fx, { gain, wet, pan });
        const bp = filter("bandpass", 2800, 0.6);
        bp.frequency.setValueAtTime(1500, t);
        bp.frequency.linearRampToValueAtTime(4200, t + dur);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(0.7, t + dur * 0.3);
        g.gain.linearRampToValueAtTime(0.4, t + dur * 0.6);
        g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        noiseSrc(t, dur).connect(bp).connect(g).connect(out);
      },
      /** Room tone / vinyl crackle bed. */
      crackle(t, dur, { gain = 0.03 } = {}) {
        const out = voice(fx, { gain });
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(1, t + 0.5);
        g.gain.setValueAtTime(1, t + Math.max(0.5, dur - 0.8));
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        noiseSrc(t, dur).connect(filter("lowpass", 900, 0.5)).connect(filter("highpass", 120, 0.5)).connect(g).connect(out);
        for (let x = t; x < t + dur; x += 0.04 + random() * 0.3) S.tick(x, { gain: gain * 1.6 * random(), pitch: 1200 + random() * 2500, pan: random() * 1.2 - 0.6 });
      },
      /** Duck the music bus (sidechain feel) at t for a hit. */
      duck(t, { depth = 0.45, release = 0.3 } = {}) {
        duckGain.gain.setValueAtTime(1, t);
        duckGain.gain.linearRampToValueAtTime(1 - depth, t + 0.01);
        duckGain.gain.linearRampToValueAtTime(1, t + release);
      },
      /** Fade the music bus to silence over [t, t + dur]. */
      fadeOut(t, dur = 1.5) {
        music.gain.setValueAtTime(1, t);
        music.gain.linearRampToValueAtTime(0.0001, t + dur);
      },
      /**
       * A generated sound effect (the film's `sounds`): S.sample(t, "door-slam", { gain, rate, pan, wet, dur, offset,
       * reverse, fadeIn, fadeOut, bus: "fx" | "music" }). `rate` 0.5 = an octave down and twice as long; a loop sound
       * repeats until `dur`. Plays on the effects bus (the music ducks under it with S.duck).
       */
      sample(t, name, { gain = 1, rate = 1, pan = 0, wet = 0.12, dur, offset = 0, reverse = false, fadeIn = 0, fadeOut = 0.02, bus = "fx" } = {}) {
        const buf = sampleBuffer(name, reverse);
        const src = ctx.createBufferSource();
        src.buffer = buf;
        src.playbackRate.value = rate;
        const pcm = samplePcm[name];
        const natural = (buf.duration - offset) / rate;
        const length = dur ?? (pcm.loop ? natural : natural);
        if (pcm.loop && dur !== undefined) src.loop = true;
        const out = voice(bus === "music" ? music : fx, { gain, wet, pan });
        const g = ctx.createGain();
        g.gain.setValueAtTime(fadeIn > 0 ? 0.0001 : 1, t);
        if (fadeIn > 0) g.gain.linearRampToValueAtTime(1, t + fadeIn);
        g.gain.setValueAtTime(1, Math.max(t + fadeIn, t + length - fadeOut));
        g.gain.linearRampToValueAtTime(0.0001, t + length);
        src.connect(g).connect(out);
        src.start(t, offset);
        src.stop(t + length + 0.01);
      },
      // ----- More instruments: pick the ones that suit the film's world, not the same felt piano every time. -----
      /** Bowed string ensemble: slow attack, vibrato (cents), soft low-pass. */
      strings(t, dur, notes, { gain = 0.07, attack = 0.6, release = 1.0, wet = 0.55, vibrato = 6, cutoff = 2600 } = {}) {
        const out = voice(music, { gain, wet });
        const lp = filter("lowpass", cutoff, 0.6);
        const amp = ctx.createGain();
        env(amp.gain, t, { attack, hold: Math.max(0, dur - attack), release, curve: "lin" });
        lp.connect(amp).connect(out);
        const depth = ctx.createGain();
        depth.gain.value = vibrato;
        osc("sine", 5.2, t, dur + release).connect(depth);
        notes.forEach((n, i) => {
          for (const d of [-9, 0, 9]) {
            const o = osc("sawtooth", hz(n), t, dur + release, d + i);
            depth.connect(o.detune);
            o.connect(lp);
          }
        });
      },
      /** Wordless voices ("aah", "ooh"…): vowel "a" | "e" | "i" | "o" | "u". */
      choir(t, dur, notes, { gain = 0.1, vowel = "a", attack = 0.5, release = 1.2, wet = 0.6 } = {}) {
        const F = { a: [730, 1090, 2440], e: [530, 1840, 2480], i: [270, 2290, 3010], o: [570, 840, 2410], u: [300, 870, 2240] }[vowel] || [730, 1090, 2440];
        const out = voice(music, { gain, wet });
        const amp = ctx.createGain();
        env(amp.gain, t, { attack, hold: Math.max(0, dur - attack), release, curve: "lin" });
        amp.connect(out);
        const bank = F.map((f, k) => {
          const b = filter("bandpass", f, 8);
          const g = ctx.createGain();
          g.gain.value = [5, 2.6, 1.4][k];
          b.connect(g).connect(amp);
          return b;
        });
        const depth = ctx.createGain();
        depth.gain.value = 9;
        osc("sine", 4.8, t, dur + release).connect(depth);
        notes.forEach((n, i) => {
          for (const d of [-6, 6]) {
            const o = osc("sawtooth", hz(n), t, dur + release, d + i * 2);
            depth.connect(o.detune);
            for (const b of bank) o.connect(b);
          }
        });
      },
      /** A short chord stab (brass / house / synth): bright saws through a closing filter. */
      stab(t, notes, { gain = 0.12, dur = 0.35, cutoff = 3200, wet = 0.25, pan = 0 } = {}) {
        const out = voice(music, { gain, wet, pan });
        const lp = filter("lowpass", cutoff, 1.2);
        lp.frequency.setValueAtTime(cutoff, t);
        lp.frequency.exponentialRampToValueAtTime(Math.max(200, cutoff / 6), t + dur);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.005, hold: dur * 0.3, release: dur * 0.8 });
        lp.connect(g).connect(out);
        for (const n of Array.isArray(notes) ? notes : [notes]) for (const d of [-12, 0, 12]) osc("sawtooth", hz(n), t, dur * 1.2, d).connect(lp);
      },
      /** 808 bass: a sine with a pitch drop (or a glide from another note) and some drive. */
      bass808(t, note, { gain = 0.45, dur = 0.9, glide = null, drive = 2.2 } = {}) {
        const out = voice(music, { gain });
        const f = hz(note);
        const o = osc("sine", f, t, dur + 0.1);
        o.frequency.setValueAtTime(glide ? hz(glide) : f * 2.2, t);
        o.frequency.exponentialRampToValueAtTime(f, t + (glide ? Math.min(0.25, dur * 0.4) : 0.05));
        const ws = ctx.createWaveShaper();
        ws.curve = driveCurve(drive);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.003, hold: dur * 0.5, release: dur * 0.5 });
        o.connect(ws).connect(g).connect(out);
      },
      /** Music-box tine: bright, tiny, a little metallic. */
      musicBox(t, note, { gain = 0.13, dur = 1.6, wet = 0.45, pan = 0 } = {}) {
        const f = hz(note);
        const out = voice(music, { gain, wet, pan });
        [[1, 1, 1], [3.01, 0.22, 0.3], [5.17, 0.1, 0.15], [8.2, 0.05, 0.08]].forEach(([mult, amp, life]) => {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.001, release: dur * life, peak: amp });
          osc("sine", f * mult, t, dur * life).connect(g).connect(out);
        });
      },
      /** Organ: additive drawbars with a slow tremolo. */
      organ(t, dur, notes, { gain = 0.06, wet = 0.35, tremolo = 0.18, attack = 0.03, release = 0.25 } = {}) {
        const out = voice(music, { gain, wet });
        const amp = ctx.createGain();
        env(amp.gain, t, { attack, hold: Math.max(0, dur - attack), release, curve: "lin" });
        const trem = ctx.createGain();
        trem.gain.value = 1 - tremolo;
        const tg = ctx.createGain();
        tg.gain.value = tremolo;
        osc("sine", 6.2, t, dur + release).connect(tg).connect(trem.gain);
        amp.connect(trem).connect(out);
        for (const n of notes) {
          [[0.5, 0.6], [1, 1], [2, 0.6], [3, 0.35], [4, 0.25]].forEach(([mult, a]) => {
            const g = ctx.createGain();
            g.gain.value = a;
            osc("sine", hz(n) * mult, t, dur + release).connect(g).connect(amp);
          });
        }
      },
      /** 8-bit voice: wave "square" | "pulse" (25%) | "triangle" | "sawtooth"; slide in semitones over the note; vibrato in cents. */
      chip(t, note, { gain = 0.08, dur = 0.18, wave = "square", slide = 0, vibrato = 0, pan = 0 } = {}) {
        const out = voice(music, { gain, pan });
        const o = ctx.createOscillator();
        if (wave === "pulse") o.setPeriodicWave(pulseWave());
        else o.type = wave;
        const f = hz(note);
        o.frequency.setValueAtTime(f, t);
        if (slide) o.frequency.exponentialRampToValueAtTime(f * Math.pow(2, slide / 12), t + dur);
        if (vibrato) {
          const depth = ctx.createGain();
          depth.gain.value = vibrato;
          osc("sine", 6, t, dur).connect(depth).connect(o.detune);
        }
        o.start(t);
        o.stop(t + dur + 0.05);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        g.gain.linearRampToValueAtTime(1, t + 0.004);
        g.gain.setValueAtTime(1, t + dur * 0.75);
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(out);
      },
      /** Arpeggio over [t, t + dur]: rate notes per beat at bpm, on an instrument ("pluck", "chip", "keys", "musicBox"). */
      arp(t, dur, notes, { bpm = 120, rate = 4, instrument = "pluck", order = "up", octaves = 1, gain } = {}) {
        let seq = [];
        for (let k = 0; k < octaves; k++) for (const n of notes) seq.push(hz(n) * Math.pow(2, k));
        if (order === "down") seq = seq.reverse();
        else if (order === "updown") seq = seq.concat(seq.slice(1, -1).reverse());
        const step = 60 / bpm / rate;
        const play = S[instrument] || S.pluck;
        const opts = gain === undefined ? {} : { gain };
        for (let i = 0, x = t; x < t + dur - 1e-6; i++, x += step) play(x, seq[i % seq.length], { ...opts, dur: instrument === "chip" ? step * 0.9 : Math.max(0.3, step * 4) });
      },
      /**
       * A step sequence: one character per step (a 16th note by default) from t0 at bpm, repeated over `bars`:
       * "X" accent, "x" hit, "o" ghost, "." or "-" rest ("|" and spaces are ignored). Calls fn(time, velocity, step).
       * Returns the end time. e.g. S.pattern(0, 120, "x...x...x...x...", (t) => S.kick(t), { bars: 4 })
       */
      pattern(t0, bpm, pat, fn, { bars = 1, stepsPerBeat = 4 } = {}) {
        const step = 60 / bpm / stepsPerBeat;
        const chars = String(pat).replace(/[\s|]/g, "");
        const total = Math.round(bars * 4 * stepsPerBeat);
        if (chars.length) {
          for (let i = 0; i < total; i++) {
            const c = chars[i % chars.length];
            if (c === "." || c === "-") continue;
            fn(t0 + i * step, c === "X" ? 1 : c === "o" ? 0.45 : 0.75, i);
          }
        }
        return t0 + total * step;
      },
      // ----- More sound design. -----
      /** Digital stutter: chopped square blips and noise for a glitch cut. */
      glitch(t, dur = 0.3, { gain = 0.12, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan });
        for (let x = t, i = 0; x < t + dur; x += 0.028 + random() * 0.03, i++) {
          const g = ctx.createGain();
          env(g.gain, x, { attack: 0.001, hold: 0.012, release: 0.006, curve: "lin" });
          (i % 2 ? noiseSrc(x, 0.03).connect(filter("bandpass", 1200 + random() * 5000, 2)) : osc("square", 200 + random() * 1600, x, 0.03)).connect(g).connect(out);
        }
      },
      /** A typewriter key (and the carriage bell with { bell: true }). */
      typewriter(t, { gain = 0.16, bell = false, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan, wet: 0.08 });
        const c = ctx.createGain();
        env(c.gain, t, { attack: 0.0008, release: 0.03 });
        noiseSrc(t, 0.05).connect(filter("highpass", 2800, 0.7)).connect(c).connect(out);
        const th = ctx.createGain();
        env(th.gain, t + 0.004, { attack: 0.001, release: 0.06, peak: 0.6 });
        osc("sine", 170 + random() * 40, t + 0.004, 0.08).connect(th).connect(out);
        if (bell) S.chime(t + 0.02, 2650, { gain: gain * 0.7, dur: 1.4, wet: 0.2 });
      },
      /** A pen or pencil scribbling on paper for dur seconds. */
      scribble(t, dur = 0.6, { gain = 0.14, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan, wet: 0.05 });
        const bp = filter("bandpass", 3200, 0.9);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, t);
        for (let x = t; x < t + dur; x += 0.05 + random() * 0.06) {
          g.gain.linearRampToValueAtTime(0.4 + random() * 0.6, x + 0.015);
          g.gain.linearRampToValueAtTime(0.05, x + 0.045);
        }
        g.gain.linearRampToValueAtTime(0.0001, t + dur);
        noiseSrc(t, dur).connect(bp).connect(g).connect(out);
      },
      /** Cartoon spring. */
      boing(t, { gain = 0.14, pitch = 160, dur = 0.5, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan, wet: 0.1 });
        const o = osc("triangle", pitch, t, dur);
        o.frequency.setValueAtTime(pitch, t);
        o.frequency.exponentialRampToValueAtTime(pitch * 2.4, t + dur);
        const depth = ctx.createGain();
        depth.gain.setValueAtTime(pitch * 0.35, t);
        depth.gain.exponentialRampToValueAtTime(1, t + dur);
        osc("sine", 17, t, dur).connect(depth).connect(o.frequency);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.005, release: dur });
        o.connect(g).connect(out);
      },
      /** Lub-dub. */
      heartbeat(t, { gain = 0.5 } = {}) {
        const out = voice(fx, { gain });
        [[0, 1], [0.19, 0.7]].forEach(([d, a]) => {
          const g = ctx.createGain();
          env(g.gain, t + d, { attack: 0.004, release: 0.16, peak: a });
          const o = osc("sine", 70, t + d, 0.2);
          o.frequency.exponentialRampToValueAtTime(42, t + d + 0.15);
          o.connect(g).connect(out);
        });
      },
      /** A glass clink (inharmonic, bright). */
      glass(t, note = "E6", { gain = 0.1, dur = 1.2, wet = 0.4, pan = 0 } = {}) {
        const f = hz(note);
        const out = voice(fx, { gain, wet, pan });
        [[1, 1, 1], [2.32, 0.5, 0.6], [4.25, 0.3, 0.35], [6.63, 0.15, 0.2]].forEach(([mult, amp, life]) => {
          const g = ctx.createGain();
          env(g.gain, t, { attack: 0.0008, release: dur * life, peak: amp });
          osc("sine", f * mult, t, dur * life).connect(g).connect(out);
        });
      },
      /** Something soft and heavy lands (a body, a box, a foot). */
      thud(t, { gain = 0.4, pitch = 90 } = {}) {
        const out = voice(fx, { gain, wet: 0.12 });
        const o = osc("sine", pitch, t, 0.35);
        o.frequency.exponentialRampToValueAtTime(pitch / 2, t + 0.2);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.002, release: 0.28 });
        o.connect(g).connect(out);
        const n = ctx.createGain();
        env(n.gain, t, { attack: 0.001, release: 0.08, peak: 0.5 });
        noiseSrc(t, 0.1).connect(filter("lowpass", 700)).connect(n).connect(out);
      },
      /** 8-bit laser / falling zap. */
      zap(t, { gain = 0.08, from = 1800, to = 120, dur = 0.25, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan });
        const o = osc("square", from, t, dur);
        o.frequency.exponentialRampToValueAtTime(to, t + dur);
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.002, hold: dur * 0.6, release: dur * 0.4, curve: "lin" });
        o.connect(g).connect(out);
      },
      /** 8-bit pickup: two quick square notes. */
      coin(t, { gain = 0.07, pan = 0 } = {}) {
        S.chip(t, "B5", { gain, dur: 0.07, pan });
        S.chip(t + 0.07, "E6", { gain, dur: 0.28, pan });
      },
      /** Finger snap. */
      snap(t, { gain = 0.2, pan = 0 } = {}) {
        const out = voice(fx, { gain, pan, wet: 0.15 });
        const g = ctx.createGain();
        env(g.gain, t, { attack: 0.0005, release: 0.06 });
        noiseSrc(t, 0.08).connect(filter("bandpass", 2400, 1.6)).connect(g).connect(out);
      },
      /** A camera shutter. */
      shutter(t, { gain = 0.18 } = {}) {
        S.tick(t, { gain, pitch: 3200 });
        S.tick(t + 0.07, { gain: gain * 0.8, pitch: 2200 });
        S.thud(t + 0.01, { gain: gain * 0.4, pitch: 160 });
      },
      // ----- Mix moves. -----
      /** Muffle the music (low-pass to cutoff Hz) from t: "heard through a wall" until S.unmuffle at the drop. Call in time order. */
      muffle(t, cutoff = 500, ramp = 0.08) {
        musicLp.frequency.setValueAtTime(lpAt, t);
        musicLp.frequency.exponentialRampToValueAtTime(Math.max(60, cutoff), t + Math.max(0.005, ramp));
        lpAt = Math.max(60, cutoff);
      },
      unmuffle(t, ramp = 0.05) {
        musicLp.frequency.setValueAtTime(lpAt, t);
        musicLp.frequency.exponentialRampToValueAtTime(20000, t + Math.max(0.005, ramp));
        lpAt = 20000;
      },
      /** Sidechain pump: duck the music on every beat over [from, to) at bpm. */
      pump(from, to, bpm, { depth = 0.5 } = {}) {
        const b = 60 / bpm;
        for (let x = from; x < to - 1e-6; x += b) S.duck(x, { depth, release: b * 0.7 });
      },
      /** Raw access for custom synthesis: connect your nodes to S.out(...) */
      out: (opts) => voice(music, opts),
      fxOut: (opts) => voice(fx, opts),
      env,
      osc,
      filter,
      noise: noiseSrc,
    };
    return guard(S);
  }

  /**
   * Agents mix up argument orders (S.pad(notes, t, dur), S.keys(note, t)) and pass NaN times. The kit accepts a note
   * or chord first and reorders it, and anything else that isn't a finite time fails with the signature in the error.
   */
  const SIG = {
    pad: "S.pad(t, dur, notes, opts)", keys: "S.keys(t, note, opts)", pluck: "S.pluck(t, note, opts)", bass: "S.bass(t, note, opts)", chime: "S.chime(t, note, opts)",
    whoosh: "S.whoosh(t, dur, opts)", riser: "S.riser(t, dur, opts)", swell: "S.swell(t, dur, opts)", crackle: "S.crackle(t, dur, opts)", fadeOut: "S.fadeOut(t, dur)",
    strings: "S.strings(t, dur, notes, opts)", choir: "S.choir(t, dur, notes, opts)", organ: "S.organ(t, dur, notes, opts)", arp: "S.arp(t, dur, notes, opts)",
    stab: "S.stab(t, notes, opts)", bass808: "S.bass808(t, note, opts)", musicBox: "S.musicBox(t, note, opts)", chip: "S.chip(t, note, opts)", glass: "S.glass(t, note, opts)",
    glitch: "S.glitch(t, dur, opts)", scribble: "S.scribble(t, dur, opts)", muffle: "S.muffle(t, cutoff, ramp)", unmuffle: "S.unmuffle(t, ramp)",
    sample: 'S.sample(t, "name", opts)', pump: "S.pump(from, to, bpm, opts)", pattern: 'S.pattern(t0, bpm, "x...x...", (t, velocity, step) => …, { bars })',
  };
  /** The kit's notes and chords: the score's music when there is no track, never on top of one. */
  const PITCHED = ["pad", "strings", "choir", "organ", "arp", "stab", "keys", "pluck", "musicBox", "chip", "bass", "bass808", "chime", "glass"];
  const TIME_ONLY = ["kick", "snare", "hat", "shaker", "impact", "tick", "pop", "paper", "duck", "typewriter", "boing", "heartbeat", "thud", "zap", "coin", "snap", "shutter"];
  function guard(S) {
    const isNote = (v) => typeof v === "string" || Array.isArray(v);
    const check = (name, what, v) => {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`S.${name}: ${what} must be a finite number of seconds, got ${JSON.stringify(v)}. Use ${SIG[name] || `S.${name}(t, opts)`}`);
    };
    const wrap = (name, fix) => {
      const fn = S[name];
      S[name] = (...a) => fn(...fix(a));
    };
    for (const name of ["pad", "strings", "choir", "organ", "arp"]) {
      wrap(name, (a) => {
        let [t, dur, notes, opts] = a;
        if (isNote(t)) [notes, t, dur, opts] = a;
        check(name, "t", t);
        check(name, "dur", dur);
        if (!isNote(notes)) throw new Error(`S.${name}: notes must be an array of note names, got ${JSON.stringify(notes)}. Use ${SIG[name]}`);
        return [t, dur, Array.isArray(notes) ? notes : [notes], opts];
      });
    }
    wrap("stab", (a) => {
      let [t, notes, opts] = a;
      if (isNote(t) && typeof notes === "number") [notes, t] = [t, notes];
      check("stab", "t", t);
      return [t, notes, opts];
    });
    wrap("pattern", (a) => {
      const [t0, bpm, pat, fn] = a;
      check("pattern", "t0", t0);
      if (typeof bpm !== "number" || !(bpm > 0)) throw new Error(`S.pattern: bpm must be a positive number, got ${JSON.stringify(bpm)}. Use ${SIG.pattern}`);
      if (typeof pat !== "string" || typeof fn !== "function") throw new Error(`S.pattern: needs a pattern string and a function. Use ${SIG.pattern}`);
      return a;
    });
    wrap("sample", (a) => {
      let [t, name, opts] = a;
      if (typeof t === "string" && typeof name === "number") [name, t] = [t, name];
      check("sample", "t", t);
      if (typeof name !== "string") throw new Error(`S.sample: the second argument is the sound's name. Use ${SIG.sample}`);
      return [t, name, opts];
    });
    wrap("pump", (a) => {
      check("pump", "from", a[0]);
      check("pump", "to", a[1]);
      if (typeof a[2] !== "number" || !(a[2] > 0)) throw new Error(`S.pump: bpm must be a positive number. Use ${SIG.pump}`);
      return a;
    });
    for (const name of ["muffle", "unmuffle"]) {
      wrap(name, (a) => {
        check(name, "t", a[0]);
        return a;
      });
    }
    for (const name of ["keys", "pluck", "bass", "chime", "bass808", "musicBox", "chip", "glass"]) {
      wrap(name, (a) => {
        let [t, note, opts] = a;
        if (isNote(t) && typeof note === "number") [note, t] = [t, note];
        check(name, "t", t);
        return [t, note, opts];
      });
    }
    // Which pitched instruments the score plays (top-level calls): over a generated track they are refused.
    const played = {};
    let depth = 0;
    for (const name of PITCHED) {
      const fn = S[name];
      S[name] = (...a) => {
        if (!depth) played[name] = (played[name] || 0) + 1;
        depth++;
        try { return fn(...a); } finally { depth--; }
      };
    }
    Object.defineProperty(S, "__played", { value: played });
    for (const name of ["whoosh", "riser", "swell", "crackle", "fadeOut", "glitch", "scribble"]) {
      wrap(name, (a) => {
        check(name, "t", a[0]);
        if (a[1] !== undefined && typeof a[1] !== "object") check(name, "dur", a[1]);
        return a;
      });
    }
    for (const name of TIME_ONLY) {
      wrap(name, (a) => {
        check(name, "t", a[0]);
        return a;
      });
    }
    return S;
  }

  // The generated music track (16-bit PCM from the renderer), when the film has one: it plays on the music bus, so
  // S.duck / S.pump / S.muffle / S.fadeOut move it like any kit instrument.
  let trackPcm = null;
  function decodePcm(base64) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  }
  function setSamples(map) {
    samplePcm = {};
    for (const [name, x] of Object.entries(map || {})) samplePcm[name] = { samples: decodePcm(x.base64), sampleRate: x.sampleRate, channels: x.channels, loop: !!x.loop };
  }
  function setTrack(base64, sampleRate, channels) {
    const bin = atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    trackPcm = { samples: new Int16Array(bytes.buffer, 0, bytes.length >> 1), sampleRate, channels };
  }

  async function renderAudio(sampleRate = 48000) {
    if (!scoreFn && !trackPcm) return null;
    if (!duration) throw new Error("OE.define({ duration }) was never called");
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const S = makeKit(ctx);
    S.track = null;
    if (trackPcm) {
      const { samples, channels } = trackPcm;
      const frames = Math.floor(samples.length / channels);
      const buf = ctx.createBuffer(2, frames, trackPcm.sampleRate);
      for (let c = 0; c < 2; c++) {
        const d = buf.getChannelData(c);
        const src = Math.min(c, channels - 1);
        for (let i = 0; i < frames; i++) d[i] = samples[i * channels + src] / 32768;
      }
      const node = ctx.createBufferSource();
      node.buffer = buf;
      S.track = ctx.createGain();
      // The kit's master sits at 0.4 before its compressors: the track enters at the level of a kit score.
      node.connect(S.track).connect(S.buses.music);
      node.start(0);
    }
    if (scoreFn) await scoreFn(ctx, S);
    const buf = await ctx.startRendering();
    const L = buf.getChannelData(0);
    const R = buf.getChannelData(1);
    let peak = 0;
    let sum = 0;
    for (let i = 0; i < L.length; i++) {
      peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i]));
      sum += L[i] * L[i] + R[i] * R[i];
    }
    const rms = Math.sqrt(sum / (2 * L.length));
    // Loudness per second (RMS in dBFS after normalisation), for the report.
    const perSec = [];
    for (let i0 = 0; i0 < L.length; i0 += sampleRate) {
      let s2 = 0;
      const i1 = Math.min(L.length, i0 + sampleRate);
      for (let i = i0; i < i1; i++) s2 += L[i] * L[i] + R[i] * R[i];
      const r = Math.sqrt(s2 / (2 * (i1 - i0))) * (peak > 0 ? 0.89 / peak : 1);
      perSec.push(Math.round(20 * Math.log10(Math.max(r, 1e-6)) * 10) / 10);
    }
    const norm = peak > 0 ? 0.89 / peak : 1;
    const pcm = new Int16Array(L.length * 2);
    for (let i = 0; i < L.length; i++) {
      pcm[2 * i] = Math.round(clamp(L[i] * norm, -1, 1) * 32767);
      pcm[2 * i + 1] = Math.round(clamp(R[i] * norm, -1, 1) * 32767);
    }
    const bytes = new Uint8Array(pcm.buffer);
    let bin = "";
    for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return { sampleRate, channels: 2, peak, rms, perSec, played: { ...S.__played }, base64: btoa(bin) };
  }

  /**
   * The generated music's cues (null when the film is scored with the kit): sync the picture to the track it got.
   * Times in seconds. section(name) → { name, start, end }; beat(i) / bar(i) → the i-th beat / bar start (negative i
   * counts from the end); nearestBeat(t), nextBeat(t); level(t) → loudness 0..1; pulse(t, decay) → 1 on each beat
   * falling to 0 (for a visual throb).
   */
  function musicCues(c) {
    if (!c) return null;
    const pick = (list, i) => {
      if (!list.length) return 0;
      const k = i < 0 ? list.length + i : i;
      return list[Math.max(0, Math.min(list.length - 1, k))];
    };
    const nearest = (t) => c.beats.reduce((b, x) => (Math.abs(x - t) < Math.abs(b - t) ? x : b), c.beats[0] ?? t);
    const api = Object.freeze({
      bpm: c.bpm,
      duration: c.duration,
      beats: c.beats.slice(),
      downbeats: c.downbeats.slice(),
      sections: c.sections.map((x) => Object.freeze({ ...x })),
      hits: c.hits.map((x) => Object.freeze({ ...x })),
      quiet: c.quiet.map((x) => Object.freeze({ ...x })),
      section(name) {
        const s = c.sections.find((x) => x.name.toLowerCase() === String(name).toLowerCase());
        if (!s) throw new Error(`OE.music.section("${name}"): the music brief has ${c.sections.map((x) => `"${x.name}"`).join(", ")}`);
        return { ...s };
      },
      beat: (i) => pick(c.beats, i),
      bar: (i) => pick(c.downbeats, i),
      nearestBeat: nearest,
      nextBeat: (t) => c.beats.find((x) => x >= t - 1e-6) ?? c.duration,
      level(t) {
        const v = c.level.values;
        const x = clamp(t / c.level.step, 0, v.length - 1);
        const i = Math.floor(x);
        return lerp(v[i] ?? 0, v[Math.min(v.length - 1, i + 1)] ?? 0, x - i);
      },
      pulse(t, decay = 6) {
        let last = -Infinity;
        for (const b of c.beats) if (b <= t + 1e-6) last = b;
        return last === -Infinity ? 0 : Math.exp(-(t - last) * decay);
      },
      /** The raw spectrogram { step, bands, values } (values: frame after frame, each band 0..1), or null. */
      spectrogram: c.spectrum ? Object.freeze({ step: c.spectrum.step, bands: c.spectrum.bands, values: c.spectrum.values.slice() }) : null,
      /** The spectrum at t: an array of bands (lows first), each 0..1. */
      spectrum(t) {
        if (!c.spectrum) return [];
        const { step, bands, values } = c.spectrum;
        const n = values.length / bands;
        const x = clamp(t / step, 0, n - 1);
        const i = Math.floor(x);
        const j = Math.min(n - 1, i + 1);
        const out = new Array(bands);
        for (let k = 0; k < bands; k++) out[k] = lerp(values[i * bands + k], values[j * bands + k], x - i);
        return out;
      },
      /** Energy 0..1 in bands [from, to) at t (0 = lowest), or a named range: "sub", "bass", "low", "mid", "high", "air". */
      band(t, from, to) {
        const named = { sub: [0, 3], bass: [0, 6], low: [3, 9], mid: [8, 16], high: [15, 24], air: [20, 24] }[from];
        const [a, b] = named || [from, to ?? from + 1];
        const sp = api.spectrum(t);
        if (!sp.length) return api.level(t);
        let s = 0;
        for (let k = Math.max(0, a); k < Math.min(sp.length, b); k++) s += sp[k];
        return s / Math.max(1, Math.min(sp.length, b) - Math.max(0, a));
      },
      bass(t) {
        return api.band(t, "bass");
      },
      mid(t) {
        return api.band(t, "mid");
      },
      high(t) {
        return api.band(t, "high");
      },
    });
    return api;
  }

  /**
   * Bullet time on a list of moments (beats, hits…): OE.freeze(t, OE.music.beats, 0.3) → { t, frozen, p, at } where
   * `t` is the subject's time (it stops for `hold` s at each moment, then runs on, so the film's total time is kept by
   * running a little faster in between), `p` 0..1 through the current freeze, `at` its moment. Move the camera with the
   * real t while the subject waits on the frozen one.
   */
  function freeze(t, moments, hold = 0.25) {
    let lost = 0;
    for (const m of moments) {
      if (m > t) break;
      if (t < m + hold) return { t: m - lost, frozen: true, p: (t - m) / hold, at: m };
      lost += hold;
    }
    return { t: t - lost, frozen: false, p: 0, at: null };
  }

  const OE = {
    width: CONFIG.width,
    height: CONFIG.height,
    fps: CONFIG.fps,
    /** The landing page's address when it is published (null before): show it on the end card if you like. */
    url: CONFIG.url,
    music: musicCues(CONFIG.music),
    /** The film's generated sound effects: name → { duration, loop } (S.sample plays them). */
    sounds: Object.freeze({ ...(CONFIG.sounds || {}) }),
    /** The film's generated images (files under assets/), name → { width, height, cutout, depth }. */
    assets: Object.freeze({ ...(CONFIG.assets || {}) }),
    /**
     * Required: the video's length in seconds. Optional motionBlur: 2–4 sub-frames blended per frame (a camera shutter
     * for fast moves; the render takes that many times longer).
     */
    define(opts) {
      if (!opts || typeof opts.duration !== "number") throw new Error("OE.define needs { duration: seconds }");
      duration = opts.duration;
      if (opts.motionBlur !== undefined && opts.motionBlur !== false) {
        const n = opts.motionBlur === true ? 3 : Number(opts.motionBlur);
        if (!Number.isInteger(n) || n < 1 || n > 4) throw new Error("OE.define: motionBlur is true or 2–4 sub-frames");
        motionBlur = n;
      }
    },
    get duration() {
      return duration;
    },
    /** fn(t) runs on every frame with the time in seconds. */
    onFrame(fn) {
      frameHooks.push(fn);
    },
    /** async fn(ctx, S) schedules the soundtrack (required without a music track; with one, the effects on top, S.track its gain) on an OfflineAudioContext (S is the sound kit). */
    score(fn) {
      scoreFn = fn;
    },
    /** The first frame waits for this promise (an image or texture loading). oe/fx.js's texture() calls it for you. */
    ready(p) {
      readyList.push(Promise.resolve(p));
      return p;
    },
    /** img = OE.image("assets/hero.jpg"): an <img> element, loaded before the first frame (for a 2D canvas). */
    image(src) {
      const img = new Image();
      readyList.push(
        new Promise((ok, fail) => {
          img.onload = () => ok();
          img.onerror = () => fail(new Error(`OE.image: could not load ${src} (is it in assets/?)`));
        }),
      );
      img.src = src;
      return img;
    },
    freeze,
    clamp,
    lerp,
    ease,
    range,
    noise,
    random,
    hz,
    spring,
    springs,
    tween,
    grid,
    stagger,
    scene,
    steps,
    boil,
    shake,
    seeded,
    mix,
    split,
    draw,
  };
  window.OE = OE;

  // The renderer's hooks.
  window.__oeVideo = {
    seek,
    renderAudio,
    setTrack,
    setSamples,
    /** Waits for everything registered with OE.ready (new promises may be added while waiting). */
    async ready() {
      for (let seen = -1; seen !== readyList.length; ) {
        seen = readyList.length;
        await Promise.all(readyList);
      }
    },
    info: () => ({ duration, hasScore: !!scoreFn, hasMusic: !!CONFIG.music, hooks: frameHooks.length, motionBlur }),
  };

  // The frame is exactly the video's size.
  document.documentElement.style.setProperty("--oe-width", `${CONFIG.width}px`);
  document.documentElement.style.setProperty("--oe-height", `${CONFIG.height}px`);
  document.documentElement.style.setProperty("--oe-url", JSON.stringify(CONFIG.url ?? ""));

  // Fill [data-oe-url] with the page's address, or hide it before publication.
  document.addEventListener("DOMContentLoaded", () => {
    for (const el of document.querySelectorAll("[data-oe-url]")) {
      if (CONFIG.url) el.textContent = String(CONFIG.url).replace(/^https?:\/\//, "").replace(/\/$/, "");
      else el.hidden = true;
    }
  });

  // Live playback when opened outside the renderer (the renderer adds ?render): a quick look, without sound.
  if (!/[?&]render\b/.test(location.search)) {
    window.addEventListener("load", () => {
      const t0 = wallClock();
      const tick = () => {
        seek(duration ? ((wallClock() - t0) / 1000) % duration : 0);
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
  }
})();
