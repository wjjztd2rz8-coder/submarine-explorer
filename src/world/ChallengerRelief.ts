/**
 * Baked vertex-colour relief for the Challenger Deep trench slopes. The real GMRT surface is
 * smooth, so the wall is shaped only by colour: a lighter, warmer upslope gradient, faint
 * horizontal sediment terraces and darker slope shoulders. On the flat floor the multiplier varies about 1 by
 * under 15% (warm/cool sediment patches and faint current drift lines) and brightens gently up the
 * wall. A soft shadow across the lower rise separates the far slope from the lander's floor.
 */

import { smoothstep as smooth } from '../util/math.js';

/** Depth (m, negative) of the lander floor; the gradient starts a few metres above it. */
const FLOOR_Y = -10935;
/** Lander position (world m) used to keep its lit pool unchanged. */
const LANDER_X = -468;
const LANDER_Z = 510;
const WALL_RISE_M = 260;
/** Baked lower-rise shade; leaves the near lander floor and the upper wall alone. */
const SHOULDER_SHADOW = {
  startY: -10926,
  fullY: -10920,
  fadeY: -10885,
  endY: -10815,
  strength: 0.12,
};

export function challengerSlopeTint(
  x: number,
  y: number,
  z: number,
  normalY: number,
): readonly [number, number, number] {
  const up = smooth(FLOOR_Y + 4, FLOOR_Y + WALL_RISE_M, y);
  const slope = 1 - smooth(0.9, 0.995, normalY);
  // Sediment terraces: slow sine bands in depth, bent by a plan-view wobble so they are not ruled lines.
  const wobble = Math.sin(x * 0.013 + z * 0.009) * 3 + Math.sin(x * 0.041 - z * 0.033) * 1.2;
  const terrace = Math.sin(((y + wobble) / 7.5) * Math.PI * 2);
  const band = 1 + 0.1 * terrace * Math.max(slope, up * 0.6);
  // Lighter and slightly warmer with height; steep faces a touch darker in their recesses.
  // Floor sediment tone: broad warm/cool patches plus thin bottom-current drift lines (a lighter crest, darker lee).
  const patch = Math.sin(x * 0.021 + Math.sin(z * 0.017) * 1.6) * Math.sin(z * 0.026 - x * 0.011);
  const drift = Math.sin((x * 0.62 + z * 0.78) * 0.9 + Math.sin(x * 0.05 - z * 0.04) * 2.4);
  const floorW = 1 - up;
  // Mid-ground silt: 60-120 m lighter and darker swaths beyond the lander pool, so the seabed keeps tone variation as the lamps fade.
  const away = smooth(40, 110, Math.hypot(x - LANDER_X, z - LANDER_Z));
  const swath =
    away * Math.sin(x * 0.052 + Math.sin(z * 0.043) * 1.9) * Math.sin(z * 0.061 - x * 0.037);
  const tone = 1 + floorW * (0.09 * patch + 0.11 * swath + 0.035 * drift * (0.5 + 0.5 * patch));
  // The measured floor rises gently north of the lander. Shade that lower shoulder,
  // easing back to the existing lit wall above it; no new contour or geometry.
  const shoulder =
    smooth(SHOULDER_SHADOW.startY, SHOULDER_SHADOW.fullY, y) *
    (1 - smooth(SHOULDER_SHADOW.fadeY, SHOULDER_SHADOW.endY, y));
  // Where the rise meets the dark water, a faint pale crest lifts just above the shaded shoulder so the horizon grades softly.
  const crest =
    smooth(SHOULDER_SHADOW.fadeY, SHOULDER_SHADOW.endY, y) *
    (1 - smooth(SHOULDER_SHADOW.endY, SHOULDER_SHADOW.endY + 25, y));
  const g =
    (1 + 0.5 * up + 0.35 * crest) *
    band *
    (1 - 0.1 * slope * (1 - up)) *
    tone *
    (1 - SHOULDER_SHADOW.strength * shoulder);
  const warm = 1 + 0.02 * up + floorW * 0.015 * patch;
  return [g * warm * 0.9, g * 0.98, g * (1.02 - 0.04 * up - floorW * 0.015 * patch)];
}
