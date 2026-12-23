/**
 * Settings screen, and sonar minimap tunables (docs/settings.md).
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

import type { GameplayOptions } from './gameplay.js';

export { FIRST_MINUTE_GUIDANCE } from './guidance.js';

// --- settings, save, accessibility (docs/settings.md) ---
/** Sonar minimap colour schemes (`Sonar.setPalette`). */
export type SonarPaletteName = 'default' | 'deuteranopia' | 'highContrast';

export interface SonarPalette {
  /** Shown in the settings screen. */
  label: string;
  /**
   * Colour stops `[at, r, g, b]`, `at` ascending in 0..1, channels 0..255.
   * Local deep = 0 and local shallow = 1; luminance rises with `at` so depth
   * ordering reads without hue (pinned by tests/unit/settingsPalette.test.ts).
   */
  stops: Array<[number, number, number, number]>;
  /** Landmark blip fill, and an optional outline (null = none). */
  blip: string;
  blipOutline: string | null;
  /** The sub's triangle fill and optional outline. */
  sub: string;
  subOutline: string | null;
  /** Breadcrumb trail stroke and the map frame. */
  trail: string;
  frame: string;
}

/** Long-axis map span in metres; `tile` fits the complete survey. */
export type SonarZoom = 250 | 500 | 1000 | 2000 | 'tile';

export interface SonarZoomConfig {
  levels: SonarZoom[];
  initial: SonarZoom;
  minReliefSpanM: Record<SonarZoom, number>;
  contourIntervalM: Record<SonarZoom, number>;
  rasterMarginPx: number;
  refreshShiftPx: number;
  hillshadeGain: number;
  maxContours: number;
}

export interface SettingsConfig {
  /**
   * Defaults for the settings that have no older home in Config. The graphics
   * tier and detail strength default to `graphicsTier` and
   * `terrain.detailStrength`, so those stay the single source of truth.
   */
  defaults: {
    postFx: boolean;
    reduceMotion: boolean;
    captions: boolean;
    sonarPalette: SonarPaletteName;
  };
  /** Terrain detail slider range (0 = survey only, pure data). */
  detailStrengthMax: number;
  detailStrengthStep: number;
  /** Caption overlay: at most this many lines at once. */
  captionMaxLines: number;
  /** A caption stays up at least this long, even if its cue is shorter (readability). */
  captionMinDurationS: number;
  gameplayPresets: Record<'arcade' | 'realistic', GameplayOptions>;
  gameplayOptions: { [K in keyof GameplayOptions]: readonly GameplayOptions[K][] };
}

// Settings (docs/settings.md).
export const DEFAULT_SETTINGS: SettingsConfig = {
  defaults: {
    postFx: true,
    reduceMotion: false,
    captions: false,
    sonarPalette: 'default',
  },
  detailStrengthMax: 1.5,
  detailStrengthStep: 0.05,
  captionMaxLines: 2,
  captionMinDurationS: 1.5,
  gameplayPresets: {
    arcade: {
      visualHints: true,
      startPosition: 'near-site',
      batteryOxygen: false,
      currents: 'off',
    },
    realistic: {
      visualHints: false,
      startPosition: 'near-site',
      batteryOxygen: true,
      currents: 'realistic',
    },
  },
  gameplayOptions: {
    visualHints: [false, true],
    startPosition: ['near-site', 'surface'],
    batteryOxygen: [false, true],
    currents: ['off', 'realistic'],
  },
};

// --- D-SONAR: survey relief and map spans ---
export const DEFAULT_SONAR_ZOOM: SonarZoomConfig = {
  levels: [250, 500, 1000, 2000, 'tile'],
  initial: 1000,
  minReliefSpanM: { 250: 8, 500: 12, 1000: 20, 2000: 40, tile: 100 },
  contourIntervalM: { 250: 5, 500: 10, 1000: 25, 2000: 50, tile: 100 },
  rasterMarginPx: 24,
  refreshShiftPx: 12,
  hillshadeGain: 2.2,
  maxContours: 20,
};

export const DEFAULT_SONAR_PALETTES: Record<SonarPaletteName, SonarPalette> = {
  default: {
    label: 'Sonar relief',
    stops: [
      [0, 5, 15, 35],
      [0.25, 9, 47, 67],
      [0.5, 15, 85, 100],
      [0.75, 25, 132, 140],
      [1, 51, 182, 173],
    ],
    blip: '#ffd24a',
    blipOutline: null,
    sub: '#ffffff',
    subOutline: null,
    trail: 'rgba(180, 255, 210, 0.45)',
    frame: 'rgba(120, 255, 180, 0.6)',
  },
  deuteranopia: {
    // Cividis-like blue -> yellow ramp: readable with red-green colour
    // blindness because depth is carried by luminance and the blue/yellow axis.
    label: 'Colour-blind safe (blue to yellow)',
    stops: [
      [0, 0, 34, 78],
      [0.25, 53, 69, 108],
      [0.5, 102, 105, 112],
      [0.75, 168, 157, 116],
      [1, 254, 232, 56],
    ],
    blip: '#ffffff',
    blipOutline: '#000000',
    sub: '#000000',
    subOutline: '#ffffff',
    trail: 'rgba(255, 255, 255, 0.7)',
    frame: 'rgba(255, 255, 255, 0.8)',
  },
  highContrast: {
    // White symbols on a black-to-grey map.
    label: 'High contrast (white on black)',
    stops: [
      [0, 0, 0, 0],
      [1, 110, 110, 110],
    ],
    blip: '#ffffff',
    blipOutline: '#000000',
    sub: '#ffffff',
    subOutline: '#000000',
    trail: 'rgba(255, 255, 255, 0.9)',
    frame: '#ffffff',
  },
};
