/**
 * The controls a player has not used yet, named on screen until they have.
 * Pure logic: the onboarding system feeds it input and draws what it lists.
 */

import { PING } from '../core/config/discovery.js';

export type CueId = 'move' | 'ping' | 'up' | 'down';
export const CUE_IDS: readonly CueId[] = ['move', 'ping', 'up', 'down'];

/** Input past this, for this long (s), is somebody using a control. */
const AXIS_MIN = 0.25;
const HOLD_S = 0.4;
/** A goal this far above or below (m) makes depth the next thing to learn. */
const DEPTH_GAP_M = 30;

interface CueInput {
  /** Unfrozen seconds since the last sample. */
  dt: number;
  throttle: number;
  yaw: number;
  ballast: number;
  /** Something is near enough to record. */
  inReach: boolean;
  /** Metres between the boat's depth and the goal's; absent without one. */
  depthGapM?: number;
}

export class ControlCues {
  readonly used: Set<CueId>;
  /** Up and down are named together, from the first time either is used or matters until both are known. */
  private depth = false;
  private inReach = false;
  /** Seconds with nothing in reach and no ping. */
  private quietS = 0;
  private moveS = 0;
  private ballastS = 0;

  constructor(used: Iterable<CueId> = []) {
    this.used = new Set(used);
  }

  /** Feed one frame. True when a control was used for the first time. */
  update(s: CueInput): boolean {
    const before = this.used.size;
    this.inReach = s.inReach;
    this.quietS = s.inReach ? 0 : this.quietS + s.dt;
    const moving = Math.max(Math.abs(s.throttle), Math.abs(s.yaw)) >= AXIS_MIN;
    this.moveS = moving ? this.moveS + s.dt : 0;
    if (this.moveS >= HOLD_S) this.used.add('move');
    if (Math.abs(s.ballast) >= AXIS_MIN) {
      this.depth = true;
      this.ballastS += s.dt;
      if (this.ballastS >= HOLD_S) this.used.add(s.ballast > 0 ? 'up' : 'down');
    } else this.ballastS = 0;
    // The goal is well above or below, or the first two controls are known: depth is next.
    if ((s.depthGapM ?? 0) > DEPTH_GAP_M || (this.used.has('move') && this.used.has('ping')))
      this.depth = true;
    return this.used.size !== before;
  }

  /** The player sent a ping. True the first time. */
  pinged(): boolean {
    this.quietS = 0;
    const first = !this.used.has('ping');
    this.used.add('ping');
    return first;
  }

  /** A new dive or a find: the wait for the next hint starts over. */
  restart(): void {
    this.quietS = 0;
  }

  get visible(): CueId[] {
    const out: CueId[] = [];
    const depth = this.depth && !(this.used.has('up') && this.used.has('down'));
    // Three at once is plenty: somebody already rising can wait to be told how to turn.
    if (!depth && !this.used.has('move')) out.push('move');
    // Near a subject the same control records, and the mark on it says so.
    if (!this.inReach && (!this.used.has('ping') || this.quietS >= PING.cueAgainS))
      out.push('ping');
    if (depth) out.push('up', 'down');
    return out;
  }
}
