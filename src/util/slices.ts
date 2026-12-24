/**
 * Long builds without long frames. A builder stays an ordinary function; the few slow loops inside it
 * are written as generators and called through `sliced`.
 *
 * Normally `sliced` just runs its loop to the end. Under `inSlices` it hands the unfinished loop to the
 * caller instead, which works through it between frames, keeps the result and starts the builder again:
 * the second time that loop's result is simply there. So a builder run this way must give the same
 * answers each time (they are all seeded), and a sliced loop must not draw from the builder's own
 * random stream.
 */
import type { Pause } from './pace.js';

export type Steps<T> = Generator<void, T, void>;

class Unfinished {
  constructor(readonly steps: Steps<unknown>) {}
}

let run: { done: unknown[]; next: number } | null = null;

export function runThrough<T>(work: Steps<T>): T {
  for (;;) {
    const step = work.next();
    if (step.done) return step.value;
  }
}

/** `copy` gives each rerun its own result, as callers go on to move and paint what they get. */
export function sliced<T>(steps: () => Steps<T>, copy: (value: T) => T): T {
  if (run) {
    if (run.next < run.done.length) return copy(run.done[run.next++] as T);
    throw new Unfinished(steps());
  }
  return runThrough(steps());
}

/** Run `build`, awaiting `pause` between the steps of its sliced loops. */
export async function inSlices<T>(build: () => T, pause: Pause): Promise<T> {
  const done: unknown[] = [];
  for (;;) {
    let work: Steps<unknown>;
    run = { done, next: 0 };
    try {
      return build();
    } catch (reason) {
      if (!(reason instanceof Unfinished)) throw reason;
      work = reason.steps;
    } finally {
      run = null;
    }
    for (;;) {
      const step = work.next();
      if (step.done) {
        done.push(step.value);
        break;
      }
      const wait = pause();
      if (wait) await wait;
    }
    const wait = pause();
    if (wait) await wait;
  }
}
