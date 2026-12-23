/** The dive sites as the Line and the Fall know them. Depths are where the sub ends up. */
import meta from '../../data/line/sites.json';
import { siteHook, siteName } from '../game/Tour.js';

export interface LineSite {
  id: string;
  name: string;
  hook: string;
  depthM: number;
  /** Where the dive opens (m): the fall ends here. In a mission, and in a free dive. */
  opensM: readonly [mission: number, free: number];
  /** What the hull has to stand, the same way. */
  ratedM: readonly [mission: number, free: number];
  /** Said on the way down to a wreck where people died. */
  memorial?: string | undefined;
}

export const LINE_SITES: readonly LineSite[] = meta.sites.map(
  ({ id, depthM, opensM, ratedM, memorial }) => ({
    id,
    name: siteName(id),
    hook: siteHook(id) ?? '',
    depthM,
    opensM: opensM as [number, number],
    ratedM: ratedM as [number, number],
    memorial,
  }),
);

export function lineSite(id: string | null | undefined): LineSite | null {
  return LINE_SITES.find((s) => s.id === id) ?? null;
}
