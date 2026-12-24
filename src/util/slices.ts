/**
 * Long builds without long frames. A builder stays an ordinary function; the few slow loops inside it
 * are written as generators and called through `sliced`.
 *
 * Normally `sliced` just runs its loop to the end. Under `inSlices` it hands the unfinished loop to the
 * caller instead, which works through it between frames, keeps the result and starts the builder again:
 * the second time that loop's result is simply there. So a builder run this way must give the same
 * answers each time (they are all seeded), and a sliced loop must not draw from the builder's own
 * random stream. What a builder keeps for later in a cache of its own is made in one go, with `whole`,
 * or given a `key`: a rerun finds it in the cache and never asks for its steps again.
 */
import type { Pause } from './pace.js';

export type Steps<T> = Generator<void, T, void>;

class Unfinished {
  constructor(
    readonly steps: Steps<unknown>,
    readonly key?: string,
  ) {}
}

let run: { done: unknown[]; next: number; kept: Map<string, unknown> } | null = null;

export function runThrough<T>(work: Steps<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** `copy` gives each rerun its own result, as callers go on to move and paint what they get. */
export function sliced<T>(steps: () => Steps<T>, copy: (value: T) => T, key?: string): T {
  if (run && key !== undefined) {
    if (run.kept.has(key)) return copy(run.kept.get(key) as T);
    throw new Unfinished(steps(), key);
  }
  if (run) {
    if (run.next < run.done.length) return copy(run.done[run.next++] as T);
    throw new Unfinished(steps());
  }
  return runThrough(steps());
}

/** Do `work` in one go, whatever loops it holds. */
export function whole<T>(work: () => T): T {
  const outer = run;
  run = null;
  try {
    return work();
  } finally {
    run = outer;
  }
}

/** Run `build`, awaiting `pause` between the steps of its sliced loops. */
export async function inSlices<T>(build: () => T, pause: Pause): Promise<T> {
  const done: unknown[] = [];
  const kept = new Map<string, unknown>();
  for (;;) {
    let work: Steps<unknown>;
    let key: string | undefined;
    run = { done, next: 0, kept };
    try {
      const built = build();
      if (run.next === done.length) return built;
      throw new Error('it took other steps when started again');
    } catch (reason) {
      if (!(reason instanceof Unfinished)) {
        if (!done.length) throw reason;
        // Better a late frame than a missing wreck.
        console.warn('[slices] built in one go instead:', reason);
        return whole(build);
      }
      work = reason.steps;
      key = reason.key;
    } finally {
      run = null;
    }
    for (;;) {
      const step = work.next();
      if (step.done) {
        if (key === undefined) done.push(step.value);
        else kept.set(key, step.value);
        break;
      }
      const wait = pause();
      if (wait) await wait;
    }
    const wait = pause();
    if (wait) await wait;
  }
}
