/**
 * Contextual hints: one-line tips that appear once each, at most
 * one per `minGapS` seconds. Pure logic: the onboarding system feeds a
 * {@link HintContext} every frame and shows whatever `update` returns.
 */

import { FIRST_MINUTE_GUIDANCE } from '../core/config/guidance.js';

export type HintId = 'battery-low' | 'near-hull' | 'creature';

/** Highest priority first: when several are due, the earliest one wins. */
export const HINT_ORDER: readonly HintId[] = ['battery-low', 'near-hull', 'creature'];

/**
 * Control names for the active input device, filled in by the caller. On touch
 * they are button labels (PHOTO, LIGHTS), never key names, so hint text avoids
 * "press".
 */
export interface HintLabels {
  photo: string;
  lights: string;
  record?: string;
}

export const HINT_TEXT: Record<HintId, (l: HintLabels) => string> = {
  'battery-low': (l) => `Battery low. Ascend or turn off lights (${l.lights}).`,
  'near-hull': () => 'Deeper than this sub is built for. Go up.',
  creature: (l) =>
    `Animal nearby. Go close and ${l.record ?? 'hold E'} to record it, or use ${l.photo} for a photo.`,
};

export interface HintContext {
  /** Battery 0..1, or null when supplies are off. */
  battery: number | null;
  /** Operating depth divided by the hull rating. */
  ratedRatio: number;
  /** Opening grace period and authored-depth suppression have cleared. */
  hullHintEligible: boolean;
  creatureInView: boolean;
  /** False while a menu, the first controls to learn or a debrief own the screen. */
  canShow: boolean;
}

export const HINT_THRESHOLDS = { battery: 0.3, hull: 1 } as const;

/** Depths are negative: a dive already in the warning band needs a new descent. */
export function hullHintAllowed(
  diveS: number,
  depth: number,
  startDepth: number,
  ratedDepth: number,
): boolean {
  return (
    diveS >= FIRST_MINUTE_GUIDANCE.hullHintAfterS &&
    (startDepth / ratedDepth < HINT_THRESHOLDS.hull ||
      startDepth - depth >= FIRST_MINUTE_GUIDANCE.hullHintDescentM)
  );
}

/** Give the opening scan card eight seconds of attention before animal guidance. */
export function creatureHintAllowed(diveS: number, scanCardVisible: boolean): boolean {
  return !scanCardVisible || diveS >= 8;
}

function hintDue(id: HintId, c: HintContext): boolean {
  switch (id) {
    case 'battery-low':
      return c.battery !== null && c.battery < HINT_THRESHOLDS.battery;
    case 'near-hull':
      return c.hullHintEligible && c.ratedRatio >= HINT_THRESHOLDS.hull;
    case 'creature':
      return c.creatureInView;
  }
}

export class HintEngine {
  private readonly seen_: Set<HintId>;
  private lastShownS = -Infinity;

  constructor(
    seen: Iterable<HintId> = [],
    readonly minGapS = 20,
  ) {
    this.seen_ = new Set(seen);
  }

  get seen(): HintId[] {
    return [...this.seen_];
  }

  hasSeen(id: HintId): boolean {
    return this.seen_.has(id);
  }

  /** The hint to show at clock time `nowS`, marked seen, or null. */
  update(nowS: number, ctx: HintContext): HintId | null {
    if (!ctx.canShow || nowS - this.lastShownS < this.minGapS) return null;
    for (const id of HINT_ORDER) {
      if (this.seen_.has(id) || !hintDue(id, ctx)) continue;
      this.seen_.add(id);
      this.lastShownS = nowS;
      return id;
    }
    return null;
  }

  /** Forget everything (used by "Reset progress"-style flows and tests). */
  reset(): void {
    this.seen_.clear();
    this.lastShownS = -Infinity;
  }
}
