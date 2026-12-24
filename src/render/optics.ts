/** What every lit shader reads as `uOptics` (`waterOptics.ts`). By itself, so that no import runs in a circle. */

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
