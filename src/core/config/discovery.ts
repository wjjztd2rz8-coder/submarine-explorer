/**
 * Free-dive landmarks and the scan / discovery loop (docs/discovery.md).
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

/**
 * Free-dive landmark markers (src/world/Landmarks.ts). Deliberately quiet
 * (art-direction pillar 3, "found, not signposted"): a small depth-tested dot and
 * a fixed-pixel-size label that both fade out as you arrive. Hidden entirely
 * while a mission route is active -- the POI reticle and objectives do that job.
 */
export interface LandmarksConfig {
  /** Metres the marker sits above the landmark's depth / the seabed. */
  markerLiftM: number;
  /** Marker dot radius, metres. */
  markerRadiusM: number;
  markerColor: number;
  markerOpacity: number;
  /** The dot is invisible inside `[0]` m of the camera and fully shown beyond `[1]` m. */
  markerFadeM: [number, number];
  /** On-screen label height in CSS pixels, independent of distance. */
  labelHeightPx: number;
  /** Names longer than this are cut and end in an ellipsis. */
  labelMaxChars: number;
  labelColor: string;
  labelBackground: string;
  /** The label is invisible inside `[0]` m and fully shown beyond `[1]` m. */
  labelFadeM: [number, number];
}

// --- scan & discovery (docs/discovery.md) ------------------------------
export interface ScanConfig {
  /** Seconds of steady light to record a POI that has no `scan_seconds`. */
  defaultSeconds: number;
  /** Scan radius (m) for a POI that has no `radius_m`. */
  defaultRadiusM: number;
  /**
   * Half-angle of the scan beam, degrees: the angle between `sub.getForward()`
   * and the sub->POI direction must be below this. Generous, because POIs sit
   * on the seabed below the boat and pitch is limited to 45 deg.
   */
  coneHalfAngleDeg: number;
  arcadeConeHalfAngleDeg: number;
  /**
   * Inside this distance (m) the facing test is waived: you are on top of it.
   * Measured in 3D and, separately, horizontally, so hovering over a wreck the
   * seabed clearance keeps you above still counts as being on top of it.
   */
  closeRangeM: number;
  /**
   * Extra half-angle (deg) a scan in progress keeps its lock through, so a loose
   * pass or a turn that drifts slightly off the target does not drop the beam.
   */
  lockConeExtraDeg: number;
  /** Progress fraction (0..1) lost per second while a scan is interrupted. */
  decayPerSecond: number;
  /** Upper bound on `scan:progress` emissions per second. */
  progressEventHz: number;
  /** The overlay shows a contact hint from `radius_m * hintRangeFactor` away. */
  hintRangeFactor: number;
  /** Recording by approach and aim alone, without holding the scan control. */
  aim: {
    /** The boat must have moved this far (m) before anything records by itself. */
    armM: number;
    /** Half-angles (deg) that count as looking at the objective, a contact, an animal. */
    objectiveDeg: number;
    contactDeg: number;
    lifeDeg: number;
    /** Seconds of looking before it starts. */
    dwellS: number;
    /** Share of the scan radius it starts from, growing to all of it over `reachGrowS`. */
    reach: number;
    reachGrowS: number;
    /** Share of the radius for anything that is not the objective. */
    incidentalReach: number;
    /** Seconds before another incidental may start after one completes. */
    incidentalRestS: number;
  };
  /** Diameter (CSS px) and stroke (CSS px) of the scan progress ring. */
  ringSizePx: number;
  ringStrokePx: number;
  /** How long the "New Journal entry" confirmation stays up, seconds. */
  completeBannerSeconds: number;
  /** `?poi=` debug spawn: horizontal distance from the POI (m), capped to 80% of its radius. */
  spawnDistanceM: number;
  /** `?poi=` debug spawn: compass bearing FROM the POI to the spawn point, degrees. */
  spawnBearingDeg: number;
  /** Extra metres above the sub's own seabed floor when the spawn is clamped. */
  spawnClearanceM: number;
  /** SessionStats ignores a per-frame move longer than this (a teleport/reset). */
  teleportThresholdM: number;
  /** `?debrief=1`: open the debrief this many ms after boot (e2e screenshot hook). */
  debugDebriefDelayMs: number;
}

export const DEFAULT_LANDMARKS: LandmarksConfig = {
  markerLiftM: 12,
  markerRadiusM: 2,
  markerColor: 0x2ed9d9, // HUD cyan: navigation, not treasure
  markerOpacity: 0.85,
  markerFadeM: [150, 300],
  labelHeightPx: 14,
  labelMaxChars: 28,
  labelColor: '#2ed9d9',
  labelBackground: 'rgba(6, 14, 18, 0.55)',
  labelFadeM: [250, 500],
};

// Scan & discovery. See docs/discovery.md.
export const DEFAULT_SCAN: ScanConfig = {
  // Owner phone test 2026-11-08: holds felt long, so every scan time (this,
  // POI scan_seconds, life, secrets, samples) was cut 40% from the original 3-5 s.
  defaultSeconds: 2.4,
  defaultRadiusM: 150,
  coneHalfAngleDeg: 35,
  arcadeConeHalfAngleDeg: 45,
  closeRangeM: 25,
  lockConeExtraDeg: 20,
  decayPerSecond: 0.35, // a full ring drains in ~3 s, so a brief wobble is forgiven
  progressEventHz: 10,
  hintRangeFactor: 3,
  aim: {
    armM: 12,
    objectiveDeg: 32,
    contactDeg: 16,
    lifeDeg: 14,
    dwellS: 0.5,
    reach: 0.72,
    reachGrowS: 5,
    incidentalReach: 0.6,
    incidentalRestS: 8,
  },
  ringSizePx: 76,
  ringStrokePx: 2,
  completeBannerSeconds: 6,
  spawnDistanceM: 80,
  spawnBearingDeg: 180, // spawn south of the POI, looking north at it
  spawnClearanceM: 16, // ~28 m altitude: clear of the HUD's 20 m proximity warning
  teleportThresholdM: 250,
  debugDebriefDelayMs: 3000,
};

// --- the ping ------------------------------------------------------------
/** The sonar pulse (game/Ping.ts, render/waterOptics.ts). */
export const PING = {
  /** Slower than sound by a factor of twelve, so the eye can follow the front. */
  speedMps: 125,
  /** Surfaces are drawn out to here (m). */
  reachM: 430,
  /** How long the ink holds behind the front (s). */
  persistS: 4.6,
  rechargeS: 4,
  strength: 1,
  /** How long an answer stays lit: the objective, everything else (s). */
  objectiveGlintS: 16,
  glintS: 9,
  /** A far objective still answers, no later than this (s). */
  maxDelayS: 3.4,
  /** First ping of a dive, seconds after the player has the controls. */
  arrivalS: 0.4,
  /** After a find, if the player does not ping, one goes out on its own (s). */
  afterFindS: 3.5,
  /** Without getting anywhere: a ping of its own, then words (s). */
  helpPingS: 20,
  helpWordsS: 25,
  /** Closing on the objective by this much (m) counts as getting somewhere. */
  progressM: 18,
} as const;
