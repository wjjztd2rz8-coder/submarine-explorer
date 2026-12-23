/**
 * How much daylight is left at a depth, as an eye that has adapted to the dark would see it.
 *
 * Light in clear ocean water falls off exponentially, and each colour at its own rate: red is gone
 * within tens of metres, green within a few hundred, and the last blue is lost to a human eye near
 * 1,000 m. Eyes respond to the logarithm of light, and the logarithm of an exponential is a straight
 * line, so each channel here is a straight ramp to the depth where it goes dark.
 * The ocean shader (`oceanShaders.ts`) uses the same numbers.
 */
import { clamp01 } from '../util/math.js';

/** Depth (m) at which each channel is no longer visible: red, green, blue. */
export const LAST_LIGHT_M = [60, 440, 1000] as const;

/** 0..1 brightness left in the blue, the last colour to go. */
export function daylight(depthM: number): number {
  return clamp01(1 - depthM / LAST_LIGHT_M[2]);
}

/** The zone names used by oceanographers, for the readout. */
export function zoneAt(depthM: number): string {
  if (depthM < 200) return 'Sunlight zone';
  if (depthM < 1000) return 'Twilight zone';
  if (depthM < 4000) return 'Midnight zone';
  if (depthM < 6000) return 'Abyss';
  return 'Hadal zone';
}

/** The colour of open water at a depth (linear RGB): the same curve as `daylightAt` in the shaders. */
export function waterColour(depthM: number, out = { r: 0, g: 0, b: 0 }): typeof out {
  const left = (i: 0 | 1 | 2): number => clamp01(1 - Math.max(0, depthM) / LAST_LIGHT_M[i]);
  out.b = 0.64 * left(2) ** 2.9;
  out.g = 0.56 * left(1) ** 2.1 + out.b * 0.19;
  out.r = 0.26 * left(0) ** 1.5 + out.b * 0.022;
  return out;
}
