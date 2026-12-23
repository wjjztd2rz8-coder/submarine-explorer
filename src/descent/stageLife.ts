/** Everything on the ocean stage that can arrive after the first frame, as one lazy chunk. */
import meta from '../../data/line/sites.json';
import { publicUrl } from '../util/publicUrl.js';
import type { OceanView } from './OceanView.js';
import { Reliefs } from './Reliefs.js';

export { Creatures } from './creatures.js';
export { SubActor } from './SubActor.js';

export async function loadReliefs(view: OceanView): Promise<Reliefs | null> {
  try {
    const res = await fetch(publicUrl('/data/line/reliefs.bin'));
    if (!res.ok) return null;
    const heights = new Uint8Array(await res.arrayBuffer());
    if (heights.length !== meta.cols * meta.rows * meta.sites.length) return null;
    return new Reliefs(view, meta, heights);
  } catch {
    return null;
  }
}
