/*
 * oe/fx.js — the film's WebGL kit, on three.js (served as oe/three.module.js). An ES module:
 *
 *   import { THREE, stage, texture, imagePlane, particles, spectrumTerrain, shader, post } from "./oe/fx.js";
 *
 * Everything is a pure function of the time you pass in (uniforms set from t in OE.onFrame): the renderer seeks
 * frames in any order. Textures register with OE.ready, so the first frame waits for them. Words never go into
 * WebGL: text stays in HTML on top of the canvas (the checks read it).
 */
import * as THREE from "./three.module.js";

export { THREE };

const OE = window.OE;
if (!OE) throw new Error("oe/fx.js: load oe/video.js first (a classic <script> in the head)");
const W = OE.width;
const H = OE.height;

// ---------------------------------------------------------------------------------------------------------------
// Shared GLSL: hashes and noise, deterministic (no time but the uniforms you pass).
// ---------------------------------------------------------------------------------------------------------------
const GLSL_NOISE = /* glsl */ `
float oeHash(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
float oeHash3(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float oeNoise3(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); f = f * f * (3.0 - 2.0 * f);
  float n000 = oeHash3(i), n100 = oeHash3(i + vec3(1,0,0)), n010 = oeHash3(i + vec3(0,1,0)), n110 = oeHash3(i + vec3(1,1,0));
  float n001 = oeHash3(i + vec3(0,0,1)), n101 = oeHash3(i + vec3(1,0,1)), n011 = oeHash3(i + vec3(0,1,1)), n111 = oeHash3(i + vec3(1,1,1));
  return mix(mix(mix(n000, n100, f.x), mix(n010, n110, f.x), f.y), mix(mix(n001, n101, f.x), mix(n011, n111, f.x), f.y), f.z) * 2.0 - 1.0;
}
vec3 oeNoiseVec(vec3 p) { return vec3(oeNoise3(p), oeNoise3(p + vec3(31.4, 7.1, 2.9)), oeNoise3(p + vec3(-11.7, 53.3, 19.1))); }
`;

// ---------------------------------------------------------------------------------------------------------------
// Textures.
// ---------------------------------------------------------------------------------------------------------------
const loader = new THREE.TextureLoader();

/**
 * texture("assets/hero.jpg") → THREE.Texture (sRGB colour; pass { color: false } for data such as a depth map).
 * The first frame waits until it has loaded; `.image` then has its width and height.
 */
export function texture(src, { color = true, repeat = false } = {}) {
  let tex;
  const loaded = new Promise((ok, fail) => {
    tex = loader.load(src, () => ok(), undefined, () => fail(new Error(`oe/fx.js: could not load ${src} (is it in assets/?)`)));
  });
  OE.ready(loaded);
  tex.userData.loaded = loaded;
  tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = 4;
  if (repeat) tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

const aspectOf = (tex) => (tex.image && tex.image.width ? tex.image.width / tex.image.height : 9 / 16);
/** Resolves when a texture's image is there (at once for one made another way, e.g. a CanvasTexture). */
const whenLoaded = (tex) => tex.userData.loaded || Promise.resolve();

// ---------------------------------------------------------------------------------------------------------------
// The stage: a full-frame WebGL canvas behind the page's HTML, a scene and a camera.
// ---------------------------------------------------------------------------------------------------------------

/**
 * stage({ fov, background, transparent, z }) → { renderer, scene, camera, canvas, render(t) }.
 * The canvas fills the frame at `z` (CSS z-index, default 0): put your HTML layers above it. `background` is a colour
 * ("#0b0b10"); `transparent: true` lets the HTML under it show through (no post-processing then, or post({ alpha })).
 */
export function stage({ fov = 40, near = 0.05, far = 400, background = "#000000", transparent = false, z = 0, canvas = null, toneMapping = false } = {}) {
  const el = canvas || document.createElement("canvas");
  el.width = W;
  el.height = H;
  Object.assign(el.style, { position: "absolute", left: "0", top: "0", width: `${W}px`, height: `${H}px`, zIndex: String(z), display: "block" });
  if (!canvas) document.body.prepend(el);
  const renderer = new THREE.WebGLRenderer({ canvas: el, antialias: true, alpha: transparent, preserveDrawingBuffer: true, powerPreference: "high-performance" });
  renderer.setPixelRatio(1);
  renderer.setSize(W, H, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  if (toneMapping) renderer.toneMapping = THREE.ACESFilmicToneMapping;
  const scene = new THREE.Scene();
  if (!transparent && background) scene.background = new THREE.Color(background);
  const camera = new THREE.PerspectiveCamera(fov, W / H, near, far);
  camera.position.set(0, 0, 5);
  const st = {
    renderer,
    scene,
    camera,
    canvas: el,
    post: null,
    /** Draw the frame for time t (through the post pass when there is one). Call it last in OE.onFrame. */
    render(t = 0) {
      if (st.post) st.post.render(t);
      else {
        renderer.setRenderTarget(null);
        renderer.render(scene, camera);
      }
    },
  };
  return st;
}

/** Points the camera from `from` to `to` ([x, y, z] arrays). */
export function look(camera, from, to = [0, 0, 0]) {
  camera.position.set(from[0], from[1], from[2]);
  camera.lookAt(to[0], to[1], to[2]);
}

/** The world size of the frame at distance `d` from a perspective camera: { width, height } (to fill the frame). */
export function frameAt(camera, d) {
  const h = 2 * d * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2);
  return { width: h * camera.aspect, height: h };
}

// ---------------------------------------------------------------------------------------------------------------
// An image as a surface: displaced by its depth map (real parallax when the camera moves), rippled, torn.
// ---------------------------------------------------------------------------------------------------------------

/**
 * imagePlane(tex, { depth, amount, width, height, segments, ripple }) → a Mesh, `width` world units wide (its height
 * from the image's aspect, or `height`). With `depth` (a depth-map texture, white = near), vertices move toward the
 * camera by `amount`: push or orbit the camera and the picture becomes a diorama. Uniforms (set from t):
 *   uAmount (depth), uRipple (amplitude), uRippleFreq, uRippleCenter (vec2, 0..1), uNoise (vertex jitter),
 *   uTime, uOpacity, uBrightness, uTint (THREE.Color), uReveal (0..1 wipe by depth: near parts first).
 */
export function imagePlane(tex, { depth = null, amount = 0.3, width = 2, height = null, segments = 220, ripple = 0, transparent = false } = {}) {
  const geo = new THREE.PlaneGeometry(1, 1, segments, Math.round(segments * 1.78));
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: !transparent,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: tex },
      uDepth: { value: depth },
      uHasDepth: { value: depth ? 1 : 0 },
      uAmount: { value: amount },
      uRipple: { value: ripple },
      uRippleFreq: { value: 18 },
      uRippleCenter: { value: new THREE.Vector2(0.5, 0.5) },
      uNoise: { value: 0 },
      uTime: { value: 0 },
      uOpacity: { value: 1 },
      uBrightness: { value: 1 },
      uTint: { value: new THREE.Color(1, 1, 1) },
      uReveal: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${GLSL_NOISE}
      uniform sampler2D uDepth; uniform float uHasDepth, uAmount, uRipple, uRippleFreq, uNoise, uTime;
      uniform vec2 uRippleCenter;
      varying vec2 vUv; varying float vD;
      void main() {
        vUv = uv;
        float d = uHasDepth > 0.5 ? texture2D(uDepth, uv).r : 0.5;
        vD = d;
        vec3 p = position;
        p.z += (d - 0.5) * uAmount;
        float r = distance(uv, uRippleCenter);
        p.z += uRipple * sin(r * uRippleFreq - uTime * 6.0) * exp(-r * 3.0);
        p += oeNoiseVec(vec3(uv * 6.0, uTime * 0.7)) * uNoise;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uOpacity, uBrightness, uReveal; uniform vec3 uTint;
      varying vec2 vUv; varying float vD;
      void main() {
        vec4 c = texture2D(uMap, vUv);
        float reveal = smoothstep(1.0 - uReveal * 1.2, 1.0 - uReveal * 1.2 + 0.2, vD);
        if (c.a * reveal < 0.02) discard;
        gl_FragColor = vec4(c.rgb * uBrightness * uTint, c.a * uOpacity * reveal);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  const fit = () => {
    const h = height ?? width / aspectOf(tex);
    mesh.scale.set(width, h, 1);
  };
  fit();
  OE.ready(whenLoaded(tex).then(fit));
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------
// An image as particles: one point per sampled pixel, coloured by it, that can scatter, swirl and re-form.
// ---------------------------------------------------------------------------------------------------------------

/**
 * particles(tex, { depth, columns, width, size, amount }) → THREE.Points: `columns` points across the image (rows from
 * its aspect), `width` world units wide. Transparent pixels (a cutout's background) have no points. Uniforms:
 *   uDisperse 0..1 (0 = the picture, 1 = fully scattered), uSpread (how far), uDir (vec3 wind), uSwirl (turns around
 *   the vertical axis), uStagger 0..1 (0 = random order, 1 = a wave from uOrigin, a vec2 in 0..1 uv), uTime (the
 *   drift), uSize (point size in world units), uAmount (depth relief), uOpacity, uBrightness.
 */
export function particles(tex, { depth = null, columns = 260, width = 2, size = 0.012, amount = 0.3, spread = 1.6 } = {}) {
  const geo = new THREE.BufferGeometry();
  const mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.NormalBlending,
    uniforms: {
      uMap: { value: tex },
      uDepth: { value: depth },
      uHasDepth: { value: depth ? 1 : 0 },
      uAmount: { value: amount },
      uDisperse: { value: 0 },
      uSpread: { value: spread },
      uDir: { value: new THREE.Vector3(0, 0.4, 0.6) },
      uSwirl: { value: 0.6 },
      uStagger: { value: 0 },
      uOrigin: { value: new THREE.Vector2(0.5, 0.5) },
      uTime: { value: 0 },
      uSize: { value: size },
      uViewH: { value: H },
      uOpacity: { value: 1 },
      uBrightness: { value: 1 },
    },
    vertexShader: /* glsl */ `
      ${GLSL_NOISE}
      attribute vec4 aRand;
      uniform sampler2D uMap, uDepth; uniform float uHasDepth, uAmount, uDisperse, uSpread, uSwirl, uStagger, uTime, uSize, uViewH;
      uniform vec3 uDir; uniform vec2 uOrigin;
      varying vec2 vUv; varying float vAlpha; varying float vE;
      void main() {
        vUv = uv;
        vAlpha = texture2D(uMap, uv).a;
        float d = uHasDepth > 0.5 ? texture2D(uDepth, uv).r : 0.5;
        vec3 p = position;
        p.z += (d - 0.5) * uAmount;
        float delay = mix(aRand.y, clamp(distance(uv, uOrigin) * 1.4, 0.0, 1.0), uStagger) * 0.6;
        float lp = clamp((uDisperse - delay) / 0.4, 0.0, 1.0);
        float e = lp * lp * (3.0 - 2.0 * lp);
        vE = e;
        vec3 drift = oeNoiseVec(p * 1.7 + aRand.xyz * 3.0 + vec3(0.0, 0.0, uTime * 0.15));
        p += (drift * uSpread + uDir * (0.5 + aRand.x)) * e;
        float ang = uSwirl * e * (0.5 + aRand.w) * 6.2832;
        p.xz = mat2(cos(ang), -sin(ang), sin(ang), cos(ang)) * p.xz;
        vec4 mv = modelViewMatrix * vec4(p, 1.0);
        gl_Position = projectionMatrix * mv;
        gl_PointSize = max(1.0, uSize * (1.0 + e * aRand.z * 1.5) * projectionMatrix[1][1] * uViewH * 0.5 / -mv.z);
      }`,
    fragmentShader: /* glsl */ `
      uniform sampler2D uMap; uniform float uOpacity, uBrightness;
      varying vec2 vUv; varying float vAlpha; varying float vE;
      void main() {
        if (vAlpha < 0.5) discard;
        vec2 q = gl_PointCoord - 0.5;
        float r = length(q);
        if (r > 0.5) discard;
        vec3 c = texture2D(uMap, vUv).rgb * uBrightness;
        gl_FragColor = vec4(c, uOpacity * smoothstep(0.5, 0.35, r) * (1.0 - vE * 0.25));
        #include <colorspace_fragment>
      }`,
  });
  const points = new THREE.Points(geo, mat);
  points.frustumCulled = false;
  const build = () => {
    const aspect = aspectOf(tex);
    const cols = Math.max(8, Math.round(columns));
    const rows = Math.max(8, Math.round(cols / aspect));
    const n = cols * rows;
    const pos = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2);
    const rnd = new Float32Array(n * 4);
    const rand = OE.seeded(7 + cols);
    const h = width / aspect;
    for (let j = 0, i = 0; j < rows; j++)
      for (let k = 0; k < cols; k++, i++) {
        const u = (k + 0.5) / cols;
        const v = (j + 0.5) / rows;
        pos[3 * i] = (u - 0.5) * width;
        pos[3 * i + 1] = (v - 0.5) * h;
        uv[2 * i] = u;
        uv[2 * i + 1] = v;
        for (let c = 0; c < 4; c++) rnd[4 * i + c] = rand();
      }
    geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
    geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
    geo.setAttribute("aRand", new THREE.BufferAttribute(rnd, 4));
  };
  OE.ready(whenLoaded(tex).then(build));
  return points;
}

// ---------------------------------------------------------------------------------------------------------------
// The soundtrack as a landscape: the track's spectrogram (OE.music.spectrum) as terrain, scrolling with the music.
// ---------------------------------------------------------------------------------------------------------------

/**
 * spectrumTerrain({ width, length, height, seconds, canyon, colors, lines }) → a Mesh lying on the ground (XZ), its
 * near edge at z = 0 receding to z = -length. Each row is a moment of the track (the near edge is "now", rows behind
 * are the next `seconds` of music, so the music comes toward the camera); across, the frequency bands (lows on the
 * left; `canyon: true` puts the lows in the middle and mirrors). Call mesh.update(t) every frame. Uniforms: uHeight,
 * uColorA/B/C (low → high ground), uLines (0..1 contour lines), uFog.
 */
export function spectrumTerrain({ width = 8, length = 14, height = 1.4, seconds = 4, canyon = false, colors = ["#0b0712", "#ff3d1f", "#ffe7a3"], lines = 0.35, rows = 240 } = {}) {
  const m = OE.music;
  if (!m || !m.spectrogram) throw new Error("spectrumTerrain needs the film's music track (OE.music.spectrogram)");
  const sp = m.spectrogram;
  const frames = Math.floor(sp.values.length / sp.bands);
  const data = new Uint8Array(sp.bands * frames);
  for (let i = 0; i < data.length; i++) data[i] = Math.round(sp.values[i] * 255);
  const dt = new THREE.DataTexture(data, sp.bands, frames, THREE.RedFormat, THREE.UnsignedByteType);
  dt.magFilter = dt.minFilter = THREE.LinearFilter;
  dt.needsUpdate = true;
  const geo = new THREE.PlaneGeometry(width, length, sp.bands * 6, rows);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, 0, -length / 2);
  const mat = new THREE.ShaderMaterial({
    uniforms: {
      uSpec: { value: dt },
      uNow: { value: 0 },
      uSeconds: { value: seconds },
      uDuration: { value: frames * sp.step },
      uHeight: { value: height },
      uCanyon: { value: canyon ? 1 : 0 },
      uColorA: { value: new THREE.Color(colors[0]) },
      uColorB: { value: new THREE.Color(colors[1]) },
      uColorC: { value: new THREE.Color(colors[2]) },
      uLines: { value: lines },
      uFog: { value: 0.9 },
    },
    vertexShader: /* glsl */ `
      uniform sampler2D uSpec; uniform float uNow, uSeconds, uDuration, uHeight, uCanyon;
      varying float vH; varying float vFar; varying vec2 vUv;
      void main() {
        vUv = uv;
        float band = uCanyon > 0.5 ? abs(uv.x - 0.5) * 2.0 : uv.x;
        float t = uNow + (1.0 - uv.y) * uSeconds;
        float h = t < uDuration ? texture2D(uSpec, vec2(band, t / uDuration)).r : 0.0;
        h = uCanyon > 0.5 ? 1.0 - h : h;
        vH = h;
        vFar = 1.0 - uv.y;
        vec3 p = position;
        p.y += h * uHeight;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: /* glsl */ `
      uniform vec3 uColorA, uColorB, uColorC; uniform float uLines, uFog;
      varying float vH; varying float vFar; varying vec2 vUv;
      void main() {
        vec3 c = vH < 0.5 ? mix(uColorA, uColorB, vH * 2.0) : mix(uColorB, uColorC, vH * 2.0 - 1.0);
        float contour = abs(fract(vH * 10.0) - 0.5);
        c += uColorC * uLines * smoothstep(0.08, 0.0, contour) * vH;
        c = mix(c, uColorA, vFar * uFog);
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.update = (t) => {
    mat.uniforms.uNow.value = t;
  };
  return mesh;
}

// ---------------------------------------------------------------------------------------------------------------
// A full-frame fragment shader: the whole picture is one function of the pixel and t (Shadertoy-style).
// ---------------------------------------------------------------------------------------------------------------

const GLSL_SHADER_KIT = /* glsl */ `
${GLSL_NOISE}
float oeFbm(vec3 p) { float a = 0.5, s = 0.0; for (int i = 0; i < 5; i++) { s += a * oeNoise3(p); p = p * 2.02 + vec3(1.7, 9.2, 4.1); a *= 0.5; } return s; }
mat2 oeRot(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
float oeLuma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/**
 * shader(glsl, { channels, uniforms, z, transparent }) → a stage ({ renderer, scene, camera, canvas, material,
 * render(t) }) whose picture is one fragment shader over the whole frame. Write Shadertoy-style
 * `void mainImage(out vec4 fragColor, in vec2 fragCoord)` (or your own `main` writing gl_FragColor) with:
 *   iResolution (vec3), iTime (= t), iFrame, iMusic (vec4: bass, mid, high, beat pulse; zeros without a track),
 *   iChannel0..3 (sampler2D) and the kit's helpers oeNoise3, oeNoiseVec, oeFbm, oeRot, oeLuma, oeHash.
 * `channels`: up to four sources, each a path ("assets/hero.jpg"), a THREE.Texture, a 2D canvas you draw in
 * OE.onFrame, or another stage (its canvas: render that stage first each frame). `uniforms`: { uName: value } for
 * your own `uniform`s (numbers, [x, y] arrays for vec2–vec4, colours, textures), where a value can be a function of t
 * (`uGlow: (t) => OE.music.pulse(t)`); `st.uniforms.uName.value` can also be set in OE.onFrame. Channels are y-up like
 * Shadertoy's: `texture(iChannel0, fragCoord / iResolution.xy)` shows a frame-sized canvas upright. post(st, …) works on
 * it like on any stage. Words never go into the shader: text stays in HTML on top.
 */
export function shader(glsl, { channels = [], uniforms = {}, z = 0, canvas = null, transparent = false } = {}) {
  const st = stage({ z, canvas, transparent, background: null });
  st.camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const live = [];
  const sources = channels.slice(0, 4).map((src) => {
    if (!src) return null;
    if (typeof src === "string") return texture(src);
    if (src.isTexture) return src;
    const el = src.canvas instanceof HTMLCanvasElement ? src.canvas : src;
    if (!(el instanceof HTMLCanvasElement)) throw new Error("oe/fx.js shader: a channel is a path, a THREE.Texture, a canvas or a stage");
    const tex = new THREE.CanvasTexture(el);
    tex.colorSpace = THREE.SRGBColorSpace;
    live.push(tex);
    return tex;
  });
  // [x, y] / [x, y, z] / [x, y, z, w] become vectors, so a uniform can be written and returned as a plain array.
  const VEC = { 2: THREE.Vector2, 3: THREE.Vector3, 4: THREE.Vector4 };
  const asUniform = (v) => (Array.isArray(v) && VEC[v.length] && v.every((x) => typeof x === "number") ? new VEC[v.length](...v) : v);
  const own = {};
  const dynamic = [];
  for (const [name, value] of Object.entries(uniforms)) {
    if (typeof value === "function") {
      dynamic.push([name, value]);
      own[name] = { value: asUniform(value(0)) };
    } else own[name] = { value: asUniform(value) };
  }
  const blank = new THREE.DataTexture(new Uint8Array([0, 0, 0, 255]), 1, 1);
  blank.needsUpdate = true;
  const u = {
    ...own,
    iResolution: { value: new THREE.Vector3(W, H, 1) },
    iTime: { value: 0 },
    iFrame: { value: 0 },
    iMusic: { value: new THREE.Vector4() },
    uOeLinear: { value: 0 },
  };
  for (let i = 0; i < 4; i++) u[`iChannel${i}`] = { value: sources[i] || blank };
  const body = /void\s+mainImage\s*\(/.test(glsl)
    ? `${glsl}
void main() { vec4 c = vec4(0.0, 0.0, 0.0, 1.0); mainImage(c, vUv * iResolution.xy); gl_FragColor = c; ${"OE_LINEAR"} }`
    : glsl.replace(/}\s*$/, ` ${"OE_LINEAR"} }`);
  const material = new THREE.ShaderMaterial({
    uniforms: u,
    transparent,
    depthTest: false,
    depthWrite: false,
    vertexShader: /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`,
    fragmentShader: /* glsl */ `
uniform vec3 iResolution; uniform float iTime; uniform int iFrame; uniform vec4 iMusic; uniform float uOeLinear;
uniform sampler2D iChannel0, iChannel1, iChannel2, iChannel3;
varying vec2 vUv;
${GLSL_SHADER_KIT}
${body.replace("OE_LINEAR", "gl_FragColor.rgb = mix(gl_FragColor.rgb, pow(max(gl_FragColor.rgb, 0.0), vec3(2.2)), uOeLinear);")}`,
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material);
  quad.frustumCulled = false;
  st.scene.add(quad);
  st.material = material;
  st.uniforms = u;
  const draw = st.render;
  st.render = (t = 0) => {
    u.iTime.value = t;
    u.iFrame.value = Math.round(t * OE.fps);
    const m = OE.music;
    if (m && m.bass) u.iMusic.value.set(m.bass(t), m.mid(t), m.high(t), m.pulse ? m.pulse(t) : 0);
    for (const [name, fn] of dynamic) {
      const v = fn(t);
      if (Array.isArray(v) && u[name].value && u[name].value.fromArray) u[name].value.fromArray(v);
      else u[name].value = v;
    }
    for (const tex of live) tex.needsUpdate = true;
    // Through post the scene is read as linear light; the shader writes display colours, like Shadertoy.
    u.uOeLinear.value = st.post ? 1 : 0;
    draw(t);
  };
  return st;
}

// ---------------------------------------------------------------------------------------------------------------
// Post-processing: one bloom and one finishing pass, every effect a number you can move from t.
// ---------------------------------------------------------------------------------------------------------------

const POST_DEFAULTS = {
  bloom: 0, // glow strength (0–2)
  bloomThreshold: 0.7, // brightness that starts to glow (0–1)
  bloomRadius: 1, // glow size (0.5–3)
  chroma: 0, // chromatic aberration, px at the edges
  grain: 0, // film grain (0–1)
  vignette: 0, // (0–1)
  scanlines: 0, // (0–1)
  dither: 0, // ordered dither to n levels per channel (0 = off, 2–16)
  ditherScale: 2, // px per dither cell
  pixelate: 0, // px per block (0 = off)
  halftone: 0, // dot cell in px (0 = off)
  glitch: 0, // slice and block displacement (0–1)
  contrast: 1,
  saturation: 1,
  exposure: 1,
  invert: 0, // (0–1)
  tint: "#ffffff", // multiplied colour
  duotone: 0, // 0..1 mix to a two-colour map from shadow to light
  shadow: "#000000",
  light: "#ffffff",
};

/**
 * post(stage, { bloom, chroma, grain, … }) → { set(params), params, render(t) }: attaches to stage.render. Every
 * parameter above can change per frame: post.set({ glitch: OE.music.pulse(t) * 0.6 }).
 */
export function post(st, opts = {}) {
  const { renderer, scene, camera } = st;
  const p = { ...POST_DEFAULTS, ...opts };
  const rtOpts = { type: THREE.HalfFloatType, colorSpace: THREE.LinearSRGBColorSpace };
  const sceneRT = new THREE.WebGLRenderTarget(W, H, { ...rtOpts, samples: 4 });
  const q = 4;
  const a = new THREE.WebGLRenderTarget(Math.round(W / q), Math.round(H / q), rtOpts);
  const b = new THREE.WebGLRenderTarget(Math.round(W / q), Math.round(H / q), rtOpts);
  const quadScene = new THREE.Scene();
  const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
  quad.frustumCulled = false;
  quadScene.add(quad);
  const vs = /* glsl */ `varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
  const bright = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uThreshold: { value: 0.7 } },
    vertexShader: vs,
    fragmentShader: /* glsl */ `uniform sampler2D tSrc; uniform float uThreshold; varying vec2 vUv;
      void main() { vec3 c = texture2D(tSrc, vUv).rgb; float l = max(c.r, max(c.g, c.b)); gl_FragColor = vec4(c * smoothstep(uThreshold, uThreshold + 0.25, l), 1.0); }`,
  });
  const blur = new THREE.ShaderMaterial({
    uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } },
    vertexShader: vs,
    fragmentShader: /* glsl */ `uniform sampler2D tSrc; uniform vec2 uDir; varying vec2 vUv;
      void main() {
        vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
        c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162; c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
        c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703; c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const finish = new THREE.ShaderMaterial({
    uniforms: {
      tScene: { value: null },
      tBloom: { value: null },
      uRes: { value: new THREE.Vector2(W, H) },
      uTime: { value: 0 },
      uBloom: { value: 0 },
      uChroma: { value: 0 },
      uGrain: { value: 0 },
      uVignette: { value: 0 },
      uScan: { value: 0 },
      uDither: { value: 0 },
      uDitherScale: { value: 2 },
      uPixel: { value: 0 },
      uHalftone: { value: 0 },
      uGlitch: { value: 0 },
      uContrast: { value: 1 },
      uSaturation: { value: 1 },
      uExposure: { value: 1 },
      uInvert: { value: 0 },
      uTint: { value: new THREE.Color(1, 1, 1) },
      uDuotone: { value: 0 },
      uShadow: { value: new THREE.Color(0, 0, 0) },
      uLight: { value: new THREE.Color(1, 1, 1) },
      uAlpha: { value: opts.alpha ? 1 : 0 },
    },
    vertexShader: vs,
    fragmentShader: /* glsl */ `
      uniform sampler2D tScene, tBloom; uniform vec2 uRes;
      uniform float uTime, uBloom, uChroma, uGrain, uVignette, uScan, uDither, uDitherScale, uPixel, uHalftone, uGlitch, uContrast, uSaturation, uExposure, uInvert, uDuotone, uAlpha;
      uniform vec3 uTint, uShadow, uLight;
      varying vec2 vUv;
      float h2(vec2 p) { return fract(sin(dot(p, vec2(12.9898, 78.233))) * 43758.5453); }
      vec3 toSrgb(vec3 c) { c = max(c, 0.0); return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c)); }
      float bayer(vec2 p) {
        vec2 q = mod(p, 4.0); int i = int(q.x) + int(q.y) * 4;
        float m[16]; m[0]=0.;m[1]=8.;m[2]=2.;m[3]=10.;m[4]=12.;m[5]=4.;m[6]=14.;m[7]=6.;m[8]=3.;m[9]=11.;m[10]=1.;m[11]=9.;m[12]=15.;m[13]=7.;m[14]=13.;m[15]=5.;
        for (int k = 0; k < 16; k++) if (k == i) return m[k] / 16.0;
        return 0.0;
      }
      void main() {
        vec2 uv = vUv;
        float frame = floor(uTime * 30.0 + 0.5);
        if (uPixel >= 2.0) { vec2 cell = uPixel / uRes; uv = (floor(uv / cell) + 0.5) * cell; }
        if (uGlitch > 0.0) {
          float step24 = floor(uTime * 24.0);
          float band = floor(uv.y * 48.0);
          if (h2(vec2(band, step24)) < uGlitch * 0.35) uv.x += (h2(vec2(band, step24 + 7.0)) - 0.5) * 0.14 * uGlitch;
          vec2 blk = floor(uv * vec2(10.0, 18.0));
          if (h2(blk + step24 * 1.7) < uGlitch * 0.1) uv += (vec2(h2(blk + 1.0), h2(blk + 2.0)) - 0.5) * 0.06;
        }
        vec2 dir = uv - 0.5;
        float ch = uChroma / uRes.x + uGlitch * 0.004;
        vec4 base = texture2D(tScene, uv);
        vec3 col = vec3(texture2D(tScene, uv + dir * ch * 2.0).r, base.g, texture2D(tScene, uv - dir * ch * 2.0).b);
        col += texture2D(tBloom, uv).rgb * uBloom;
        col = toSrgb(col * uExposure);
        col = (col - 0.5) * uContrast + 0.5;
        float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
        col = mix(vec3(l), col, uSaturation) * uTint;
        col = mix(col, mix(uShadow, uLight, clamp(l, 0.0, 1.0)), uDuotone);
        if (uHalftone >= 2.0) {
          vec2 px = vUv * uRes;
          vec2 r = mat2(0.7071, -0.7071, 0.7071, 0.7071) * px;
          vec2 cell = mod(r, uHalftone) - uHalftone * 0.5;
          float lum = clamp(dot(col, vec3(0.299, 0.587, 0.114)), 0.0, 1.0);
          float dotR = sqrt(1.0 - lum) * uHalftone * 0.62;
          col = mix(col, col * 0.15, smoothstep(dotR + 0.75, dotR - 0.75, length(cell)));
        }
        if (uDither >= 2.0) {
          float th = bayer(floor(vUv * uRes / max(1.0, uDitherScale))) - 0.5;
          col = floor(col * (uDither - 1.0) + 0.5 + th) / (uDither - 1.0);
        }
        if (uScan > 0.0) col *= 1.0 - uScan * 0.35 * (0.5 + 0.5 * sin(vUv.y * uRes.y * 1.5708));
        col = mix(col, 1.0 - col, uInvert);
        float v = smoothstep(0.95, 0.25, length(dir * vec2(1.0, uRes.y / uRes.x) * 0.75));
        col *= mix(1.0, v, uVignette);
        col += (h2(vUv * uRes + frame * 17.31) - 0.5) * uGrain * 0.22;
        gl_FragColor = vec4(clamp(col, 0.0, 1.0), uAlpha > 0.5 ? clamp(base.a + l, 0.0, 1.0) : 1.0);
      }`,
  });
  const pass = (mat, target) => {
    quad.material = mat;
    renderer.setRenderTarget(target);
    renderer.render(quadScene, quadCam);
  };
  const api = {
    params: p,
    set(next) {
      Object.assign(p, next);
      return api;
    },
    render(t = 0) {
      renderer.setRenderTarget(sceneRT);
      renderer.render(scene, camera);
      const u = finish.uniforms;
      if (p.bloom > 0) {
        bright.uniforms.tSrc.value = sceneRT.texture;
        bright.uniforms.uThreshold.value = p.bloomThreshold;
        pass(bright, a);
        for (let i = 0; i < 2; i++) {
          blur.uniforms.tSrc.value = a.texture;
          blur.uniforms.uDir.value.set((p.bloomRadius * (1 + i)) / a.width, 0);
          pass(blur, b);
          blur.uniforms.tSrc.value = b.texture;
          blur.uniforms.uDir.value.set(0, (p.bloomRadius * (1 + i)) / a.height);
          pass(blur, a);
        }
      }
      u.tScene.value = sceneRT.texture;
      u.tBloom.value = a.texture;
      u.uTime.value = t;
      u.uBloom.value = p.bloom;
      u.uChroma.value = p.chroma;
      u.uGrain.value = p.grain;
      u.uVignette.value = p.vignette;
      u.uScan.value = p.scanlines;
      u.uDither.value = p.dither;
      u.uDitherScale.value = p.ditherScale;
      u.uPixel.value = p.pixelate;
      u.uHalftone.value = p.halftone;
      u.uGlitch.value = p.glitch;
      u.uContrast.value = p.contrast;
      u.uSaturation.value = p.saturation;
      u.uExposure.value = p.exposure;
      u.uInvert.value = p.invert;
      u.uTint.value.set(p.tint);
      u.uDuotone.value = p.duotone;
      u.uShadow.value.set(p.shadow);
      u.uLight.value.set(p.light);
      pass(finish, null);
    },
  };
  // A cleared bloom target, so bloom 0 adds nothing.
  renderer.setRenderTarget(a);
  renderer.setClearColor(0x000000, 0);
  renderer.clear();
  renderer.setRenderTarget(null);
  if (scene.background === null && !opts.alpha) renderer.setClearColor(0x000000, 1);
  st.post = api;
  return api;
}
