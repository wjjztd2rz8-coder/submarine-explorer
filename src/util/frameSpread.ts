/** How long frames took, as a tally, for the `?fps=1` report. */
const BIN_MS = 0.5;
const BINS = 500;

export class FrameSpread {
  private readonly bins = new Uint32Array(BINS);
  private frames = 0;
  private ms = 0;

  add(ms: number): void {
    this.bins[Math.min(BINS - 1, Math.floor(ms / BIN_MS))]!++;
    this.frames++;
    this.ms += ms;
  }

  /** The time that `share` of the frames stayed within (ms). */
  within(share: number): number {
    let seen = 0;
    for (let i = 0; i < BINS; i++) {
      seen += this.bins[i]!;
      if (seen >= share * this.frames) return (i + 0.5) * BIN_MS;
    }
    return BINS * BIN_MS;
  }

  /** Share of frames over `ms`, 0 to 1. */
  over(ms: number): number {
    let seen = 0;
    for (let i = Math.ceil(ms / BIN_MS); i < BINS; i++) seen += this.bins[i]!;
    return this.frames ? seen / this.frames : 0;
  }

  /** One line; `beatMs` is the screen's refresh. Drawn refreshes are counted, so uneven timers do not matter there. */
  line(beatMs: number): string {
    if (!this.frames) return 'no frames in a dive yet';
    const percent = (share: number): string => `${+(share * 100).toFixed(1)}%`;
    return [
      `${this.frames} frames in the dive`,
      `median ${+this.within(0.5).toFixed(1)} ms`,
      `95% within ${+this.within(0.95).toFixed(1)} ms`,
      `${percent(this.over(20))} over 20 ms`,
      `${percent(this.over(33.5))} over 33 ms`,
      beatMs &&
        `new picture on ${percent(Math.min(1, (this.frames * beatMs) / this.ms))} of refreshes`,
    ]
      .filter(Boolean)
      .join(' · ');
  }
}
