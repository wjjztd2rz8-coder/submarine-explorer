/**
 * How light falls on every lit surface: Three's standard material, said in a tenth of the code.
 *
 * The first picture of a shader costs the browser time in proportion to its length, and Three writes its
 * full physical model out once per lamp. Here is the same thing for what this game has: a matt body, one
 * GGX highlight, a sun, a few lamps in a loop, one shadow and one web of caustics. No reflections from an
 * environment, no clear coat, no light the game does not own. The numbers agree with Three's to about a
 * percent; `reflectedLight`, `roughnessFactor` and `metalnessFactor` mean what they always meant.
 */

import { CAUSTIC_GLSL } from './caustics.js';

/** Reads `uOptics` (see `waterOptics`). */
const LIGHTS_PARS = /* glsl */ `
#ifndef WATER_OPTICS
#define WATER_OPTICS
uniform vec4 uOptics[5];
#endif
uniform bool receiveShadow;
uniform vec3 ambientLightColor;
#if NUM_DIR_LIGHTS > 0
  struct DirectionalLight { vec3 direction; vec3 color; };
  uniform DirectionalLight directionalLights[ NUM_DIR_LIGHTS ];
#endif
#if NUM_POINT_LIGHTS > 0
  struct PointLight { vec3 position; vec3 color; float distance; float decay; };
  uniform PointLight pointLights[ NUM_POINT_LIGHTS ];
#endif
#if NUM_SPOT_LIGHTS > 0
  struct SpotLight { vec3 position; vec3 direction; vec3 color; float distance; float decay; float coneCos; float penumbraCos; };
  uniform SpotLight spotLights[ NUM_SPOT_LIGHTS ];
#endif
#if NUM_HEMI_LIGHTS > 0
  struct HemisphereLight { vec3 direction; vec3 skyColor; vec3 groundColor; };
  uniform HemisphereLight hemisphereLights[ NUM_HEMI_LIGHTS ];
#endif
float lampReach(float d, float cutoff, float decay) {
  float w = d / cutoff;
  w = cutoff > 0.0 ? saturate(1.0 - w * w * w * w) : 1.0;
  return w * w / max(pow(d, decay), 0.01);
}
${CAUSTIC_GLSL}
`;

/** Five soft taps around the point, turned by a different angle in every pixel. */
const SHADOW_PARS = /* glsl */ `
#if NUM_SPOT_LIGHT_COORDS > 0
  varying vec4 vSpotLightCoord[ NUM_SPOT_LIGHT_COORDS ];
#endif
#if NUM_SPOT_LIGHT_MAPS > 0
  uniform sampler2D spotLightMap[ NUM_SPOT_LIGHT_MAPS ];
#endif
#if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
  uniform sampler2DShadow spotShadowMap[ NUM_SPOT_LIGHT_SHADOWS ];
  struct SpotLightShadow { float shadowIntensity; float shadowBias; float shadowNormalBias; float shadowRadius; vec2 shadowMapSize; };
  uniform SpotLightShadow spotLightShadows[ NUM_SPOT_LIGHT_SHADOWS ];
  float keyShadow() {
    vec3 at = vSpotLightCoord[0].xyz / vSpotLightCoord[0].w;
    if (!receiveShadow || any(greaterThan(abs(at - 0.5), vec3(0.5)))) return 1.0;
    at.z += spotLightShadows[0].shadowBias;
    float turn = PI2 * fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
    float c = cos(turn), s = sin(turn);
    mat2 m = mat2(c, s, -s, c) * (spotLightShadows[0].shadowRadius / spotLightShadows[0].shadowMapSize.x);
    float open = texture(spotShadowMap[0], vec3(at.xy + m * vec2(0.316228, 0.0), at.z))
      + texture(spotShadowMap[0], vec3(at.xy + m * vec2(-0.403872, 0.369975), at.z))
      + texture(spotShadowMap[0], vec3(at.xy + m * vec2(0.061821, -0.704399), at.z))
      + texture(spotShadowMap[0], vec3(at.xy + m * vec2(0.508964, 0.663878), at.z))
      + texture(spotShadowMap[0], vec3(at.xy + m * vec2(-0.934160, -0.165229), at.z));
    return mix(1.0, open * 0.2, spotLightShadows[0].shadowIntensity);
  }
#endif
`;

const SURFACE_PARS = /* glsl */ `
struct Surface { vec3 n; vec3 v; vec3 body; vec3 f0; float nv; float a2; float gv; };
void shine(const in vec3 l, const in vec3 light, const in Surface s, inout ReflectedLight r) {
  float nl = saturate(dot(s.n, l));
  vec3 e = light * nl;
  if (max(e.r, max(e.g, e.b)) <= 0.0) return;
  vec3 h = normalize(l + s.v);
  float nh = saturate(dot(s.n, h));
  float f = 1.0 - saturate(dot(s.v, h));
  f = f * f * f * f * f;
  float t = nh * nh * (s.a2 - 1.0) + 1.0;
  float lobe = s.a2 / (t * t) * 0.5 / max(nl * s.gv + s.nv * sqrt(s.a2 + (1.0 - s.a2) * nl * nl), 1e-6);
  e *= RECIPROCAL_PI;
  r.directSpecular += e * lobe * mix(s.f0, vec3(1.0), f);
  r.directDiffuse += e * s.body * (0.96 - 0.96 * f);
}
`;

const SURFACE = /* glsl */ `
Surface surface;
surface.n = normal;
surface.v = normalize(vViewPosition);
surface.nv = saturate(dot(surface.n, surface.v));
surface.body = diffuseColor.rgb * (1.0 - metalnessFactor);
surface.f0 = mix(vec3(0.04), diffuseColor.rgb, metalnessFactor);
vec3 bend = max(abs(dFdx(nonPerturbedNormal)), abs(dFdy(nonPerturbedNormal)));
float rough = min(max(roughnessFactor, 0.0525) + max(max(bend.x, bend.y), bend.z), 1.0);
surface.a2 = rough * rough * rough * rough;
surface.gv = sqrt(surface.a2 + (1.0 - surface.a2) * surface.nv * surface.nv);
// What the skin sends back of light from everywhere (Karis' fit): x times f0, plus y.
vec4 skin = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
vec2 sheen = vec2(-1.04, 1.04) * (min(skin.x * skin.x, exp2(-9.28 * surface.nv)) * skin.x + skin.y) + skin.zw;
`;

const LIGHTS = /* glsl */ `
vec3 geometryPosition = -vViewPosition;
#if NUM_HEMI_LIGHTS > 0
// Up, as the eye has it. What stands higher than the eye has less water above it and more of the day.
vec3 skyward = hemisphereLights[0].direction;
vec3 day = exp(clamp(dot(skyward, geometryPosition), -110.0, 45.0) * uOptics[0].w * vec3(0.013, 0.009, 0.007));
#else
const vec3 day = vec3(1.0);
#endif
#if NUM_SPOT_LIGHTS > 0
{
  // Three sorts spotlights: the one with a shadow, the one with a picture (the caustics), the rest.
  vec3 through[ NUM_SPOT_LIGHTS ];
  for (int i = 0; i < NUM_SPOT_LIGHTS; i ++) through[i] = spotLights[i].color;
  #if defined( USE_SHADOWMAP ) && NUM_SPOT_LIGHT_SHADOWS > 0
    through[0] *= keyShadow();
  #endif
  #if NUM_SPOT_LIGHT_MAPS > 0
    through[ NUM_SPOT_LIGHT_SHADOWS ] *= causticLight(spotLightMap[0], vSpotLightCoord[ NUM_SPOT_LIGHT_SHADOWS ]).rgb
      // The web falls straight down: on a wall it would only draw scratches.
      * smoothstep(0.15, 0.75, dot(surface.n, spotLights[ NUM_SPOT_LIGHT_SHADOWS ].direction));
  #endif
  for (int i = 0; i < NUM_SPOT_LIGHTS; i ++) {
    if (through[i].r + through[i].g + through[i].b <= 0.0) continue;
    vec3 l = spotLights[i].position - geometryPosition;
    float d = length(l);
    l /= d;
    float cone = smoothstep(spotLights[i].coneCos, spotLights[i].penumbraCos, dot(l, spotLights[i].direction));
    // Decay 0 marks the caustic projector, whose sunlight is already filtered.
    vec3 water = spotLights[i].decay > 0.0 ? exp(-d * uOptics[0].xyz) : vec3(1.0);
    shine(l, through[i] * water * cone * lampReach(d, spotLights[i].distance, spotLights[i].decay), surface, reflectedLight);
  }
}
#endif
#if NUM_POINT_LIGHTS > 0
for (int i = 0; i < NUM_POINT_LIGHTS; i ++) {
  if (pointLights[i].color.r + pointLights[i].color.g + pointLights[i].color.b <= 0.0) continue;
  vec3 l = pointLights[i].position - geometryPosition;
  float d = length(l);
  shine(l / d, pointLights[i].color * lampReach(d, pointLights[i].distance, pointLights[i].decay), surface, reflectedLight);
}
#endif
#if NUM_DIR_LIGHTS > 0
for (int i = 0; i < NUM_DIR_LIGHTS; i ++)
  shine(directionalLights[i].direction, directionalLights[i].color * day, surface, reflectedLight);
#endif
vec3 irradiance = ambientLightColor;
#if NUM_HEMI_LIGHTS > 0
irradiance += day * mix(hemisphereLights[0].groundColor, hemisphereLights[0].skyColor, 0.5 * dot(surface.n, skyward) + 0.5);
#endif
`;

const LIGHTS_END = /* glsl */ `
// Light the highlight loses to bouncing twice, given back in the surface's own colour.
reflectedLight.directSpecular *= 1.0 + surface.f0 * (1.0 / (sheen.x + sheen.y) - 1.0);
// Under light with no red left in it, colours go and the shape stays.
vec3 pallid = mix(surface.body, vec3(dot(surface.body, vec3(0.3, 0.5, 0.2))),
  0.8 * uOptics[0].w * saturate(1.1 - 1.7 * irradiance.r / max(irradiance.b, 1e-4)));
reflectedLight.indirectDiffuse += irradiance * RECIPROCAL_PI * pallid * (1.0 - 0.04 * sheen.x - sheen.y);
{
  // A long shoulder on direct light, hue kept: pale sand under a lamp glows and never clips, and what is
  // twice as bright still looks brighter, so ground and hulls keep their form in the middle of the beam.
  vec3 lit = reflectedLight.directDiffuse + reflectedLight.directSpecular;
  float litPeak = max(lit.r, max(lit.g, lit.b));
  if (uOptics[0].w > 0.0 && litPeak > 0.4) {
    float litRoll = (0.4 + 0.5 * (litPeak - 0.4) / (litPeak + 1.6)) / litPeak;
    reflectedLight.directDiffuse *= litRoll;
    reflectedLight.directSpecular *= litRoll;
  }
}
`;

/** Put the short model in place of Three's. Only the standard material is lit in this game. */
export function installCompactLight(chunk: Record<string, string>): void {
  chunk.lights_pars_begin = LIGHTS_PARS;
  chunk.shadowmap_pars_fragment = SHADOW_PARS;
  chunk.lights_physical_pars_fragment = SURFACE_PARS;
  chunk.lights_physical_fragment = SURFACE;
  chunk.lights_fragment_begin = LIGHTS;
  chunk.lights_fragment_maps = '';
  chunk.lights_fragment_end = LIGHTS_END;
}
