/**
 * Is a slow rhythm our doing? macOS slows a covered window to 30 frames a second and less, with little
 * for the page to do; drawing less then only makes the picture worse. A machine that can do no more than
 * 30 shows the same gaps. The difference is when the work is done: so soon after some of the slow frames
 * we ask whether the page and the graphics card have finished, well inside one refresh of the screen.
 */
import { screenRate } from './frameClock.js';

/** A frame longer than this many refreshes is a slow one. */
const SLOW = 1.7;
/** Work done within this share of a refresh would have made the next one. */
const IN_TIME = 0.75;
const REMEMBERED = 12;
const ENOUGH = 5;
const MOSTLY = 0.7;

export class SpareTime {
  private answers: boolean[] = [];
  private asking = false;

  /** Slow frames keep coming although their work is long done: something else holds the picture back. */
  get heldBack(): boolean {
    const { answers } = this;
    return answers.length >= ENOUGH && answers.filter(Boolean).length >= answers.length * MOSTLY;
  }

  note(inTime: boolean): void {
    this.answers.push(inTime);
    if (this.answers.length > REMEMBERED) this.answers.shift();
  }

  /** After drawing a frame that began at `began` (`performance.now()`) and came `gapMs` after the last. */
  ask(gl: WebGL2RenderingContext | null, gapMs: number, began: number): void {
    const beat = screenRate.intervalMs;
    if (!beat) return;
    if (gapMs < beat * SLOW) {
      // In rhythm again: what was true of the slow spell is over.
      this.answers.shift();
      return;
    }
    if (this.asking || !gl?.fenceSync) return;
    const left = began + beat * IN_TIME - performance.now();
    if (left <= 0) return this.note(false);
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    if (!fence) return;
    gl.flush();
    this.asking = true;
    setTimeout(() => {
      this.asking = false;
      const done = gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED;
      gl.deleteSync(fence);
      // Asked too late, a yes means nothing.
      if (!done || performance.now() < began + beat) this.note(done);
    }, left);
  }
}
