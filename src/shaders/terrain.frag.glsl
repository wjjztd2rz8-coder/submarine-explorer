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

float terrainHash(vec2 i) {
  // PCG2D: an XOR-only integer hash leaves lattice-aligned structure.
  uvec2 v = uvec2(ivec2(i)) * 1664525u + 1013904223u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  v.x += v.y * 1664525u;
  v.y += v.x * 1664525u;
  v ^= v >> 16u;
  return float(v.x >> 8u) * (1.0 / 16777216.0);
}

// Value noise: x = value in 0..1, yz = analytic derivative.
vec3 terrainNoise(vec2 p) {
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

// Scattered round bumps and pits (bioturbation): one per lattice cell at a random
// point, a smooth (1 - r^2)^2 profile, so no lattice direction shows (plain value
// noise gradients do). Returns height in x and its slope (d/dx, d/dz) in yz.
vec3 terrainBumps(vec2 p) {
  vec2 i = floor(p);
  vec3 acc = vec3(0.0);
  for (int y = -1; y <= 1; y++) {
    for (int x = -1; x <= 1; x++) {
      vec2 c = i + vec2(float(x), float(y));
      float h3 = terrainHash(c + 71.7);
      if (h3 < 0.42) continue;                       // not every cell has one
      float h1 = terrainHash(c);
      float h2 = terrainHash(c + 17.31);
      vec2 centre = c + 0.2 + 0.6 * vec2(h1, h2);
      float r = 0.32 + 0.22 * terrainHash(c + 5.5);
      vec2 d = p - centre;
      float q = 1.0 - dot(d, d) / (r * r);
      if (q <= 0.0) continue;
      float amp = h3 > 0.85 ? -0.7 : 1.0;            // some are pits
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

// One side projection of a slope. The same map again, turned and at another size, takes over in
// patches, and a much larger sample is multiplied in: neither repeat survives.
vec3 terrainSide(sampler2D t, vec2 uv, float bias, bool brk) {
  vec3 a = texture2D(t, uv, bias).rgb;
#ifdef TERRAIN_BREAKUP
  if (brk) {
    vec3 b = texture2D(t, vec2(uv.x * 0.79 + uv.y * 0.61, uv.y * 0.79 - uv.x * 0.61) * 0.57 + 0.31, bias).rgb;
    float far = texture2D(t, vec2(uv.x * 0.6 - uv.y * 0.8, uv.x * 0.8 + uv.y * 0.6) * 0.17 + 0.53, -0.4).g;
    a = mix(a, b, smoothstep(0.3, 0.7, terrainNoise(uv * 0.37 + 5.0).x));
    a *= mix(1.0, far * TERRAIN_ALBEDO_GAIN, 0.7 * step(0.001, uContrast.z));
  }
#endif
  return a;
}

// Triplanar albedo pattern (linear, mean ~0.214). `brk` multiplies in a second,
// larger and rotated sample so the repeat never reads.
//
// The gravel-scale pattern leans on smoother mips with distance, where its repeat
// would show as a houndstooth; the larger break-up sample stays sharp and carries
// the ground from there.
vec3 terrainAlbedo(sampler2D t, vec3 p, vec3 w, float s, bool brk, bool rock, float dist) {
  vec3 c = vec3(0.0);
  float bias = TERRAIN_FAR_MIP_BIAS * smoothstep(40.0, 160.0, dist) - 0.4;
  if (w.y > 0.02) {
    vec2 uv = p.xz * s;
    vec3 a = texture2D(t, uv, bias).rgb;
#ifdef TERRAIN_BREAKUP
    if (brk) {
      vec2 uv2 = vec2(uv.x * 0.83 - uv.y * 0.55, uv.x * 0.55 + uv.y * 0.83) * 0.23 + vec2(0.37, 0.71);
      float b = texture2D(t, uv2, -0.4).g * TERRAIN_ALBEDO_GAIN;
      a *= mix(1.0, b, 0.7 * step(0.001, uContrast.x)); // contrast 0 = no pattern at all
    }
#endif
    c += a * w.y;
  }
  if (w.x > 0.02) c += terrainSide(t, p.zy * s, bias, rock) * w.x;
  if (w.z > 0.02) c += terrainSide(t, p.xy * s, bias, rock) * w.z;
  return c;
}

// Triplanar normal/roughness: xyz = weighted UDN-blended world normal
// (unnormalised), w = weighted roughness.
vec4 terrainNormalRough(sampler2D t, vec3 p, vec3 w, float s, vec3 wn, float k) {
  vec3 n = vec3(0.0);
  float r = 0.0;
  if (w.y > 0.02) {
    vec3 tx = texture2D(t, p.xz * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    n += vec3(wn.x + d.x, wn.y, wn.z + d.y) * w.y;
    r += tx.b * w.y;
  }
  if (w.x > 0.02) {
    vec3 tx = texture2D(t, p.zy * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    n += vec3(wn.x, wn.y + d.y, wn.z + d.x) * w.x;
    r += tx.b * w.x;
  }
  if (w.z > 0.02) {
    vec3 tx = texture2D(t, p.xy * s).rgb;
    vec2 d = (tx.rg * 2.0 - 1.0) * k;
    n += vec3(wn.x + d.x, wn.y + d.y, wn.z) * w.z;
    r += tx.b * w.z;
  }
  return vec4(n, r);
}

// @lit
// Does any lamp or the sun reach this point? Where only the even ambient light does, normals show nothing.
bool terrainLit(vec3 at) {
#if NUM_DIR_LIGHTS > 0
  for (int i = 0; i < NUM_DIR_LIGHTS; i++)
    if (dot(directionalLights[i].color, vec3(1.0)) > 0.0) return true;
#endif
#if NUM_SPOT_LIGHTS > 0
  for (int i = 0; i < NUM_SPOT_LIGHTS; i++) {
    vec3 to = spotLights[i].position - at;
    if (dot(spotLights[i].color, vec3(1.0)) > 0.0 &&
        dot(to, spotLights[i].direction) > spotLights[i].coneCos * length(to)) return true;
  }
#endif
#if NUM_POINT_LIGHTS > 0
  for (int i = 0; i < NUM_POINT_LIGHTS; i++) {
    float reach = pointLights[i].distance;
    if (dot(pointLights[i].color, vec3(1.0)) > 0.0 &&
        (reach <= 0.0 || distance(pointLights[i].position, at) < reach)) return true;
  }
#endif
  return false;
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
  bool lit = terrainLit(-vViewPosition);
  vec3 wn = terrWorldN;
  vec3 bw = terrainBlendWeights(wn);
  vec3 P = vTerrainWorldPos;
  float dist = length(vViewPosition);
  float texS = 1.0 / uTexScale;

  // --- macro fields -------------------------------------------------------
  vec3 m1 = terrainNoise(P.xz / uMacroScale);
  float m2 = terrainNoise(P.xz / (uMacroScale * 0.23) + 9.0).x;
  float macro = m1.x * 0.6 + m2 * 0.4;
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
  vec3 alb = vec3(0.0);
  float lum = 1.0;
  if (wA > 0.02) {
    vec3 s = terrainAlbedo(tAlbA, P, bw, texS, true, false, dist);
    vec3 g = terrainContrast(s, uContrast.x);
    lum = g.g;
    alb += uColA * g * wA;
  }
  if (wB > 0.02) alb += uColB * terrainContrast(terrainAlbedo(tAlbB, P, bw, texS * 0.8, false, false, dist), uContrast.y) * wB;
  if (wC > 0.02) alb += uColC * terrainContrast(terrainAlbedo(tAlbC, P, bw, texS * 1.15, true, true, dist), uContrast.z) * wC;
  alb /= max(wA * step(0.02, wA) + wB * step(0.02, wB) + wC * step(0.02, wC), 0.05);

  // --- normals and roughness ---------------------------------------------
  vec3 nAcc = wn * 0.0;
  float rAcc = 0.0;
  float wSum = 0.0;
#ifdef TERRAIN_PBR_NORMALS
  // Two scales: the map at its own size close by, and five times larger for the
  // ground as a whole, so a slope under the lamps has relief from the chase camera too.
  float k = uNormalStrength * (1.0 - smoothstep(uFadeNormal.x, uFadeNormal.y, dist));
  float kFar = uNormalStrength * smoothstep(8.0, 50.0, dist) * (1.0 - smoothstep(260.0, 520.0, dist));
  bool nearN = lit && k > 0.01;
  bool farN = lit && kFar > 0.01;
  if (wA > 0.02) {
    vec4 r = nearN ? terrainNormalRough(tNrmA, P, bw, texS, wn, k) : vec4(wn, 0.9);
    if (farN) r.xyz += terrainNormalRough(tNrmA, P, bw, texS * TERRAIN_FAR_SCALE, wn, kFar).xyz - wn;
    nAcc += r.xyz * wA; rAcc += r.w * wA; wSum += wA;
  }
  if (wB > 0.02) {
    vec4 r = nearN ? terrainNormalRough(tNrmB, P, bw, texS * 0.8, wn, k) : vec4(wn, 0.9);
    if (farN) r.xyz += terrainNormalRough(tNrmB, P, bw, texS * TERRAIN_FAR_SCALE, wn, kFar).xyz - wn;
    nAcc += r.xyz * wB; rAcc += r.w * wB; wSum += wB;
  }
  if (wC > 0.02) {
    vec4 r = nearN ? terrainNormalRough(tNrmC, P, bw, texS * 1.15, wn, k * mix(0.35, 1.35, terrainNoise((P.xz - P.y) / 2.9 + 8.0).x)) : vec4(wn, 0.9);
    if (farN) r.xyz += terrainNormalRough(tNrmC, P, bw, texS * TERRAIN_FAR_SCALE, wn, kFar * mix(0.15, 1.3, terrainNoise((P.xz + P.y) / 6.7).x)).xyz - wn;
    nAcc += r.xyz * wC; rAcc += r.w * wC; wSum += wC;
  }
  nAcc /= max(wSum, 0.05);
  // Wet grains catch the lamp close by; far off the channel would only speckle.
  terrRough = mix(0.9, clamp(rAcc / max(wSum, 0.05), 0.35, 1.0), mix(0.6, 0.2, smoothstep(20.0, 90.0, dist)));
#else
  nAcc = wn;
  terrRough = mix(0.93, 0.8, wC);
#endif

  // --- near-field: ripples, bioturbation ---------------------------------
  float flatT = 1.0 - smoothstep(0.003, 0.02, sl);     // 1 on the flat bed
  vec2 slope = vec2(0.0);
  float rip = 0.0;
  float rFade = 1.0 - smoothstep(uFadeRipple.x, uFadeRipple.y, dist);
  if (lit && uRipple > 0.001 && rFade > 0.01 && flatT > 0.01) {
    float warp = (m2 - 0.5) * 3.2 + (terrainNoise(P.xz / 1.9).x - 0.5) * 0.8;
    float ph = (dot(P.xz, uRippleDir) / uRippleLen + warp) * 6.2832;
    ph += 0.55 * sin(ph);                              // stoss/lee asymmetry
    float mask = smoothstep(0.38 - uRippleReach, 0.62 - uRippleReach, macro * 0.7 + terrainNoise(P.xz / 8.0 + 3.0).x * 0.3);
    mask *= flatT * uRipple * (0.5 + 0.5 * wB + 0.5 * (1.0 - wC));
    slope += uRippleDir * cos(ph) * 0.34 * mask * rFade;
    rip = sin(ph) * mask * rFade;
  }
  float bFade = 1.0 - smoothstep(uFadeBurrow.x, uFadeBurrow.y, dist);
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
    vec3 n1 = terrainNoise(P.xz / 2.6 + 3.0);
    float n2 = terrainNoise(P.xz / 0.8 + 9.0).x;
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
  float bedPhase = (P.y + P.x * 0.07 + P.z * 0.03) * 4.2 + 7.0 * (terrainNoise(P.xz / 5.3 + 2.0).x + terrainNoise(P.xz / 1.7).x * 0.3);
  float bedSwell = 0.2 + 0.8 * smoothstep(0.3, 0.7, terrainNoise(vec2(P.x + P.z, P.y * 2.0) / 6.1 + 4.0).x);
  float bedFilter = 1.0 - smoothstep(0.8, 2.5, fwidth(bedPhase));
  vec3 reliefGrad = grainGrad + vec3(0.07, 1.0, 0.03) * cos(bedPhase) * bedFilter * bedSwell;
  reliefGrad -= wn * dot(wn, reliefGrad);
  nAcc -= reliefGrad * uRockDetail * rockT * (1.0 - smoothstep(45.0, 160.0, dist));
#endif
  terrWorldN = normalize(nAcc);

  // --- shading modulations ----------------------------------------------
  alb *= 1.0 + burrowShade + rip * 0.09;
//~flow
  alb *= 1.0 + flowShade;
//~endflow
  alb *= 1.0 - 0.38 * max(cav, 0.0) + 0.08 * max(-cav, 0.0);
  alb *= mix(1.0, mix(0.74, 1.26, m1.x) * mix(0.9, 1.1, m2), uMottle);
  alb *= mix(vec3(1.0), mix(vec3(1.04, 1.0, 0.95), vec3(0.96, 1.0, 1.05), m2), uMottle);
  float st = smoothstep(0.5, 0.78, terrainNoise(P.xz / mix(11.0, 3.3, uMottle) + 21.0).x * 0.55 + macro * 0.45);
  st *= uStainAmount * (0.55 + 0.9 * rockT + 0.5 * max(cav, 0.0));
  alb = mix(alb, uStain * lum, clamp(st, 0.0, 0.85));

  if (uStrata.y > 0.0) {
    // Horizontal bands on slopes: warm and cool beds of uneven thickness, a thin dark joint between.
    float sd = -P.y / max(uExaggeration, 1e-3);
    float wob = (terrainNoise(P.xz / 17.0).x - 0.5) * 1.6;
    float bandT = sd / uStrata.x + wob;
    float bi = floor(bandT);
    float bh = terrainHash(vec2(bi, 3.0));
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
}

// @rough
roughnessFactor = terrRough;

// @normal
normal = normalize(mat3(viewMatrix) * terrWorldN * (gl_FrontFacing ? 1.0 : -1.0));
