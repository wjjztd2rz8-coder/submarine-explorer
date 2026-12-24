/**
 * Living light, for Blake's lights-out: points of blue-green light on every surface and in the water,
 * lit by waves that run out from wherever the boat has just been and from the ping.
 *
 * One `Float32Array` of vec4 is shared by reference, like `OPTICS`, so one write reaches the post
 * pass, the Low tier's surface shader and the plankton:
 *
 *   0     strength 0..1 (0 = off, nothing is computed), time (s), waves of its own 0..1, unused
 *   1..6  places the boat stirred: world xyz, seconds since (large = none)
 */

const TRAIL = 6;
export const BIO = new Float32Array(4 * (TRAIL + 1));
export const BIO_VEC4 = TRAIL + 1;
for (let i = 1; i <= TRAIL; i++) BIO[i * 4 + 3] = 1e3;

/** Needs `uBio` and `uOptics` (for the ping) declared. */
export const BIO_WAVE_GLSL = /* glsl */ `
// How strongly the light answers at a point: rings from where the boat stirred, the ping, slow swells.
float bioWave(vec3 w) {
  float t = uBio[0].y;
  vec2 warp = vec2(sin(w.z * 0.045 + t * 0.21), sin(w.x * 0.052 - t * 0.17)) * 9.0;
  float sum = 0.0;
  for (int i = 1; i < ${BIO_VEC4}; i++) {
    float age = uBio[i].w;
    if (age > 7.0) continue;
    vec3 to = w - uBio[i].xyz;
    float d = length(to) + dot(warp, vec2(0.35, 0.25));
    float gap = age * 15.0 - d;                       // metres since the front passed
    float ring = gap > 0.0 ? exp(-gap * 0.16) : exp(gap * 1.1);
    sum += ring * exp(-age * 0.42) * 1.25;
  }
  // Swells of their own crossing the reef, crest after crest.
  float a = dot(w.xz + warp, vec2(0.080, 0.052)) + w.y * 0.05 - t * 1.05;
  float b = dot(w.xz - warp, vec2(-0.043, 0.071)) + w.y * 0.03 - t * 0.72;
  float swell = pow(0.5 + 0.5 * sin(a), 7.0) + 0.7 * pow(0.5 + 0.5 * sin(b), 9.0);
  sum += swell * 0.75 * uBio[0].z;
  if (uOptics[1].w >= 0.0) {
    float d = distance(w, uOptics[1].xyz);
    float gap = uOptics[1].w * uOptics[2].y * 0.42 - d;
    float ring = gap > 0.0 ? exp(-gap * 0.07) : exp(gap * 0.9);
    sum += 2.5 * ring * exp(-d * 0.007);
  }
  return sum;
}
vec3 bioTint(float w, float seed) {
  vec3 deep = vec3(0.01, 0.16, 0.95), sea = vec3(0.01, 0.66, 0.92), pale = vec3(0.30, 1.0, 0.80);
  float k = clamp(w * 0.55 + seed * 0.55 - 0.2, 0.0, 1.0);
  return k < 0.6 ? mix(deep, sea, k / 0.6) : mix(sea, pale, (k - 0.6) / 0.4);
}
`;

export const BIO_GLSL = /* glsl */ `
${BIO_WAVE_GLSL}
vec4 bioHash(vec3 p) {
  vec4 q = fract(vec4(p.xyzx) * vec4(0.1031, 0.1030, 0.0973, 0.1099));
  q += dot(q, q.wzxy + 33.33);
  return fract((q.xxyz + q.yzzw) * q.zywx);
}
// One field of polyps, a cell apart; each a soft point that breathes on its own.
vec3 bioField(vec3 w, float cell, float px, float wave) {
  vec3 g = w / cell;
  vec4 h = bioHash(floor(g));
  if (h.w > 0.6) return vec3(0.0);
  vec3 to = (fract(g) - (0.3 + 0.4 * h.xyz)) * cell;
  float r = max(cell * (0.07 + 0.14 * h.x * h.x), px * 0.9);
  float dot2 = dot(to, to) / (r * r);
  float t = uBio[0].y;
  float breathe = 0.6 + 0.4 * sin(t * (0.9 + 2.0 * h.y) + h.z * 40.0);
  float core = exp(-dot2 * 1.6) * 2.6 + exp(-dot2 * 0.22) * 0.22;
  return bioTint(wave, h.y) * core * breathe * (0.35 + 0.9 * h.x);
}
// w: world point, n: its normal, edge: 0..1 silhouette, px: metres per pixel there, z: distance.
vec3 bioInk(vec3 w, vec3 n, float edge, float px, float z) {
  float far = exp(-z * z / 60000.0);
  if (far < 0.01) return vec3(0.0);
  float wave = bioWave(w);
  // Keep the points a few pixels wide at any distance: cells double, cross-fading.
  float lod = max(log2(px * 9.0 / 0.8), 0.0);
  float k = floor(lod), f = lod - k;
  float cell = 0.8 * exp2(k);
  vec3 pts = bioField(w, cell, px, wave) * (1.0 - f) + bioField(w + 7.7, cell * 2.0, px, wave) * max(f, 0.45);
  // Living edges and upright growth carry more of it than bare mud.
  float reef = 0.45 + 0.8 * edge + 0.5 * (1.0 - n.y * n.y);
  vec3 sheen = bioTint(wave * 0.7, 0.1) * wave * (0.05 + 0.30 * edge + 0.10 * (1.0 - n.y * n.y));
  return (pts * reef * (0.05 + wave * 2.6) + sheen) * far * uBio[0].x;
}
`;
