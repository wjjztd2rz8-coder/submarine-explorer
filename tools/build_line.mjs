// Builds data/line/: what the Line (home) needs about each site before any tile is loaded.
//   sites.json    depth each site hangs at, from data/landmarks and the survey tile
//   reliefs.bin   a small 8-bit height crop of the real terrain around each site
// Usage: node tools/build_line.mjs   (rerun after changing a site's first objective or tile)
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const COLS = 72;
const ROWS = 48;
/** Width of each crop in metres: wide enough to show the landform the site is about. */
const WIDTH_M = {
  'great-blue-hole': 620,
  'hunga-tonga-caldera': 7000,
  'blake-plateau-corals': 3200,
  'lost-city': 3200,
  kamaehuakanaloa: 3600,
  'axial-seamount-ashes': 7000,
  'hudson-canyon': 9000,
  'monterey-canyon': 9000,
  endurance: 5000,
  titanic: 5000,
  bismarck: 9000,
  'beebe-vent-field': 4500,
  'challenger-deep': 16000,
};
/** Where each dive opens (m), as the running game places the boat: [mission, free dive]. The fall ends there. */
const OPENS_M = {
  'great-blue-hole': [44, 56],
  'hunga-tonga-caldera': [444, 450],
  'blake-plateau-corals': [723, 736],
  'lost-city': [753, 782],
  kamaehuakanaloa: [1283, 1287],
  'axial-seamount-ashes': [1514, 1519],
  'hudson-canyon': [919, 924],
  'monterey-canyon': [717, 722],
  endurance: [2973, 2971],
  titanic: [3768, 3779],
  bismarck: [4191, 4205],
  'beebe-vent-field': [4967, 4968],
  'challenger-deep': [10902, 10903],
};
const json = (p) => JSON.parse(readFileSync(p, 'utf8'));
const ids = json('data/landmarks/index.json').landmarks;
const sites = [];
const bytes = new Uint8Array(ids.length * COLS * ROWS);

ids.forEach((id, index) => {
  const mission = json(`data/landmarks/${id}/mission.json`);
  const pois = json(`data/landmarks/${id}/pois.json`).pois;
  const meta = json(`data/tiles/${mission.tile}/meta.json`);
  const raw = readFileSync(`data/tiles/${mission.tile}/heightmap.bin`);
  const h = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.byteLength));
  const at = (col, row) => {
    const c = Math.min(meta.cols - 1.001, Math.max(0, col));
    const r = Math.min(meta.rows - 1.001, Math.max(0, row));
    const c0 = Math.floor(c);
    const r0 = Math.floor(r);
    const u = c - c0;
    const v = r - r0;
    const g = (x, y) => h[y * meta.cols + x];
    return (
      (g(c0, r0) * (1 - u) + g(c0 + 1, r0) * u) * (1 - v) +
      (g(c0, r0 + 1) * (1 - u) + g(c0 + 1, r0 + 1) * u) * v
    );
  };
  const first = mission.objectives.find((o) => o.primary);
  const poi = pois.find((p) => p.id === first.poi);
  const b = meta.bbox;
  const col = ((poi.lon - b.west) / (b.east - b.west)) * (meta.cols - 1);
  const row = ((b.north - poi.lat) / (b.north - b.south)) * (meta.rows - 1);
  // The survey grid is too coarse to hold the Blue Hole, so its crop is the published shape:
  // a round shaft about 320 m across and 125 m deep in a shallow reef.
  const hole = id === 'great-blue-hole';
  // The briefing depth, unless the dive opens somewhere else on a slope or canyon wall:
  // then the surveyed seabed at the first objective, so the Line agrees with where the fall ends.
  const seabed = -at(col, row);
  const stated = mission.briefing.depth_m;
  const agrees = hole || Math.abs(seabed - stated) <= Math.max(60, stated * 0.12);
  const depthM = Math.round(agrees ? stated : seabed);

  const width = WIDTH_M[id];
  const height = (width * ROWS) / COLS;
  const crop = [];
  for (let r = 0; r < ROWS; r++)
    for (let c = 0; c < COLS; c++) {
      if (hole) {
        const x = (c / (COLS - 1) - 0.5) * width;
        const z = (r / (ROWS - 1) - 0.5) * height;
        const reef = -6 + 4 * Math.sin(x / 41) * Math.cos(z / 37);
        const inside = 1 / (1 + Math.exp((Math.hypot(x, z) - 160) / 7));
        crop.push(reef * (1 - inside) - stated * inside);
        continue;
      }
      crop.push(
        at(
          col + ((c / (COLS - 1) - 0.5) * width) / meta.cellsize_m_x,
          row + ((r / (ROWS - 1) - 0.5) * height) / meta.cellsize_m_y,
        ),
      );
    }
  const lo = Math.min(...crop);
  const hi = Math.max(...crop);
  crop.forEach((v, i) => {
    bytes[index * COLS * ROWS + i] = Math.round(((v - lo) / Math.max(1e-6, hi - lo)) * 255);
  });
  const memorial = mission.briefing.memorial_note;
  sites.push({
    id,
    depthM,
    widthM: width,
    reliefM: Math.round(hi - lo),
    opensM: OPENS_M[id],
    // What the hull must stand: the stated depth in a mission, the deepest cell in a free dive.
    ratedM: [stated, Math.round(-meta.min_m)],
    ...(memorial ? { memorial } : {}),
  });
  console.log(id, { stated, seabed: Math.round(seabed), depthM, relief: Math.round(hi - lo) });
});
mkdirSync('data/line', { recursive: true });
writeFileSync(
  'data/line/sites.json',
  JSON.stringify({ cols: COLS, rows: ROWS, sites }, null, 2) + '\n',
);
writeFileSync('data/line/reliefs.bin', bytes);
