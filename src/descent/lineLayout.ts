/** Where things go on the Line. Pure: screen pixels from depths, no DOM. */

export type Side = 'left' | 'right';

export interface PlacedLabel {
  side: Side;
  /** Vertical distance (px) from the true depth to the label. The leader line bridges it. */
  shift: number;
}

/**
 * Sites alternate sides down the line. Where neighbours on one side would still collide (three sites
 * lie within 35 m of each other near 750 m) the labels spread apart around their true depths; the
 * marks on the line never move.
 */
export function placeLabels(
  depths: readonly number[],
  pxPerM: number,
  heightPx: number,
  firstSide: Side = 'right',
): PlacedLabel[] {
  const order = depths.map((_, i) => i).sort((a, b) => depths[a]! - depths[b]!);
  const out: PlacedLabel[] = depths.map(() => ({ side: firstSide, shift: 0 }));
  for (const [rank, i] of order.entries())
    out[i]!.side = rank % 2 === 0 ? firstSide : firstSide === 'right' ? 'left' : 'right';
  for (const side of ['left', 'right'] as const) {
    // Merge colliding labels into clusters, each centred on the mean of its true positions.
    const clusters: Array<{ ids: number[]; top: number }> = [];
    const ideal = (i: number): number => depths[i]! * pxPerM;
    const settle = (ids: number[]): { ids: number[]; top: number } => ({
      ids,
      top: ids.reduce((sum, id, k) => sum + ideal(id) - k * heightPx, 0) / ids.length,
    });
    for (const i of order.filter((id) => out[id]!.side === side)) {
      let next = settle([i]);
      for (
        let last = clusters[clusters.length - 1];
        last && last.top + last.ids.length * heightPx > next.top;
        last = clusters[clusters.length - 1]
      ) {
        clusters.pop();
        next = settle([...last.ids, ...next.ids]);
      }
      clusters.push(next);
    }
    for (const c of clusters)
      c.ids.forEach((id, k) => {
        out[id]!.shift = c.top + k * heightPx - ideal(id);
      });
  }
  return out;
}

export interface Block {
  side: Side;
  top: number;
  bottom: number;
}

/**
 * Fit extra captions into the free water: each takes whichever side is clear at its depth, or is left
 * out. `apartPx` keeps the captions themselves from crowding, whichever side they are on. Earlier
 * entries win.
 */
export function placeCaptions(
  captions: ReadonlyArray<{ y: number }>,
  taken: readonly Block[],
  heightPx: number,
  gapPx: number,
  apartPx = 0,
): Array<Side | null> {
  const blocks = [...taken];
  let last = -Infinity;
  return captions.map(({ y }) => {
    if (y - last < apartPx) return null;
    for (const side of ['left', 'right'] as const) {
      const top = y - heightPx / 2;
      const bottom = y + heightPx / 2;
      if (blocks.some((b) => b.side === side && b.top < bottom + gapPx && b.bottom > top - gapPx))
        continue;
      blocks.push({ side, top, bottom });
      last = y;
      return side;
    }
    return null;
  });
}
