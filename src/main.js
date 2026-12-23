// Glasshands, phase 1: one hand behind cream satin glass.
// Rendering: the hand's distance from the glass is drawn into one texture, split into depth
// layers, each layer blurred more the further it sits behind the glass, then summed into
// shadow on the glass. Motion: critically damped springs.
import * as THREE from 'three';
import GUI from 'lil-gui';
import { loadHand, POSES, mixPose } from './hand.js';

const P = {
  glass: '#d6d6d6', ink: '#740722',
  handSize: 1.34, phoneSize: 1.5, restGap: 1.6, follow: 9.8, pressSpeed: 21.5, slam: 1, snap: 1,
  spread: 1.1, curl: -.23, thumb: .79, thumbIn: .13, lean: .16, armTilt: .57, armLength: 40.5, armWidth: 4.25, wrist: .65, palmFill: -.65, heel: .7, roll: 1, breathe: 1.79,
  pointSpeed: 9, pointBelow: .5, pointLean: 1.1, fist: 1, pointThumbLen: .6,
  tapSpread: 3.8, tapDelay: .06, tapHold: .07, shake: 1, shakeSpeed: 1.25,
  printY: 5, printFlow: .39, knockTime: 6.5, poundTime: 4.2, poundRate: 3, poundBack: 4, poundShake: 4, poundLean: .3,
  fistHold: false, fistK: 1.53, fistM: 2.45, fistT: .16, fistT0: -.42, fistT1: 1.72, fistT2: .07, fistSwing: -.84, fistSpread: .34, fistThumbLen: .51, fistX: -.4, fistY: -1.2,
  calmTime: 12, calmGrip: 2.5, twitchRate: 2.5, twitchSpeed: 25, jitter: .25, shove: 25, shoveRate: .8,
  clawHold: false, clawK: .15, clawM: 1.2, clawT: 1, clawSpread: 1.4,
  slamDelay: 3.1, slamMax: 6, slamRamp: 4, slamPeak: 8, slamTrickle: .25, slamTime: 1, slamHold: .74, slamDepth: 30.5, slamShake: 3.7, sideways: .17, smearChance: .26, smear: 1.7, fullAt: .8, dryTime: 4, stillTime: 8, fadeTime: 6, fadeTo: 0,
  colours: ['#740722', '#0093b8', '#00b8b5', '#018911', '#bfb903', '#cc5c00', '#f00000'], colourOrder: false, wetMix: 0,
  paintAmt: .93, stamp: 11.2, reach: 2, flow: 7.7, paintHold: .12, lanes: .25,
  streaks: .39, pores: .34, specks: .2, ragged: .5, freshBlur: 30, sharpen: .8,
  hold: false,
  blur: .61, soft: .05, fade: 22, shape: 1.4, rim: 1, mottle: .02, grain: .008,
}; // Taha's tuned values, 2026-12-21

window.P = P; window.POSES = POSES; // for tuning from the console

// ---------- renderer, camera (1 unit = 1 cm, glass at z = 0) ----------
const renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false });
const DPR = 1; // ponytail: the glass is all soft blur, so its working layers use css pixels; full-res on a 1.25x laptop ran at 15 fps
renderer.setPixelRatio(Math.min(devicePixelRatio, 2)); // the final picture alone at screen resolution, so grain and paint edges are not stretched into a dot grid
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(30, 1, 10, 1000);
const CAM_Z = 160;
let W = 0, H = 0, PPC = 20; // css px per cm on the glass
const GUTTER = location.search.includes('compare') ? 250 : 0; // side-by-side page: the panel gets its own column

// ---------- render targets ----------
const HF = { type: THREE.HalfFloatType, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false };
const depthRT = new THREE.WebGLRenderTarget(1, 1, { ...HF, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const CENTERS = [0, .45, 1.1, 2.2, 4, 7, 12, 21, 36, 62]; // cm behind the glass
const layers = CENTERS.map(() => ({ a: new THREE.WebGLRenderTarget(1, 1, HF), b: new THREE.WebGLRenderTarget(1, 1, HF), sigma: 0 }));

// hand material: writes coverage and distance behind the glass
const depthMat = new THREE.ShaderMaterial({
  uniforms: { idx: { value: 0 } }, // slam hands: which paint colour this hand prints
  vertexShader: /* glsl */`
    #include <common>
    #include <skinning_pars_vertex>
    varying float vDepth;
    void main() {
      #include <skinbase_vertex>
      #include <begin_vertex>
      #include <skinning_vertex>
      vec4 wp = modelMatrix * vec4(transformed, 1.0);
      vDepth = -wp.z;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }`,
  fragmentShader: /* glsl */`
    varying float vDepth; uniform float idx;
    void main() { gl_FragColor = vec4(1.0, max(vDepth, 0.0), idx, 1.0); }`,
  side: THREE.DoubleSide,
});

// ---------- full-screen passes ----------
const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2));
const quadScene = new THREE.Scene(); quadScene.add(quad);
const VS = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }`;
function pass(mat, target) { quad.material = mat; renderer.setRenderTarget(target); renderer.render(quadScene, quadCam); }

// split: how much of this pixel belongs to layer k (neighbouring layers share it linearly, so no seams)
const splitMat = new THREE.ShaderMaterial({
  uniforms: { tSrc: { value: null }, c: { value: new THREE.Vector3() } },
  vertexShader: VS,
  fragmentShader: /* glsl */`
    uniform sampler2D tSrc; uniform vec3 c; varying vec2 vUv;
    void main() {
      vec4 s = texture2D(tSrc, vUv); float d = s.g, w = 0.0;
      if (s.r > 0.5) {
        if (d <= c.y) w = c.x < 0.0 ? 1.0 : clamp((d - c.x) / (c.y - c.x), 0.0, 1.0);
        else          w = c.z < 0.0 ? 1.0 : clamp((c.z - d) / (c.z - c.y), 0.0, 1.0);
      }
      gl_FragColor = vec4(w, 0.0, 0.0, 1.0);
    }`,
});
// separable gaussian, 15 taps spaced so they span about +-2.8 sigma
const blurMat = new THREE.ShaderMaterial({
  uniforms: { tSrc: { value: null }, step: { value: new THREE.Vector2() } },
  vertexShader: VS,
  fragmentShader: /* glsl */`
    uniform sampler2D tSrc; uniform vec2 step; varying vec2 vUv;
    void main() {
      float s = 0.0, ws = 0.0;
      for (int i = -7; i <= 7; i++) { float x = float(i); float w = exp(-x * x / 12.5); s += texture2D(tSrc, vUv + step * x).r * w; ws += w; }
      gl_FragColor = vec4(s / ws, 0.0, 0.0, 1.0);
    }`,
});
// composite: summed shadow over satin glass, with mottle, grain, backlight and a warm rim
const NOISE = /* glsl */`
    // sin-free hash (Dave Hoskins): the sin() version broke into diagonal stripes on some GPUs, visible in the ink
    float hash(vec2 p) { vec3 q = fract(vec3(p.xyx) * .1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
    float vnoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
      return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y); }`;
const sampleLines = CENTERS.map((_, k) => `d += texture2D(L${k}, vUv).r * fade[${k}];`).join('\n');
const compMat = new THREE.ShaderMaterial({
  uniforms: {
    ...Object.fromEntries(CENTERS.map((_, k) => [`L${k}`, { value: null }])),
    fade: { value: new Float32Array(CENTERS.length) },
    glass: { value: new THREE.Color() }, ink: { value: new THREE.Color() },
    tPaint: { value: null }, tCol: { value: null }, paintAmt: { value: 1 }, streaks: { value: 0 }, pores: { value: 0 }, specks: { value: 0 }, ragged: { value: 0 }, freshBlur: { value: 0 }, ptexel: { value: new THREE.Vector2() },
    shape: { value: 1 }, rim: { value: 1 }, mottle: { value: 0 }, grain: { value: 0 }, res: { value: new THREE.Vector2() }, time: { value: 0 },
    tClear: { value: null }, tDepth: { value: null }, clarity: { value: 0 }, clearBlur: { value: 0 }, depthBlur: { value: 0 }, lens: { value: 0 }, gapCm: { value: 0 }, fadeDist: { value: 22 },
  },
  vertexShader: VS,
  fragmentShader: /* glsl */`
    ${CENTERS.map((_, k) => `uniform sampler2D L${k};`).join(' ')}
    uniform float fade[${CENTERS.length}]; uniform vec3 glass, ink; uniform float shape, rim, mottle, grain, time; uniform vec2 res;
    varying vec2 vUv;
    uniform sampler2D tClear, tDepth; uniform float clarity, clearBlur, depthBlur, lens, gapCm, fadeDist;
    uniform sampler2D tPaint, tCol; uniform float paintAmt, streaks, pores, specks, ragged, freshBlur; uniform vec2 ptexel;
    ${NOISE}
    void main() {
      float d = 0.0;
      ${sampleLines}
      float t = pow(clamp(d, 0.0, 1.0), shape);
      // 404 page: through a finger-wiped stroke the glass is clear, so the hand shows sharp there,
      // blurred only by clearBlur plus depthBlur per cm it sits behind the glass, and bent by a wobbly water lens
      float wm = clarity > 0.0 ? texture2D(tClear, vUv).a : 0.0;
      if (wm > .001) {
        vec2 p0 = vUv * res;
        vec2 uv = vUv + lens * (vec2(vnoise(p0 / 14.0), vnoise(p0 / 14.0 + 5.0)) - .5) / res;
        float R = clearBlur + depthBlur * gapCm, s = 0.0;
        for (int i = 0; i < 17; i++) { // a disc of samples on the golden angle
          float a = float(i) * 2.39996, rr = sqrt(float(i) / 16.0) * R;
          vec4 q = texture2D(tDepth, uv + rr * vec2(cos(a), sin(a)) / res);
          s += q.r > .5 ? .05 + .95 * exp(-pow(q.g / fadeDist, 2.0)) : 0.0;
        }
        t = mix(t, pow(s / 17.0, shape), clarity * wm);
      }
      vec2 px = vUv * res;
      vec3 g = glass;
      g *= 1.0 + 0.035 * (1.0 - smoothstep(0.0, 0.9, distance(vUv, vec2(0.46, 0.64))));      // backlight
      g *= 1.0 + mottle * ((vnoise(px / 210.0) - 0.5) + 0.6 * (vnoise(px / 90.0 + 7.0) - 0.5)); // hand-etched unevenness
      vec3 col = mix(g, ink, t);
      col += vec3(0.05, 0.016, -0.008) * rim * smoothstep(0.12, 0.45, t) * (1.0 - smoothstep(0.45, 0.85, t)); // light through thin skin
      // paint on the glass, over the hands, like the tar in the reference: matte, a crisp ragged edge,
      // faint vertical drag streaks, tiny pin-holes of glass showing through, dark specks spattered round the edge.
      // All of it is fixed to the glass (no time), so the texture never crawls.
      // tCol holds colour x thickness, so colour = tCol / thickness stays clean where prints and drips blend
      vec4 pv = texture2D(tPaint, vUv); float h = pv.r, fresh = pv.g; vec3 m = texture2D(tCol, vUv).rgb;
      if (fresh > .01) { // just hit: the print is soft and blurred, then sharpens into crisp tar
        vec2 r = fresh * freshBlur / res; // blur radius in screen pixels, shrinking as the paint settles
        float a = h; vec3 am = m;
        for (int i = 0; i < 8; i++) { float t = float(i) * .785398; vec2 o1 = r * vec2(cos(t), sin(t)), o2 = .5 * r * vec2(cos(t + .39), sin(t + .39));
          a += texture2D(tPaint, vUv + o1).r + texture2D(tPaint, vUv + o2).r; am += texture2D(tCol, vUv + o1).rgb + texture2D(tCol, vUv + o2).rgb; }
        h = a / 17.0; m = am / 17.0;
      }
      float edge = smoothstep(.1 - .09 * fresh, .16 + .2 * fresh, h + (1.0 - fresh) * ragged * .12 * (vnoise(px / 2.5) - .5 + .6 * (vnoise(px / 9.0) - .5)));
      float pin = step(1.0 - .02 * pores, hash(floor(px / 1.6))) * smoothstep(.16, .3, h) * (1.0 - fresh);   // glass showing through
      float near = 0.0, nh = 0.0; vec3 nm = vec3(0.0); // neighbours 3 texels away: for the specks and their colour
      for (int i = 0; i < 4; i++) { vec2 o = (i < 2 ? vec2(ptexel.x, 0.0) : vec2(0.0, ptexel.y)) * (i == 0 || i == 2 ? 3.0 : -3.0);
        float hh = texture2D(tPaint, vUv + o).r; near = max(near, hh); nh += hh; nm += texture2D(tCol, vUv + o).rgb; }
      vec3 paintCol = h > .05 ? m / h : nm / max(nh, 1e-4);
      vec3 pc = paintCol * (1.0 + streaks * .5 * (vnoise(px * vec2(.22, .008)) - .5)
                                + streaks * .25 * (vnoise(px * vec2(.9, .03) + 11.0) - .5));
      float speck = step(1.0 - .06 * specks, hash(floor(px / 2.2) + 7.3)) * smoothstep(.05, .2, near) * (1.0 - edge) * (1.0 - fresh);
      float cover = max(edge * (1.0 - pin), speck) * paintAmt;
      col = mix(col, pc, cover);
      col += (hash(px + fract(time) * 61.0) - 0.5) * grain * (1.0 - 0.6 * t);
      gl_FragColor = vec4(col, 1.0);
      #include <colorspace_fragment>
    }`,
});

// ---------- paint: slam hands leave wet paint on the glass, and where it is thick it runs down in drips ----------
// stamp: the slam hands alone, drawn at quarter size; skin within `reach` of the glass deposits paint.
// sim: paint above `hold` slides one texel down per step, fastest in a few fixed drip lanes and in stop-start lurches.
const PAINT = .25;
const stampRT = new THREE.WebGLRenderTarget(1, 1, { ...HF, depthBuffer: true, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
const paintRT = [new THREE.WebGLRenderTarget(1, 1, HF), new THREE.WebGLRenderTarget(1, 1, HF)];
const colRT = [new THREE.WebGLRenderTarget(1, 1, HF), new THREE.WebGLRenderTarget(1, 1, HF)]; // colour x thickness, moving with the paint
let paintI = 0;
const NCOL = P.colours.length;
const simMat = new THREE.ShaderMaterial({
  uniforms: { tPaint: { value: null }, tCol: { value: null }, tStamp: { value: null }, texel: { value: new THREE.Vector2() },
    time: { value: 0 }, dt: { value: 0 }, sharpen: { value: 1 }, flow: { value: 1 }, hold: { value: 1 }, reach: { value: 1 }, amount: { value: 1 }, lanes: { value: 1 },
    pal: { value: P.colours.map(() => new THREE.Color()) }, wetMix: { value: 0 }, outCol: { value: 0 } },
  vertexShader: VS,
  fragmentShader: /* glsl */`
    uniform sampler2D tPaint, tCol, tStamp; uniform vec2 texel; uniform float time, dt, sharpen, flow, hold, reach, amount, lanes;
    uniform vec3 pal[${NCOL}]; uniform float wetMix, outCol; // outCol: this pass writes colour (1) or thickness (0)
    varying vec2 vUv;
    ${NOISE}
    float lane(float x) { return smoothstep(.45, .8, vnoise(vec2(x * lanes, 3.7))); }          // only some columns carry drips
    float go(float x) { return smoothstep(.3, .7, vnoise(vec2(x * lanes * 3.0, time * 1.3))); } // stick-slip: stall, then lurch
    float down(float h, float x) { return max(h - hold, 0.0) * min(flow * dt, .9) * (.12 + .88 * lane(x)) * go(x); }
    void main() {
      float x = floor(vUv.x / texel.x);
      vec4 c = texture2D(tPaint, vUv); float h = c.r, hu = texture2D(tPaint, vUv + vec2(0.0, texel.y)).r;
      vec4 s = texture2D(tStamp, vUv);
      float stamp = s.r > 0.5 ? 1.0 - smoothstep(0.0, reach, s.g) : 0.0;
      float fresh = max(c.g - dt / max(sharpen, .01), step(.01, stamp)); // freshly laid paint, fading as it settles
      float dh = down(h, x), dhu = down(hu, x), st = stamp * amount * dt, raw = h - dh + dhu + st, hn = min(raw, 4.0);
      if (outCol < .5) { gl_FragColor = vec4(hn, fresh, 0.0, 1.0); return; }
      // colour travels with the paint: the share that drips out leaves, the share dripping in from above arrives, the print adds its own
      vec3 sc = pal[int(s.b + .5)];
      vec3 m = texture2D(tCol, vUv).rgb * (1.0 - dh / max(h, 1e-4)) + texture2D(tCol, vUv + vec2(0.0, texel.y)).rgb * (dhu / max(hu, 1e-4)) + sc * st;
      m = mix(m, sc * raw, (1.0 - wetMix) * stamp); // wetMix 0: a new print covers what is under it; 1: wet paint blends
      gl_FragColor = vec4(m * hn / max(raw, 1e-4), 1.0);
    }`,
});
// coverage: twice a second, a 64x36 sample of the paint is read back; once enough of the glass is painted the hands stop and the paint dries
const coverRT = new THREE.WebGLRenderTarget(64, 36);
const coverPx = new Uint8Array(64 * 36 * 4);
const coverMat = new THREE.ShaderMaterial({ uniforms: { tPaint: { value: null } }, vertexShader: VS,
  fragmentShader: `uniform sampler2D tPaint; varying vec2 vUv; void main() { gl_FragColor = vec4(step(.13, texture2D(tPaint, vUv).r), 0.0, 0.0, 1.0); }` });
const wall = { cover: 0 }; let coverAt = 0, fullAt = -1; // fullAt: when the wall filled up (-1 = not yet)
window.clearPaint = clearPaint; // for tuning from the console
function clearPaint() { [...paintRT, ...colRT].forEach(r => { renderer.setRenderTarget(r); renderer.setClearColor(0x000000, 0); renderer.clear(); }); fullAt = -1; }

// ---------- size ----------
function resize() {
  W = innerWidth - GUTTER; H = innerHeight;
  renderer.setSize(W, H, false);
  renderer.domElement.style.width = W + 'px'; renderer.domElement.style.height = H + 'px'; // phones: the visible height, not 100vh under the toolbars
  PPC = Math.min(W, H) / 46 * P.handSize * (W < H ? P.phoneSize : 1); // sized by the shorter side: unchanged on a laptop, phone-sized on a tall phone
  const hCm = H / PPC;
  camera.fov = THREE.MathUtils.radToDeg(2 * Math.atan(hCm / 2 / CAM_Z));
  camera.aspect = W / H; camera.position.set(0, 0, CAM_Z); camera.updateProjectionMatrix();
  const bw = Math.round(W * DPR), bh = Math.round(H * DPR);
  depthRT.setSize(bw, bh);
  layers.forEach((L, k) => {
    // blur radius grows with distance; each layer's resolution drops so the blur stays ~3 texels wide
    // P.soft: even skin pressed flat on satin glass keeps a soft edge, never a paper cut-out
    const sigmaPx = (P.soft + 0.13 * CENTERS[k]) * PPC * DPR * P.blur;
    let scale = .5; while (scale > 1 / 16 && sigmaPx * scale / 2 > 1.5) scale /= 2;
    L.w = Math.max(2, Math.round(bw * scale)); L.h = Math.max(2, Math.round(bh * scale));
    L.sigma = Math.max(.01, sigmaPx * scale);
    L.a.setSize(L.w, L.h); L.b.setSize(L.w, L.h);
  });
  compMat.uniforms.res.value.set(renderer.domElement.width, renderer.domElement.height);
  const pw = Math.max(2, Math.round(W * PAINT)), ph = Math.max(2, Math.round(H * PAINT));
  stampRT.setSize(pw, ph); [...paintRT, ...colRT].forEach(r => r.setSize(pw, ph)); // ponytail: resizing wipes the paint
  simMat.uniforms.texel.value.set(1 / pw, 1 / ph); compMat.uniforms.ptexel.value.set(1 / pw, 1 / ph);
}
addEventListener('resize', resize);

// ---------- input ----------
const mouse = { x: 0, y: 0, inside: matchMedia('(pointer: coarse)').matches, down: false, downAt: -9 }; // a touch screen has no cursor to leave: the hand waits at rest distance
const toCm = (cx, cy) => [(cx - W / 2) / PPC, -(cy - H / 2) / PPC];
// side-by-side page: only its replayed events steer the hand, so working the panel leaves the hand still
const ours = e => !(GUTTER && e.isTrusted);
addEventListener('pointermove', e => { if (!ours(e)) return; [mouse.x, mouse.y] = toCm(e.clientX, e.clientY); mouse.inside = true; });
document.documentElement.addEventListener('pointerleave', e => { if (ours(e) && e.pointerType !== 'touch') mouse.inside = false; }); // lifting a finger is not leaving: the hand waits where it was left
renderer.domElement.addEventListener('pointerdown', e => { if (!ours(e)) return; [mouse.x, mouse.y] = toCm(e.clientX, e.clientY); mouse.inside = true; mouse.down = true; mouse.downAt = clock; });
addEventListener('pointerup', e => { if (ours(e)) mouse.down = false; });

// ---------- springs ----------
function spring(s, target, w, dt, zeta = 1) { // rate w (1/s); zeta 1 = critically damped, < 1 carries momentum
  const n = Math.ceil(dt / .004), h = dt / n; // small fixed steps: a slow frame moves the same way as a fast one
  for (let i = 0; i < n; i++) { const a = w * w * (target - s.x) - 2 * zeta * w * s.v; s.v += a * h; s.x += s.v * h; }
}

// ---------- go ----------
import handB64 from './hand-model.js'; // the model travels inside the code as text
const HAND = Uint8Array.from(atob(handB64), c => c.charCodeAt(0)).buffer;
const hand = await loadHand(HAND);
hand.mesh.material = hand.arm.material = depthMat;
hand.pads.children.forEach(m => m.material = depthMat);
const padZ = hand.pads.position.z;
window.hand = hand; // for tuning from the console
scene.add(hand.root);

// ---------- slam hands: after the first press, extra hands rush up out of the dark and slam the glass ----------
const slams = await Promise.all(Array.from({ length: 6 }, () => loadHand(HAND)));
slams.forEach(h => {
  h.mat = depthMat.clone(); // own copy, so each hand can print its own colour
  h.mesh.material = h.arm.material = h.mat; h.pads.children.forEach(m => m.material = h.mat);
  h.root.traverse(o => o.layers.enable(1)); // layer 1: drawn again on their own to stamp paint
  h.root.visible = false; h.s = { on: false }; scene.add(h.root);
});
const rnd = (a, b) => a + Math.random() * (b - a);
let nextSlam = 0, slamAt = -9, lastCol = -1;
function nextColour() { // in order, or at random but never the same colour twice running
  if (P.colourOrder) return lastCol = (lastCol + 1) % NCOL;
  let i; do i = Math.floor(Math.random() * NCOL); while (i === lastCol);
  return lastCol = i;
}
function spawnSlam(h) {
  h.mat.uniforms.idx.value = nextColour();
  const xr = W / PPC / 2, yr = H / PPC / 2, side = Math.random() < P.sideways, sm = Math.random() < P.smearChance, ang = rnd(0, Math.PI * 2), len = P.smear * rnd(.4, 1);
  h.s = { on: true, t0: clock, a: rnd(.35, .6) * P.slamTime, h: rnd(.25, .6) * P.slamHold, w: rnd(.6, 1), x: rnd(-.85, .85) * xr, y: rnd(-.75, .85) * yr,
    tilt: side ? Math.sign(rnd(-1, 1)) * Math.PI / 2 + rnd(-.2, .2) : rnd(-.5, .5), mirror: Math.random() < .5, // mirrored = a right hand
    smear: sm ? [Math.cos(ang) * len, Math.sin(ang) * len] : [0, 0], spread: rnd(.9, 1.25), hit: false };
  h.root.visible = true;
}
function updateSlam(h) { // rush in (accelerating), hold flat (maybe smearing), pull back
  const s = h.s; if (!s.on) return;
  const el = clock - s.t0; let gap, u = 0;
  if (el < s.a) { const k = el / s.a; gap = P.slamDepth * (1 - k * k); }
  else if (el < s.a + s.h) { gap = 0; u = (el - s.a) / s.h; if (!s.hit) { s.hit = true; slamAt = clock; } }
  else if (el < s.a + s.h + s.w) { const k = (el - s.a - s.h) / s.w; gap = P.slamDepth * k * k * (3 - 2 * k); u = 1; }
  else { s.on = false; h.root.visible = false; return; }
  const t = THREE.MathUtils.clamp(1 - gap / 4, 0, 1), e = u * u * (3 - 2 * u);
  h.pose(POSES.open, POSES.press, t, { spread: P.spread * s.spread, curl: P.curl, thumb: P.thumb, pitch: P.lean });
  h.root.rotation.z = s.tilt; h.root.scale.x = s.mirror ? -1 : 1;
  h.root.position.set(s.x + s.smear[0] * e, s.y + s.smear[1] * e, 0);
  h.armPivot.rotation.x = P.armTilt - h.inner.rotation.x;
  h.pads.position.z = padZ + P.palmFill * t;
  h.padsByPart.thumbMound.position.z = h.padsByPart.pinkyHeel.position.z = P.heel;
  h.setWrist(P.wrist); h.arm.scale.set(P.armWidth, P.armLength, P.armWidth * .62);
  h.root.position.z = -(h.nearestZ() + gap);
}
resize();

const S = { x: { x: 0, v: 0 }, y: { x: -4, v: 0 }, gap: { x: 12, v: 0 }, press: { x: 0, v: 0 }, roll: { x: 0, v: 0 }, point: { x: 0, v: 0 }, fist: { x: 0, v: 0 }, claw: { x: 0, v: 0 } };

// ---------- buttons on the glass: hovering one brings the index finger up to point at it from below ----------
// DO NOT PRESS instead brings the hand beside it, tapping the glass on alternate sides while the screen shakes.
let pointAt = null, dangerAt = null;
let tapSide = 1, tapAt = -9, nextTap = 0;
let angryAt = -99, hitAt = -9; // first press of DO NOT PRESS; last fist impact
let knockAt = -99, knockBtn = null; // a button with data-act="knock": the fist pounds it, with no slams or paint after
let worryAt = -99; // a button with data-act="worry": the first press's cool-down frustration, on its own
let clawTo = 0, nextTwitch = 0; // cool-down: fist (0) or claw (1), and when it next flips
const glassBtns = [...document.querySelectorAll('.glass-btn')];
glassBtns.forEach(b => {
  const danger = b.classList.contains('danger');
  b.addEventListener('pointerenter', () => { if (danger) { dangerAt = b; nextTap = clock; b.classList.add('hot'); } else pointAt = b; });
  if (danger) b.addEventListener('click', () => { angryAt = clock; fullAt = -1; }); // ponytail: every click replays the first press until the second press exists
  if (b.dataset.act === 'knock') b.addEventListener('click', () => { knockAt = clock; knockBtn = b; });
  if (b.dataset.act === 'worry') b.addEventListener('click', () => { worryAt = clock; });
  if (b.dataset.act === 'print') b.addEventListener('click', () => { // one hand slams the glass just above the button in the hand's own colour; its print stays
    const h = slams.find(h => !h.s.on); if (!h) return;
    spawnSlam(h); h.mat.uniforms.idx.value = Math.max(0, P.colours.indexOf(P.ink)); // the hand's own colour; ponytail: it must be one of the slam colours (it is: slot 1), else slot 1 is used
    const r = b.getBoundingClientRect(), [cx, cy] = toCm(r.left + r.width / 2, r.top);
    Object.assign(h.s, { x: cx, y: cy + P.printY, tilt: 0, mirror: false, smear: [0, 0] });
  });
  b.addEventListener('pointerleave', () => { if (pointAt === b) pointAt = null; if (dangerAt === b) dangerAt = null; b.classList.remove('hot'); });
});
const tipOff = { x: 0, y: 9 }, fistOff = { x: 0, y: 5 }; // index tip relative to the hand origin, measured each frame
const tipV = new THREE.Vector3();
const fistBase = [...POSES.point.f];
const fistV = new THREE.Vector3();
let clock = 0, last = performance.now(), frameDt = 0;

function update(dt) {
  // each tap cycle: cross to the other side of the button, then tap once; a new cycle every 0.9-1.3 s
  if (dangerAt && clock >= nextTap) { tapSide = -tapSide; tapAt = clock + P.tapDelay; nextTap = clock + .9 + Math.random() * .4; }
  const knocking = clock - knockAt < P.knockTime;
  const pounding = P.fistHold || clock - angryAt < P.poundTime || knocking;
  const poundAt = knocking ? knockAt : angryAt, poundBtn = knocking ? knockBtn : document.querySelector('.glass-btn.danger');
  const tapping = !pounding && !!dangerAt && clock >= tapAt && clock - tapAt < P.tapHold;
  const pressing = mouse.down || P.hold || clock - mouse.downAt < .34 || tapping;
  spring(S.point, pointAt && !pressing ? 1 : 0, P.pointSpeed, dt);
  let tx = mouse.x, ty = mouse.y;
  if (pointAt && !pressing) { // fingertip just under the button's bottom edge, centred
    const r = pointAt.getBoundingClientRect(), [ax, ay] = toCm(r.left + r.width / 2, r.bottom);
    tx = ax - tipOff.x; ty = ay - P.pointBelow - tipOff.y;
  }
  if (dangerAt) { // palm centre on alternate sides of the button's centre, level with it
    const r = dangerAt.getBoundingClientRect(), [cx, cy] = toCm(r.left + r.width / 2, r.top + r.height / 2);
    tx = cx + tapSide * P.tapSpread / 2; ty = cy;
  }
  if (pounding) { // first press (or knock): the fist's front knuckles land on the button's centre
    const r = poundBtn.getBoundingClientRect(), [cx, cy] = toCm(r.left + r.width / 2, r.top + r.height / 2);
    tx = cx - fistOff.x + P.fistX; ty = cy - fistOff.y + P.fistY;
  }
  // cool-down: agitation falls from 1 to 0 over calmTime after the pounding; meanwhile the hand stays gripped,
  // twitches between fist and claw, trembles, and now and then gets shoved
  const since = Math.min(clock - angryAt - P.poundTime, clock - worryAt); // the go-back button restarts the cool-down
  const A = pounding ? 0 : since > 0 ? (1 - Math.min(1, since / P.calmTime)) ** 2 : 0;
  if (A > 0 && clock >= nextTwitch) { clawTo = clawTo ? 0 : 1; nextTwitch = clock + (.4 + Math.random() * 1.2) / P.twitchRate / (.3 + .7 * A); }
  if (A > 0 && Math.random() < P.shoveRate * A * dt) {
    const a = Math.random() * Math.PI * 2; S.x.v += Math.cos(a) * P.shove * A; S.y.v += Math.sin(a) * P.shove * A;
  }
  spring(S.claw, P.clawHold ? 1 : A > 0 ? clawTo : 0, P.twitchSpeed, dt);
  spring(S.fist, pounding || P.clawHold ? 1 : Math.min(1, A * P.calmGrip), P.pointSpeed, dt);
  spring(S.x, tx, P.follow, dt); spring(S.y, ty, P.follow, dt);
  let gap = mouse.inside ? P.restGap + Math.sin(clock * 1.15) * P.breathe : P.restGap * 3;
  if (pointAt) gap = 0; // the fingertip rests on the glass
  if (pressing) gap = 0;
  // pound: draw back for the first half of each beat, then drive the fist into the glass
  if (pounding) gap = P.fistHold ? 0 : ((clock - poundAt) * P.poundRate) % 1 < .45 ? P.poundBack : 0;
  const hit = pressing || pounding;
  // slam: on press the hand carries momentum into the glass and stops dead on contact, like a slap
  // snap: on release the hand springs off the glass, overshoots its rest distance a little and settles
  if (hit) spring(S.gap, gap, P.pressSpeed, dt, 1 - .85 * P.slam);
  else spring(S.gap, gap, P.pressSpeed * (.6 + .6 * P.snap), dt, 1 - .75 * P.snap);
  if (hit && S.gap.x < 0) { if (pounding && S.gap.v < -20) hitAt = clock; S.gap.x = 0; S.gap.v = 0; }
  spring(S.press, pressing ? 1 : 0, P.pressSpeed * .8, dt);
  spring(S.roll, THREE.MathUtils.clamp(-S.x.v * .012 * P.roll, -.35, .35), 8, dt);

  const t = THREE.MathUtils.clamp(S.press.x, 0, 1);
  POSES.point.pitch = P.pointLean; POSES.point.f = fistBase.map(c => c * P.fist);
  Object.assign(POSES.fist, { f: [P.fistK, P.fistM, P.fistT], t: [P.fistT0, P.fistT1, P.fistT2], swing: P.fistSwing, spread: P.fistSpread, pitch: P.poundLean });
  Object.assign(POSES.claw, { f: [P.clawK, P.clawM, P.clawT], spread: P.clawSpread });
  const grip = mixPose(POSES.fist, POSES.claw, THREE.MathUtils.clamp(S.claw.x, 0, 1));
  const sp = THREE.MathUtils.clamp(S.point.x, 0, 1), sf = THREE.MathUtils.clamp(S.fist.x, 0, 1), sk = Math.max(sp, sf);
  hand.pose(mixPose(mixPose(POSES.open, POSES.point, sp), grip, sf), POSES.press, t, { spread: P.spread, curl: P.curl, thumb: P.thumb, pitch: P.lean,
    thumbLen: 1 + (P.pointThumbLen - 1) * sp * (1 - sf) + (P.fistThumbLen - 1) * sf, // shorter thumb only in a fist
    thumbIn: -P.thumbIn * .8 * (1 - t) * (1 - sk) }); // resting hand only

  // slams: none until the first press; ramp up, peak, then trickle on
  const st = angryAt < 0 ? -1 : clock - angryAt - P.slamDelay;
  const env = st < 0 ? 0 : st < P.slamRamp ? st / P.slamRamp : st < P.slamRamp + P.slamPeak ? 1 : P.slamTrickle;
  const live = slams.filter(h => h.s.on).length;
  if (fullAt < 0 && env > 0 && clock >= nextSlam && live < Math.ceil(P.slamMax * env)) {
    const h = slams.find(h => !h.s.on); if (h) spawnSlam(h);
    nextSlam = clock + rnd(.08, .35) / Math.max(env, .2);
  }
  slams.forEach(updateSlam);

  // the shoulder sits off-screen below centre, so the forearm angle follows the hand
  const shoulderY = -H / PPC * 1.1;
  hand.root.rotation.z = -Math.atan2(S.x.x, S.y.x - shoulderY) * .55 + S.roll.x;
  const jit = A * P.jitter; // tremble at two unrelated rates so it never settles into a pattern
  hand.root.position.set(S.x.x + jit * Math.sin(clock * 59.7), S.y.x + jit * Math.sin(clock * 79.8 + 1), 0);
  hand.armPivot.rotation.x = P.armTilt - hand.inner.rotation.x; // world sink, whatever the hand pitch; positive = away from the glass
  // pads stay inside the skin at rest (no smudge) and push out to the glass as the press lands
  hand.pads.position.z = padZ + P.palmFill * t;
  hand.padsByPart.thumbMound.position.z = hand.padsByPart.pinkyHeel.position.z = P.heel;
  hand.setWrist(P.wrist);
  hand.arm.scale.set(P.armWidth, P.armLength, P.armWidth * .62);
  // place the hand so its nearest skin sits `gap` cm behind the glass
  hand.root.position.z = -(hand.nearestZ() + Math.max(0, S.gap.x));
  hand.root.updateMatrixWorld(true);
  hand.bone('index-finger-tip').getWorldPosition(tipV);
  tipOff.x = tipV.x - hand.root.position.x; tipOff.y = tipV.y - hand.root.position.y;
  hand.bone('middle-finger-phalanx-intermediate').getWorldPosition(fistV); // front of the fist
  fistOff.x = fistV.x - hand.root.position.x; fistOff.y = fistV.y - hand.root.position.y;
}

let clearTex = null, leaving = false;
function render() {
  renderer.setClearColor(0x000000, 0);
  renderer.setRenderTarget(depthRT); renderer.clear(); renderer.render(scene, camera);
  layers.forEach((L, k) => {
    splitMat.uniforms.tSrc.value = depthRT.texture;
    splitMat.uniforms.c.value.set(k ? CENTERS[k - 1] : -1, CENTERS[k], k < CENTERS.length - 1 ? CENTERS[k + 1] : -1);
    pass(splitMat, L.a);
    const sp = L.sigma / 2.5;
    blurMat.uniforms.tSrc.value = L.a.texture; blurMat.uniforms.step.value.set(sp / L.w, 0); pass(blurMat, L.b);
    blurMat.uniforms.tSrc.value = L.b.texture; blurMat.uniforms.step.value.set(0, sp / L.h); pass(blurMat, L.a);
    compMat.uniforms[`L${k}`].value = L.a.texture;
    compMat.uniforms.fade.value[k] = .05 + .95 * Math.exp(-((CENTERS[k] / P.fade) ** 2));
  });
  // paint: stamp the slam hands' contact, then let it run
  camera.layers.set(1); renderer.setRenderTarget(stampRT); renderer.clear(); renderer.render(scene, camera); camera.layers.set(0);
  const m = simMat.uniforms;
  m.tPaint.value = paintRT[paintI].texture; m.tStamp.value = stampRT.texture; m.time.value = clock; m.dt.value = frameDt;
  const dry = fullAt < 0 ? 1 : Math.max(0, 1 - (clock - fullAt) / Math.max(P.dryTime, .01)) ** 2; // drips slow, then freeze
  m.sharpen.value = P.sharpen; m.flow.value = P.flow * dry * (angryAt < 0 ? P.printFlow : 1); m.hold.value = P.paintHold; m.reach.value = P.reach; m.amount.value = P.stamp; m.lanes.value = P.lanes; // outside DO NOT PRESS (a lone handprint) the paint holds still
  m.tCol.value = colRT[paintI].texture; m.wetMix.value = P.wetMix; m.pal.value.forEach((c, i) => c.set(P.colours[i]));
  m.outCol.value = 1; pass(simMat, colRT[1 - paintI]);
  m.outCol.value = 0; pass(simMat, paintRT[1 - paintI]); paintI = 1 - paintI;
  if (clock >= coverAt) {
    coverAt = clock + .5;
    coverMat.uniforms.tPaint.value = paintRT[paintI].texture; pass(coverMat, coverRT);
    renderer.readRenderTargetPixels(coverRT, 0, 0, 64, 36, coverPx);
    let n = 0; for (let i = 0; i < coverPx.length; i += 4) n += coverPx[i] > 127;
    wall.cover = n / (64 * 36);
    if (fullAt < 0 && angryAt >= 0 && wall.cover >= P.fullAt) fullAt = clock;
  }
  const u = compMat.uniforms;
  // full wall: it stays still for stillTime, then fades over fadeTime; faded right out, the first press is over and the glass is clean again
  const fk = fullAt < 0 ? 0 : THREE.MathUtils.smoothstep(clock - fullAt - P.stillTime, 0, Math.max(P.fadeTime, .01));
  if (fk >= 1 && P.fadeTo <= 0) { clearPaint(); angryAt = -99; }
  // a DO NOT PRESS with data-href (the 401 page): once the full wall has dried, the page becomes that address
  const goTo = document.querySelector('.glass-btn.danger')?.dataset.href;
  if (goTo && !leaving && fullAt >= 0 && clock - fullAt >= P.dryTime) { leaving = true; location.href = goTo; }
  u.tPaint.value = paintRT[paintI].texture; u.tCol.value = colRT[paintI].texture; u.paintAmt.value = P.paintAmt * (1 - fk * (1 - P.fadeTo));
  u.freshBlur.value = P.freshBlur * renderer.getPixelRatio(); u.streaks.value = P.streaks; u.pores.value = P.pores; u.specks.value = P.specks; u.ragged.value = P.ragged;
  u.glass.value.set(P.glass); u.ink.value.set(P.ink); u.shape.value = P.shape; u.rim.value = P.rim;
  u.mottle.value = P.mottle; u.grain.value = P.grain; u.time.value = clock;
  const T4 = window.T, fm = window.fogMask; // the 404 page's finger strokes, if this is that page
  if (T4 && fm) {
    if (window.fogDirty) {
      if (clearTex && (clearTex.userData.w !== fm.width || clearTex.userData.h !== fm.height)) { clearTex.dispose(); clearTex = null; }
      if (!clearTex) { clearTex = new THREE.CanvasTexture(fm); clearTex.userData = { w: fm.width, h: fm.height }; }
      clearTex.needsUpdate = true; window.fogDirty = false;
    }
    u.tClear.value = clearTex; u.tDepth.value = depthRT.texture; u.clarity.value = T4.clarity;
    u.clearBlur.value = T4.clearBlur; u.depthBlur.value = T4.depthBlur; u.lens.value = T4.lens;
    u.gapCm.value = Math.max(0, S.gap.x); u.fadeDist.value = P.fade; // ponytail: one depth for the whole hand (the main hand's gap); per-pixel depth if the arm needs its own blur
  }
  pass(compMat, null);
}

renderer.setAnimationLoop(now => {
  const dt = Math.min(.1, (now - last) / 1000); last = now; clock += dt; frameDt = dt;
  update(dt); render();
  shakeScreen();
});

// screen shake while DO NOT PRESS is hovered, harder while a tap lands (the panel stays still)
let shaking = false;
function shakeScreen() {
  const pound = Math.max(P.poundShake * Math.max(0, 1 - (clock - hitAt) / .12), // each fist impact: a short hard jolt
    P.slamShake * Math.max(0, 1 - (clock - slamAt) / .15)); // each slam hand hitting the glass
  const on = (!!dangerAt && P.shake > 0) || pound > 0;
  if (!on && !shaking) return;
  shaking = on;
  const a = Math.max(pound, dangerAt ? P.shake * (clock - tapAt >= 0 && clock - tapAt < P.tapHold + .1 ? 2.5 : 1) : 0);
  const k = clock * P.shakeSpeed;
  const dx = a * (Math.sin(k * 53) + Math.sin(k * 37.7)) / 2, dy = a * (Math.sin(k * 47.3) + Math.sin(k * 29.1)) / 2;
  const tf = on ? `translate(${dx.toFixed(2)}px, ${dy.toFixed(2)}px)` : '';
  renderer.domElement.style.transform = tf;
  document.querySelectorAll('.glass-btn, .on-glass').forEach(b => b.style.transform = tf); // everything on the glass shakes with it
}

// ---------- tuning panel (H hides it) ----------
const gui = new GUI({ title: 'Hand' });
gui.add(P, 'hold').name('Hold press (for tuning)');
const f1 = gui.addFolder('Hand');
f1.add(P, 'handSize', .5, 2, .01).name('Size').onChange(resize);
f1.add(P, 'phoneSize', .5, 2.5, .01).name('Size on a phone (upright screens)').onChange(resize);
f1.add(P, 'restGap', 0, 15, .1).name('Rest distance behind glass (cm)');
f1.add(P, 'breathe', 0, 2, .01).name('Breathing (cm)');
f1.add(P, 'follow', 1, 20, .1).name('Follow speed');
f1.add(P, 'pressSpeed', 3, 40, .5).name('Press speed');
f1.add(P, 'slam', 0, 1, .01).name('Slam (glide → hit)');
f1.add(P, 'snap', 0, 1, .01).name('Snap back on release');
f1.add(P, 'spread', .5, 2, .01).name('Finger spread');
f1.add(P, 'curl', -.4, 1, .01).name('Finger curl');
f1.add(P, 'thumb', -1, 2.5, .01).name('Thumb laid flat');
f1.add(P, 'thumbIn', -1, 1, .01).name('Thumb in toward fingers (resting)');
f1.add(P, 'lean', -.8, .8, .01).name('Fingers lean to glass');
f1.add(P, 'roll', 0, 3, .01).name('Roll with speed');
f1.add(P, 'armTilt', 0, 1.2, .01).name('Arm sinks away');
f1.add(P, 'armLength', 10, 60, .5).name('Arm length (cm)');
f1.add(P, 'armWidth', 1.5, 6, .05).name('Arm width (half, cm)');
f1.add(P, 'wrist', .5, 1.2, .01).name('Wrist width (x arm)');
f1.add(P, 'palmFill', -3, 3, .05).name('Palm fill on press (cm)');
f1.add(P, 'heel', -1, 2.5, .05).name('Heel pads forward (cm)');
const f3 = gui.addFolder('Pointing at a button');
f3.add(P, 'pointSpeed', 2, 25, .5).name('Point speed');
f3.add(P, 'pointBelow', -1, 3, .05).name('Fingertip below button (cm)');
f3.add(P, 'pointLean', 0, 1.6, .01).name('Lean to glass');
f3.add(P, 'fist', 0, 1.3, .01).name('Fist curl');
f3.add(P, 'pointThumbLen', .3, 1, .01).name('Thumb length');
const f4 = gui.addFolder('DO NOT PRESS');
f4.add(P, 'tapSpread', 0, 25, .1).name('Distance between taps (cm)');
f4.add(P, 'tapDelay', 0, .8, .01).name('Tap after crossing (s)');
f4.add(P, 'tapHold', .04, .4, .01).name('Tap length (s)');
f4.add(P, 'shake', 0, 12, .1).name('Shake strength (px)');
f4.add(P, 'shakeSpeed', .1, 3, .01).name('Shake speed');
const f5 = gui.addFolder('First press: fist');
f5.add(P, 'poundTime', .5, 6, .1).name('Pounding lasts (s)');
f5.add(P, 'knockTime', .5, 15, .1).name('Knock button: pounding lasts (s)');
f5.add(P, 'printY', -10, 20, .1).name('Handprint button: print above it (cm)');
f5.add(P, 'printFlow', 0, 1, .01).name('Handprint button: drips (0 = none)');
f5.add(P, 'poundRate', 1, 6, .1).name('Pounds per second');
f5.add(P, 'poundBack', 1, 12, .1).name('Draw back (cm)');
f5.add(P, 'poundShake', 0, 12, .1).name('Shake per pound (px)');
f5.add(P, 'fistHold', false).name('Hold fist on glass (for tuning)');
f5.add(P, 'poundLean', -.5, 2, .01).name('Fist lean to glass');
f5.add(P, 'fistK', -.5, 2.5, .01).name('Knuckle curl');
f5.add(P, 'fistM', -.5, 2.5, .01).name('Middle joint curl');
f5.add(P, 'fistT', -.5, 2.5, .01).name('Fingertip curl');
f5.add(P, 'fistSpread', 0, 2, .01).name('Finger spread');
f5.add(P, 'fistT0', -1.5, 2, .01).name('Thumb base curl');
f5.add(P, 'fistT1', -1.5, 2, .01).name('Thumb middle curl');
f5.add(P, 'fistT2', -1.5, 2, .01).name('Thumb tip curl');
f5.add(P, 'fistSwing', -2, 1, .01).name('Thumb out to side');
f5.add(P, 'fistThumbLen', .3, 1.2, .01).name('Thumb length');
f5.add(P, 'fistX', -8, 8, .1).name('Fist left / right (cm)');
f5.add(P, 'fistY', -8, 8, .1).name('Fist down / up (cm)');
const f6 = gui.addFolder('First press: cool-down');
f6.add({ replay() { angryAt = clock - P.poundTime; } }, 'replay').name('▶ Play cool-down (skip pounding)');
f6.add(P, 'calmTime', 3, 60, .5).name('Calms down over (s)');
f6.add(P, 'calmGrip', .5, 10, .1).name('Stays gripped (higher = longer)');
f6.add(P, 'twitchRate', .2, 8, .1).name('Twitches per second');
f6.add(P, 'twitchSpeed', 3, 60, .5).name('Twitch snap speed');
f6.add(P, 'jitter', 0, 1.5, .01).name('Tremble (cm)');
f6.add(P, 'shove', 0, 120, 1).name('Shove strength');
f6.add(P, 'shoveRate', 0, 4, .05).name('Shoves per second');
f6.add(P, 'clawHold', false).name('Hold claw (for tuning)');
f6.add(P, 'clawK', -.5, 2.5, .01).name('Claw knuckle curl');
f6.add(P, 'clawM', -.5, 2.5, .01).name('Claw middle joint curl');
f6.add(P, 'clawT', -.5, 2.5, .01).name('Claw fingertip curl');
f6.add(P, 'clawSpread', 0, 2.5, .01).name('Claw finger spread');
const f7 = gui.addFolder('First press: slam hands');
f7.add(P, 'slamDelay', 0, 6, .1).name('Start after press (s)');
f7.add(P, 'slamMax', 1, 6, 1).name('Most at once');
f7.add(P, 'slamRamp', 0, 10, .1).name('Build up over (s)');
f7.add(P, 'slamPeak', 0, 20, .5).name('Peak lasts (s)');
f7.add(P, 'slamTrickle', 0, 1, .01).name('Afterwards (share of most)');
f7.add(P, 'slamTime', .3, 3, .01).name('Rush-in time (x)');
f7.add(P, 'slamHold', .2, 4, .01).name('Hold on glass (x)');
f7.add(P, 'slamDepth', 5, 60, .5).name('Comes from depth (cm)');
f7.add(P, 'slamShake', 0, 12, .1).name('Shake per slam (px)');
f7.add(P, 'sideways', 0, 1, .01).name('Share turned sideways');
f7.add(P, 'smearChance', 0, 1, .01).name('Share that smear');
f7.add(P, 'smear', 0, 15, .1).name('Smear length (cm)');
f7.add(P, 'fullAt', .1, 1, .01).name('Stop when this much is painted');
f7.add(P, 'dryTime', 0, 20, .1).name('Then drips dry over (s)');
f7.add(P, 'stillTime', 0, 60, .5).name('Wall stays still for (s)');
f7.add(P, 'fadeTime', .5, 30, .5).name('Then fades over (s)');
f7.add(P, 'fadeTo', 0, 1, .01).name('Fades down to (opacity)');
f7.add(wall, 'cover', 0, 1, .01).name('Painted now').listen().disable();
const f8 = gui.addFolder('Paint');
f8.add({ clearPaint }, 'clearPaint').name('Clear paint');
const f9 = gui.addFolder('Slam colours');
P.colours.forEach((_, i) => f9.addColor(P.colours, i).name(`Colour ${i + 1}`));
f9.add(P, 'colourOrder').name('In order (off = random)');
f9.add(P, 'wetMix', 0, 1, .01).name('Overlap: covers → wet mix');
f8.add(P, 'paintAmt', 0, 1, .01).name('Paint opacity');
f8.add(P, 'streaks', 0, 3, .01).name('Drag streaks');
f8.add(P, 'pores', 0, 5, .01).name('Pin-holes (glass dots)');
f8.add(P, 'specks', 0, 5, .01).name('Specks round the edge');
f8.add(P, 'ragged', 0, 3, .01).name('Ragged edge');
f8.add(P, 'freshBlur', 0, 30, .1).name('Blur when fresh (px)');
f8.add(P, 'sharpen', .05, 5, .01).name('Sharpens over (s)');
f8.add(P, 'stamp', 0, 20, .1).name('Paint per slam');
f8.add(P, 'reach', .05, 2, .01).name('Paint from skin within (cm)');
f8.add(P, 'paintHold', 0, 2, .01).name('Paint that stays put');
f8.add(P, 'flow', 0, 30, .1).name('Drip speed');
f8.add(P, 'lanes', .02, 1, .01).name('Drip lanes (more = finer)');
const f2 = gui.addFolder('Glass');
f2.addColor(P, 'glass').name('Glass colour').onChange(v => document.body.style.background = v);
f2.addColor(P, 'ink').name('Hand colour');
f2.add(P, 'blur', 0, 3, .01).name('Depth blur').onChange(resize);
f2.add(P, 'soft', 0, .8, .01).name('Contact softness (cm)').onChange(resize);
f2.add(P, 'fade', 4, 60, .5).name('Fade distance (cm)');
f2.add(P, 'shape', .5, 3, .01).name('Contact darkness curve');
f2.add(P, 'rim', 0, 4, .01).name('Warm rim');
f2.add(P, 'mottle', 0, .1, .001).name('Etched mottle');
f2.add(P, 'grain', 0, .12, .001).name('Grain');
gui.add({ copy() { navigator.clipboard?.writeText(JSON.stringify(P, null, 1)); } }, 'copy').name('Copy settings');
addEventListener('keydown', e => { if (e.key === 'h' || e.key === 'H') gui.show(gui._hidden); });
window.onGui?.(gui); // a page can add its own sliders (404.html)
if (import.meta.env.PROD && location.hash !== '#tune') gui.hide(); // the shared build hides the panel; add #tune to the link to bring it back
