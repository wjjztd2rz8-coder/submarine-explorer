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
import { CAUSTIC_GLSL } from './caustics.js';

/**
 * vec4[5]:
 *   0  lamp absorption per metre (rgb), extra red loss toward the eye (0 = plain fog)
 *   1  ping origin (world xyz), ping age in seconds (< 0 = no ping)
 *   2  ping strength, speed (m/s), persistence (s), reach (m)
 *   3  where the two webs of the caustics stand now (tiles; xy, zw)
 *   4  height of the caustic projector (world y), depths (m) where caustics begin to fade and are gone
 */
export const OPTICS = new Float32Array(20);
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
float pingLine(float v, float width) {
  float f = abs(fract(v - 0.5) - 0.5);
  return 1.0 - smoothstep(width * 0.6, width * 1.6, f);
}
vec2 pingRake(vec3 rel, float d) {
  vec2 to = -rel.xz / max(d, 0.01);
  return vec2(to.x * 0.62 - to.y * 0.78, to.x * 0.78 + to.y * 0.62);
}
// Where the lamps already show a thing, the ink steps back instead of whitening it.
float pingRoom(vec3 lit) {
  return 1.0 - 0.72 * smoothstep(0.10, 0.60, dot(lit, vec3(0.2126, 0.7152, 0.0722)));
}
vec3 pingInk(vec3 rel, float y, vec3 n, float edge, float px, float age, vec4 shape) {
  float d = length(rel);
  float since = age - d / shape.y;             // seconds since the front passed here
  if (since < 0.0 || d > shape.w) return vec3(0.0);
  float reach = 1.0 - smoothstep(shape.w * 0.55, shape.w, d);
  float hold = exp(-since * since / (shape.z * shape.z));
  // A hairline crest with a short glow behind it.
  float front = exp(-since * 26.0) + 0.22 * exp(-since * 5.0);
  // Close to the boat the crest is wider than what it crosses: it must draw, not flood.
  front *= 0.2 + 0.8 * smoothstep(12.0, 95.0, d);
  // A face square to the pulse is reached all at once: there it swells and passes, a glow, no flash.
  float swell = min(since * 5.0, 1.0);
  front *= mix(1.0, 0.9 * swell, smoothstep(0.35, 0.8, abs(dot(n, rel)) / max(d, 0.01)));
  // The pulse rakes across the relief like a low lamp, a little to one side of its source, so ribs
  // and gullies show on a wall that faces it. Nothing finer is drawn: a pattern here could only weave.
  // Kept faint, because n is a triangle's own; the seabed draws its smooth relief itself.
  float relief = clamp(0.2 + 0.8 * dot(n.xz, pingRake(rel, d)), 0.0, 1.0);
  // Depth contours: every 4 m, a heavier one every 20 m. Fade each set before it moires.
  float steep = max(length(n.xz), 0.004) * px;
  float fine = pingLine(y / 4.0, steep / 4.0) * (1.0 - smoothstep(0.10, 0.34, steep / 4.0));
  float bold = pingLine(y / 20.0, steep / 20.0) * (1.0 - smoothstep(0.12, 0.40, steep / 20.0));
  float ink = (relief * 0.10 + fine * 0.30 + bold * 0.85) * swell + edge * 1.25;
  vec3 cold = mix(vec3(0.05, 0.36, 0.62), vec3(0.42, 0.86, 1.0), clamp(ink * 0.8 + front, 0.0, 1.0));
  return cold * (ink * hold + front * (0.22 + 0.7 * relief + 0.5 * edge)) * reach * shape.x;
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
    uniform vec4 uOptics[5];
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
  #if defined(SURFACE_PING) && defined(OPAQUE)
    // Sound passes through smoke, silt and jelly: only solid things are drawn.
    if (uOptics[1].w >= 0.0) {
      mat3 toWorld = transpose(mat3(viewMatrix));
      vec3 pingAt = toWorld * vPingView + cameraPosition;
      vec3 pingN = normalize(cross(dFdx(vPingView), dFdy(vPingView)));
      float pingRim = 1.0 - abs(dot(pingN, normalize(vPingView)));
      gl_FragColor.rgb += pingInk(pingAt - uOptics[1].xyz, pingAt.y, toWorld * pingN,
        smoothstep(0.82, 0.97, pingRim) * 0.5, fwidth(length(vPingView.xy)) + vFogDepth * 0.0012,
        uOptics[1].w, uOptics[2]) * (1.0 - min(uBio[0].x * 4.0, 1.0))
        * pingRoom(gl_FragColor.rgb);
    }
  #endif
  #ifdef SURFACE_PING
    if (uBio[0].x > 0.0) {
      mat3 bioToWorld = transpose(mat3(viewMatrix));
      vec3 bioN = normalize(cross(dFdx(vPingView), dFdy(vPingView)));
      gl_FragColor.rgb += bioInk(bioToWorld * vPingView + cameraPosition, bioToWorld * bioN, 0.0,
        vFogDepth * 0.0016, vFogDepth) * gl_FragColor.a;
    }
  #endif
#endif
`;

/**
 * Smoke and other clouds in front of solid ground: they lower the scene's alpha to what still shows
 * through, and the post pass lets that much of the ping past. Everything else leaves alpha at 1.
 */
export function veil<T extends THREE.Material>(m: T): T {
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.SrcAlphaFactor;
  m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor;
  m.blendDstAlpha = THREE.OneMinusSrcAlphaFactor;
  return m;
}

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
    '#ifndef WATER_OPTICS\n#define WATER_OPTICS\nuniform vec4 uOptics[5];\n#endif\n' +
    patch(
      c.lights_pars_begin!,
      'light.color *= getDistanceAttenuation( lightDistance, spotLight.distance, spotLight.decay );',
      // Decay 0 marks the caustic projector, whose sunlight is already filtered.
      `$&
			if ( spotLight.decay > 0.0 ) light.color *= exp( - lightDistance * uOptics[ 0 ].xyz );`,
    );
  // The caustics' light carries a moving web instead of a picture. See `caustics.ts`.
  c.lights_fragment_begin = patch(
    c.lights_fragment_begin!,
    'spotColor = texture2D( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], spotLightCoord.xy );',
    'spotColor = causticLight( spotLightMap[ SPOT_LIGHT_MAP_INDEX ], vSpotLightCoord[ i ] );',
  );
  c.lights_pars_begin += CAUSTIC_GLSL;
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
