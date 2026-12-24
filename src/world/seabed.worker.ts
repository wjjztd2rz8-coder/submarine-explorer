/** Works out a site's seabed mesh away from the main thread: seconds of arithmetic at some sites. */
import type { GraphicsTier, TerrainConfig } from '../core/Config.js';
import type { Tile } from '../util/types.js';
import { runThrough } from '../util/slices.js';
import { Terrain, type SeabedArrays } from './Terrain.js';

interface Job {
  tile: Tile;
  config: TerrainConfig;
  tier: GraphicsTier;
  part: number;
  parts: number;
}

const scope = self as unknown as {
  onmessage: (e: MessageEvent<Job>) => void;
  postMessage(done: SeabedArrays, transfer: Transferable[]): void;
};

scope.onmessage = ({ data: { tile, config, tier, part, parts } }) => {
  const made = runThrough(new Terrain(tile, config, tier, false).arrays(part, parts));
  const arrays = [
    ...made.chunks.flatMap((c) => [c.positions, c.normals, c.cavity, c.colors, ...c.indices]),
    ...made.far.flatMap((f) => [f.index, ...f.attributes.map((a) => a.array)]),
  ];
  scope.postMessage(
    made,
    arrays.flatMap((a) => (a ? [a.buffer] : [])),
  );
};
