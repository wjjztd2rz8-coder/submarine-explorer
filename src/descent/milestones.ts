/** True things on the way down. Content lives in `data/milestones.json`; this only reads and picks. */
import { fetchContentJson } from '../game/ContentPath.js';
import { publicUrl } from '../util/publicUrl.js';

const KINDS = ['record', 'creature', 'physics', 'history', 'scale'] as const;

export interface Milestone {
  id: string;
  depth_m: number;
  title: string;
  line: string;
  kind: (typeof KINDS)[number];
  source: string;
}

/** Keep only well-formed entries, shallowest first. Never throws: a bad entry is simply not shown. */
export function parseMilestones(raw: unknown): Milestone[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  return raw
    .filter((m): m is Milestone => {
      if (typeof m !== 'object' || m === null) return false;
      const e = m as Record<string, unknown>;
      const text = (k: string): boolean =>
        typeof e[k] === 'string' && (e[k] as string).trim() !== '';
      if (!text('id') || !text('title') || !text('line') || !text('source')) return false;
      if (typeof e.depth_m !== 'number' || !(e.depth_m > 0) || e.depth_m > 11000) return false;
      if (!(KINDS as readonly unknown[]).includes(e.kind) || seen.has(e.id as string)) return false;
      seen.add(e.id as string);
      return true;
    })
    .sort((a, b) => a.depth_m - b.depth_m);
}

let pending: Promise<Milestone[]> | null = null;
export function loadMilestones(): Promise<Milestone[]> {
  return (pending ??= fetchContentJson(publicUrl('/data/milestones.json')).then(parseMilestones));
}

export interface TimedMilestone {
  milestone: Milestone;
  /** Seconds into the fall at which its depth is reached. */
  at: number;
}

/**
 * Choose which milestones a fall can carry. Time matters, not depth: each needs `gapS` to be read, and
 * the set should cover the whole trip, so split the trip into equal slots and take the entry nearest
 * the middle of each, changing kind where there is a choice. `seen` entries give way to new ones, so
 * a second fall tells you other things.
 */
export function chooseMilestones(
  all: readonly Milestone[],
  timeAt: (depthM: number) => number,
  window: { startS: number; endS: number; maxDepthM: number },
  gapS = 3.8,
  seen: ReadonlySet<string> = new Set(),
): TimedMilestone[] {
  const usable = all
    .filter((m) => m.depth_m < window.maxDepthM)
    .map((milestone) => ({ milestone, at: timeAt(milestone.depth_m) }))
    .filter((t) => t.at >= window.startS && t.at <= window.endS);
  const slots = Math.floor((window.endS - window.startS) / gapS);
  const chosen: TimedMilestone[] = [];
  for (let i = 0; i < slots; i++) {
    const middle = window.startS + (i + 0.5) * gapS;
    const previous = chosen[chosen.length - 1];
    const score = (t: TimedMilestone): number =>
      Math.abs(t.at - middle) +
      (seen.has(t.milestone.id) ? gapS : 0) +
      (previous?.milestone.kind === t.milestone.kind ? gapS * 0.3 : 0);
    const best = usable
      .filter(
        (t) =>
          Math.abs(t.at - middle) <= gapS * 0.75 &&
          (!previous || t.at - previous.at >= gapS * 0.85),
      )
      .sort((a, b) => score(a) - score(b))[0];
    if (best && best !== previous) chosen.push(best);
  }
  return chosen;
}
