/**
 * Vehicles: public entry point.
 *
 *     const v = buildVehicle('B', 'high');
 *     scene.add(v.root);
 *     v.update({ throttle, yaw, vertical, scanning, lightsOn }, dt);
 *
 * `hullClass` is a `Config.submarine.hullClasses` key (A coastal, B deep
 * ocean, C full ocean depth); `tier` is the graphics tier. The low tier gets
 * the simplified LOD (<= 8 draw calls); every other tier gets the full model
 * (<= 25 draw calls) with a wash pool that grows with the tier.
 */

import type { SUB_DECALS } from '../game/Cosmetics.js';
import { DEFAULT_LOOK, type VehicleLook } from './materials.js';
import { blueprintFor, type HullClassId } from './hulls.js';
import { Vehicle, type Blueprint, type VehicleLod } from './Vehicle.js';
import { PartBuilder, withDetail } from './kit.js';
import type { Pause } from '../util/pace.js';

export { Vehicle, type VehicleDrive } from './Vehicle.js';
export type { VehicleLook } from './materials.js';

/** Graphics tiers this module understands. */
type VehicleTier = 'low' | 'medium' | 'high';

/**
 * World metres per vehicle metre, per class, for a 26 m deep-ocean boat: the size
 * the home screen and the fall are staged for. A dive draws it at half that
 * (`Config.submarine.drawnLengthM`). The smaller classes are scaled up a little
 * more so all three read at chase distance.
 */
const VEHICLE_SCALE: Record<HullClassId, number> = { A: 3.7, B: 3.3, C: 3.45 };

/** Wash particle pool per tier. */
const WASH_PARTICLES: Record<VehicleTier, number> = {
  low: 0,
  medium: 120,
  high: 220,
};

export function lodForTier(tier: string): VehicleLod {
  return tier === 'low' ? 'low' : 'high';
}

interface BuildOptions {
  look?: Partial<VehicleLook>;
  decal?: (typeof SUB_DECALS)[number]['text'];
  /** Multiplies the class scale (SubMesh passes length / 26). */
  scaleFactor?: number;
  /** The same boat is about to be built again: keep its shaped geometry for that. */
  keep?: boolean;
}

/** Radial detail factor for the low LOD's cylinders, lathes and spheres. */
const LOW_DETAIL = 0.5;

function washFor(tier: string): number {
  return WASH_PARTICLES[(tier in WASH_PARTICLES ? tier : 'high') as VehicleTier];
}

/**
 * The Fall and the dive each need the same boat a few seconds apart. Shaping and merging its parts is
 * most of the cost, so the ocean's boat is kept until the dive has copied it.
 */
let last: { key: string; again(): Blueprint | null } | null = null;

function remember(key: string, bp: Blueprint): NonNullable<typeof last> {
  const build = bp.parts.build.bind(bp.parts);
  let merged: ReturnType<typeof build> | null = null;
  bp.parts.build = () => {
    merged = build();
    return new Map([...merged].map(([slot, g]) => [slot, g.clone()]));
  };
  return {
    key,
    again() {
      if (!merged) return null;
      const kept = merged;
      const parts = Object.assign(new PartBuilder(), {
        add: () => undefined,
        build: () => new Map([...kept].map(([slot, g]) => [slot, g.clone()])),
      });
      return { ...bp, parts };
    },
  };
}

/** A boat painted ahead of time for the next `buildVehicle` that asks for it. */
let ready: { key: string; bp: Blueprint } | null = null;

const keyOf = (hullClass: string, lod: VehicleLod, decal: BuildOptions['decal']): string =>
  JSON.stringify([hullClass, lod, decal]);

function blueprint(hullClass: string, lod: VehicleLod, decal: BuildOptions['decal']): Blueprint {
  const bp = blueprintFor(hullClass, lod === 'low');
  if (bp.decalText && decal) bp.decalText = { ...bp.decalText, ...decal };
  return bp;
}

/** Do the slow part of a `buildVehicle` between frames; the build that follows is short. */
export async function prepareVehicle(
  hullClass: string,
  tier: string,
  decal: BuildOptions['decal'],
  pause: Pause,
): Promise<void> {
  const lod = lodForTier(tier);
  const key = keyOf(hullClass, lod, decal);
  if (last?.key === key || ready?.key === key) return;
  const bp = withDetail(lod === 'low' ? LOW_DETAIL : 1, () => blueprint(hullClass, lod, decal));
  for (const _ of bp.parts.steps()) {
    const wait = pause();
    if (wait) await wait;
  }
  ready = { key, bp };
}

/** Build the vehicle for a hull class at a graphics tier. */
export function buildVehicle(
  hullClass: string,
  tier: string = 'high',
  opts: BuildOptions = {},
): Vehicle {
  const lod = lodForTier(tier);
  return withDetail(lod === 'low' ? LOW_DETAIL : 1, () => {
    const key = keyOf(hullClass, lod, opts.decal);
    const kept = last?.key === key ? last.again() : null;
    const painted = ready?.key === key ? ready.bp : null;
    ready = null;
    const bp = kept ?? painted ?? blueprint(hullClass, lod, opts.decal);
    last = opts.keep && !kept ? remember(key, bp) : null;
    const id = bp.id as HullClassId;
    return new Vehicle(bp, {
      scale: VEHICLE_SCALE[id] * (opts.scaleFactor ?? 1),
      lod,
      look: { ...DEFAULT_LOOK, ...opts.look },
      washCount: washFor(tier),
    });
  });
}
