/**
 * `feature: "find-set"` (props.json, with `"set": "<id>"`): the subject of a find, modelled as a
 * hand-composed group of real objects or animals where the bare terrain had nothing to show.
 * One merged mesh for the silhouette, one for the small pieces, one shared material (material.ts).
 */

import * as THREE from 'three';
import { sliced } from '../../../util/slices.js';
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
  // The finished context is what a rerun gets back, so the jobs may draw from its random stream.
  const c = begun.jobs.length
    ? sliced(
        function* () {
          for (const job of begun.jobs) yield* job;
          return begun;
        },
        (done) => done,
      )
    : begun;

  const full = new THREE.Group();
  full.name = `find-${id}`;
  const impostor = new THREE.Group();
  impostor.name = `find-${id}-far`;
  const big = c.big.mesh(`${id}-body`);
  const fine = c.fine.mesh(`${id}-detail`);
  if (big) {
    full.add(big);
    const far = new THREE.Mesh(big.geometry, big.material);
    far.name = `${id}-far`;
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
