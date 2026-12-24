/**
 * Quality tiers v2: picks the graphics tier at boot and scales the
 * pixel ratio at run time.
 *
 * - `detectTier(caps)` is a pure function over a `DeviceCaps` snapshot, so the
 *   heuristics are unit-tested without a browser (tests/unit/quality.test.ts).
 * - `readDeviceCaps(gl)` is the browser glue that fills that snapshot.
 * - `resolveQuality()` applies the precedence: `?tier=` beats the saved
 *   setting, and the saved setting beats detection unless it is `auto`.
 * - `DynamicResolution` lowers the pixel ratio in steps while the smoothed
 *   frame time stays over budget and raises it again when there is headroom.
 *
 * Heuristics, first match wins (docs/architecture.md "Phase F structure"):
 *   1. A software rasteriser (SwiftShader, llvmpipe, …) -> low.
 *   2. Tiny GPU limits (max texture < 4096) or ≤ 2 cores / ≤ 2 GB -> low.
 *   3. A phone (mobile UA or touch-only, short side < 600 CSS px) -> medium
 *      for a recent flagship GPU with ≥ 6 GB and ≥ 8 cores, else low.
 *   4. A tablet (mobile UA or touch-only, larger screen) -> medium, or low
 *      when it has ≤ 4 cores or ≤ 3 GB.
 *   5. A discrete desktop GPU (GeForce/RTX/Quadro, Radeon RX/Pro, Intel Arc,
 *      Apple M-series Pro/Max/Ultra) -> high.
 *   6. Old Intel HD graphics -> low; other integrated or unknown GPUs -> medium.
 */

import {
  isGraphicsTier,
  type DynamicResolutionConfig,
  type GraphicsTier,
  type GraphicsTierSetting,
  type QualityConfig,
} from './Config.js';

/** Everything the tier heuristics look at. All fields are plain data. */
export interface DeviceCaps {
  /** Unmasked WebGL renderer string when available, else the masked one. */
  renderer: string;
  /** Unmasked WebGL vendor string when available. */
  vendor: string;
  maxTextureSize: number;
  /** `navigator.hardwareConcurrency`; null when the browser hides it. */
  cores: number | null;
  /** `navigator.deviceMemory` in GB (Chromium only, capped at 8); null when hidden. */
  memoryGb: number | null;
  /** User agent says mobile (`userAgentData.mobile` or a phone/tablet UA). */
  mobileUa: boolean;
  /** Touch is the primary input (coarse pointer, no hover). */
  touchPrimary: boolean;
  /** Screen size in CSS pixels. */
  screenW: number;
  screenH: number;
  devicePixelRatio: number;
}

interface TierDecision {
  tier: GraphicsTier;
  /** One short human-readable reason, shown in `window.__game.quality`. */
  reason: string;
}

const SOFTWARE_RE = /swiftshader|llvmpipe|softpipe|software|basic render|lavapipe/i;
const DISCRETE_RE =
  /geforce|rtx|gtx|quadro|tesla|nvidia (a|l|t)\d|radeon (rx|pro|vii|r9)|radeon\(tm\) (rx|pro)|intel.*arc|arc\(tm\)|apple m\d+ (pro|max|ultra)/i;
const OLD_INTEL_RE = /intel.*\bhd graphics\b|intel\(r\) hd\b|gma/i;
/** Phone GPUs that hold a medium tier: recent Adreno, Mali-G7xx/Immortalis, Apple. */
const FLAGSHIP_MOBILE_RE =
  /adreno.*\b(7\d\d|8\d\d)\b|immortalis|mali-g7\d\d|mali-g(77|78)\b|apple gpu|apple a1[5-9]/i;

/** The same handheld classification used by tier detection, including desktop-UA iPads. */
export const isHandheld = (caps: DeviceCaps): boolean => caps.mobileUa || caps.touchPrimary;

/** Renderer ceiling; dynamic resolution starts here and cannot exceed it. */
export function qualityPixelRatio(
  tier: GraphicsTier,
  caps: DeviceCaps,
  config: QualityConfig,
): number {
  const preset = config.tiers[tier];
  return Math.min(
    caps.devicePixelRatio,
    isHandheld(caps) ? preset.touchMaxPixelRatio : preset.maxPixelRatio,
  );
}

/** Pick a tier for a device. Pure; see the module header for the rules. */
export function detectTier(caps: DeviceCaps): TierDecision {
  const gpu = `${caps.vendor} ${caps.renderer}`.trim();
  if (SOFTWARE_RE.test(gpu)) return { tier: 'low', reason: 'software renderer' };
  if (caps.maxTextureSize > 0 && caps.maxTextureSize < 4096)
    return { tier: 'low', reason: 'small GPU limits' };
  if ((caps.cores !== null && caps.cores <= 2) || (caps.memoryGb !== null && caps.memoryGb <= 2))
    return { tier: 'low', reason: 'few cores or little memory' };

  const shortSide = Math.min(caps.screenW, caps.screenH);
  const handheld = isHandheld(caps);
  if (handheld && shortSide < 600) {
    const strong =
      FLAGSHIP_MOBILE_RE.test(gpu) &&
      (caps.memoryGb === null || caps.memoryGb >= 6) &&
      (caps.cores === null || caps.cores >= 8);
    return strong
      ? { tier: 'medium', reason: 'phone with a recent GPU' }
      : { tier: 'low', reason: 'phone' };
  }
  if (handheld) {
    const weak =
      (caps.cores !== null && caps.cores <= 4) || (caps.memoryGb !== null && caps.memoryGb <= 3);
    return weak ? { tier: 'low', reason: 'small tablet' } : { tier: 'medium', reason: 'tablet' };
  }

  if (DISCRETE_RE.test(gpu))
    return caps.devicePixelRatio >= 2
      ? { tier: 'medium', reason: 'high-density desktop display' }
      : { tier: 'high', reason: 'discrete GPU' };
  if (OLD_INTEL_RE.test(gpu)) return { tier: 'low', reason: 'older integrated GPU' };
  if (gpu === '') return { tier: 'medium', reason: 'unknown GPU' };
  return { tier: 'medium', reason: 'integrated or unrecognised GPU' };
}

/** Minimal slice of a WebGL context used by `readDeviceCaps`. */
interface CapsGl {
  getParameter(pname: number): unknown;
  getExtension(name: string): unknown;
  readonly MAX_TEXTURE_SIZE: number;
  readonly RENDERER: number;
  readonly VENDOR: number;
}

// WEBGL_debug_renderer_info enums (stable across browsers).
const UNMASKED_VENDOR_WEBGL = 0x9245;
const UNMASKED_RENDERER_WEBGL = 0x9246;

/** Snapshot the device for `detectTier`. Never throws; unknowns become neutral values. */
export function readDeviceCaps(gl: CapsGl | null): DeviceCaps {
  const nav = (globalThis as { navigator?: Navigator }).navigator;
  const win = (globalThis as { window?: Window }).window;
  let renderer = '';
  let vendor = '';
  let maxTextureSize = 0;
  try {
    if (gl) {
      const debug = gl.getExtension('WEBGL_debug_renderer_info');
      renderer = String(gl.getParameter(debug ? UNMASKED_RENDERER_WEBGL : gl.RENDERER) ?? '');
      vendor = String(gl.getParameter(debug ? UNMASKED_VENDOR_WEBGL : gl.VENDOR) ?? '');
      maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    }
  } catch {
    /* A lost or locked-down context: detection falls back to the other hints. */
  }
  const navExtra = nav as
    (Navigator & { deviceMemory?: number; userAgentData?: { mobile?: boolean } }) | undefined;
  const ua = nav?.userAgent ?? '';
  const mobileUa =
    navExtra?.userAgentData?.mobile === true ||
    /android|iphone|ipad|ipod|mobile|silk|kindle/i.test(ua) ||
    // iPadOS reports a desktop Safari UA; it still has touch points.
    (/macintosh/i.test(ua) && (nav?.maxTouchPoints ?? 0) > 1);
  let touchPrimary = false;
  try {
    touchPrimary =
      (nav?.maxTouchPoints ?? 0) > 0 &&
      win?.matchMedia?.('(pointer: coarse)').matches === true &&
      win?.matchMedia?.('(hover: none)').matches === true;
  } catch {
    touchPrimary = false;
  }
  return {
    renderer,
    vendor,
    maxTextureSize,
    cores: typeof nav?.hardwareConcurrency === 'number' ? nav.hardwareConcurrency : null,
    memoryGb: typeof navExtra?.deviceMemory === 'number' ? navExtra.deviceMemory : null,
    mobileUa,
    touchPrimary,
    screenW: win?.screen?.width ?? win?.innerWidth ?? 0,
    screenH: win?.screen?.height ?? win?.innerHeight ?? 0,
    devicePixelRatio: win?.devicePixelRatio || 1,
  };
}

/** Where the tier for this dive came from. */
type TierSource = 'url' | 'setting' | 'auto';

export interface QualityResolution {
  tier: GraphicsTier;
  source: TierSource;
  /** The saved setting at boot (`auto` or a tier). */
  setting: GraphicsTierSetting;
  /** What detection would pick, even when the URL or setting overrides it. */
  detected: TierDecision;
  reason: string;
  /**
   * True when `?tier=` (a tier or `auto`) decided this dive, so a saved-setting
   * change cannot take effect by reloading the same URL.
   */
  urlForced: boolean;
}

/**
 * `?tier=` > saved fixed tier > detection (`auto`). `?tier=auto` forces
 * detection whatever the saved setting is.
 */
export function resolveQuality(
  urlTier: string | null,
  setting: GraphicsTierSetting,
  caps: DeviceCaps,
): QualityResolution {
  const detected = detectTier(caps);
  if (isGraphicsTier(urlTier))
    return {
      tier: urlTier,
      source: 'url',
      setting,
      detected,
      reason: '?tier= URL parameter',
      urlForced: true,
    };
  if (urlTier === 'auto')
    return {
      tier: detected.tier,
      source: 'auto',
      setting,
      detected,
      reason: `?tier=auto: ${detected.reason}`,
      urlForced: true,
    };
  if (setting !== 'auto')
    return {
      tier: setting,
      source: 'setting',
      setting,
      detected,
      reason: 'saved setting',
      urlForced: false,
    };
  return {
    tier: detected.tier,
    source: 'auto',
    setting,
    detected,
    reason: detected.reason,
    urlForced: false,
  };
}

/** A rejected upper ratio is retried only when the lower ratio now runs this much faster than before. */
const REJECTED_RETRY_FACTOR = 0.8;

/** Displays quicker than this (ms a frame) get their own budget; 120 fps is the most asked for. */
const FAST_DISPLAY_MS = 14;
const FASTEST_MS = 1000 / 120;
/** Room over the display's frame, as the 60 Hz budget has. */
const DISPLAY_SLACK = 1.09;
/** The share of full resolution that may go to reach a fast display's rate; sharpness matters more after. */
const FAST_MIN_SCALE = 0.8;
/** Still this many display frames long at that floor: the rate is out of reach. */
const OUT_OF_REACH = 1.6;
const FAST_RETRY_S = 120;
const DISPLAY_SAMPLES = 64;

/**
 * Dynamic resolution controller. Feed it the real frame time every frame;
 * it returns a new pixel ratio when one should be applied, else null.
 *
 * Hysteresis: stepping down needs the smoothed frame time over
 * `budget x overBudgetFactor` for `downHoldS`; stepping up needs it under
 * `budget x headroomFactor` for `upHoldS`, and after each change the
 * controller waits `cooldownS`. If a step up is followed by a step down
 * within `4 x upHoldS`, the next step up waits twice as long (up to 60 s),
 * so an unstable ratio is not retried every few seconds. The rejected upper
 * ratio is also remembered with the lower-ratio frame time at the time; it is
 * only retried once that frame time has dropped materially, so a stable
 * ratio-dependent workload settles instead of cycling between two ratios.
 *
 * The display's own rate shows in the shortest frames that keep coming. On a
 * 120 Hz screen the budget is that screen's frame, but only a fifth of the
 * resolution is spent on it; when that is not enough the controller goes back
 * to the ordinary budget, and tries again only after quick frames return.
 */
export class DynamicResolution {
  private ratio: number;
  private ema = 0;
  private overS = 0;
  private underS = 0;
  private cooldownS = 0;
  private upHoldS: number;
  private sinceUpS = Infinity;
  /** Smoothed frame time at the ratio below the last up-step. */
  private emaBeforeUp = 0;
  /** An upper ratio a recent up-step showed to be too heavy, and the lower-ratio frame time then. */
  private rejected: { ratio: number; lowerMs: number } | null = null;

  private readonly recent: number[] = [];
  private recentAt = 0;
  /** Shortest frame that keeps coming (ms), ever and over the last frames. */
  private displayMs = Infinity;
  private quickMs = Infinity;
  /** Seconds until the fast display's rate may be tried again. */
  private fastHoldS = 0;

  constructor(
    private readonly cfg: DynamicResolutionConfig,
    /** The tier's pixel ratio (device ratio under the tier cap): the ceiling. */
    readonly maxRatio: number,
  ) {
    this.ratio = maxRatio;
    this.upHoldS = cfg.upHoldS;
  }

  /** The pixel ratio currently in force. */
  get pixelRatio(): number {
    return this.ratio;
  }

  /** Smoothed frame time (ms). */
  get frameMs(): number {
    return this.ema;
  }

  /** Lowest ratio the controller will use. */
  get minRatio(): number {
    return Math.min(this.maxRatio, this.cfg.minPixelRatio);
  }

  /** Learn the display's rate; every shown frame counts, also in menus. */
  observe(frameMs: number): void {
    if (!(frameMs > 0) || frameMs > 250) return;
    this.recent[this.recentAt++ % DISPLAY_SAMPLES] = frameMs;
    if (this.recentAt % DISPLAY_SAMPLES) return;
    this.quickMs = [...this.recent].sort((a, b) => a - b)[DISPLAY_SAMPLES >> 3]!;
    this.displayMs = Math.max(FASTEST_MS, Math.min(this.displayMs, this.quickMs));
  }

  /**
   * @param frameMs real time since the previous frame (ms)
   * @returns the new pixel ratio, or null when unchanged
   */
  update(frameMs: number): number | null {
    // A hidden tab or a debugger pause is not a slow frame.
    if (!(frameMs > 0) || frameMs > 250) return null;
    this.observe(frameMs);
    const dtS = frameMs / 1000;
    if (this.fastHoldS > 0 && this.quickMs < this.displayMs * 1.2) this.fastHoldS -= dtS;
    const k = 1 - Math.exp(-dtS / Math.max(1e-3, this.cfg.smoothingS));
    this.ema = this.ema === 0 ? frameMs : this.ema + (frameMs - this.ema) * k;
    this.sinceUpS += dtS;
    if (this.cooldownS > 0) {
      this.cooldownS -= dtS;
      return null;
    }
    const fast = this.displayMs < FAST_DISPLAY_MS && this.fastHoldS <= 0;
    const budget = fast ? this.displayMs * DISPLAY_SLACK : this.cfg.budgetMs;
    const floor = fast ? Math.max(this.minRatio, this.maxRatio * FAST_MIN_SCALE) : this.minRatio;
    if (this.ema > budget * this.cfg.overBudgetFactor) {
      this.overS += dtS;
      this.underS = 0;
    } else if (this.ema < budget * this.cfg.headroomFactor) {
      this.underS += dtS;
      this.overS = 0;
    } else {
      this.overS = 0;
      this.underS = 0;
    }
    if (fast && this.overS >= this.cfg.downHoldS && this.ratio <= floor + 1e-6) {
      if (this.ema > this.displayMs * OUT_OF_REACH) {
        this.fastHoldS = FAST_RETRY_S;
        this.overS = 0;
        this.rejected = null;
        this.upHoldS = this.cfg.upHoldS;
        this.sinceUpS = Infinity;
      }
      return null;
    }
    if (this.overS >= this.cfg.downHoldS && this.ratio > floor + 1e-6) {
      if (this.sinceUpS < this.cfg.upHoldS * 4) {
        this.upHoldS = Math.min(60, this.upHoldS * 2);
        this.rejected = { ratio: this.ratio, lowerMs: this.emaBeforeUp };
      }
      return this.apply(Math.max(floor, this.ratio - this.cfg.step));
    }
    if (this.underS >= this.upHoldS && this.ratio < this.maxRatio - 1e-6) {
      const next = Math.min(this.maxRatio, this.ratio + this.cfg.step);
      if (this.rejected && next >= this.rejected.ratio - 1e-6) {
        if (this.ema > this.rejected.lowerMs * REJECTED_RETRY_FACTOR) {
          this.underS = 0;
          return null;
        }
        this.rejected = null;
      }
      this.sinceUpS = 0;
      this.emaBeforeUp = this.ema;
      return this.apply(next);
    }
    return null;
  }

  private apply(next: number): number {
    // Fractional device DPRs and custom floors need not land on hundredths.
    this.ratio =
      next <= this.minRatio
        ? this.minRatio
        : next >= this.maxRatio
          ? this.maxRatio
          : Math.min(this.maxRatio, Math.max(this.minRatio, Math.round(next * 100) / 100));
    this.overS = 0;
    this.underS = 0;
    this.cooldownS = this.cfg.cooldownS;
    return this.ratio;
  }
}
