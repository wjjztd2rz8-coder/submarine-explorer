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
 *   5. A small laptop GPU with a big card's name -> medium; any other discrete desktop
 *      GPU (GeForce/RTX/Quadro, Radeon RX/Pro, Intel Arc, Apple M-series Pro/Max/Ultra)
 *      -> high.
 *   6. Intel HD and UHD graphics -> low; other integrated or unknown GPUs -> medium.
 *   7. One tier less than the one that proved too heavy here in the last days.
 */

import { ScreenRate } from '../util/frameClock.js';
import {
  GRAPHICS_TIERS,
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
const OLD_INTEL_RE = /intel.*\bu?hd graphics\b|intel\(r\) hd\b|gma/i;
/** Small laptop chips that carry a big card's name. */
const SMALL_LAPTOP_RE = /vega (3|5|6|7|8|9|10|11)\b|geforce (mx ?\d|gt \d|[6-9]\d\da?m)/i;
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

  if (SMALL_LAPTOP_RE.test(gpu)) return { tier: 'medium', reason: 'small laptop GPU' };
  if (DISCRETE_RE.test(gpu))
    return caps.devicePixelRatio >= 2
      ? { tier: 'medium', reason: 'high-density desktop display' }
      : { tier: 'high', reason: 'discrete GPU' };
  if (OLD_INTEL_RE.test(gpu)) return { tier: 'low', reason: 'basic integrated GPU' };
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

const TOO_HEAVY_KEY = 'bathyline.tooHeavy';
const TOO_HEAVY_DAYS = 3;

/** A tier could not keep up even at its lowest resolution: `auto` starts lower from the next page on. */
export function noteTooHeavy(tier: GraphicsTier): void {
  try {
    localStorage.setItem(TOO_HEAVY_KEY, JSON.stringify({ tier, at: Date.now() }));
  } catch {
    /* No storage: the next page tries again. */
  }
}

/** The tier that was too heavy for this machine lately, if any. */
export function tooHeavyTier(): GraphicsTier | null {
  try {
    const { tier, at } = JSON.parse(localStorage.getItem(TOO_HEAVY_KEY) ?? '{}');
    return isGraphicsTier(tier) && Date.now() - at < TOO_HEAVY_DAYS * 864e5 ? tier : null;
  } catch {
    return null;
  }
}

function lighter(found: TierDecision, tooHeavy: GraphicsTier | null): TierDecision {
  if (!tooHeavy) return found;
  const most = Math.max(0, GRAPHICS_TIERS.indexOf(tooHeavy) - 1);
  if (GRAPHICS_TIERS.indexOf(found.tier) <= most) return found;
  return { tier: GRAPHICS_TIERS[most]!, reason: `${tooHeavy} was too slow here` };
}

/**
 * `?tier=` > saved fixed tier > detection (`auto`). `?tier=auto` forces
 * detection whatever the saved setting is.
 */
export function resolveQuality(
  urlTier: string | null,
  setting: GraphicsTierSetting,
  caps: DeviceCaps,
  tooHeavy: GraphicsTier | null = null,
): QualityResolution {
  const detected = lighter(detectTier(caps), tooHeavy);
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

/** A ratio that has proved too heavy this often is not tried again: one retry, for a passing load. */
const TRIES = 2;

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
/** The first seconds in hand still carry the end of the loading: no reason to go down. */
const SETTLE_S = 4;
/** A frame this many times the usual one is a stall. */
const STALL = 2.5;
/** This far over budget at the lowest resolution, the tier itself is too heavy: under 44 fps. */
const STRUGGLE = 1.25;
/** This far over budget one step will not do: take two. */
const FAR_OVER = 1.6;
/** Where a display has one pixel per CSS pixel, the least share of it a struggling machine draws. */
const MIN_SHARE = 0.75;

/**
 * Dynamic resolution controller. Feed it the real frame time every frame;
 * it returns a new pixel ratio when one should be applied, else null.
 *
 * Hysteresis: stepping down needs the smoothed frame time over
 * `budget x overBudgetFactor` for `downHoldS`; stepping up needs it under
 * `budget x headroomFactor` for `upHoldS`, and after each change the
 * controller waits `cooldownS`. At a capped rate a frame time cannot show how
 * much room is left, so a step up is a guess: a ratio that has been stepped
 * down from twice is given up for the rest of the dive.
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
  /** How often each ratio has been too heavy, and the lowest one given up. */
  private readonly failures = new Map<number, number>();
  private givenUp = Infinity;

  private readonly screen = new ScreenRate();
  /** Seconds until the fast display's rate may be tried again. */
  private fastHoldS = 0;
  private fastFailures = 0;
  /** Seconds before a step down may come. */
  private settleS = 0;

  constructor(
    private readonly cfg: DynamicResolutionConfig,
    /** The tier's pixel ratio (device ratio under the tier cap): the ceiling. */
    readonly maxRatio: number,
  ) {
    this.ratio = maxRatio;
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
    return Math.min(this.maxRatio * MIN_SHARE, this.cfg.minPixelRatio);
  }

  /** Clearly too slow with no resolution left to give. */
  get struggling(): boolean {
    return (
      this.settleS <= 0 &&
      this.ratio <= this.minRatio + 1e-6 &&
      this.ema > this.cfg.budgetMs * STRUGGLE
    );
  }

  /** Frames come too slowly for the ordinary rate, or for a fast display's while that is tried. */
  get over(): boolean {
    const budget = this.fast ? this.displayMs * DISPLAY_SLACK : this.cfg.budgetMs;
    return this.settleS <= 0 && this.ema > budget * this.cfg.overBudgetFactor;
  }

  /** The slow frames were not the picture's fault: back to `ratio`, and none of it counts against it. */
  restore(ratio: number): number {
    this.ratio = ratio;
    this.ema = this.overS = this.underS = this.cooldownS = 0;
    this.failures.clear();
    this.givenUp = Infinity;
    return ratio;
  }

  /** A dive is about to be handed over. */
  settle(): void {
    this.settleS = SETTLE_S;
  }

  /** Learn the display's rate; every shown frame counts, also in menus and the fall. */
  observe(frameMs: number): void {
    this.screen.add(frameMs);
  }

  /** Following a fast display's own rate. */
  private get fast(): boolean {
    return this.displayMs < FAST_DISPLAY_MS && this.fastHoldS <= 0;
  }

  /** The display's own frame (ms), as far as it is worth following. */
  private get displayMs(): number {
    return Math.max(FASTEST_MS, this.screen.intervalMs || Infinity);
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
    if (this.fastHoldS > 0 && this.screen.usualMs < this.displayMs * 1.2) this.fastHoldS -= dtS;
    const k = 1 - Math.exp(-dtS / Math.max(1e-3, this.cfg.smoothingS));
    // One stall (a shader, a load) is not the price of the picture: only what keeps coming is.
    const felt = Math.min(frameMs, (this.screen.usualMs || Infinity) * STALL);
    this.ema = this.ema === 0 ? felt : this.ema + (felt - this.ema) * k;
    if (this.cooldownS > 0) {
      this.cooldownS -= dtS;
      return null;
    }
    const { fast } = this;
    const budget = fast ? this.displayMs * DISPLAY_SLACK : this.cfg.budgetMs;
    const sharp = Math.min(
      this.maxRatio,
      Math.max(this.cfg.minPixelRatio, this.maxRatio * FAST_MIN_SCALE),
    );
    const floor = fast ? sharp : this.minRatio;
    if (this.settleS > 0) this.settleS -= dtS;
    if (this.ema > budget * this.cfg.overBudgetFactor) {
      if (this.settleS > 0) return null;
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
        this.fastHoldS = ++this.fastFailures < TRIES ? FAST_RETRY_S : Infinity;
        this.overS = 0;
        this.failures.clear();
        this.givenUp = Infinity;
      }
      return null;
    }
    if (this.overS >= this.cfg.downHoldS && this.ratio > floor + 1e-6) {
      const failures = (this.failures.get(this.ratio) ?? 0) + 1;
      this.failures.set(this.ratio, failures);
      if (failures >= TRIES) this.givenUp = Math.min(this.givenUp, this.ratio);
      const steps = !fast && this.ema > budget * FAR_OVER ? 2 : 1;
      return this.apply(Math.max(floor, this.ratio - this.cfg.step * steps));
    }
    if (this.underS >= this.cfg.upHoldS && this.ratio < this.maxRatio - 1e-6) {
      const next = Math.min(this.maxRatio, this.ratio + this.cfg.step);
      if (next < this.givenUp - 1e-6) return this.apply(next);
      this.underS = 0;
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
