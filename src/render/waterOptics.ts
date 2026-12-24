/**
 * Water optics shared by every material in the scene.
 *
 * Water does not dim light evenly: red dies within a few metres, green much
 * later, blue last. Two of Three's shader chunks are patched once, before the
 * first program is compiled, so terrain, wrecks, animals and vents all agree:
 *
 *   - lamp light loses red along the way from the lamp to the surface
 *     (`getSpotLightInfo`), and lit surfaces roll off below 1.0 so only true
 *     emitters ever cross the bloom threshold (`lights_fragment_end`);
 *   - what a surface sends back loses red again on the way to the eye
 *     (`fog_fragment`): near things are warm and crisp, far ones blue-green.
 *
 * On the Low tier, which has no post pass, the fog chunk also draws the sonar
 * pulse on every surface; the other tiers draw it from the depth texture
 * (`shaders/underwater.ts`) with the same `PING_GLSL`.
 *
 * All per-frame values live in one shared `Float32Array` uniform: Three clones
 * uniform tables per material but keeps typed arrays by reference, so a single
 * write reaches every program.
 */

import * as THREE from 'three';
import { BIO, BIO_GLSL, BIO_VEC4 } from './bio.js';

/**
 * vec4[3]:
 *   0  lamp absorption per metre (rgb), extra red loss toward the eye (0 = plain fog)
 *   1  ping origin (world xyz), ping age in seconds (< 0 = no ping)
 *   2  ping strength, speed (m/s), persistence (s), reach (m)
 */
export const OPTICS = new Float32Array(12);
OPTICS[7] = -1;

/** Per metre. Stylised for this game's 100 m camera: real red absorption is about 0.3 / m. */
export const LAMP_ABSORB = [0.0125, 0.0056, 0.0008] as const;

/** Switch the lamp/eye absorption on for the dive, off for the home scene's own lighting. */
export function setWaterOptics(on: boolean): void {
  for (let i = 0; i < 3; i++) OPTICS[i] = on ? LAMP_ABSORB[i]! : 0;
  OPTICS[3] = on ? 1 : 0;
}

/**
 * The ink of a sonar pulse on a surface: a bright front, then depth contours
 * and relief that stay drawn and fade. Shared by the post pass and the Low tier.
 *
 * `rel` is the surface point relative to the ping, `y` its world height, `n`
 * its world normal, `edge` 0..1 how strongly it is a silhouette, `px` metres
 * per pixel there.
 */
export const PING_GLSL = /* glsl */ `
float pingHash(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float pingLine(float v, float width) {
  float f = abs(fract(v - 0.5) - 0.5);
  return 1.0 - smoothstep(width * 0.6, width * 1.6, f);
}
vec3 pingInk(vec3 rel, float y, vec3 n, float edge, float px, float age, vec4 shape) {
  float d = length(rel);
  float since = age - d / shape.y;             // seconds since the front passed here
  if (since < 0.0 || d > shape.w) return vec3(0.0);
  float reach = 1.0 - smoothstep(shape.w * 0.55, shape.w, d);
  float hold = exp(-since * since / (shape.z * shape.z));
  // A hairline crest with a short glow behind it.
  float front = exp(-since * 26.0) + 0.22 * exp(-since * 5.0);
  // Echo strength: surfaces facing the ping answer loudest.
  float face = max(dot(n, -rel / max(d, 0.01)), 0.0);
  float relief = 0.10 + 0.90 * face * face;
  // Depth contours: every 4 m, a heavier one every 20 m. Fade each set before it moires.
  float steep = max(length(n.xz), 0.004) * px;
  float fine = pingLine(y / 4.0, steep / 4.0) * (1.0 - smoothstep(0.10, 0.34, steep / 4.0));
  float bold = pingLine(y / 20.0, steep / 20.0) * (1.0 - smoothstep(0.12, 0.40, steep / 20.0));
  // A little speckle: the return is made of soundings, not paint.
  float grain = 0.65 + 0.7 * pingHash(floor(rel.xz * 2.2) + floor(y * 2.2));
  float ink = relief * grain * 0.16 + fine * 0.30 + bold * 0.85 + edge * 1.5;
  vec3 cold = mix(vec3(0.05, 0.36, 0.62), vec3(0.42, 0.86, 1.0), clamp(ink * 0.8 + front, 0.0, 1.0));
  return cold * (ink * hold + front * (0.30 + 1.0 * relief)) * reach * shape.x;
}
`;

const FOG_VERT_PARS = /* glsl */ `
#ifdef USE_FOG
  varying float vFogDepth;
  #ifdef SURFACE_PING
    varying vec3 vPingView;
  #endif
#endif
`;

const FOG_VERT = /* glsl */ `
#ifdef USE_FOG
  vFogDepth = -mvPosition.z;
  #ifdef SURFACE_PING
    vPingView = mvPosition.xyz;
  #endif
#endif
`;

const FOG_FRAG_PARS = /* glsl */ `
#ifdef USE_FOG
  uniform vec3 fogColor;
  varying float vFogDepth;
  #ifdef FOG_EXP2
    uniform float fogDensity;
  #else
    uniform float fogNear;
    uniform float fogFar;
  #endif
  #ifndef WATER_OPTICS
    #define WATER_OPTICS
    uniform vec4 uOptics[3];
  #endif
  #ifdef SURFACE_PING
    varying vec3 vPingView;
    uniform vec4 uBio[${BIO_VEC4}];
    ${PING_GLSL}
    ${BIO_GLSL}
  #endif
#endif
`;

const FOG_FRAG = /* glsl */ `
#ifdef USE_FOG
  #ifdef FOG_EXP2
    vec3 fogPath = fogDensity * vFogDepth * mix(vec3(1.0), vec3(1.6, 1.0, 0.86), uOptics[0].w);
    vec3 fogFactor = 1.0 - exp(-fogPath * fogPath);
  #else
    vec3 fogFactor = vec3(smoothstep(fogNear, fogFar, vFogDepth));
  #endif
  gl_FragColor.rgb = mix(gl_FragColor.rgb, fogColor, fogFactor);
  #ifdef SURFACE_PING
    if (uOptics[1].w >= 0.0) {
      mat3 toWorld = transpose(mat3(viewMatrix));
      vec3 pingAt = toWorld * vPingView + cameraPosition;
      vec3 pingN = normalize(cross(dFdx(vPingView), dFdy(vPingView)));
      float pingRim = 1.0 - abs(dot(pingN, normalize(vPingView)));
      gl_FragColor.rgb += pingInk(pingAt - uOptics[1].xyz, pingAt.y, toWorld * pingN,
        smoothstep(0.82, 0.97, pingRim) * 0.5, fwidth(length(vPingView.xy)) + vFogDepth * 0.0012,
        uOptics[1].w, uOptics[2]) * gl_FragColor.a * (1.0 - min(uBio[0].x * 4.0, 1.0));
    }
    if (uBio[0].x > 0.0) {
      mat3 bioToWorld = transpose(mat3(viewMatrix));
      vec3 bioN = normalize(cross(dFdx(vPingView), dFdy(vPingView)));
      gl_FragColor.rgb += bioInk(bioToWorld * vPingView + cameraPosition, bioToWorld * bioN, 0.0,
        vFogDepth * 0.0016, vFogDepth) * gl_FragColor.a;
    }
  #endif
#endif
`;

let installed = false;

/** Patch Three's chunks. Call once, before the first program compiles. */
export function installWaterOptics(surfacePing: boolean): void {
  if (installed) return;
  installed = true;
  const c = THREE.ShaderChunk as Record<string, string>;
  const define = surfacePing ? '#define SURFACE_PING\n' : '';
  c.fog_pars_vertex = define + FOG_VERT_PARS;
  c.fog_vertex = FOG_VERT;
  c.fog_pars_fragment = define + FOG_FRAG_PARS;
  c.fog_fragment = FOG_FRAG;
  c.lights_pars_begin =
    '#ifndef WATER_OPTICS\n#define WATER_OPTICS\nuniform vec4 uOptics[3];\n#endif\n' +
    patch(
      c.lights_pars_begin!,
      'light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );',
      // Decay 0 marks the caustic projector, whose sunlight is already filtered.
      `$&
			if ( spotLight.decay > 0.0 ) light.color *= exp( - lightDistance * uOptics[ 0 ].xyz );`,
    );
  // Outside the lamps' cones, past their reach or facing away, a light adds exactly nothing: say so before
  // the reflectance is worked out. Most of a deep frame is like that.
  c.lights_physical_pars_fragment = patch(
    c.lights_physical_pars_fragment!,
    'vec3 irradiance = dotNL * directLight.color;',
    `$&
	#if ! defined( USE_CLEARCOAT ) && ! defined( USE_SHEEN )
		if ( max( irradiance.r, max( irradiance.g, irradiance.b ) ) <= 0.0 ) return;
	#endif`,
  );
  c.lights_fragment_end += /* glsl */ `
{
  // A filmic shoulder on direct light, hue kept: pale sand under a lamp glows, never clips.
  vec3 lit = reflectedLight.directDiffuse + reflectedLight.directSpecular;
  float litPeak = max(lit.r, max(lit.g, lit.b));
  if (uOptics[0].w > 0.0 && litPeak > 0.4) {
    float litRoll = (0.4 + 0.5 * (1.0 - exp(-(litPeak - 0.4) / 0.5))) / litPeak;
    reflectedLight.directDiffuse *= litRoll;
    reflectedLight.directSpecular *= litRoll;
  }
}
`;
  for (const lib of Object.values(THREE.ShaderLib)) {
    if (lib.uniforms && 'fogColor' in lib.uniforms) {
      lib.uniforms.uOptics = { value: OPTICS };
      lib.uniforms.uBio = { value: BIO };
    }
  }
}

function patch(source: string, find: string, replace: string): string {
  if (!source.includes(find)) throw new Error('water optics: Three shader chunk changed');
  return source.replace(find, replace);
}
