/**
 * Caustics: sunlight focused by the waves above, drifting over the ground.
 *
 * One small tiling web is drawn once. The caustic light (`Atmosphere`) hands it to every lit material, and
 * `causticLight` below, put into Three's light loop by `waterOptics`, reads it twice, at two sizes and
 * angles that slide past each other, and keeps the darker of the two. Bright lines then live only where both
 * webs agree, so they form, wander, join and part without end; there is no frame to step to and no loop to
 * notice. A third, broad reading bends the lines and lets some ground be calmer than the rest.
 *
 * The pattern is fixed to the world, not to the boat, comes in at the angle of the sun, and grows softer and
 * weaker with every metre of water above it.
 */

import * as THREE from 'three';
import { OPTICS } from './waterOptics.js';

/** Metres one repeat of the web covers, for each of its two readings; no common multiple worth seeing. */
const TILE_M = [34, 23.3] as const;
/** How the two readings travel (m/s, along world x and z). */
const DRIFT = [0.62, 0.34, -0.47, 0.55] as const;

/** Reads `uOptics`, which `waterOptics` declares. `at` is Three's projected light coordinate. */
export const CAUSTIC_GLSL = /* glsl */ `
#if NUM_SPOT_LIGHT_MAPS > 0
vec4 causticLight(sampler2D web, vec4 at) {
  if (uOptics[4].w <= 0.0) return vec4(0.0);
  // The light looks straight down through a cone of slope 0.625: undo it for metres on the ground.
  float down = max(at.w - uOptics[4].z, 0.0);
  vec2 p = (at.xy - 0.5 * at.w) * 1.25 + uOptics[4].xy + down * vec2(0.34, 0.21);
  vec3 broad = texture2D(web, p / 131.0 + uOptics[3].xy).rgb;
  p += (broad.gb - 0.5) * 16.0;
  float soft = down * 0.03;
  float a = texture2D(web, p / ${TILE_M[0].toFixed(1)} + uOptics[3].xy, soft).r;
  float b = texture2D(web, mat2(0.78, -0.62, 0.62, 0.78) * p / ${TILE_M[1].toFixed(1)} + uOptics[3].zw, soft).r;
  float line = min(a, b);
  return vec4(vec3((line * line * line * 4.6 + line * 0.25) * (0.45 + 1.1 * broad.g) * exp(-down * 0.018)), 1.0);
}
#endif
`;

const wrap = (v: number): number => v - Math.floor(v);

/** Move the webs on. `light` is where the caustic light stands, `show` 0..1 how much of it is wanted. */
export function driftCaustics(
  light: { x: number; y: number; z: number },
  seconds: number,
  show: number,
): void {
  for (let i = 0; i < 4; i++)
    OPTICS[12 + i] = wrap((seconds * DRIFT[i as 0 | 1 | 2 | 3]) / TILE_M[i < 2 ? 0 : 1]);
  // The light's own picture plane has x to the east and y to the north, which is -z.
  OPTICS[16] = light.x;
  OPTICS[17] = -light.z;
  OPTICS[18] = light.y;
  OPTICS[19] = show;
}

/** Deterministic per-cell hash in [0, 1). */
function hash(ix: number, iy: number, seed: number): number {
  let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + Math.imul(seed, 1274126177)) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

const TAU = Math.PI * 2;
/** Cells across the tile. */
const CELLS = 6;

/** Slow waves that close on themselves over the tile, 0..1. */
const swell = (u: number, v: number, s: number): number =>
  0.5 +
  0.2 * Math.sin(TAU * (u + 2 * v) + s) +
  0.17 * Math.sin(TAU * (2 * u - v) + 2.3 * s) +
  0.13 * Math.sin(TAU * (3 * u + v) + 4.1 * s);

/** Gap between the nearest and second-nearest feature point, in cells. */
function borderGap(x: number, y: number): number {
  const cx = Math.floor(x);
  const cy = Math.floor(y);
  let f1 = 9;
  let f2 = 9;
  for (let gy = cy - 1; gy <= cy + 1; gy++)
    for (let gx = cx - 1; gx <= cx + 1; gx++) {
      const wx = ((gx % CELLS) + CELLS) % CELLS;
      const wy = ((gy % CELLS) + CELLS) % CELLS;
      const d = Math.hypot(gx + hash(wx, wy, 1) - x, gy + hash(wx, wy, 8) - y);
      if (d < f1) {
        f2 = f1;
        f1 = d;
      } else if (d < f2) f2 = d;
    }
  return f2 - f1;
}

/** The web in red, two broad swells in green and blue. The caller owns disposal. */
export function makeCausticWeb(size: number): THREE.DataTexture {
  const data = new Uint8Array(size * size * 4);
  for (let y = 0, i = 0; y < size; y++)
    for (let x = 0; x < size; x++, i += 4) {
      const u = x / size;
      const v = y / size;
      const g = swell(u, v, 1.7);
      const b = swell(v, u, 3.9);
      // Bent, so no line of the web is straight.
      const gap = borderGap((u + 0.09 * g) * CELLS, (v + 0.09 * b) * CELLS);
      data[i] = 255 * Math.exp(-gap * 4.2);
      data[i + 1] = 255 * g;
      data[i + 2] = 255 * b;
      data[i + 3] = 255;
    }
  const tex = new THREE.DataTexture(data, size, size);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.generateMipmaps = true;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}
