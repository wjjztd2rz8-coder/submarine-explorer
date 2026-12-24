/**
 * The one material behind every found object: porcelain, glass, leather, bronze, rusted steel,
 * basalt, carbonate, coral. A vertex says what it is made of, so a whole set piece (crockery,
 * bottles, boots, a bench) is one mesh and one draw call, and all sites share one program.
 *
 *   color  albedo (linear)
 *   aSurf  roughness, metalness, relief depth (m; negative: bedded rock), weathering 0..1 (silt on
 *          upward faces, stains)
 *   aFx    relief frequency (1/m), self-light 0..1 (indicator lamps and living light only),
 *          sway (m) in the current, for soft corals, feathers and weed
 *
 * Relief is 3D noise in the object's own frame, perturbing the normal by screen derivatives, so
 * there are no textures to load, no UVs and no stretching. It fades out before it can alias.
 */

import * as THREE from 'three';

/** 3D value noise and a three-octave relief, shared by the found-object and hull steel shaders. */
export const NOISE_GLSL = /* glsl */ `
float rHash(vec3 p) {
  p = fract(p * 0.3183099 + vec3(0.1, 0.17, 0.13));
  p *= 17.0;
  return fract(p.x * p.y * p.z * (p.x + p.y + p.z));
}
float rNoise(vec3 p) {
  vec3 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);
  return mix(mix(mix(rHash(i), rHash(i + vec3(1,0,0)), u.x), mix(rHash(i + vec3(0,1,0)), rHash(i + vec3(1,1,0)), u.x), u.y),
             mix(mix(rHash(i + vec3(0,0,1)), rHash(i + vec3(1,0,1)), u.x), mix(rHash(i + vec3(0,1,1)), rHash(i + vec3(1,1,1)), u.x), u.y), u.z);
}
`;

export const RELIC_GLSL = /* glsl */ `${NOISE_GLSL}
// Perturb a view-space normal by a height field h (metres), from screen derivatives.
vec3 rBump(vec3 vp, vec3 n, float h, float k) {
  vec3 dpx = dFdx(vp), dpy = dFdy(vp);
  vec3 r1 = cross(dpy, n), r2 = cross(n, dpx);
  float det = dot(dpx, r1);
  vec3 grad = sign(det) * (dFdx(h) * r1 + dFdy(h) * r2);
  // Soft limit on the slope: a lamp raking across should shade a surface, not speckle it.
  vec3 slope = grad * k / max(abs(det), 1e-12);
  return normalize(n - slope / (1.0 + 1.3 * length(slope)));
}
`;

let shared: THREE.MeshStandardMaterial | null = null;
let swarm: THREE.MeshStandardMaterial | null = null;

export function relicMaterial(): THREE.MeshStandardMaterial {
  return (shared ??= build(false));
}

/** The same surface for instanced swimmers (`aSwarm` per instance). */
export function relicSwarmMaterial(): THREE.MeshStandardMaterial {
  return (swarm ??= build(true));
}

function build(swims: boolean): THREE.MeshStandardMaterial {
  const m = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    vertexColors: true,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  });
  m.name = swims ? 'relic-swarm' : 'relic';
  if (swims) m.defines = { ...m.defines, RELIC_SWARM: '' };
  const time = { value: 0 };
  m.onBeforeRender = () => {
    time.value = performance.now() / 1000;
  };
  m.onBeforeCompile = (shader) => {
    shader.uniforms.uRelicTime = time;
    shader.vertexShader = shader.vertexShader
      .replace(
        '#include <common>',
        `#include <common>
attribute vec4 aSurf;
attribute vec3 aFx;
#ifdef RELIC_SWARM
attribute vec4 aSwarm; // orbit radius (m), speed (rad/s), phase, rise (m)
#endif
uniform float uRelicTime;
varying vec4 vSurf;
varying vec2 vFx;
varying vec3 vRelic;`,
      )
      .replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
#ifdef RELIC_SWARM
{
  float na = aSwarm.z + uRelicTime * aSwarm.y;
  float nc = cos(na), ns = sin(na);
  objectNormal = vec3(nc * objectNormal.x + ns * objectNormal.z, objectNormal.y, -ns * objectNormal.x + nc * objectNormal.z);
}
#endif`,
      )
      .replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
vSurf = aSurf;
vFx = aFx.xy;
vRelic = position;
if (aFx.z > 0.0) {
  float ph = uRelicTime * 0.8 + position.x * 0.9 + position.z * 0.7 + position.y * 0.6;
#ifdef USE_INSTANCING
  ph = ph * 2.0 + dot(instanceMatrix[3].xyz, vec3(13.1, 7.7, 9.3));
#endif
  transformed += aFx.z * vec3(sin(ph), 0.25 * sin(ph * 1.7 + 1.0), 0.6 * cos(ph * 0.83));
}
#ifdef RELIC_SWARM
  // Swimmers circle their own spot, nose first, rising and dipping.
  float sa = aSwarm.z + uRelicTime * aSwarm.y;
  float cs = cos(sa), sn = sin(sa);
  transformed += vec3(aSwarm.x * (1.0 + 0.3 * sin(sa * 1.7)), aSwarm.w * sin(sa * 0.63 + aSwarm.z * 5.0), 0.0);
  transformed = vec3(cs * transformed.x + sn * transformed.z, transformed.y, -sn * transformed.x + cs * transformed.z);
#endif
#ifdef USE_INSTANCING
  // Each copy samples its own patch of noise, at its own real size.
  vRelic = mat3(instanceMatrix) * position + fract(instanceMatrix[3].xyz * 0.137) * 40.0;
#endif`,
      );
    shader.fragmentShader = shader.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
varying vec4 vSurf;
varying vec2 vFx;
varying vec3 vRelic;
${RELIC_GLSL}
float rH;
float rBroad;`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  // Natural albedos, brought down to the exposure the lamps are set for.
  // Pale stuff (china, carbonate, coral) comes down furthest, or a lamp at arm's length burns it flat.
  diffuseColor.rgb *= 0.5 / (1.0 + 2.6 * dot(diffuseColor.rgb, vec3(0.3, 0.59, 0.11)));
  vec3 q = vRelic * vFx.x;
  float w = length(fwidth(q));
  float f1 = 1.0 - smoothstep(0.35, 1.1, w);
  float f2 = 1.0 - smoothstep(0.16, 0.5, w);
  // Relief finer than a pixel has already faded out: do not work it out.
  float n1 = f1 > 0.0 ? rNoise(q) : 0.5, n2 = f1 > 0.0 ? rNoise(q * 2.7 + 7.0) : 0.5;
  float n3 = f2 > 0.0 ? rNoise(q * 7.3 + 19.0) : 0.5;
  rH = (n1 - 0.5) * f1 + 0.5 * (n2 - 0.5) * f1 + 0.26 * (n3 - 0.5) * f2;
  // Weathered stone is lumpy well above the size of its grain: knuckles, then a scabbed crust.
  float m1 = rNoise(q * 0.13 + 31.0), m2 = rNoise(q.zxy * 0.37 + 43.0);
  float scab = smoothstep(0.42, 0.58, 0.4 * m2 + 0.35 * n1 + 0.25 * n2);
  rH += vSurf.w * (2.6 * (m1 - 0.5) + 1.5 * (m2 - 0.5) + 0.7 * scab * f1);
  float flow = rNoise(vec3(q.x * 0.55, q.y * 0.035, q.z * 0.55) + 61.0);
  rBroad = rNoise(vRelic * 0.9 + 3.0) * 0.6 + rNoise(vRelic * 3.1 + 11.0) * 0.4;
  if (vSurf.z < 0.0) {
    // Sedimentary rock: fine laminae etched out by the current, short cracks across them, and the
    // holes that animals have bored.
    vec3 r = vRelic;
    float px = length(fwidth(r));
    r.y += 0.12 * rNoise(r * 0.7 + 5.0);
    float l1 = mix(0.5, rNoise(vec3(r.x * 0.5, r.y * 9.0, r.z * 0.5)), 1.0 - smoothstep(0.03, 0.11, px));
    float l2 = mix(0.5, rNoise(vec3(r.x * 1.3, r.y * 27.0, r.z * 1.3) + 9.0), 1.0 - smoothstep(0.01, 0.036, px));
    float crack = 1.0 - smoothstep(0.0, 0.07, abs(rNoise(vec3(r.x * 2.6, r.y * 0.8, r.z * 2.6) + 77.0) - 0.5));
    crack *= smoothstep(0.45, 0.6, rNoise(r * 1.7 + 13.0)) * (1.0 - smoothstep(0.02, 0.08, px));
    float bore = smoothstep(0.76, 0.86, rNoise(r * 11.0 + 3.0)) * smoothstep(0.4, 0.6, m2) * (1.0 - smoothstep(0.02, 0.07, px));
    rH += 1.1 * (l1 - 0.5) + 0.5 * (l2 - 0.5) - 0.9 * crack - 1.2 * bore;
    diffuseColor.rgb *= (0.62 + 0.5 * l1 + 0.26 * l2) * (1.0 - 0.55 * crack) * (1.0 - 0.75 * bore);
  }
  // Hollows hold stain, raised grain is rubbed paler: edge wear without a texture.
  float wear = clamp(rH * 1.6 + 0.5, 0.0, 1.0);
  diffuseColor.rgb *= mix(1.0, mix(0.55, 1.3, wear), clamp(vSurf.w * 1.2, 0.0, 1.0));
  diffuseColor.rgb *= mix(1.0, 0.72 + 0.56 * rBroad, vSurf.w);
  // Minerals have run down it, dark and pale, and the crust stands off darker stone.
  diffuseColor.rgb *= mix(1.0, (0.6 + 0.5 * scab) * (0.7 + 0.6 * smoothstep(0.3, 0.7, flow)), 0.8 * vSurf.w);
}`,
      )
      .replace(
        '#include <roughnessmap_fragment>',
        `float roughnessFactor = clamp(vSurf.x + 0.25 * vSurf.w * (rBroad - 0.5), 0.08, 1.0);`,
      )
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = vSurf.y;')
      .replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
{
  vec3 wn0 = inverseTransformDirection(normal, viewMatrix);
  normal = rBump(-vViewPosition, normal, rH * abs(vSurf.z), 1.0);
  // A century of fine silt settles on whatever faces up.
  float up = smoothstep(0.45, 0.95, wn0.y) * smoothstep(0.35, 0.65, rBroad + 0.25 * rH);
  float silt = up * vSurf.w * 0.75;
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.062, 0.053, 0.042), silt);
  roughnessFactor = mix(roughnessFactor, 1.0, silt);
}`,
      )
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
totalEmissiveRadiance += vColor.rgb * vFx.y;`,
      )
      .replace(
        '#include <aomap_fragment>',
        `#include <aomap_fragment>
{
  // Lamps at arm's length: roll highlights off so pale china and carbonate keep their form.
  vec3 lit = reflectedLight.directDiffuse + reflectedLight.indirectDiffuse;
  float pk = max(lit.r, max(lit.g, lit.b));
  // From afar more so: fittings and blocks are darker than the sand, not white specks on it.
  float k = 1.0 / (1.0 + max(0.0, pk - 0.18) * mix(1.15, 3.2, smoothstep(26.0, 60.0, length(vViewPosition))));
  reflectedLight.directDiffuse *= k;
  reflectedLight.indirectDiffuse *= k;
  // Rough rock and rust drink light; the standard model leaves a grey sheen on black stone.
  reflectedLight.directSpecular *= mix(1.0, 0.15, smoothstep(0.55, 0.85, roughnessFactor));
  reflectedLight.directSpecular = min(reflectedLight.directSpecular, vec3(0.8));
}`,
      );
  };
  m.customProgramCacheKey = () => (swims ? 'relic-swarm-5' : 'relic-5');
  return m;
}
