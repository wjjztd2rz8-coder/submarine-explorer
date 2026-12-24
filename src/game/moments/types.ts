/**
 * Signature moments: one unforgettable event per site, once a dive, that never blocks the mission.
 *
 * A moment is a small object. It builds its scene pieces in `build` (during the descent, so nothing
 * compiles when it starts), says in `ready` when the dive has reached it, and then runs in `update`
 * until that returns true. The system (`app/systems/moments.ts`) owns the clock, the words, the
 * bus events and the Journal.
 */

import type { Object3D, Vector3 } from 'three';
import type { GameContext } from '../../app/context.js';
import type { FrameState } from '../../app/System.js';
import type { Pause } from '../../util/pace.js';

/** What a running moment may ask of the game. */
export interface Stage {
  readonly ctx: GameContext;
  /** Metres the dive opens above its usual start. */
  readonly lift: number;
  /** Seconds since the moment began (stands still in menus and reveals). */
  t: number;
  /** Reduced motion: no shake, gentler light. */
  calm: boolean;
  /** Finds recorded this dive. */
  finds: number;
  /** The player asked to be left alone. */
  skipped: boolean;
  /** One short line, and how to do it. Null clears it. */
  say(text: string | null, detail?: string): void;
  /** 0 calm .. 1 the worst of it. */
  tension(value: number): void;
  /** Something the lamps swing onto. */
  lampTarget: Vector3 | null;
  /** Something to light the way a reveal lights a find, from beside the camera. */
  keyLight: Vector3 | null;
  /** Finds are not offered and cannot be recorded while this is set. */
  holdFinds: boolean;
  /** The marks that point at finds step back. */
  quiet: boolean;
  /** How strongly the sonar draws over the scene, 0 to 1. */
  ink: number;
  /** The words for a control on the device in use. */
  control(action: 'lamps' | 'ping' | 'turn' | 'rise' | 'sink'): string;
}

export interface Moment {
  readonly id: string;
  /** Metres to open the dive above its usual start. */
  readonly lift?: number;
  /** Optional sliced pre-build run between fall frames before `build(ctx)`. */
  prepare?(ctx: GameContext, pause: Pause): Promise<void>;
  /** Scene pieces, hidden until the moment shows them. */
  build(ctx: GameContext): Object3D[];
  /** The dive has reached the moment. Asked every playing frame until it starts. */
  ready(stage: Stage, f: FrameState): boolean;
  /** `?moment=1`: put the boat where `ready` is about to be true. */
  place?(ctx: GameContext): void;
  start(stage: Stage, f: FrameState): void;
  /** One playing frame. True when it is over. */
  update(stage: Stage, f: FrameState, dt: number): boolean;
  /** Every frame once built, frozen ones too: time-based looks, hiding during reveals. */
  draw?(stage: Stage, f: FrameState, hidden: boolean): void;
  /** After the camera rig: lean on the view. */
  camera?(stage: Stage, f: FrameState): void;
  end(stage: Stage): void;
  dispose?(): void;
}

/** Turn and move the boat for `?moment=1`. */
export function placeBoat(ctx: GameContext, x: number, y: number, z: number, to: Vector3): void {
  const floor = ctx.sub.floorFor(ctx.terrain.sampleHeight(x, z));
  ctx.sub.reset(x, Math.max(floor + 1, y), z, Math.atan2(to.x - x, -(to.z - z)));
  ctx.rig.snap(ctx.sub.position, ctx.sub.yaw, ctx.sub.pitch);
}

/** Where a mapped find is. */
export function poiAt(ctx: GameContext, id: string): Vector3 | null {
  return ctx.discovery.pois.find((p) => p.id === id)?.position ?? null;
}
