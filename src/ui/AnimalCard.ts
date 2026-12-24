/**
 * After an animal is scanned: its name, one line, and a way to see it close. It stands where the
 * guidance does, asks nothing, and goes by itself.
 */

import type { AnimalWords } from '../game/Animals.js';
import { el } from './dom.js';
import { hudRegions } from './hudRegions.js';

const SHOWN_S = 9;

export class AnimalCard {
  readonly root = el('div', 'animal-card');
  private readonly name = el('b', 'animal-card-name');
  private readonly line = el('span', 'animal-card-line');
  private readonly button = el('button', 'animal-card-btn');
  private id: string | null = null;
  private left = 0;

  constructor(onLook: (id: string) => void, key: string) {
    this.root.hidden = true;
    const words = el('div', 'animal-card-words');
    words.setAttribute('role', 'status');
    words.append(this.name, this.line);
    this.button.type = 'button';
    // The stylesheet leaves the key out on touch.
    const hint = el('kbd', undefined, key);
    hint.setAttribute('aria-hidden', 'true');
    this.button.append(el('span', undefined, 'Look closer'), hint);
    this.button.addEventListener('click', () => {
      // Space is ballast: it must not press this again.
      this.button.blur();
      if (this.id) onLook(this.id);
    });
    this.root.append(words, this.button);
    hudRegions().append(this.root);
  }

  /** The animal on offer now. */
  get offered(): string | null {
    return this.root.hidden ? null : this.id;
  }

  show(words: AnimalWords): void {
    this.id = words.id;
    this.left = SHOWN_S;
    this.name.textContent = words.name;
    this.line.textContent = words.line;
  }

  /** @param clear nothing more important wants the place */
  update(dt: number, clear: boolean): void {
    if (!this.id) return;
    if (clear) this.left -= dt;
    if (this.left <= 0) this.drop();
    else if (this.root.hidden === clear) this.root.hidden = !clear;
  }

  drop(): void {
    this.id = null;
    this.root.hidden = true;
  }

  dispose(): void {
    this.root.remove();
  }
}
