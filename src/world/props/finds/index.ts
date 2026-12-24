/**
 * `feature: "find-set"` (props.json, with `"set": "<id>"`): the subject of a find, modelled as a
 * hand-composed group of real objects or animals where the bare terrain had nothing to show.
 * One merged mesh for the silhouette, one for the small pieces, one shared material (material.ts).
 */

import * as THREE from 'three';
import { runThrough, sliced, type Steps } from '../../../util/slices.js';
import { boxCH, mulberry32, type BuiltProp } from '../geo/shared.js';
import type { GeoBuildInput } from '../geo/types.js';
import { SurfaceBin, type FindContext } from './kit.js';
import { isFindSet, type FindSetId } from './sets.js';
import { BLUE_HOLE_SETS } from './bluehole.js';
import { ROCK_SETS } from './rockface.js';
import { INSTRUMENT_SETS } from './instruments.js';
import { MEADOW_SETS } from './meadows.js';
import { LOST_CITY_SETS } from './lostcity.js';
import { TITANIC_SETS } from './titanic.js';
import { VENT_SETS } from './vents.js';

export { FIND_SETS, isFindSet } from './sets.js';

const BUILDERS: Record<FindSetId, (c: FindContext) => void> = {
  ...TITANIC_SETS,
  ...LOST_CITY_SETS,
  ...VENT_SETS,
  ...BLUE_HOLE_SETS,
  ...ROCK_SETS,
  ...INSTRUMENT_SETS,
  ...MEADOW_SETS,
};

const DETAIL: Record<string, number> = { low: 0.4, medium: 0.75, high: 1 };

export function buildFindSet(input: GeoBuildInput): BuiltProp {
  const id = input.def.raw.set;
  if (!isFindSet(id)) throw new Error(`unknown find set ${JSON.stringify(id)}`);
  const begun: FindContext = {
    dims: input.dims,
    seed: input.seed,
    rnd: mulberry32(input.seed),
    ground: input.groundHeight() ?? (() => 0),
    detail: DETAIL[input.tier] ?? 1,
    big: new SurfaceBin(),
    fine: new SurfaceBin(),
    extra: [],
    beds: [],
    solids: [],
    raw: input.def.raw,
    jobs: [],
  };
  BUILDERS[id](begun);
  const bigVerts = begun.big.vertexCount;
  // Run deferred jobs, mesh merging, and distant-impostor thinning in one sliced step so
  // `SurfaceBin.mesh()` (which empties its bin) is never re-entered on a retry.
  const finish = function* (): Steps<{
    c: FindContext;
    big: THREE.Mesh | null;
    far: THREE.BufferGeometry | null;
    fine: THREE.Mesh | null;
  }> {
    for (const job of begun.jobs) yield* job;
    const big = begun.big.mesh(`${id}-body`);
    if (big) yield;
    const far = big
      ? yield* thinnedSteps(big.geometry, Math.min(0.3, Math.max(...input.dims) / 40))
      : null;
    if (far) yield;
    const fine = begun.fine.mesh(`${id}-detail`);
    return { c: begun, big, far, fine };
  };
  const {
    c,
    big,
    far: farGeom,
    fine,
  } = begun.jobs.length || bigVerts >= 3000 ? sliced(finish, (done) => done) : runThrough(finish());

  const full = new THREE.Group();
  full.name = `find-${id}`;
  const impostor = new THREE.Group();
  impostor.name = `find-${id}-far`;
  if (big && farGeom) {
    full.add(big);
    const far = new THREE.Mesh(farGeom, big.material);
    far.name = `${id}-far`;
    // Beyond the lamps there is no shadow to see.
    far.userData.noShadow = true;
    impostor.add(far);
  }
  if (fine) {
    // A ledge's worth of coral branches costs more to shadow than the shadows are worth.
    if (fine.geometry.getAttribute('position').count > (c.detail > 0.8 ? 30000 : 9000))
      fine.userData.noShadow = true;
    full.add(fine);
  }
  for (const o of c.extra) full.add(o);
  for (const bed of c.beds) {
    full.add(bed);
    impostor.add(bed.clone());
  }
  // The declared size frames the subject; loose pieces around it do not widen the shot.
  const [w, d, h] = input.dims;
  const y = c.ground(0, 0);
  const bounds = boxCH(0, y + h / 2, 0, w / 2, h / 2, d / 2);
  return { full, impostor, bounds, colliders: c.solids };
}

/** The same vertices with every triangle smaller than `cell` metres collapsed: a distant version. */
function* thinnedSteps(g: THREE.BufferGeometry, cell: number): Steps<THREE.BufferGeometry> {
  const pos = g.getAttribute('position');
  const stands = new Uint32Array(pos.count);
  const first = new Map<number, number>();
  for (let i = 0; i < pos.count; i++) {
    if (i > 0 && i % 3000 === 0) yield;
    const x = Math.round(pos.getX(i) / cell) + 1024;
    const y = Math.round(pos.getY(i) / cell) + 1024;
    const z = Math.round(pos.getZ(i) / cell) + 1024;
    const key = x + 4096 * (y + 4096 * z);
    const at = first.get(key);
    if (at === undefined) first.set(key, i);
    stands[i] = at ?? i;
  }
  if (pos.count >= 3000) yield;
  const src = g.index;
  const n = src?.count ?? pos.count;
  const idx: number[] = [];
  for (let i = 0; i < n; i += 3) {
    if (i > 0 && i % 12000 === 0) yield;
    const a = stands[src ? src.getX(i) : i]!;
    const b = stands[src ? src.getX(i + 1) : i + 1]!;
    const c = stands[src ? src.getX(i + 2) : i + 2]!;
    if (a !== b && b !== c && a !== c) idx.push(a, b, c);
  }
  const out = new THREE.BufferGeometry();
  for (const [name, attribute] of Object.entries(g.attributes)) out.setAttribute(name, attribute);
  out.setIndex(idx);
  out.boundingBox = g.boundingBox;
  out.boundingSphere = g.boundingSphere;
  return out;
}
