/**
 * Is a slow rhythm our doing? macOS shows a covered window 30 times a second or less, and a battery saver
 * may do the same; a smaller picture then helps nobody. How fast the card finishes does not tell, since it
 * is clocked down meanwhile. What tells is a refresh that nothing was drawn in: after it a slow machine
 * has its breath back and the next refresh comes at once, while a page that is held back waits as long as
 * ever. So when drawing seems too slow, leave out a few refreshes, well apart, and look at what follows.
 */

/** In refreshes of the screen: a gap this short is the screen's own, from this long on it is a slow one. */
const QUICK = 1.4;
const SLOW = 1.6;
const PROOFS = 4;
/** Of the last four, this many must be slow for the page to be held back. */
const HELD = 3;
/** Slower than this, a machine has pictures queued up: it takes some empty refreshes to clear them. */
const QUEUED = 3.5;
const MOST_EMPTY = 3;
const APART_MS = 250;
const RECHECK_MS = 1000;
/** What was seen of a slow machine this long ago says nothing about now. */
const STALE_MS = 10_000;
/** A gap this long is a hidden tab or a pause. */
const AWAY_MS = 1000;
/** This many quick refreshes in a row end a held spell. */
const OVER = 6;

export class HeldBack {
  /** The game thinks its pictures come too slowly; without that nothing is left out. */
  suspect = false;
  /** After each refresh without drawing: did the next one come slowly? */
  private proofs: boolean[] = [];
  private proofAt = 0;
  private at = 0;
  private empty = false;
  /** Refreshes left out in a row for one answer. */
  private inARow = 0;
  private quick = 0;
  private quickSince = false;

  /** `held`: something outside slows the page. `free`: the machine itself is slow. `null`: not known. */
  get verdict(): 'held' | 'free' | null {
    if (this.proofs.length < PROOFS) return null;
    if (this.proofs.filter(Boolean).length >= HELD) return 'held';
    return this.at - this.proofAt < STALE_MS ? 'free' : null;
  }

  /** Every refresh, drawn or not. True: draw nothing in this one, to see how the next comes. */
  refresh(nowMs: number, beatMs: number): boolean {
    const gap = nowMs - this.at;
    const beats = gap / beatMs;
    this.at = nowMs;
    if (gap > AWAY_MS) {
      this.empty = false;
      return false;
    }
    if (this.empty && beats > QUEUED && this.suspect && this.inARow < MOST_EMPTY) {
      this.inARow++;
      return true;
    }
    if (this.empty && (beats < QUICK || beats > SLOW)) {
      this.proofs.push(beats > SLOW);
      if (this.proofs.length > PROOFS) this.proofs.shift();
      this.proofAt = nowMs;
      this.quickSince = false;
    }
    const wasEmpty = this.empty;
    this.empty = false;
    if (beats < QUICK) this.quickSince = true;
    this.quick = beats < QUICK ? this.quick + 1 : 0;
    if (this.quick >= OVER && this.verdict === 'held') this.proofs = [];
    if (!this.suspect || wasEmpty || beats < SLOW) return false;
    const { verdict } = this;
    // Once known to be held, only an uneven rhythm is a reason to ask again.
    const ask = verdict === null || (verdict === 'held' && this.quickSince);
    this.inARow = 1;
    return ask && nowMs - this.proofAt >= (verdict ? RECHECK_MS : APART_MS);
  }

  /** Know nothing. */
  reset(): void {
    this.proofs = [];
    this.at = this.proofAt = this.quick = 0;
    this.suspect = this.empty = this.quickSince = false;
  }

  /** The refresh just reported was not drawn. */
  left(): void {
    this.empty = true;
  }
}
