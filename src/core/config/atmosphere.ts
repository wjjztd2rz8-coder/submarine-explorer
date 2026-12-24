/**
 * Depth bands, fog, water surface and per-tier atmosphere knobs (docs/atmosphere.md).
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

import { siteManifest } from '../SiteManifest.js';
import type { GraphicsTier } from './quality.js';

/** Named depth bands, shallowest first. Several stops may share a name. */
export type DepthBandName = 'surface' | 'twilight' | 'midnight' | 'abyss';

/**
 * One stop of the depth-driven light model. Stops are interpolated smoothly by
 * camera depth (never hard-cut), so 180 m and 220 m differ only slightly.
 * Colours and fog densities are the published art-direction values.
 */
export interface DepthBandSpec {
  name: DepthBandName;
  /** Depth (negative metres) at which this stop is reached exactly. */
  depth: number;
  /** Fog and scene-background colour. */
  fogColor: number;
  /** FogExp2 coefficient (per metre). */
  fogDensity: number;
  ambientColor: number;
  ambientIntensity: number;
  /** Filtered-sunlight directional intensity. Zero below the photic zone. */
  sunIntensity: number;
  /** Marine-snow density multiplier and drift speed (m/s) in this band. */
  snowDensity: number;
  snowDriftMps: number;
}

/** Per-tier atmosphere knobs. `low` is fog + headlights only. */
export interface AtmosphereTier {
  /** Run the post stack at all. */
  post: boolean;
  /** Radial god rays in the post pass (only ever above `causticsEndM`). */
  godRays: boolean;
  /** Marine-snow particle budget. 0 disables the field. */
  snowCount: number;
  /** Caustic projector texture size in pixels. 0 disables caustics. */
  causticsSize: number;
  /** Chromatic-aberration strength multiplier. */
  aberration: number;
  /** Bloom blur levels (0 = off, 1 = one quarter-res level, 2 = adds an eighth-res level). */
  bloomLevels: 0 | 1 | 2;
  /** God-ray noise octaves in the post pass (0 = off). */
  rayOctaves: 0 | 1 | 2;
  /** MSAA samples on the scene render target (0 = none). */
  msaa: 0 | 2 | 4;
  /** Ray-march steps through the lamp beam in the half-resolution light pass (0 = none). */
  beamSteps: number;
}

/** The lamp rig. Intensities are candela; distances metres. */
export interface LampConfig {
  /** About 3200 K tungsten-halogen, as sRGB. */
  color: number;
  intensity: number;
  angleDeg: number;
  decay: number;
  rangeM: number;
  floodIntensity: number;
  floodAngleDeg: number;
  /** Soft light around the hull itself. */
  glowIntensity: number;
  glowRangeM: number;
  /** Downward tilt of the resting beam (slope, not degrees). */
  restPitch: number;
  /** How far and how fast the lamps swing off the heading onto a subject. */
  gimbalDeg: number;
  gimbalRate: number;
  /** Reveals: how far round from the lens the lamps rake the find, and how brightly. */
  stageDeg: number;
  stageLight: number;
  /** The soft fill from the lens side while staged. */
  stageFill: number;
  /** Brightness of motes and haze inside the beam. */
  beamGain: number;
  /** Shadow map edge in pixels per tier (0 = no shadows) and how far it reaches. */
  shadowSize: Record<GraphicsTier, number>;
  shadowRangeM: number;
}

export interface WaterConfig {
  surfaceColor: number;
  /** The submarine's lamps (render/LampRig.ts). */
  lamp: LampConfig;

  // --- depth-driven atmosphere (docs/atmosphere.md) --------------------
  /** Depth-band stops, shallowest first. Must be ordered and non-empty. */
  bands: DepthBandSpec[];
  /** How many times deeper daylight reaches than in ordinary water. */
  clarity?: number;
  /** Caustics are full strength above this depth and gone below `causticsEndM`. */
  causticsStartM: number;
  causticsEndM: number;
  /** Caustic projector brightness, projection footprint (m) and frames/second. */
  causticsIntensity: number;
  causticsFootprintM: number;
  causticsFps: number;
  /** Edges of the two wrapping marine-snow boxes: around the camera and around the beam (m). */
  snowBoxM: number;
  snowBeamBoxM: number;
  /** Diameter of an average flake (m), exaggerated so it survives a 50 m camera. */
  snowSizeM: number;
  /** The sea surface is only drawn when the camera is shallower than this. */
  surfaceVisibleAboveM: number;
  /** Sea-surface wave amplitude (m) and wavelength (m) for the Fresnel lid. */
  surfaceWaveAmpM: number;
  surfaceWaveLengthM: number;
  /** Post: base chromatic aberration in UV units, and god-ray strength. */
  aberrationStrength: number;
  godRayStrength: number;
  tiers: Record<GraphicsTier, AtmosphereTier>;
}

/** One stop, positional so the table below reads as a table. */
function band(
  name: DepthBandName,
  depth: number,
  fogColor: number,
  fogDensity: number,
  ambientColor: number,
  ambientIntensity: number,
  sunIntensity: number,
  snowDensity: number,
  snowDriftMps: number,
): DepthBandSpec {
  return {
    name,
    depth,
    fogColor,
    fogDensity,
    ambientColor,
    ambientIntensity,
    sunIntensity,
    snowDensity,
    snowDriftMps,
  };
}

export const DEFAULT_WATER: WaterConfig = {
  surfaceColor: 0x2e6f96,
  lamp: {
    color: 0xffead4,
    // Gentle falloff: the sand under a low boat must not burn while the wreck ahead stays lit.
    intensity: 2850,
    angleDeg: 33,
    decay: 0.75,
    rangeM: 420,
    floodIntensity: 316,
    floodAngleDeg: 56,
    glowIntensity: 55,
    glowRangeM: 40,
    restPitch: 0.1,
    gimbalDeg: 95,
    gimbalRate: 4,
    stageDeg: 44,
    stageLight: 32,
    stageFill: 8,
    beamGain: 2.6,
    shadowSize: { low: 0, medium: 1024, high: 2048 },
    shadowRangeM: 260,
  },

  // Light is a story told downwards: turquoise, blue, then nothing at all. By
  // 200 m the water is black-blue and the boat's lamps own the picture.
  bands: [
    band('surface', 0, 0x4fc3d6, 0.0042, 0xc6ecf0, 1.15, 2.4, 0.35, 0.35),
    band('twilight', -20, 0x1b93b4, 0.0046, 0x86cbdc, 0.85, 1.5, 0.7, 0.25),
    band('twilight', -60, 0x07517a, 0.0046, 0x4695bd, 0.55, 0.65, 0.9, 0.2),
    band('twilight', -120, 0x02243f, 0.0042, 0x215f8c, 0.32, 0.2, 1, 0.17),
    band('midnight', -200, 0x010b18, 0.0038, 0x133a5c, 0.2, 0.04, 1, 0.15),
    band('midnight', -450, 0x000409, 0.0034, 0x0d2b46, 0.1, 0, 1, 0.12),
    band('abyss', -1000, 0x000206, 0.0032, 0x0b253c, 0.07, 0, 0.9, 0.1),
  ],
  causticsStartM: -20,
  causticsEndM: -60,
  causticsIntensity: 3.6,
  causticsFootprintM: 320,
  causticsFps: 12,
  snowBoxM: 60,
  snowBeamBoxM: 95,
  snowSizeM: 0.07,
  surfaceVisibleAboveM: -160,
  surfaceWaveAmpM: 0.9,
  surfaceWaveLengthM: 22,
  aberrationStrength: 0.0016,
  godRayStrength: 0.35,
  tiers: {
    // low = the floor: fog, headlights, a plain beam cone and a little marine snow; no post pass.
    low: {
      post: false,
      godRays: false,
      snowCount: 600,
      causticsSize: 0,
      aberration: 0,
      bloomLevels: 0,
      rayOctaves: 0,
      msaa: 0,
      beamSteps: 0,
    },
    medium: {
      post: true,
      godRays: true,
      snowCount: 2400,
      causticsSize: 128,
      aberration: 1,
      bloomLevels: 1,
      rayOctaves: 1,
      msaa: 0,
      beamSteps: 10,
    },
    high: {
      post: true,
      godRays: true,
      snowCount: 6000,
      causticsSize: 256,
      aberration: 1.4,
      bloomLevels: 2,
      rayOctaves: 2,
      msaa: 4,
      beamSteps: 18,
    },
  },
};

/** A site's own water: partial overrides of the default stops at the same depths. */
export function siteWater(site: string, water: WaterConfig): WaterConfig {
  const own = siteManifest(site)?.atmosphere;
  if (!own) return water;
  const clarity = own.clarity ?? 1;
  return {
    ...water,
    clarity,
    bands: water.bands.map((b) => ({
      ...b,
      ...own.bands?.find((o) => o.depth === b.depth),
      depth: b.depth * clarity,
    })),
  };
}
