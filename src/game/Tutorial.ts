/**
 * First-dive tutorial: three or four short lines that advance when the player
 * does the thing: move, change depth (only when the first find lies well above
 * or below), ping, record. Pure logic. The onboarding system feeds it the
 * input the sim sees each frame plus a few events; it never touches input.
 */

import type { InputDevice } from '../ui/ControlsCard.js';

export type TutorialStepId = 'move' | 'depth' | 'ping' | 'record';
type TutorialEvent = 'ping' | 'scan:complete';

interface TutorialStep {
  id: TutorialStepId;
  title: string;
}

export const TUTORIAL_STEPS: readonly TutorialStep[] = [
  { id: 'move', title: 'Move and turn' },
  { id: 'depth', title: 'Rise and sink' },
  { id: 'ping', title: 'Ping' },
  { id: 'record', title: 'Record a find' },
];

/** Seconds of held input before a movement step counts as done. */
const MOVE_HOLD_S = 0.8;
const TURN_HOLD_S = 0.5;
const DEPTH_HOLD_S = 0.8;
/**
 * A first target this close in depth (m) makes the depth step pointless: skip it.
 * Mission openings sit about 22 m above their first target (hull radius, seabed
 * clearance and spawn clearance), which keeps them clear of the 20 m seabed warning.
 * The skip needs to cover that gap.
 */
export const DEPTH_SKIP_M = 30;
const AXIS_MIN = 0.25;

interface TutorialSample {
  /** Unfrozen seconds since the last sample. */
  dt: number;
  throttle: number;
  yaw: number;
  ballast: number;
  /** Metres between the sub and the first target's depth; absent when no target. */
  targetGapM?: number;
}

export class Tutorial {
  private index_ = 0;
  private active_: boolean;
  private moveS = 0;
  private turnS = 0;
  private depthS = 0;
  /** Things already done; their steps complete on arrival. */
  private readonly done = new Set<TutorialEvent>();

  constructor(active = true) {
    this.active_ = active;
  }

  get active(): boolean {
    return this.active_;
  }

  /** Index of the current step; equals the step count once finished. */
  get index(): number {
    return this.index_;
  }

  get step(): TutorialStep | null {
    return this.active_ ? (TUTORIAL_STEPS[this.index_] ?? null) : null;
  }

  get finished(): boolean {
    return this.index_ >= TUTORIAL_STEPS.length;
  }

  /** Feed one frame of input. Returns true when a step was completed. */
  update(s: TutorialSample): boolean {
    const step = this.step;
    if (!step || !(s.dt > 0)) return false;
    if (step.id === 'move') {
      this.moveS = Math.abs(s.throttle) >= AXIS_MIN ? this.moveS + s.dt : 0;
      this.turnS = Math.abs(s.yaw) >= AXIS_MIN ? this.turnS + s.dt : 0;
      // Either a sustained push ahead/astern or a sustained turn counts, so a
      // player who only drives (or only turns) is not stuck on this step.
      if (this.moveS >= MOVE_HOLD_S || this.turnS >= TURN_HOLD_S) return this.advance();
    } else if (step.id === 'depth') {
      if (s.targetGapM !== undefined && s.targetGapM <= DEPTH_SKIP_M) return this.advance();
      this.depthS = Math.abs(s.ballast) >= AXIS_MIN ? this.depthS + s.dt : 0;
      if (this.depthS >= DEPTH_HOLD_S) return this.advance();
    }
    return false;
  }

  /** The player pinged or recorded something. Returns true when that completed the step on screen. */
  notify(event: TutorialEvent): boolean {
    if (!this.step) return false;
    this.done.add(event);
    // A find is the whole lesson: nothing is left to teach.
    if (event === 'scan:complete') {
      this.index_ = TUTORIAL_STEPS.length;
      this.active_ = false;
      return true;
    }
    return this.step.id === 'ping' && this.advance();
  }

  /** Forget remembered actions (a new dive starts). */
  forgetEarly(): void {
    this.done.clear();
  }

  /** Skip the step on screen. */
  skipStep(): boolean {
    return this.step ? this.advance() : false;
  }

  /** Stop the tutorial for good. */
  skipAll(): void {
    this.active_ = false;
  }

  private advance(): boolean {
    this.index_ += 1;
    if (this.step?.id === 'ping' && this.done.has('ping')) this.index_ += 1;
    if (this.finished) this.active_ = false;
    return true;
  }
}

export interface TutorialKeys {
  move: string;
  turn: string;
  rise: string;
  sink: string;
  ping: string;
}

/** Instruction text for a step on the given device. */
export function tutorialText(id: TutorialStepId, device: InputDevice, k: TutorialKeys): string {
  switch (id) {
    case 'move':
      return device === 'touch'
        ? 'Drag the left pad to move and turn'
        : device === 'gamepad'
          ? 'Left stick to move and turn'
          : `${k.move} to move, ${k.turn} to turn`;
    case 'depth':
      return device === 'touch'
        ? 'Right slider to rise and sink'
        : `${k.rise} to rise, ${k.sink} to sink`;
    case 'ping':
      return device === 'touch'
        ? 'Tap PING. Something will answer'
        : `${k.ping} to ping. Something will answer`;
    case 'record':
      return 'Go to the light that answered. Hold your lamps on it';
  }
}
