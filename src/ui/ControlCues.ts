/** The row of controls still to be learned: a key or button name, and what it does. */

import type { CueId } from '../game/ControlCues.js';
import { el } from './dom.js';
import { hudRegions } from './hudRegions.js';

export interface CueWords {
  /** "Press", "Hold", "Tap", or nothing. */
  verb: string;
  control: string;
  does: string;
}

export class ControlCuesView {
  readonly root = el('div', 'control-cues');
  private shown = '';

  constructor(parent: HTMLElement = hudRegions()) {
    this.root.hidden = true;
    this.root.setAttribute('role', 'status');
    parent.append(this.root);
  }

  show(ids: readonly CueId[], words: (id: CueId) => CueWords): void {
    const rows = ids.map((id) => ({ id, ...words(id) }));
    const key = JSON.stringify(rows);
    if (key === this.shown) return;
    this.shown = key;
    this.root.hidden = rows.length === 0;
    this.root.replaceChildren(
      ...rows.map(({ id, verb, control, does }) => {
        const row = el('div', 'control-cue');
        row.dataset.cue = id;
        row.append(`${verb} `, el('kbd', '', control), ` ${does}`);
        return row;
      }),
    );
  }

  dispose(): void {
    this.root.remove();
  }
}
