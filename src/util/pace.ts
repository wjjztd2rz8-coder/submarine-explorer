/** Awaited between two pieces of long work; resolves at once until this frame's share is used up. */
export type Pause = () => Promise<void> | undefined;

/**
 * Spread long work over frames so the picture keeps moving. Each frame draws first, then the work
 * gets `budgetMs`.
 */
export function pacer(budgetMs = 6): Pause {
  let until = performance.now() + budgetMs;
  return () => {
    if (performance.now() < until) return undefined;
    return new Promise((done) => {
      let resumed = false;
      const resume = (): void => {
        if (resumed) return;
        resumed = true;
        window.clearTimeout(fallback);
        until = performance.now() + budgetMs;
        done();
      };
      // Frames stop in a hidden tab; the work should not.
      const fallback = window.setTimeout(resume, 200);
      requestAnimationFrame(() => window.setTimeout(resume, 0));
    });
  };
}
