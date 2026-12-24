import type { Vector3 } from 'three';
import { smoothstep } from '../util/math.js';

/** How many times farther off a piece starts: well inside the haze, where it is the water's colour. */
const FAR = 3;

/**
 * Bring something in from the haze along the line of sight, so it grows and clears but never slides.
 * Moves `position` for `here` (0 out of sight .. 1 in place) and returns the scale to draw it at.
 */
export function hazeIn(position: Vector3, eye: Vector3, here: number): number {
  if (here >= 1) return 1;
  const left = (1 - here) ** 2;
  position
    .sub(eye)
    .multiplyScalar(1 + (FAR - 1) * left)
    .add(eye);
  return smoothstep(0, 0.3, here);
}
