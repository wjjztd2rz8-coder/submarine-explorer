/**
 * What the boat did on this dive: how deep it was and where the ground was, once a second, and the
 * moment of each find. The share picture and the closing screen draw it.
 */
const SIZE = 1024;

export interface TraceFind {
  poiId: string;
  atS: number;
  depthM: number;
}

export class DiveTrace {
  readonly depthM = new Float32Array(SIZE);
  readonly groundM = new Float32Array(SIZE);
  readonly finds: TraceFind[] = [];
  count = 0;
  /** Seconds between samples. Doubles when the dive outlasts the store, which then thins itself. */
  stepS = 1;
  private clock = 0;

  get seconds(): number {
    return this.clock;
  }

  reset(): void {
    this.count = this.clock = this.finds.length = 0;
    this.stepS = 1;
  }

  /** Every frame of play. Depths are positive metres. */
  record(dt: number, depthM: number, groundM: number): void {
    this.clock += dt;
    if (this.clock < this.count * this.stepS) return;
    if (this.count === SIZE) {
      for (let i = 0; i < SIZE / 2; i++) {
        this.depthM[i] = this.depthM[i * 2]!;
        this.groundM[i] = this.groundM[i * 2]!;
      }
      this.count = SIZE / 2;
      this.stepS *= 2;
    }
    this.depthM[this.count] = depthM;
    this.groundM[this.count] = groundM;
    this.count++;
  }

  find(poiId: string, depthM: number): void {
    if (!this.finds.some((f) => f.poiId === poiId))
      this.finds.push({ poiId, atS: this.clock, depthM });
  }
}

/** The dive of this page. */
export const diveTrace = new DiveTrace();
