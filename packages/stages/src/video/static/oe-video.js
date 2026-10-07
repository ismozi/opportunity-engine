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
  /*OE_CONFIG*/ const CONFIG = { width: 1080, height: 1920, fps: 30, url: null };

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
  let scoreFn = null;
  let duration = null;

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
    music.connect(duckGain).connect(master);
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
  };
  const TIME_ONLY = ["kick", "snare", "hat", "shaker", "impact", "tick", "pop", "paper", "duck"];
  function guard(S) {
    const isNote = (v) => typeof v === "string" || Array.isArray(v);
    const check = (name, what, v) => {
      if (typeof v !== "number" || !Number.isFinite(v)) throw new Error(`S.${name}: ${what} must be a finite number of seconds, got ${JSON.stringify(v)}. Use ${SIG[name] || `S.${name}(t, opts)`}`);
    };
    const wrap = (name, fix) => {
      const fn = S[name];
      S[name] = (...a) => fn(...fix(a));
    };
    wrap("pad", (a) => {
      let [t, dur, notes, opts] = a;
      if (isNote(t)) [notes, t, dur, opts] = a;
      check("pad", "t", t);
      check("pad", "dur", dur);
      if (!isNote(notes)) throw new Error(`S.pad: notes must be an array of note names, got ${JSON.stringify(notes)}. Use ${SIG.pad}`);
      return [t, dur, Array.isArray(notes) ? notes : [notes], opts];
    });
    for (const name of ["keys", "pluck", "bass", "chime"]) {
      wrap(name, (a) => {
        let [t, note, opts] = a;
        if (isNote(t) && typeof note === "number") [note, t] = [t, note];
        check(name, "t", t);
        return [t, note, opts];
      });
    }
    for (const name of ["whoosh", "riser", "swell", "crackle", "fadeOut"]) {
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

  async function renderAudio(sampleRate = 48000) {
    if (!scoreFn) return null;
    if (!duration) throw new Error("OE.define({ duration }) was never called");
    const ctx = new OfflineAudioContext(2, Math.ceil(duration * sampleRate), sampleRate);
    const S = makeKit(ctx);
    await scoreFn(ctx, S);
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
    return { sampleRate, channels: 2, peak, rms, perSec, base64: btoa(bin) };
  }

  const OE = {
    width: CONFIG.width,
    height: CONFIG.height,
    fps: CONFIG.fps,
    /** The landing page's address when it is published (null before): show it on the end card if you like. */
    url: CONFIG.url,
    /** Required: the video's length in seconds. */
    define(opts) {
      if (!opts || typeof opts.duration !== "number") throw new Error("OE.define needs { duration: seconds }");
      duration = opts.duration;
    },
    get duration() {
      return duration;
    },
    /** fn(t) runs on every frame with the time in seconds. */
    onFrame(fn) {
      frameHooks.push(fn);
    },
    /** Required: async fn(ctx, S) schedules the soundtrack on an OfflineAudioContext (S is the sound kit). */
    score(fn) {
      scoreFn = fn;
    },
    clamp,
    lerp,
    ease,
    range,
    noise,
    random,
    hz,
  };
  window.OE = OE;

  // The renderer's hooks.
  window.__oeVideo = {
    seek,
    renderAudio,
    info: () => ({ duration, hasScore: !!scoreFn, hooks: frameHooks.length }),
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
