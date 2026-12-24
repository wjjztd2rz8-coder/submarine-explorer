// Terrain fragment additions, injected into MeshStandardMaterial by
// src/world/TerrainMaterial.ts.
//
// Sections, in order, separated by marker lines:
//   (top)        declarations, prepended to the shader source
//   // @lit      inserted after #include <lights_pars_begin>
//   // @albedo   inserted after #include <map_fragment>; computes EVERYTHING
//                (weights, albedo, roughness, perturbed normal) at main() scope
//   // @rough    inserted after #include <roughnessmap_fragment>
//   // @normal   inserted after #include <normal_fragment_begin>
//
// Material model (F1-TERRAIN)
// ---------------------------
// Three texture slots, each filled per site by a biome (TerrainBiome.ts) with one
// of five CC0 PBR sets and a mean colour:
//   A  the primary soft bottom          (weight 1 - rock - patch)
//   B  patches that break A up          (macro noise, biome `patch` coverage)
//   C  hard substrate on slopes/crests  (slope, cavity, biome `rockBias`)
// Every slot is projected triplanar from world space; projections whose blend
// weight is below 2 % are skipped (on the flat bed that is two of three), so a
// flat pixel costs one albedo + one normal/roughness fetch per active slot.
//
// Albedo textures are luminance patterns with mean sRGB 0.5 (linear ~0.214), so
// `colour * tex * TERRAIN_ALBEDO_GAIN` keeps the biome colour as the mean albedo.
// Normal textures pack tangent normal x/y in R/G and roughness in B.
//
// On top of the maps, analytic procedural detail that needs no texture:
//   - macro brightness/hue variation at 55 m and 13 m so no repeat shows
//   - a second, larger-scale sample of slot A multiplied in (texture break-up)
//   - current ripples on flat bed, bioturbation mounds (normal only)
//   - cavity darkening from the baked per-vertex concavity, and staining
// Detail normals fade with distance from the camera (uFade*), so far terrain
// falls back to the smooth geometric normal and never shimmers.

uniform sampler2D tAlbA;
uniform sampler2D tNrmA;
uniform sampler2D tAlbB;
uniform sampler2D tNrmB;
uniform sampler2D tAlbC;
uniform sampler2D tNrmC;
uniform vec3 uColA;
uniform vec3 uColB;
uniform vec3 uColC;
uniform vec3 uStain;
uniform float uStainAmount;
uniform float uPatch;
uniform float uMottle;          // 1 = full colour mottling; lower grades the ground toward its base rock
uniform float uRipple;
uniform float uRippleLen;
uniform float uRippleReach;
uniform vec2 uRippleDir;
uniform float uBurrow;
//~flow
uniform float uFlow;            // fresh lava lobes
//~endflow
uniform float uRockBias;
uniform float uTexScale;        // metres per albedo repeat
uniform float uMacroScale;      // metres, largest colour variation
uniform float uNormalStrength;  // texture normal gain
uniform vec2 uFadeNormal;       // near/far metres for texture normals
uniform vec2 uFadeRipple;       // near/far metres for ripples
uniform vec2 uFadeBurrow;       // near/far metres for bioturbation
uniform vec3 uContrast;         // pattern contrast for slots A, B, C
uniform float uRockLo;          // 1 - cos(slope) where rock starts
uniform float uRockHi;          // ... and where it is complete
uniform float uExaggeration;
uniform vec2 uDepthShade;       // surface depth (m) where the dark tint starts / is complete; 0,0 = off
uniform vec2 uStrata;           // rock band thickness (m), strength; 0 = off
uniform vec3 uDepthTint;        // albedo multiplier at full depth shade
uniform float uRockDetail;
uniform sampler2D tHash;         // terrainHash of a lattice point and its three neighbours

varying vec3 vTerrainWorldPos;
varying vec3 vTerrainWorldNormal;
varying float vCavity;

const float TERRAIN_ALBEDO_GAIN = 4.6;
const float TERRAIN_FAR_MIP_BIAS = 2.0;
const float TERRAIN_FAR_SCALE = 0.19;   // the normal maps again, 5x larger: relief for a camera 100 m away

vec3 terrainBlendWeights(vec3 n) {
  vec3 w = pow(abs(n), vec3(4.0));
  return w / max(w.x + w.y + w.z, 1e-4);
}

// Scalar lattice hash from the precomputed 512x512 PCG2D table (replaces unrolled integer hashes).
float terrainHash1(ivec2 i) {
  return texelFetch(tHash, i & 511, 0).r;
}

// Scalar value noise in 0..1 (no derivative math for the common value-only callers).
float terrainNoise1(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec4 h = texelFetch(tHash, ivec2(i) & 511, 0);
  return mix(mix(h.r, h.g, u.x), mix(h.b, h.a, u.x), u.y);
}

//~flow
// Value noise with analytic derivative: x = value in 0..1, yz = d/dx, d/dz.
vec3 terrainNoiseGrad(vec2 p) {
  vec2 i = floor(p);
  vec2 f = p - i;
  vec2 u = f * f * (3.0 - 2.0 * f);
  vec2 du = 6.0 * f * (1.0 - f);
  vec4 h = texelFetch(tHash, ivec2(i) & 511, 0);
  float a = h.r;
  float b = h.g;
  float c = h.b;
  float d = h.a;
  float k = a - b - c + d;
  float v = a + (b - a) * u.x + (c - a) * u.y + k * u.x * u.y;
  vec2 g = du * vec2((b - a) + k * u.y, (c - a) + k * u.x);
  return vec3(v, g);
}
//~endflow

// Scattered round bumps and pits (bioturbation): one per lattice cell at a random
// point, a smooth (1 - r^2)^2 profile, so no lattice direction shows (plain value
// noise gradients do). Returns height in x and its slope (d/dx, d/dz) in yz.
vec3 terrainBumps(vec2 p) {
  vec2 i = floor(p);
  ivec2 ii = ivec2(i);
  vec3 acc = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      ivec2 ci = ii + ivec2(x, y);
      // Stride 2 into tHash gives four non-overlapping lattice hashes per cell in one fetch.
      vec4 h = texelFetch(tHash, (ci * 2) & 511, 0);
      if (h.r < 0.42) continue;                      // not every cell has one
      vec2 centre = i + vec2(float(x), float(y)) + 0.2 + 0.6 * h.gb;
      float r = 0.32 + 0.22 * h.a;
      vec2 d = p - centre;
      float q = 1.0 - dot(d, d) / (r * r);
      if (q <= 0.0) continue;
      float amp = h.r > 0.85 ? -0.7 : 1.0;           // some are pits
      acc.x += amp * q * q;
      acc.yz += amp * (-4.0 * q / (r * r)) * d;
    }
  }
  return acc;
}

// Stretch a texture pattern (mean 1 after the gain) about its mean.
vec3 terrainContrast(vec3 s, float c) {
  return max(vec3(1.0) + (s * TERRAIN_ALBEDO_GAIN - 1.0) * c, vec3(0.06));
}

// Top-down projection with optional larger rotated break-up sample (slots A and C).
vec3 terrainTopBreakup(sampler2D t, vec2 uv, float bias) {
  vec3 a = texture2D(t, uv, bias).rgb;
#ifdef TERRAIN_BREAKUP
  vec2 uv2 = vec2(uv.x * 0.83 - uv.y * 0.55, uv.x * 0.55 + uv.y * 0.83) * 0.23 + vec2(0.37, 0.71);
  float b = texture2D(t, uv2, -0.4).g * TERRAIN_ALBEDO_GAIN;
  a *= mix(1.0, b, 0.7 * step(0.001, uContrast.x)); // contrast 0 = no pattern at all
#endif
  return a;
}

// One side projection of a steep rock slope (slot C only). The same map again, turned and at
// another size, takes over in patches, and a much larger sample is multiplied in: neither repeat survives.
vec3 terrainSideRock(sampler2D t, vec2 uv, float bias) {
  vec3 a = texture2D(t, uv, bias).rgb;
#ifdef TERRAIN_BREAKUP
  vec3 b = texture2D(t, vec2(uv.x * 0.79 + uv.y * 0.61, uv.y * 0.79 - uv.x * 0.61) * 0.57 + 0.31, bias).rgb;
  float far = texture2D(t, vec2(uv.x * 0.6 - uv.y * 0.8, uv.x * 0.8 + uv.y * 0.6) * 0.17 + 0.53, -0.4).g;
  a = mix(a, b, smoothstep(0.3, 0.7, terrainNoise1(uv * 0.37 + 5.0)));
  a *= mix(1.0, far * TERRAIN_ALBEDO_GAIN, 0.7 * step(0.001, uContrast.z));
#endif
  return a;
}

// Plain triplanar albedo (slot B: no break-up branches expanded).
vec3 terrainAlbedoPlain(sampler2D t, vec3 p, vec3 w, float s, float bias) {
  vec3 c = vec3(0.0);
  if (w.y > 0.02) c += texture2D(t, p.xz * s, bias).rgb * w.y;
  if (w.x > 0.02) c += texture2D(t, p.zy * s, bias).rgb * w.x;
  if (w.z > 0.02) c += texture2D(t, p.xy * s, bias).rgb * w.z;
  return c;
}

// Triplanar albedo with top break-up only (slot A: never expands steep-rock side break-up).
vec3 terrainAlbedoTop(sampler2D t, vec3 p, vec3 w, float s, float bias) {
  vec3 c = vec3(0.0);
  if (w.y > 0.02) c += terrainTopBreakup(t, p.xz * s, bias) * w.y;
  if (w.x > 0.02) c += texture2D(t, p.zy * s, bias).rgb * w.x;
  if (w.z > 0.02) c += texture2D(t, p.xy * s, bias).rgb * w.z;
  return c;
}

// Triplanar albedo with full top + steep-slope side break-up (slot C only).
vec3 terrainAlbedoRock(sampler2D t, vec3 p, vec3 w, float s, float bias) {
  vec3 c = vec3(0.0);
  if (w.y > 0.02) c += terrainTopBreakup(t, p.xz * s, bias) * w.y;
  if (w.x > 0.02) c += terrainSideRock(t, p.zy * s, bias) * w.x;
  if (w.z > 0.02) c += terrainSideRock(t, p.xy * s, bias) * w.z;
  return c;
}

// Triplanar normal delta and roughness: xyz = weighted UDN perturbation (added to wn by caller),
// w = weighted roughness.
vec4 terrainNormalDelta(sampler2D t, vec3 p, vec3 w, float s, float k) {
  vec3 dn = vec3(0.0);
  float r = 0.0;
  if (w.y > 0.02) {
    vec3 tx = texture2D(t, p.xz * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    dn += vec3(d.x, 0.0, d.y) * w.y;
    r += tx.b * w.y;
  }
  if (w.x > 0.02) {
    vec3 tx = texture2D(t, p.zy * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    dn += vec3(0.0, d.y, d.x) * w.x;
    r += tx.b * w.x;
  }
  if (w.z > 0.02) {
    vec3 tx = texture2D(t, p.xy * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    dn += vec3(d.x, d.y, 0.0) * w.z;
    r += tx.b * w.z;
  }
  return vec4(dn, r);
}

// @lit
// How much lamp or sun reaches this point. Where only the even light does, normals show nothing.
float terrainLight(vec3 at) {
  float e = 0.0;
#if NUM_DIR_LIGHTS > 0
  for (int i = 0; i < NUM_DIR_LIGHTS; i++) e += dot(directionalLights[i].color, vec3(0.33));
#endif
#if NUM_SPOT_LIGHTS > 0
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    vec3 to = spotLights[i].position - at;
    float d = length(to);
    e += dot(spotLights[i].color, vec3(0.33)) * lampReach(d, spotLights[i].distance, spotLights[i].decay)
      * smoothstep(spotLights[i].coneCos, spotLights[i].penumbraCos, dot(to, spotLights[i].direction) / d);
  }
#endif
#if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++)
    e += dot(pointLights[i].color, vec3(0.33))
      * lampReach(distance(pointLights[i].position, at), pointLights[i].distance, pointLights[i].decay);
#endif
  return e;
}

// @albedo
vec3 terrWorldN = normalize(vTerrainWorldNormal);
float terrRough = 0.92;
// Less than a ten-thousandth of what lies behind this much water comes through: only its fog shows.
#ifdef FOG_EXP2
bool terrSeen = fogDensity * vFogDepth * 0.86 < 3.05;
#else
bool terrSeen = true;
#endif
if (terrSeen) {
  // In the dark the eye keeps the lie of the land and loses the grain.
  float crisp = smoothstep(0.05, 1.6, terrainLight(-vViewPosition));
  bool lit = crisp > 0.004;
  vec3 wn = terrWorldN;
  vec3 bw = terrainBlendWeights(wn);
  vec3 P = vTerrainWorldPos;
  float dist = length(vViewPosition);
  float texS = 1.0 / uTexScale;

  // --- macro fields -------------------------------------------------------
  // Patches bend with the slope they lie on, so no lattice line shows from afar. The broadest, m0,
  // is what is left of the ground's colour at a few hundred metres.
  vec2 Q = P.xz + wn.xz * 24.0;
  float m2 = terrainNoise1(Q / (uMacroScale * 0.23) + 9.0);
  Q = vec2(Q.x * 0.8 - Q.y * 0.6, Q.x * 0.6 + Q.y * 0.8) + 14.0 * m2;
  float m1 = terrainNoise1(Q / uMacroScale);
  float m0 = terrainNoise1((Q.yx + 45.0 * m1) / (uMacroScale * 3.1) + 4.0);
  float macro = m1 * 0.6 + m2 * 0.4;
  float cav = clamp(vCavity * 2.0 - 1.0, -1.0, 1.0); // + hollow, - crest

  // --- slot weights -------------------------------------------------------
  float sl = 1.0 - abs(wn.y);
  float rockT = smoothstep(uRockLo, uRockHi, sl - 0.05 * cav - uRockBias * 0.06);
  float thr = mix(0.78, 0.34, uPatch);
  float patchT = smoothstep(thr - 0.2, thr + 0.2, macro) * (1.0 - rockT);
  float wA = (1.0 - rockT) * (1.0 - patchT);
  float wB = patchT;
  float wC = rockT;

  // --- albedo -------------------------------------------------------------
  // The gravel-scale pattern leans on smoother mips with distance, where its repeat
  // would show as a houndstooth; the larger break-up sample stays sharp and carries
  // the ground from there.
  float mipBias = TERRAIN_FAR_MIP_BIAS * smoothstep(40.0, 160.0, dist) - 0.4;
  vec3 alb = vec3(0.0);
  float lum = 1.0;
  float grit = 0.0;   // the pattern in full, which a sonar pulse still shows
  float keep = mix(0.12, 1.0, crisp);
  if (wA > 0.02) {
    vec3 g = terrainContrast(terrainAlbedoTop(tAlbA, P, bw, texS, mipBias), uContrast.x);
    grit += g.g * wA;
    g = mix(vec3(1.0), g, keep);
    lum = g.g;
    alb += uColA * g * wA;
  }
  if (wB > 0.02) {
    vec3 g = terrainContrast(terrainAlbedoPlain(tAlbB, P, bw, texS * 0.8, mipBias), uContrast.y);
    grit += g.g * wB;
    alb += uColB * mix(vec3(1.0), g, keep) * wB;
  }
  if (wC > 0.02) {
    vec3 g = terrainContrast(terrainAlbedoRock(tAlbC, P, bw, texS * 1.15, mipBias), uContrast.z);
    grit += g.g * wC;
    alb += uColC * mix(vec3(1.0), g, keep) * wC;
  }
  alb /= max(wA * step(0.02, wA) + wB * step(0.02, wB) + wC * step(0.02, wC), 0.05);

  // --- normals and roughness ---------------------------------------------
  vec3 nAcc = wn;
#ifdef TERRAIN_PBR_NORMALS
  // Two scales: the map at its own size close by, and five times larger for the
  // ground as a whole, so a slope under the lamps has relief from the chase camera too.
  float k = crisp * uNormalStrength * (1.0 - smoothstep(uFadeNormal.x, uFadeNormal.y, dist));
  float kFar = crisp * uNormalStrength * smoothstep(8.0, 50.0, dist) * (1.0 - smoothstep(260.0, 520.0, dist));
  bool nearN = lit && k > 0.01;
  bool farN = lit && kFar > 0.01;
  vec3 dnAcc = vec3(0.0);
  float rAcc = 0.0;
  float wSum = 0.0;
  if (wA > 0.02) {
    vec4 r = nearN ? terrainNormalDelta(tNrmA, P, bw, texS, k) : vec4(0.0, 0.0, 0.0, 0.9);
    if (farN) r.xyz += terrainNormalDelta(tNrmA, P, bw, texS * TERRAIN_FAR_SCALE, kFar).xyz;
    dnAcc += r.xyz * wA; rAcc += r.w * wA; wSum += wA;
  }
  if (wB > 0.02) {
    vec4 r = nearN ? terrainNormalDelta(tNrmB, P, bw, texS * 0.8, k) : vec4(0.0, 0.0, 0.0, 0.9);
    if (farN) r.xyz += terrainNormalDelta(tNrmB, P, bw, texS * TERRAIN_FAR_SCALE, kFar).xyz;
    dnAcc += r.xyz * wB; rAcc += r.w * wB; wSum += wB;
  }
  if (wC > 0.02) {
    vec4 r = nearN ? terrainNormalDelta(tNrmC, P, bw, texS * 1.15, k * mix(0.35, 1.35, terrainNoise1((P.xz - P.y) / 2.9 + 8.0))) : vec4(0.0, 0.0, 0.0, 0.9);
    if (farN) r.xyz += terrainNormalDelta(tNrmC, P, bw, texS * TERRAIN_FAR_SCALE, kFar * mix(0.15, 1.3, terrainNoise1((P.xz + P.y) / 6.7))).xyz;
    dnAcc += r.xyz * wC; rAcc += r.w * wC; wSum += wC;
  }
  float invW = 1.0 / max(wSum, 0.05);
  nAcc = wn + dnAcc * invW;
  // Wet grains catch the lamp close by; far off the channel would only speckle.
  terrRough = mix(0.9, clamp(rAcc * invW, 0.35, 1.0), mix(0.6, 0.2, smoothstep(20.0, 90.0, dist)));
#else
  terrRough = mix(0.93, 0.8, wC);
#endif

  // --- near-field: ripples, bioturbation ---------------------------------
  float flatT = 1.0 - smoothstep(0.003, 0.02, sl);     // 1 on the flat bed
  vec2 slope = vec2(0.0);
  float rip = 0.0;
  float rFade = crisp - crisp * smoothstep(uFadeRipple.x, uFadeRipple.y, dist);
  // Gone before they are finer than the picture, or a low view of them turns to zigzags.
  rFade *= 1.0 - smoothstep(0.12, 0.35, fwidth(dot(P.xz, uRippleDir)) / uRippleLen);
  if (lit && uRipple > 0.001 && rFade > 0.01 && flatT > 0.01) {
    float warp = (m2 - 0.5) * 3.2 + (terrainNoise1(P.xz / 1.9) - 0.5) * 0.8;
    float ph = (dot(P.xz, uRippleDir) / uRippleLen + warp) * 6.2832;
    ph += 0.55 * sin(ph);                              // stoss/lee asymmetry
    float mask = smoothstep(0.38 - uRippleReach, 0.62 - uRippleReach, macro * 0.7 + m0 * 0.3);
    mask *= flatT * uRipple * (0.5 + 0.5 * wB + 0.5 * (1.0 - wC));
    slope += uRippleDir * cos(ph) * 0.34 * mask * rFade;
    rip = sin(ph) * mask * rFade;
  }
  float bFade = crisp - crisp * smoothstep(uFadeBurrow.x, uFadeBurrow.y, dist);
  float burrowShade = 0.0;
  if (lit && uBurrow > 0.001 && bFade > 0.01 && flatT > 0.01) {
    vec3 b1 = terrainBumps(P.xz / 1.4 + 11.0);         // ~0.6 m mounds and pits
    vec2 g1 = b1.yz / 1.4;
    float t1 = b1.x;
    float bm = flatT * uBurrow * bFade;
    slope += g1 * 0.16 * bm;
    burrowShade = t1 * 0.12 * bm;
  }
//~flow
  float flowShade = 0.0;
#ifdef TERRAIN_FLOW
  // Fresh lava: broad overlapping pillow lobes (low-frequency value noise), dark creases where the
  // noise crosses its midline, fine ropey wrinkles following the lobe contours, and a glassy skin.
  // Analytic gradients, near field only.
  float fFade = 1.0 - smoothstep(uFadeRipple.x, uFadeRipple.y, dist);
  float fMask = uFlow * fFade * (1.0 - rockT);
  if (fMask > 0.01) {
    vec3 n1 = terrainNoiseGrad(P.xz / 2.6 + 3.0);
    float n2 = terrainNoise1(P.xz / 0.8 + 9.0);
    float ph = (n1.x * 6.0 + n2 * 0.5) * 6.2832;
    float crease = 1.0 - smoothstep(0.0, 0.1, abs(n1.x - 0.5));
    slope += n1.yz / 2.6 * (0.9 + 0.5 * cos(ph)) * fMask;
    flowShade = ((n1.x - 0.5) * 0.7 + 0.07 * sin(ph) - 0.4 * crease) * fMask;
    terrRough = mix(terrRough, 0.5, 0.55 * fMask * (1.0 - crease));
  }
#endif
//~endflow
  nAcc.xz += slope;
#ifdef TERRAIN_ROCK_DETAIL
  // Fine dipping lamination and grain; analytical gradients cost no extra texture fetches.
  // Filter each frequency before it becomes smaller than a pixel, then project onto the surface.
  vec3 phase = P * vec3(7.0, 11.0, 6.0);
  vec3 filterWidth = fwidth(phase);
  vec3 filtered = vec3(1.0) - smoothstep(vec3(0.8), vec3(2.5), filterWidth);
  vec3 grainGrad = cos(phase) * filtered * vec3(0.35, 0.5, 0.35);
  // Warped and swelling along the slope, so beds pinch out instead of ringing it like contours.
  float bedPhase = (P.y + P.x * 0.07 + P.z * 0.03) * 4.2 + 7.0 * (terrainNoise1(P.xz / 5.3 + 2.0) + terrainNoise1(P.xz / 1.7) * 0.3);
  float bedSwell = 0.2 + 0.8 * smoothstep(0.3, 0.7, terrainNoise1(vec2(P.x + P.z, P.y * 2.0) / 6.1 + 4.0));
  float bedFilter = 1.0 - smoothstep(0.8, 2.5, fwidth(bedPhase));
  vec3 reliefGrad = grainGrad + vec3(0.07, 1.0, 0.03) * cos(bedPhase) * bedFilter * bedSwell;
  reliefGrad -= wn * dot(wn, reliefGrad);
  nAcc -= reliefGrad * keep * uRockDetail * rockT * (1.0 - smoothstep(45.0, 160.0, dist));
#endif
  terrWorldN = normalize(nAcc);

  // --- shading modulations ----------------------------------------------
  alb *= 1.0 + burrowShade + rip * 0.09;
//~flow
  alb *= 1.0 + flowShade;
//~endflow
  // Relief that holds at any distance and in any light: hollows dark, crests pale, one flank of
  // every rise and gully a shade deeper than the other.
  alb *= (1.0 - 0.3 * cav) * (1.0 + 0.25 * dot(wn.xz, vec2(0.55, 0.83)));
  alb *= 1.0 + (0.6 + 0.7 * uMottle) * (m0 - 0.5);
  alb *= 1.0 + uMottle * (0.52 * m1 - 0.26 + (m2 - 0.5) * vec3(0.12, 0.2, 0.3));
  float st = smoothstep(0.5, 0.78, m2 * 0.55 + macro * 0.45);
  st *= uStainAmount * (0.55 + 0.9 * rockT + 0.5 * max(cav, 0.0));
  alb = mix(alb, uStain * lum, clamp(st, 0.0, 0.85));

  if (uStrata.y > 0.0) {
    // Horizontal bands on slopes: warm and cool beds of uneven thickness, a thin dark joint between.
    float sd = -P.y / max(uExaggeration, 1e-3);
    float bandT = sd / uStrata.x + (m2 - 0.5) * 1.6;
    float bi = floor(bandT);
    float bh = terrainHash1(ivec2(int(bi), 3));
    float joint = smoothstep(0.0, 0.07, fract(bandT));
    float bandMask = smoothstep(0.12, 0.45, sl);
    vec3 bedTint = mix(vec3(1.08, 1.03, 0.9), vec3(0.88, 0.93, 1.0), bh);
    float k = min(1.0, uStrata.y * bandMask * 1.8);
    alb *= mix(vec3(1.0), bedTint * (0.8 + 0.4 * bh), k) * mix(1.0, 0.72 + 0.28 * joint, k);
  }
  if (uDepthShade.y > uDepthShade.x) {
    float surfDepth = -P.y / max(uExaggeration, 1e-3);
    alb *= mix(vec3(1.0), uDepthTint, smoothstep(uDepthShade.x, uDepthShade.y, surfDepth));
  }
  diffuseColor.rgb *= alb;

  // A sonar pulse shows the lie of the land: raked from beside its source, hollows dark and crests
  // bright, with the ground's own grain and patches. The contours come with the post pass.
  vec3 rel = uOptics[1].xyz - P;
  float far = length(rel);
  float since = uOptics[1].w - far / uOptics[2].y;
  if (since > 0.0 && far < uOptics[2].w) {
    float grain = dot(alb, vec3(1.0)) / dot(uColA * wA + uColB * wB + uColC * wC, vec3(1.0));
    float echo = 0.12 - 0.4 * cav + 1.1 * dot(wn.xz, mat2(0.62, 0.78, -0.78, 0.62) * rel.xz) / far;
    grain *= grit / mix(1.0, grit, keep);
    echo = clamp(echo, 0.04, 0.8) * min(grain * (0.4 + 0.6 * grain), 2.2) * (1.0 - far / uOptics[2].w);
    echo *= min(since * 2.0, 1.0);
    since /= uOptics[2].z;
    float thru = 0.0;
#ifdef FOG_EXP2
    thru = min(fogDensity * vFogDepth, 1.58);  // sound is not lost in the murk that light is
#endif
    totalEmissiveRadiance += vec3(0.0085, 0.061, 0.105) * uOptics[2].x * echo * exp(thru * thru - since * since);
  }
}

// @rough
roughnessFactor = terrRough;

// @normal
normal = normalize(mat3(viewMatrix) * terrWorldN * (gl_FrontFacing ? 1.0 : -1.0));
