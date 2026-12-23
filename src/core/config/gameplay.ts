/**
 * Gameplay option profiles (speed, descent, lights, sensors), power and currents.
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

import type { SubmarineConfig } from './submarine.js';

/** D-CURRENTS: controls for the attributed offline water field. */
export interface CurrentsConfig {
  /** The HUD hides flows below this speed (m/s). */
  hudMinMps: number;
  /** Predictive interval for guarding current impulses against terrain. */
  terrainLookaheadS: number;
  /** Reserve this much clearance above the hull's physics floor. */
  terrainGuardM: number;
}

export interface GameplayOptions {
  /** In-world waypoint marker, edge arrow and in-range cue ("Visual waypoints"). */
  visualHints: boolean;
  startPosition: 'near-site' | 'surface';
  batteryOxygen: boolean;
  currents: 'off' | 'realistic';
}

export type SpeedProfile = Pick<
  SubmarineConfig,
  'thrustAccel' | 'dragLinear' | 'dragQuadratic' | 'yawRate' | 'reverseAccel' | 'maxSpeed'
> &
  DescentProfile & { cruiseSpeed: number; cameraLookAheadPerSpeed: number };
export type DescentProfile = Pick<
  SubmarineConfig,
  'ballastAccel' | 'maxVerticalSpeed' | 'ballastHalfLife'
>;
export interface LightPreset {
  /** Multiplier on the lamp rig (Config.water.lamp). */
  lampScale: number;
}
export interface SensorPreset {
  scanRadiusMultiplier: number;
  hintRangeMultiplier: number;
  sonarPoiRange: number;
}

/** Supply rates are fractions of a full tank per simulated second. */
export interface PowerConfig {
  batteryIdleHours: number;
  batteryThrustHours: number;
  batteryLightsHours: number;
  batterySensorsHours: number;
  oxygenHours: number;
  lowThreshold: number;
  criticalThreshold: number;
}

export const DEFAULT_SPEED_PROFILES: Record<'research' | 'fast', SpeedProfile> = {
  research: {
    ballastAccel: 0.18,
    maxVerticalSpeed: 0.5,
    ballastHalfLife: 0.7,
    cruiseSpeed: 1,
    maxSpeed: 1.4,
    thrustAccel: 0.25,
    dragLinear: 0.05,
    dragQuadratic: 0.2,
    yawRate: 0.55,
    reverseAccel: 0.14,
    cameraLookAheadPerSpeed: 12,
  },
  fast: {
    ballastAccel: 3,
    maxVerticalSpeed: 8,
    ballastHalfLife: 0.35,
    cruiseSpeed: 12,
    maxSpeed: 20.6,
    thrustAccel: 3,
    dragLinear: 0.05,
    dragQuadratic: 0.0165,
    yawRate: 0.45,
    reverseAccel: 1.4,
    cameraLookAheadPerSpeed: 4,
  },
};

export const DEFAULT_LIGHT_PRESETS: Record<'realistic' | 'enhanced', LightPreset> = {
  realistic: { lampScale: 0.6 },
  enhanced: { lampScale: 1 },
};

export const DEFAULT_SENSOR_PRESETS: Record<'realistic' | 'extended', SensorPreset> = {
  realistic: { scanRadiusMultiplier: 1, hintRangeMultiplier: 1, sonarPoiRange: 500 },
  extended: { scanRadiusMultiplier: 2, hintRangeMultiplier: 2, sonarPoiRange: 2000 },
};

// --- D-POWER: normal research dives last roughly 6–10 simulated hours. ---
export const DEFAULT_POWER: PowerConfig = {
  batteryIdleHours: 18,
  batteryThrustHours: 12,
  batteryLightsHours: 22,
  batterySensorsHours: 24,
  oxygenHours: 10,
  lowThreshold: 0.25,
  criticalThreshold: 0.1,
};

// --- D-CURRENTS: the full field is the archived HYCOM sample. ---
export const DEFAULT_CURRENTS: CurrentsConfig = {
  hudMinMps: 0.001,
  terrainLookaheadS: 0.5,
  terrainGuardM: 1,
};
