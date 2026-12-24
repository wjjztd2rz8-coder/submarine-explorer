/**
 * Terrain mesh, procedural detail, LOD and seabed material (docs/terrain.md).
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

import type { GraphicsTier } from './quality.js';

/** Per-tier knobs for the terrain renderer. */
export interface TerrainTier {
  /** Vertex subdivisions per source bathymetry cell edge. 1 = raw data resolution. */
  detailSubdiv: number;
  /** Octaves of detail noise evaluated per vertex. */
  detailOctaves: number;
  /** Edge length (px) of the seabed albedo maps as shipped; informational. */
  textureSize: number;
  /** Load the packed normal/roughness maps and evaluate texture normals. */
  pbrNormals: boolean;
  /** Blend a second, larger sample of the primary slot in so the repeat never reads. */
  textureBreakup: boolean;
  /** Instanced scatter density multiplier, 0 = none. */
  scatterDensity: number;
  /** Scatter streaming radius around the camera, metres. */
  scatterRangeM: number;
  /** Multiplier on the LOD switch distances (higher = keep detail further out). */
  lodDistanceScale: number;
}

export interface TerrainConfig {
  /** Opt-in local fidelity profiles; unspecified sites retain their existing mesh and shader. */
  fidelity?: Record<string, TerrainFidelity>;
  /** Source cells per chunk edge. 64 keeps a subdivided chunk inside 16-bit indices. */
  chunkCells: number;
  /**
   * Vertical exaggeration. 1.0 = true scale. Real bathymetry over a 40 km tile
   * is quite flat; a small exaggeration reads better without lying much.
   */
  verticalExaggeration: number;
  /** Depth colour ramp, deepest first. `depth` is metres (negative). */
  colorRamp: Array<{ depth: number; color: number }>;

  // --- procedural detail layer (docs/terrain.md) ---------------------------
  /**
   * Master multiplier on the procedural detail displacement.
   * 0 = "pure data" mode: the mesh is exactly the survey grid. Exposed in the
   * settings screen.
   */
  detailStrength: number;
  /** Peak detail amplitude as a fraction of the local cell size. */
  detailAmplitudeCells: number;
  /** Wavelength of the first detail octave, in source cells. */
  detailWavelengthCells: number;
  /** Detail amplitude multiplier on flat sediment (see detailSlopeLoDeg). */
  detailSedimentFactor: number;
  /** Below this slope the seabed counts as settled sediment. */
  detailSlopeLoDeg: number;
  /** Above this slope the seabed counts as scoured rock. */
  detailSlopeHiDeg: number;
  /** Seed for the detail noise. Changing it reshuffles every tile's detail. */
  detailSeed: number;

  // --- chunk LOD -----------------------------------------------------------
  /** Camera distances (m) at which a chunk drops to LOD 1 and LOD 2. */
  lodDistancesM: [number, number];
  /** How far each chunk's perimeter skirt hangs down, in metres. */
  skirtDepthM: number;

  // --- triplanar material --------------------------------------------------
  /** Metres per repeat of the seabed albedo and normal textures. */
  materialTextureScaleM: number;
  /** Metres per repeat of the largest macro colour variation. */
  materialMacroScaleM: number;
  /** Global multiplier on the per-set pattern contrast (`SET_CONTRAST`). */
  materialContrast: number;
  /** Strength of the normal-map detail. 0 = geometry normals only. */
  materialNormalStrength: number;
  /** Camera distances (m) over which texture normals / ripples / bioturbation fade out. */
  detailFadeNormalM: [number, number];
  detailFadeRippleM: [number, number];
  detailFadeBurrowM: [number, number];
  /** Below this slope the material is pure sediment. */
  rockSlopeLoDeg: number;
  /** Above this slope the material is pure rock. */
  rockSlopeHiDeg: number;
  /**
   * Resident-vertex budget for the whole tile, skirts excluded. If
   * `cols*rows*subdiv^2` exceeds it, `detailSubdiv` is stepped down (3 -> 2 -> 1)
   * until it fits; `debugString()` reports the downgrade. See docs/terrain.md.
   */
  maxVertices: number;

  tiers: Record<GraphicsTier, TerrainTier>;
}

export interface TerrainFidelity {
  /** Resolve a small reconstructed landform on Low too; surveyed sites remain coarse. */
  resolveLow?: boolean;
  /** Focus of the opening landform, in geographic coordinates. */
  focus: { lat: number; lon: number; radiusM: number; fadeM: number };
  chunkCells: number;
  nearSubdiv: Record<GraphicsTier, number>;
  /** Fine relief is sampled by both geometry and physics, in metres. */
  reliefM: number;
  reliefWavelengthM: number;
  /** Parallel-bed corrugation share (default 0.35) and rill stretch along z (default 0.35; 1 = round). */
  reliefBed?: number;
  rillStretch?: number;
  /**
   * Current scour around a large object lying on soft bed: a moat that dips toward the footprint
   * (a rectangle centred on `lat`/`lon`, `headingDeg` along its length) and a silty rim beyond it.
   * Depths and widths in metres; `tint` lightens the rim and `shade` darkens the moat floor
   * against the footprint, both in vertex colour.
   */
  scour?: {
    lat: number;
    lon: number;
    headingDeg: number;
    halfLengthM: number;
    halfWidthM: number;
    depthM: number;
    widthM: number;
    rimM: number;
    tint: number;
    shade?: number;
    /**
     * Mud ploughed up against the footprint instead of a moat: metres high at the forward end
     * (local -Z) and aft, how far aft it takes to fall (-1..1 of the half length), and over what
     * length the ship's plan widens from the stem.
     */
    bank?: { foreM: number; aftM: number; reach: number; entryM: number };
  };
  /**
   * Carbonate-pale talus: vertex colour lightens toward the focus point (chimney field), by up to
   * `amount` (1 = doubled albedo) within `radiusM`, in broken drifts rather than a disc.
   */
  paleTalus?: { radiusM: number; amount: number };
  normalStrength: number;
  /** Reconstructed wall mesh limits; Low retains the original limits. */
  wallSegments: Record<GraphicsTier, [number, number]>;
}

export const MONTEREY_FIDELITY: TerrainFidelity = {
  focus: { lat: 36.7872, lon: -122.0133, radiusM: 1400, fadeM: 450 },
  chunkCells: 16,
  nearSubdiv: { low: 1, medium: 4, high: 8 },
  reliefM: 1.2,
  reliefWavelengthM: 48,
  normalStrength: 0.24,
  // Medium reserves frame geometry for the sub, swimming life and scatter even when all
  // four canyon banks are in view. Keep the old vertical resolution and refine the hero face.
  wallSegments: { low: [220, 150], medium: [230, 150], high: [520, 280] },
};

export const LOST_CITY_FIDELITY: TerrainFidelity = {
  ...MONTEREY_FIDELITY,
  // Poseidon is the first scan. Keep its start pose and the neighbouring spires
  // inside the dense envelope, with rounded relief on the carbonate massif.
  focus: { lat: 30.124, lon: -42.1195, radiusM: 650, fadeM: 250 },
  chunkCells: 16,
  nearSubdiv: { low: 1, medium: 4, high: 8 },
  reliefM: 1.0,
  reliefWavelengthM: 48,
  // Parallel sine beds and z-stretched rills read as stretched stripes on the slope.
  reliefBed: 0,
  rillStretch: 1,
  normalStrength: 0.2,
  paleTalus: { radiusM: 240, amount: 1.3 },
};

export const DEFAULT_TERRAIN: TerrainConfig = {
  fidelity: {
    'monterey-canyon': MONTEREY_FIDELITY,
    'lost-city': LOST_CITY_FIDELITY,
    // The sulfide mound (terrain carve): rubble at a grain the survey mesh cannot hold.
    'beebe-vent-field': {
      resolveLow: true,
      focus: { lat: 18.54635, lon: -81.71795, radiusM: 70, fadeM: 40 },
      chunkCells: 8,
      nearSubdiv: { low: 5, medium: 10, high: 16 },
      reliefM: 2.4,
      reliefWavelengthM: 13,
      reliefBed: 0,
      rillStretch: 1,
      normalStrength: 0.5,
      wallSegments: { low: [220, 150], medium: [230, 150], high: [220, 150] },
    },
    // The prow dug some 18 m into the bed and pushed up a mound that reaches its anchors; the
    // section's after end sits almost on top of the mud. The bank is the bed itself, so Low shows it.
    titanic: {
      resolveLow: true,
      focus: { lat: 41.7325, lon: -49.94694, radiusM: 130, fadeM: 40 },
      chunkCells: 8,
      nearSubdiv: { low: 6, medium: 8, high: 12 },
      reliefM: 0,
      reliefWavelengthM: 24,
      scour: {
        lat: 41.7325,
        lon: -49.94694,
        headingDeg: 0,
        halfLengthM: 71.5,
        halfWidthM: 14,
        depthM: 0,
        widthM: 26,
        rimM: 0,
        tint: 0,
        bank: { foreM: 6.4, aftM: 0.5, reach: 0.5, entryM: 58 },
      },
      // No rock normal detail: the bed is soft sediment.
      normalStrength: 0,
      wallSegments: { low: [220, 150], medium: [230, 150], high: [220, 150] },
    },
    // The hull sank into soft ooze on a seamount flank: a shallow scour around her footprint
    // breaks the bed's smooth dome. The footprint is the 251 x 36 m hull envelope, so the wider
    // seamount slope outside the focus keeps its surveyed shape.
    bismarck: {
      resolveLow: true,
      focus: { lat: 48.15, lon: -16.117, radiusM: 150, fadeM: 60 },
      chunkCells: 8,
      nearSubdiv: { low: 6, medium: 8, high: 12 },
      reliefM: 0,
      reliefWavelengthM: 24,
      scour: {
        lat: 48.15,
        lon: -16.117,
        headingDeg: 20,
        halfLengthM: 125,
        halfWidthM: 18,
        depthM: 2.6,
        widthM: 20,
        rimM: 0.9,
        tint: 0.45,
      },
      normalStrength: 0,
      wallSegments: { low: [220, 150], medium: [230, 150], high: [220, 150] },
    },
    // The 320 m sinkhole fits inside six survey cells. Resolve its reconstructed
    // ledges on the sand/rock surface itself, avoiding intersecting prop skins.
    'great-blue-hole': {
      resolveLow: true,
      focus: { lat: 17.3156, lon: -87.5356, radiusM: 240, fadeM: 60 },
      chunkCells: 8,
      nearSubdiv: { low: 16, medium: 16, high: 32 },
      reliefM: 0,
      reliefWavelengthM: 24,
      normalStrength: 0.18,
      wallSegments: { low: [200, 140], medium: [200, 140], high: [200, 140] },
    },
  },
  // 64 source cells x subdiv 2 = a 129x129 vertex chunk, which still fits in
  // 16-bit indices and gives the LOD selector something to actually choose
  // between on a 25 km tile.
  chunkCells: 64,
  verticalExaggeration: 1.0,
  /**
   * Deepest -> shallowest, interpolated linearly in RGB. These are the
   * docs/art-direction.md §0 seabed albedos (sRGB hex): sand #C9B489 above
   * ~200 m, sediment #7A6E5C below it, drifting slightly greyer on the
   * abyssal plain. Hue comes from here and from the lights; keep every stop
   * low-saturation -- a green or teal stop multiplied by the cyan water light
   * is what turned the shallow tiles neon.
   */
  colorRamp: [
    { depth: -6000, color: 0x676a6b },
    { depth: -3000, color: 0x696a69 },
    { depth: -400, color: 0x6e6c66 },
    { depth: -260, color: 0x8f8068 },
    { depth: -120, color: 0xbfab83 },
    { depth: 0, color: 0xc9b489 },
    { depth: 300, color: 0xb39a72 },
  ],

  detailStrength: 1.0,
  // 15 % of a cell: at Titanic's 46 m cells that is +-6.9 m on rock, which is
  // enough to break the facets without inventing a landform.
  detailAmplitudeCells: 0.15,
  // 3 cells for the first octave; with subdiv 2 the third octave lands at
  // 0.75 cells, i.e. 1.5 vertex spacings -- just above the Nyquist limit.
  detailWavelengthCells: 3.0,
  detailSedimentFactor: 0.3,
  detailSlopeLoDeg: 4,
  detailSlopeHiDeg: 25,
  detailSeed: 20260917,

  lodDistancesM: [1400, 4200],
  // Comfortably more than the worst-case LOD disagreement (one detail
  // amplitude plus half a coarse cell of height error).
  skirtDepthM: 60,

  materialTextureScaleM: 3.4,
  materialMacroScaleM: 55,
  materialContrast: 1,
  materialNormalStrength: 0.9,
  detailFadeNormalM: [40, 140],
  detailFadeRippleM: [50, 150],
  detailFadeBurrowM: [25, 90],
  rockSlopeLoDeg: 18,
  rockSlopeHiDeg: 32,
  maxVertices: 4_000_000,

  tiers: {
    low: {
      detailSubdiv: 1,
      detailOctaves: 2,
      textureSize: 1024,
      lodDistanceScale: 0.55,
      pbrNormals: false,
      textureBreakup: false,
      scatterDensity: 0.25,
      scatterRangeM: 115,
    },
    medium: {
      detailSubdiv: 2,
      detailOctaves: 3,
      textureSize: 1024,
      lodDistanceScale: 1.0,
      pbrNormals: true,
      textureBreakup: true,
      scatterDensity: 0.6,
      scatterRangeM: 180,
    },
    high: {
      detailSubdiv: 3,
      detailOctaves: 4,
      textureSize: 1024,
      lodDistanceScale: 1.8,
      pbrNormals: true,
      textureBreakup: true,
      scatterDensity: 1,
      scatterRangeM: 250,
    },
  },
};
