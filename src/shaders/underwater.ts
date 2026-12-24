/**
 * The underwater post stack. Hand-rolled so the data flow stays obvious:
 *
 *   1. the scene renders into a half-float target that also keeps a depth
 *      texture (optionally multisampled);
 *   2. a half-resolution light pass marches the lamp beam through the water
 *      (shadowed by the key lamp's own shadow map, so railings cut the light
 *      into shafts) and measures contact occlusion from depth;
 *   3. bloom at quarter resolution. Lit surfaces roll off below 1.0
 *      (`render/waterOptics.ts`), so only true emitters cross the threshold;
 *   4. one full-screen composite: open-water scattering and god rays in the
 *      sunlit zone, beam, occlusion, the sonar pulse, bloom, grade, vignette,
 *      filmic tone mapping and a touch of dither.
 *
 * The `low` tier skips this stack (see `app/systems/render.ts`).
 */

import * as THREE from 'three';
import type { LampRig } from '../render/LampRig.js';
import { LAMP_GLSL, LAMP_UNIFORMS } from '../render/LampRig.js';
import { BIO, BIO_GLSL, BIO_VEC4 } from '../render/bio.js';
import { caughtUp, linksDone, newestProgram, nextFrame, runShaderStep } from '../render/gently.js';
import { OPTICS, PING_GLSL } from '../render/waterOptics.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

/** The tier knobs the post stack reads (a subset of `AtmosphereTier`). */
interface PostTier {
  bloomLevels: 0 | 1 | 2;
  rayOctaves: 0 | 1 | 2;
  msaa: 0 | 2 | 4;
  beamSteps: number;
}

/** Everything the composite needs for one frame. */
export interface PostFrame {
  elapsed: number;
  /** 1 in open sunlight, 0 in the dark. */
  daylight: number;
  fogColor: THREE.Color;
  fogDensity: number;
  /** God-ray strength, already faded with depth. */
  rayStrength: number;
  /** How much suspended matter the beam meets, 0..1. */
  murk: number;
  camera: THREE.PerspectiveCamera;
  lamps: LampRig;
  /** The boat itself, which a ping does not outline. */
  boat: THREE.Vector3;
}

/** Camera basis and depth reconstruction shared by the light pass and the composite. */
export const VIEW_GLSL = /* glsl */ `
uniform sampler2D tDepth;
uniform float uNear;
uniform float uFar;
uniform vec3  uCamPos;
uniform vec3  uCamRight;
uniform vec3  uCamUp;
uniform vec3  uCamFwd;
uniform vec2  uTanHalf;       // tan(fov/2) * aspect, tan(fov/2)
float viewZ(vec2 uv) {
  float zn = texture2D(tDepth, uv).x * 2.0 - 1.0;
  return 2.0 * uNear * uFar / (uFar + uNear - zn * (uFar - uNear));
}
// Unnormalised: one metre along the view axis.
vec3 viewRay(vec2 uv) {
  vec2 ndc = uv * 2.0 - 1.0;
  return uCamFwd + ndc.x * uTanHalf.x * uCamRight + ndc.y * uTanHalf.y * uCamUp;
}
`;

const LIGHT_FRAG = /* glsl */ `
precision highp float;
precision highp sampler2DShadow;
${VIEW_GLSL}
${LAMP_GLSL}
uniform vec2 uTexel;
uniform float uTime;
uniform float uMurk;
uniform float uFogDensity;
#ifdef BEAM_SHADOWS
uniform sampler2DShadow tShadow;
uniform mat4 uShadowMatrix;
#endif
varying vec2 vUv;

float drift(vec3 p) {
  // Slow billows: suspended silt is never even.
  vec3 q = p * 0.055;
  float t = uTime * 0.05;
  return 0.62 + 0.38 * sin(q.x * 1.7 + t + sin(q.z * 1.3 - t * 0.7) * 1.6)
                     * sin(q.y * 2.3 - t * 0.8 + sin(q.x * 1.1) * 1.3);
}

vec3 beam(vec3 ray, float z) {
  float len = length(ray);
  vec3 dir = ray / len;
  float hi = min(z * len, 420.0);
  float lo = 0.0;
  // Clip the ray to the cone of the beam (apex at the lamp, half-angle acos(uLampCone.x)).
  vec3 o = uCamPos - uLampPos;
  float c2 = uLampCone.x * uLampCone.x;
  float dv = dot(dir, uLampDir);
  float ov = dot(o, uLampDir);
  float a = dv * dv - c2;
  float b = 2.0 * (dv * ov - dot(dir, o) * c2);
  float c = ov * ov - dot(o, o) * c2;
  float disc = b * b - 4.0 * a * c;
  bool inside = ov > 0.0 && c > 0.0;
  if (disc <= 0.0) { if (!inside) return vec3(0.0); }
  else {
    float s = sqrt(disc);
    float t0 = (-b - s) / (2.0 * a);
    float t1 = (-b + s) / (2.0 * a);
    if (t0 > t1) { float k = t0; t0 = t1; t1 = k; }
    // Of the double cone keep only the half in front of the lamp.
    bool f0 = ov + dv * t0 > 0.0;
    bool f1 = ov + dv * t1 > 0.0;
    if (inside) {
      float exitT = 1e9;
      if (t0 > 0.0 && f0) exitT = t0;
      else if (t1 > 0.0 && f1) exitT = t1;
      hi = min(hi, exitT);
    } else if (f0 && f1) { lo = max(lo, t0); hi = min(hi, t1); }
    else if (f0) { if (dv > 0.0) hi = min(hi, t0); else lo = max(lo, t0); if (dv > 0.0) return vec3(0.0); }
    else if (f1) lo = max(lo, t1);
    else return vec3(0.0);
  }
  if (hi <= lo) return vec3(0.0);
  // Past the useful reach of the lamp there is nothing to gather.
  float along = dot(o + dir * lo, uLampDir);
  if (along > 190.0) return vec3(0.0);
  if (dv > 0.01) hi = min(hi, lo + (190.0 - along) / dv);

  float jitter = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float stepM = (hi - lo) / float(BEAM_STEPS);
  vec3 sum = vec3(0.0);
  for (int i = 0; i < BEAM_STEPS; i++) {
    float t = lo + (float(i) + jitter) * stepM;
    vec3 p = uCamPos + dir * t;
    vec3 l = lampLight(p);
    #ifdef BEAM_SHADOWS
      vec4 sc = uShadowMatrix * vec4(p, 1.0);
      sc.xyz /= sc.w;
      if (sc.z < 1.0 && sc.x > 0.0 && sc.x < 1.0 && sc.y > 0.0 && sc.y < 1.0)
        l *= texture(tShadow, vec3(sc.xy, sc.z - 0.0008));
    #endif
    float path = uFogDensity * t;
    sum += l * drift(p) * exp(-path * path * vec3(2.4, 1.0, 0.8));
  }
  return sum * stepM * uMurk * 0.0042;
}

// Creases and contacts: how deep a point lies in a hollow of its own size. Depth runs along the eye's
// axis, so on a slope seen at a glance the least bend of the ground's mesh looks like a chasm: what counts
// is the angle of the hollow, across the surface, and a gentle one is just the lie of the land.
float occlusion(float z) {
  if (z > 260.0) return 1.0;
  float turn = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))) * 1.5708;
  float occ = 0.0;
  for (int i = 0; i < 4; i++) {
    float a = turn + float(i) * 0.7854;
    float r = (i < 2 ? 1.1 : 3.4);
    vec2 o = vec2(cos(a), sin(a)) * clamp(r / (z * uTanHalf.y * 2.0), uTexel.y * 1.5, 0.05)
           * vec2(uTanHalf.y / uTanHalf.x, 1.0);
    float d1 = (z - viewZ(vUv + o)) / r;
    float d2 = (z - viewZ(vUv - o)) / r;
    float tilt = 0.5 * (d1 - d2);
    // A neighbour far in front is another object, not a crease: it does not count.
    float w = 1.0 - smoothstep(0.9, 1.7, max(d1, d2));
    occ += smoothstep(0.12, 0.75, 0.5 * (d1 + d2) / (1.0 + tilt * tilt)) * w;
  }
  return 1.0 - occ * 0.15 * (1.0 - smoothstep(60.0, 160.0, z));
}

void main() {
  float z = viewZ(vUv);
  gl_FragColor = vec4(uLampColor.r > 0.0 ? beam(viewRay(vUv), z) : vec3(0.0), occlusion(z));
}
`;

/** Bright pass with a soft knee, into the first (quarter-resolution) target. */
const PREFILTER_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;      // texel size of the *source*
varying vec2 vUv;
vec3 knee(vec3 c) {
  // No fireflies from a single hot texel, and no black blots from a broken one (max drops a NaN).
  c = min(max(c, vec3(0.0)), vec3(9.0));
  float br = max(c.r, max(c.g, c.b));
  return c * smoothstep(0.98, 1.5, br);
}
void main() {
  // Four bilinear taps cover a 4x4 source footprint: enough for a 1/4 downsample.
  gl_FragColor = vec4(0.25 * (
    knee(texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb) +
    knee(texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb) +
    knee(texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb) +
    knee(texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb)), 1.0);
}
`;

/** Plain 4-tap downsample, for the second bloom level. */
const DOWNSAMPLE_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb
         + texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
  gl_FragColor = vec4(s * 0.25, 1.0);
}
`;

/** Separable Gaussian, five linear-filtered taps per axis (a 9-tap kernel). */
const BLUR_FRAG = /* glsl */ `
precision highp float;
uniform sampler2D tSrc;
uniform vec2 uDir;        // texel-sized step along the blur axis
varying vec2 vUv;
void main() {
  vec3 s = texture2D(tSrc, vUv).rgb * 0.2270270270;
  s += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
  s += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
  s += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
  s += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
  gl_FragColor = vec4(s, 1.0);
}
`;

const COMPOSITE_FRAG = /* glsl */ `
#include <tonemapping_pars_fragment>
precision highp float;
${VIEW_GLSL}
${PING_GLSL}
uniform vec4 uOptics[3];
uniform vec4 uBio[${BIO_VEC4}];
${BIO_GLSL}
uniform sampler2D tDiffuse;
uniform sampler2D tLight;
uniform vec2 uLightTexel;
uniform vec2 uTexel;
uniform sampler2D tBloom1;
uniform sampler2D tBloom2;
uniform float uTime;
uniform float uDaylight;
uniform vec3  uFogColor;
uniform float uFogDensity;
uniform float uRayStrength;
uniform vec3  uBoat;
uniform sampler2D tCloud;
uniform float uCloud;
varying vec2 vUv;

const vec3 SUN = vec3(0.2306, 0.9226, 0.1384);
const float TAU = 6.28318530718;

float hash11(float n) { return fract(sin(n * 127.1) * 43758.5453); }

// Seamless 1D value noise around a circle of N cells.
float ringNoise(float x, float cells) {
  float i = floor(x);
  float f = fract(x);
  f = f * f * (3.0 - 2.0 * f);
  return mix(hash11(mod(i, cells) + cells * 0.37), hash11(mod(i + 1.0, cells) + cells * 0.37), f);
}

float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }

// The pulse, drawn on whatever the depth buffer holds: world position from
// depth, the normal from its neighbours, silhouettes from the breaks between.
// room, 0..1, is what smoke in front and lamplight on it leave for the ink.
vec3 ping(float z, vec3 ray, float room) {
  if (z > 1500.0) return vec3(0.0);
  vec2 dx = vec2(uTexel.x, 0.0);
  vec2 dy = vec2(0.0, uTexel.y);
  float zl = viewZ(vUv - dx), zr = viewZ(vUv + dx);
  float zd = viewZ(vUv - dy), zu = viewZ(vUv + dy);
  vec3 at = ray * z;
  // Take the flatter neighbour on each axis, so edges keep clean normals.
  vec3 ex = abs(zl - z) < abs(zr - z) ? at - viewRay(vUv - dx) * zl : viewRay(vUv + dx) * zr - at;
  vec3 ey = abs(zd - z) < abs(zu - z) ? at - viewRay(vUv - dy) * zd : viewRay(vUv + dy) * zu - at;
  vec3 n = normalize(cross(ex, ey));
  // Second difference of 1/z is zero on any plane, however oblique.
  float iz = 1.0 / z;
  float bend = max(abs(1.0 / zl + 1.0 / zr - 2.0 * iz), abs(1.0 / zd + 1.0 / zu - 2.0 * iz)) * z;
  float edge = smoothstep(0.006, 0.05, bend) * (1.0 - smoothstep(420.0, 900.0, z));
  vec3 world = uCamPos + at;
  float px = 2.0 * uTanHalf.y * uTexel.y * z;
  // Grazing ground covers more height per pixel than its slope alone suggests.
  px *= 1.0 / max(abs(dot(n, normalize(ray))), 0.12);
  // The boat does not draw itself, nor its outline on what lies behind it.
  float front = min(z, min(min(zl, zr), min(zd, zu)));
  float own = smoothstep(12.0, 20.0, distance(uCamPos + ray * front, uBoat));
  vec3 ink = vec3(0.0);
  if (uOptics[1].w >= 0.0)
    ink = pingInk(world - uOptics[1].xyz, world.y, n, edge, px, uOptics[1].w, uOptics[2]) * room;
  // With the lamps out the reef answers in its own light, and the pulse's ink steps back.
  if (uBio[0].x > 0.0)
    ink = ink * (1.0 - min(uBio[0].x * 4.0, 1.0))
      + bioInk(world, n, edge, 2.0 * uTanHalf.y * uTexel.y * z, z);
  return ink * own;
}

void main() {
  vec2 ndc = vUv * 2.0 - 1.0;
  vec4 scene = texture2D(tDiffuse, vUv);
  vec3 color = scene.rgb;
  vec3 ray = viewRay(vUv);
  vec3 dir = normalize(ray);
  float z = viewZ(vUv);
  float path = uFogDensity * z;
  float fogAmt = 1.0 - exp(-path * path);

  #if BEAM_STEPS > 0
    // Four taps smooth the half-resolution dither away.
    vec4 light = 0.25 * (
      texture2D(tLight, vUv + uLightTexel * vec2(-0.5, -0.5)) +
      texture2D(tLight, vUv + uLightTexel * vec2( 0.5, -0.5)) +
      texture2D(tLight, vUv + uLightTexel * vec2(-0.5,  0.5)) +
      texture2D(tLight, vUv + uLightTexel * vec2( 0.5,  0.5)));
    // Only the surface is shaded, never the water in front of it nor what shines.
    float open = mix(light.a, 1.0, smoothstep(0.35, 1.0, luma(color)));
    color = min(color, mix(uFogColor * fogAmt, color, open));
  #endif

  // Open water is brighter toward the light and falls away below.
  if (uDaylight > 0.003) {
    float up = smoothstep(-0.75, 0.95, dir.y);
    color += uFogColor * fogAmt * (mix(0.42, 2.3, up * up) - 1.0) * uDaylight;
    #if RAY_OCTAVES > 0
      // God rays radiate from the sun's direction; noise around that axis makes the stripes.
      if (uRayStrength > 0.001) {
        vec3 e1 = normalize(cross(SUN, vec3(0.0, 0.0, 1.0)));
        vec3 e2 = cross(SUN, e1);
        float phi = atan(dot(dir, e2), dot(dir, e1)) / TAU + 0.5;
        float shafts = ringNoise(phi * 11.0 + uTime * 0.05, 11.0) * 0.6
                     + ringNoise(phi * 29.0 - uTime * 0.09, 29.0) * 0.4;
        #if RAY_OCTAVES > 1
          shafts = shafts * 0.7 + ringNoise(phi * 71.0 + uTime * 0.13, 71.0) * 0.3;
        #endif
        shafts = smoothstep(0.34, 0.92, shafts);
        float aim = smoothstep(-0.45, 0.85, dir.y);
        float open = 0.12 + 0.88 * smoothstep(0.0, 0.7, fogAmt);
        color += (uFogColor * 1.6 + vec3(0.10, 0.13, 0.11)) * shafts * aim * open * uRayStrength;
      }
    #endif
  }

  #if BEAM_STEPS > 0
    color += light.rgb;
  #endif

  if (uOptics[1].w >= 0.0 || uBio[0].x > 0.0) color += ping(z, ray, pingRoom(color) * clamp(scene.a, 0.0, 1.0));
  // A volume a moment has marched (rgb light, a = what still shows through).
  if (uCloud > 0.0) {
    vec4 cloud = texture2D(tCloud, vUv);
    color = color * cloud.a + cloud.rgb;
  }

  // Bloom: additive in linear light, before tone mapping, so it rolls off nicely.
  #if BLOOM_LEVELS > 0
    color += texture2D(tBloom1, vUv).rgb * 0.16;
    #if BLOOM_LEVELS > 1
      color += texture2D(tBloom2, vUv).rgb * 0.20;
    #endif
  #endif

  // ---- grade: blue shadows, honest highlights ----
  color *= mix(1.22, 1.08, uDaylight);
  float l = luma(color);
  color = mix(vec3(l), color, mix(1.06, 1.16, uDaylight));
  float shade = 1.0 - smoothstep(0.0, 0.16, l);
  color *= mix(vec3(1.0), vec3(0.72, 0.95, 1.22), shade * 0.55);

  vec2 d = vUv - 0.5;
  color *= 1.0 - mix(0.95, 0.5, uDaylight) * dot(d, d);

  gl_FragColor = vec4(max(color, 0.0), 1.0);

  // The scene was rendered linear; tone-map and encode here, once. Not with three's own chunks: they
  // do nothing unless this goes straight to the screen, and it may go to a smaller picture first.
  gl_FragColor.rgb = ACESFilmicToneMapping(gl_FragColor.rgb);
  gl_FragColor = sRGBTransferOETF(gl_FragColor);

  // A hair of dither hides banding in the long dark gradients.
  float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime), vec2(12.9898, 78.233))) * 43758.5453);
  gl_FragColor.rgb += (n - 0.5) / 255.0;
}
`;

const STRETCH_FRAG = /* glsl */ `
uniform sampler2D tSrc;
varying vec2 vUv;
void main() { gl_FragColor = vec4(texture2D(tSrc, vUv).rgb, 1.0); }
`;

function pass(
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
  defines: Record<string, number | string> = {},
): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms,
    defines,
    vertexShader: VERT,
    fragmentShader,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });
}

function makeTarget(): THREE.WebGLRenderTarget {
  return new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    type: THREE.HalfFloatType,
    depthBuffer: false,
  });
}

/** What the scene is drawn to. Its formats are part of every pipeline the driver builds. */
export function makeSceneTarget(samples: number): THREE.WebGLRenderTarget {
  const depthTexture = new THREE.DepthTexture(1, 1, THREE.UnsignedIntType);
  depthTexture.minFilter = THREE.NearestFilter;
  depthTexture.magFilter = THREE.NearestFilter;
  return new THREE.WebGLRenderTarget(1, 1, {
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    // Linear HDR: an 8-bit linear target bands badly in the abyss.
    type: THREE.HalfFloatType,
    depthBuffer: true,
    depthTexture,
    samples,
  });
}

/** What the passes need of the lamps. */
type Lamps = Pick<LampRig, 'shadows' | 'key'>;

/**
 * The post stack. Usage:
 *
 *     pass.setSize(w, h);
 *     renderer.setRenderTarget(pass.target);
 *     renderer.render(scene, camera);
 *     pass.render(renderer, frame);
 */
export class UnderwaterPass {
  readonly target: THREE.WebGLRenderTarget;
  readonly material: THREE.ShaderMaterial;
  readonly tier: PostTier;

  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly quad: THREE.Mesh;
  private readonly prefilter: THREE.ShaderMaterial;
  private readonly downsample: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  private readonly light: THREE.ShaderMaterial | null = null;
  private readonly lightTarget: THREE.WebGLRenderTarget | null = null;
  private readonly bloomTargets: THREE.WebGLRenderTarget[] = [];
  private readonly view: Record<string, THREE.IUniform>;
  /** The finished picture when it is smaller than the canvas, and the pass that stretches it. */
  private readonly small: THREE.WebGLRenderTarget;
  private readonly stretch: THREE.ShaderMaterial;
  private reduced = false;
  private width = 1;
  private height = 1;

  constructor(width: number, height: number, tier: PostTier, lamps: Lamps | null = null) {
    this.tier = tier;
    this.target = makeSceneTarget(tier.msaa);
    const depthTexture = this.target.depthTexture;
    for (let i = 0; i < tier.bloomLevels; i++) this.bloomTargets.push(makeTarget(), makeTarget());

    this.view = {
      tDepth: { value: depthTexture },
      uNear: { value: 0.5 },
      uFar: { value: 60000 },
      uCamPos: { value: new THREE.Vector3() },
      uCamRight: { value: new THREE.Vector3(1, 0, 0) },
      uCamUp: { value: new THREE.Vector3(0, 1, 0) },
      uCamFwd: { value: new THREE.Vector3(0, 0, -1) },
      uTanHalf: { value: new THREE.Vector2(1, 1) },
      uTime: { value: 0 },
      uFogDensity: { value: 0 },
      uTexel: { value: new THREE.Vector2(1, 1) },
    };
    this.prefilter = pass(PREFILTER_FRAG, {
      tSrc: { value: this.target.texture },
      uTexel: this.view.uTexel!,
    });
    this.downsample = pass(DOWNSAMPLE_FRAG, {
      tSrc: { value: null },
      uTexel: { value: new THREE.Vector2(1, 1) },
    });
    this.blur = pass(BLUR_FRAG, { tSrc: { value: null }, uDir: { value: new THREE.Vector2() } });
    if (tier.beamSteps > 0) {
      this.lightTarget = makeTarget();
      this.light = pass(
        LIGHT_FRAG,
        {
          ...this.view,
          ...LAMP_UNIFORMS,
          uMurk: { value: 1 },
          tShadow: { value: null },
          uShadowMatrix: { value: new THREE.Matrix4() },
        },
        { BEAM_STEPS: tier.beamSteps, ...(lamps?.shadows ? { BEAM_SHADOWS: 1 } : {}) },
      );
    }
    this.material = pass(
      COMPOSITE_FRAG,
      {
        ...this.view,
        uOptics: { value: OPTICS },
        uBio: { value: BIO },
        tDiffuse: { value: this.target.texture },
        tLight: { value: this.lightTarget?.texture ?? null },
        uLightTexel: { value: new THREE.Vector2(1, 1) },
        tBloom1: { value: this.bloomTargets[0]?.texture ?? null },
        tBloom2: { value: this.bloomTargets[2]?.texture ?? null },
        uDaylight: { value: 1 },
        uFogColor: { value: new THREE.Color() },
        uRayStrength: { value: 0 },
        uBoat: { value: new THREE.Vector3() },
        tCloud: { value: null },
        uCloud: { value: 0 },
      },
      {
        RAY_OCTAVES: tier.rayOctaves,
        BLOOM_LEVELS: tier.bloomLevels,
        BEAM_STEPS: tier.beamSteps,
      },
    );

    this.small = new THREE.WebGLRenderTarget(1, 1, { depthBuffer: false });
    this.stretch = pass(STRETCH_FRAG, { tSrc: { value: this.small.texture } });
    this.quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), this.material);
    this.quad.frustumCulled = false;
    this.scene.add(this.quad);
    this.setSize(width, height);
  }

  /** @param reduced smaller than the canvas: finish at this size, then stretch */
  setSize(width: number, height: number, reduced = false): void {
    this.width = Math.max(1, Math.round(width));
    this.height = Math.max(1, Math.round(height));
    this.target.setSize(this.width, this.height);
    this.reduced = reduced;
    if (reduced) this.small.setSize(this.width, this.height);
    (this.view.uTexel!.value as THREE.Vector2).set(1 / this.width, 1 / this.height);
    if (this.lightTarget) {
      const w = Math.max(1, Math.round(this.width / 2));
      const h = Math.max(1, Math.round(this.height / 2));
      this.lightTarget.setSize(w, h);
      (this.material.uniforms.uLightTexel!.value as THREE.Vector2).set(1 / w, 1 / h);
    }
    this.sizeCloud();
    // Level 1 is 1/4 resolution, level 2 is 1/8.
    let div = 4;
    for (let i = 0; i < this.tier.bloomLevels; i++) {
      const w = Math.max(1, Math.round(this.width / div));
      const h = Math.max(1, Math.round(this.height / div));
      this.bloomTargets[i * 2]!.setSize(w, h);
      this.bloomTargets[i * 2 + 1]!.setSize(w, h);
      div *= 2;
    }
  }

  /**
   * Draw calls of the scene render that preceded the last `render()`. The
   * pass's own `renderer.render` auto-resets `renderer.info`, so without this
   * the debug readout only ever sees the post quad.
   */
  sceneDrawCalls = 0;
  sceneTriangles = 0;

  /** Shown over the scene while `cloudOn`; see {@link setCloud}. */
  cloudOn = false;
  private cloud: THREE.ShaderMaterial | null = null;
  private cloudTarget: THREE.WebGLRenderTarget | null = null;
  private cloudWarm = false;

  /**
   * Add a full-screen volume marched at reduced resolution. Its shader uses `VIEW_GLSL` and `vUv`,
   * and writes light and transmittance. It is drawn once at the start of the dive to build it.
   */
  setCloud(fragmentShader: string, uniforms: Record<string, THREE.IUniform>): void {
    this.cloud = pass(fragmentShader, { ...this.view, ...uniforms });
    this.cloudTarget = makeTarget();
    this.sizeCloud();
    this.material.uniforms.tCloud!.value = this.cloudTarget.texture;
  }

  private sizeCloud(): void {
    // Billows are soft: about 700 pixels across is plenty.
    const k = Math.min(0.5, 760 / Math.max(this.width, this.height));
    this.cloudTarget?.setSize(
      Math.max(1, Math.round(this.width * k)),
      Math.max(1, Math.round(this.height * k)),
    );
  }

  /** Every pass and where it draws. After the scene has been drawn once: the light pass reads the shadow map. */
  private passes(lamps: Lamps): Array<[THREE.ShaderMaterial, THREE.WebGLRenderTarget | null]> {
    const [near = null, spare = null] = this.bloomTargets;
    this.aimLight(lamps);
    this.downsample.uniforms.tSrc!.value = this.blur.uniforms.tSrc!.value = near?.texture;
    const passes: Array<[THREE.ShaderMaterial | null, THREE.WebGLRenderTarget | null]> = [
      [this.light, this.lightTarget],
      [near && this.prefilter, near],
      [near && this.downsample, spare],
      [near && this.blur, spare],
      [this.cloud, this.cloudTarget],
      [this.material, null],
      [this.material, this.small],
      [this.stretch, null],
    ];
    return passes.filter(
      (p): p is [THREE.ShaderMaterial, THREE.WebGLRenderTarget | null] => !!p[0],
    );
  }

  /** Have the browser link every pass. */
  link(renderer: THREE.WebGLRenderer, lamps: Lamps): void {
    for (const [material, target] of this.passes(lamps)) this.linkOne(renderer, material, target);
  }

  /** Draw one pixel of every pass where it will go, so the driver has it ready. */
  touch(renderer: THREE.WebGLRenderer, lamps: Lamps): void {
    for (const [material, target] of this.passes(lamps)) this.touchOne(renderer, material, target);
  }

  /** `link` and `touch`, one pass at a time, for while something moves on screen. */
  async warm(renderer: THREE.WebGLRenderer, lamps: Lamps, cancelled: () => boolean): Promise<void> {
    const gl = renderer.getContext() as WebGL2RenderingContext;
    for (const [material, target] of this.passes(lamps)) {
      if (cancelled()) return;
      // Built already, behind the still picture before the fall.
      if (this.linkOne(renderer, material, target)) {
        this.touchOne(renderer, material, target);
        continue;
      }
      await runShaderStep(async () => {
        await linksDone(renderer, 0, cancelled);
        await nextFrame();
        if (cancelled()) return;
        this.touchOne(renderer, material, target);
        await caughtUp(gl);
      });
    }
    this.cloudWarm = true;
  }

  /** @returns whether the program was there before */
  private linkOne(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null,
  ): boolean {
    const before = newestProgram(renderer);
    const previous = renderer.getRenderTarget();
    this.at(renderer, material, target, () => renderer.compile(this.scene, this.camera));
    renderer.setRenderTarget(previous);
    return newestProgram(renderer) === before;
  }

  private touchOne(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null,
  ): void {
    const previous = renderer.getRenderTarget();
    if (target) {
      target.scissor.set(0, 0, 1, 1);
      target.scissorTest = true;
    } else {
      renderer.setScissor(0, 0, 1, 1);
      renderer.setScissorTest(true);
    }
    this.at(renderer, material, target, () => renderer.render(this.scene, this.camera));
    renderer.setRenderTarget(previous);
    if (target) {
      target.scissor.set(0, 0, target.width, target.height);
      target.scissorTest = false;
    } else renderer.setScissorTest(false);
  }

  /**
   * Work with one pass aimed at `target`. The passes write finished colours themselves, so three's own
   * conversion for the canvas is off: it would make a second copy of the largest shader here.
   */
  private at(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    target: THREE.WebGLRenderTarget | null,
    work: () => void,
  ): void {
    const colours = renderer as unknown as { _outputColorSpace: string };
    const { _outputColorSpace: space } = colours;
    this.quad.material = material;
    renderer.setRenderTarget(target);
    // Not the setter: that also touches the canvas.
    colours._outputColorSpace = THREE.LinearSRGBColorSpace;
    work();
    colours._outputColorSpace = space;
  }

  /** Whether the light pass may draw: it reads a shadow map that the first shadow pass makes. */
  private aimLight(lamps: Lamps): boolean {
    if (!this.light || !lamps.shadows) return !!this.light;
    const { shadow } = lamps.key;
    if (!shadow.map) return false;
    this.light.uniforms.tShadow!.value = shadow.map.depthTexture;
    this.light.uniforms.uShadowMatrix!.value = shadow.matrix;
    return true;
  }

  private run(
    renderer: THREE.WebGLRenderer,
    material: THREE.ShaderMaterial,
    to: THREE.WebGLRenderTarget | null,
  ): void {
    this.at(renderer, material, to, () => renderer.render(this.scene, this.camera));
  }

  private blurPair(
    renderer: THREE.WebGLRenderer,
    a: THREE.WebGLRenderTarget,
    b: THREE.WebGLRenderTarget,
  ): void {
    const u = this.blur.uniforms;
    u.tSrc!.value = a.texture;
    (u.uDir!.value as THREE.Vector2).set(1 / a.width, 0);
    this.run(renderer, this.blur, b);
    u.tSrc!.value = b.texture;
    (u.uDir!.value as THREE.Vector2).set(0, 1 / b.height);
    this.run(renderer, this.blur, a);
  }

  render(renderer: THREE.WebGLRenderer, f: PostFrame): void {
    this.sceneDrawCalls = renderer.info.render.calls;
    this.sceneTriangles = renderer.info.render.triangles;

    const cam = f.camera;
    const v = this.view;
    v.uTime!.value = f.elapsed;
    v.uFogDensity!.value = f.fogDensity;
    v.uNear!.value = cam.near;
    v.uFar!.value = cam.far;
    (v.uCamPos!.value as THREE.Vector3).setFromMatrixPosition(cam.matrixWorld);
    const fwd = v.uCamFwd!.value as THREE.Vector3;
    cam.matrixWorld.extractBasis(
      v.uCamRight!.value as THREE.Vector3,
      v.uCamUp!.value as THREE.Vector3,
      fwd,
    );
    fwd.negate();
    const th = Math.tan((cam.fov * Math.PI) / 360);
    (v.uTanHalf!.value as THREE.Vector2).set(th * cam.aspect, th);

    if (this.light && this.aimLight(f.lamps)) {
      this.light.uniforms.uMurk!.value = f.murk;
      this.run(renderer, this.light, this.lightTarget);
    }

    const t = this.bloomTargets;
    if (t.length) {
      this.run(renderer, this.prefilter, t[0]!);
      this.blurPair(renderer, t[0]!, t[1]!);
      if (t.length > 2) {
        const u = this.downsample.uniforms;
        u.tSrc!.value = t[0]!.texture;
        (u.uTexel!.value as THREE.Vector2).set(0.5 / t[0]!.width, 0.5 / t[0]!.height);
        this.run(renderer, this.downsample, t[2]!);
        this.blurPair(renderer, t[2]!, t[3]!);
        this.blurPair(renderer, t[2]!, t[3]!);
      }
    }

    const u = this.material.uniforms;
    if (this.cloud && (this.cloudOn || !this.cloudWarm)) {
      this.cloudWarm = true;
      this.run(renderer, this.cloud, this.cloudTarget);
    }
    u.uCloud!.value = this.cloud && this.cloudOn ? 1 : 0;
    u.uDaylight!.value = f.daylight;
    (u.uFogColor!.value as THREE.Color).copy(f.fogColor);
    u.uRayStrength!.value = f.rayStrength;
    (u.uBoat!.value as THREE.Vector3).copy(f.boat);
    this.run(renderer, this.material, this.reduced ? this.small : null);
    if (this.reduced) this.run(renderer, this.stretch, null);
  }

  dispose(): void {
    this.target.depthTexture?.dispose();
    this.target.dispose();
    this.lightTarget?.dispose();
    this.light?.dispose();
    for (const b of this.bloomTargets) b.dispose();
    this.small.dispose();
    this.stretch.dispose();
    this.cloud?.dispose();
    this.cloudTarget?.dispose();
    this.prefilter.dispose();
    this.downsample.dispose();
    this.blur.dispose();
    this.material.dispose();
    this.quad.geometry.dispose();
  }
}
