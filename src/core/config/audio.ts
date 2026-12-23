/**
 * Volumes and the master chain (docs/audio.md). How things sound lives with the sounds in src/audio.
 * Split out of `core/Config.ts`; import from `core/Config.js`.
 */

interface CompressorSettings {
  thresholdDb: number;
  kneeDb: number;
  ratio: number;
  attackS: number;
  releaseS: number;
}

export interface AudioConfig {
  /** Default volume settings, 0..1. The master is applied last, after the limiter. */
  masterVolume: number;
  musicVolume: number;
  sfxVolume: number;
  /** Level into the master chain, before compression. */
  mixGain: number;
  /** Gentle: holds the quiet and loud parts of a dive within reach of a phone speaker. */
  glue: CompressorSettings;
  /** Firm: catches stacked cues. */
  limiter: CompressorSettings;
  /** Takes back the make-up gain browsers add to both compressors. */
  limiterTrim: number;
  /** No sample ever exceeds this, of digital full scale. */
  outputCeiling: number;
}

export const DEFAULT_AUDIO: AudioConfig = {
  masterVolume: 0.6,
  musicVolume: 0.5,
  sfxVolume: 0.8,
  mixGain: 1,
  glue: { thresholdDb: -18, kneeDb: 12, ratio: 2.2, attackS: 0.02, releaseS: 0.35 },
  limiter: { thresholdDb: -5, kneeDb: 3, ratio: 20, attackS: 0.002, releaseS: 0.12 },
  limiterTrim: 0.63,
  outputCeiling: 0.95,
};
