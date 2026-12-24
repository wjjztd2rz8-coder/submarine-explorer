/**
 * The way up: the water brightens round the boat, the depth runs back to nothing, and the closing
 * screen opens on the light. With reduced motion it is a plain fade.
 */
import { el } from './dom.js';

const RISE_S = 3;
const CALM_S = 0.9;

export class Ascent {
  private readonly root = el('div', 'ascent');
  private readonly water = el('div', 'ascent-water');
  private readonly specks = el('div', 'ascent-specks');
  private readonly depth = el('p', 'ascent-depth');
  private from = 0;
  private t = 0;
  private seconds = RISE_S;
  private done: (() => void) | null = null;
  private text = '';
  /** Metres under the surface, for the sound. */
  depthM = 0;

  constructor(parent: HTMLElement = document.body) {
    this.root.hidden = true;
    this.root.setAttribute('aria-hidden', 'true');
    this.water.append(el('i', 'ascent-rays'));
    this.root.append(this.water, this.specks, this.depth);
    parent.append(this.root);
  }

  get rising(): boolean {
    return this.done !== null;
  }
  /** Rising, or at the top with the closing screen over it. */
  get shown(): boolean {
    return !this.root.hidden;
  }

  rise(fromM: number, calm: boolean, done: () => void): void {
    this.from = this.depthM = Math.max(0, fromM);
    this.t = 0;
    this.seconds = calm ? CALM_S : RISE_S;
    this.done = done;
    this.root.classList.toggle('is-calm', calm);
    this.root.classList.remove('is-up', 'is-clearing');
    this.root.hidden = false;
    this.draw();
  }

  update(dt: number): void {
    if (!this.done) return;
    // A slow frame on the way in must not eat the whole ascent.
    this.t = Math.min(1, this.t + Math.min(dt, 0.05) / this.seconds);
    this.draw();
    if (this.t < 1) return;
    const done = this.done;
    this.done = null;
    this.root.classList.add('is-up');
    done();
  }

  private draw(): void {
    const e = this.t < 0.5 ? 4 * this.t ** 3 : 1 - (-2 * this.t + 2) ** 3 / 2;
    this.depthM = this.from * (1 - e);
    const veil = this.root.classList.contains('is-calm') ? 1 : 0.22;
    this.root.style.opacity = Math.min(1, this.t / veil).toFixed(3);
    this.water.style.transform = `translate3d(0, ${((e - 1) * 75).toFixed(2)}%, 0)`;
    this.specks.style.transform = `translate3d(0, ${((e - 1) * 66).toFixed(2)}%, 0)`;
    const text = `${Math.round(this.depthM).toLocaleString('en-US')} m`;
    if (text !== this.text) this.depth.textContent = this.text = text;
  }

  /** Back down to the dive. */
  clear(): void {
    this.done = null;
    if (this.root.hidden) return;
    this.root.hidden = true;
  }

  dispose(): void {
    this.done = null;
    this.root.remove();
  }
}
