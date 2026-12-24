/**
 * An animal close up. The canvas behind the page draws it (`world/life/AnimalStage.ts`); this is the
 * page: its name, how big it is, a few facts, and the hand that turns it.
 */

import { RevealGestures, type RevealOrbitTarget } from '../app/systems/revealGestures.js';
import type { AnimalWords } from '../game/Animals.js';
import { el } from './dom.js';
import { FocusTrap } from './FocusTrap.js';

/** Under this an animal is shown beside a hand, over it beside a person (m). */
const HAND_UNDER_M = 0.46;
const HAND = { tallM: 0.19, view: '0 0 60 80', name: 'a hand', art: 'hand' } as const;
const PERSON = { tallM: 1.75, view: '0 0 34 100', name: 'a person', art: 'person' } as const;
/** Thick round strokes: enough to be known at any size. */
const ART = {
  hand: 'M17 40V14M28 38V7M39 38V9M49 42V18M9 60 4 40M17 46h32v14q0 12-12 12h-8q-9 0-14-10z',
  person: 'M17 24v28M17 27 7 34 6 52M17 27l10 7 1 18M17 52l-5 22v21M17 52l5 22v21M17 9v1',
} as const;
const FIGURE = { width: 300, height: 92, gap: 22 };
const TAP_PX = 8;

export interface CloseViewActions {
  /** Its outline, square on, nose to the right. */
  outline(id: string): Promise<HTMLCanvasElement | null>;
  onClose(): void;
}

export class CloseView {
  readonly root = el('div', 'close-view');
  readonly gestures: RevealGestures;
  private readonly stage = el('div', 'cv-stage');
  private readonly words = el('div', 'cv-words');
  private readonly hint = el('p', 'cv-hint', 'Drag to turn');
  private readonly trap: FocusTrap;
  private pressed: { x: number; y: number } | null = null;
  private opening = 0;
  /** How far the animal reaches from the middle of its place, for telling a tap beside it. */
  reach: { x: number; y: number } = { x: 0, y: 0 };

  constructor(private readonly actions: CloseViewActions) {
    this.root.hidden = true;
    this.root.tabIndex = -1;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.stage.setAttribute('role', 'img');
    this.hint.setAttribute('aria-hidden', 'true');
    const close = el('button', 'cv-close', 'Close');
    close.type = 'button';
    close.addEventListener('click', () => this.close());
    this.root.append(this.stage, this.words, this.hint, close);
    document.body.append(this.root);
    this.trap = new FocusTrap(this.root, { onEscape: () => this.close() });
    this.gestures = new RevealGestures(this.stage, () => this.isOpen);
    this.stage.addEventListener('pointerdown', (e) => {
      this.pressed = e.isPrimary ? { x: e.clientX, y: e.clientY } : null;
    });
    this.stage.addEventListener('pointerup', (e) => {
      const from = this.pressed;
      this.pressed = null;
      if (!from || Math.hypot(e.clientX - from.x, e.clientY - from.y) > TAP_PX) return;
      const { x, y, width, height } = this.slot;
      const dx = (e.clientX - x - width / 2) / Math.max(40, this.reach.x);
      const dy = (e.clientY - y - height / 2) / Math.max(40, this.reach.y);
      if (Math.hypot(dx, dy) > 1.1) this.close();
    });
  }

  get isOpen(): boolean {
    return this.trap.active;
  }

  /** Where the animal goes: what the words leave free. */
  get slot(): { x: number; y: number; width: number; height: number } {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const words = this.words.getBoundingClientRect();
    return words.left > w * 0.3
      ? { x: 24, y: 40, width: words.left - 48, height: h - 80 }
      : { x: 14, y: 52, width: w - 28, height: Math.max(80, words.top - 40) };
  }

  open(animal: AnimalWords): void {
    const token = ++this.opening;
    document.exitPointerLock?.();
    this.fill(animal, token);
    this.root.classList.remove('is-lit');
    this.hint.classList.remove('is-learned');
    this.words.scrollTop = 0;
    this.gestures.reset();
    this.trap.show();
    // Not a button: a held Space or the Enter that opened this must press nothing.
    this.root.focus({ preventScroll: true });
    document.body.classList.add('is-close-up');
  }

  /** The animal is drawn: let it through. */
  light(): void {
    this.root.classList.add('is-lit');
  }

  /** Once a frame. */
  turn(target: RevealOrbitTarget, dt: number): void {
    this.gestures.tick(dt);
    if (this.gestures.used) this.hint.classList.add('is-learned');
    if (this.gestures.pending) this.gestures.flush(target);
  }

  close(): void {
    if (!this.isOpen) return;
    this.opening++;
    // First, or the control that opened this could not take the focus back.
    document.body.classList.remove('is-close-up');
    this.trap.hide();
    this.actions.onClose();
  }

  dispose(): void {
    this.close();
    this.gestures.dispose();
    this.trap.dispose();
    this.root.remove();
  }

  private fill(a: AnimalWords, token: number): void {
    const title = el('h2', 'cv-name', a.name);
    title.id = 'cv-name';
    this.root.setAttribute('aria-labelledby', title.id);
    this.stage.setAttribute('aria-label', `${a.name}, moving. Drag to turn it.`);
    this.words.replaceChildren(title, el('p', 'cv-latin', a.latin));
    const measures = el('dl', 'cv-measures');
    for (const row of [a.size, a.place])
      if (row) {
        const pair = el('div');
        pair.append(el('dt', undefined, row.label), el('dd', undefined, row.text));
        measures.append(pair);
      }
    if (a.size?.lengthM) this.words.append(this.figure(a, a.size.lengthM, token));
    if (measures.childElementCount) this.words.append(measures);
    const [first, ...rest] = a.facts;
    if (first) this.words.append(el('p', 'cv-lead', first));
    for (const fact of rest) this.words.append(el('p', 'cv-fact', fact));
    if (a.source) {
      const link = el('a', undefined, a.source.title);
      link.href = a.source.url;
      link.target = '_blank';
      link.rel = 'noopener noreferrer';
      const p = el('p', 'cv-source', 'Source: ');
      p.append(link);
      this.words.append(p);
    }
  }

  /** The animal's own outline beside a hand or a person, both to one scale. */
  private figure(a: AnimalWords, lengthM: number, token: number): HTMLElement {
    const other = lengthM < HAND_UNDER_M ? HAND : PERSON;
    const box = el('div', 'cv-size');
    box.setAttribute('role', 'img');
    box.setAttribute('aria-label', `Its size next to ${other.name}`);
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    svg.setAttribute('viewBox', other.view);
    svg.setAttribute('class', `cv-${other.art}`);
    path.setAttribute('d', ART[other.art]);
    svg.append(path);
    void this.actions.outline(a.id).then((shape) => {
      if (!shape || token !== this.opening) return;
      const { width: w, height: h } = shape;
      // A jelly is measured across its bell, everything else along its longest side.
      const across = a.size?.label === 'Bell diameter' ? w : Math.max(w, h);
      const [, , vw, vh] = other.view.split(' ').map(Number) as [number, number, number, number];
      const otherW = (other.tallM * vw) / vh;
      const wide = (w / across) * lengthM;
      const tall = (h / across) * lengthM;
      const px = Math.min(
        (FIGURE.width - FIGURE.gap) / (wide + otherW),
        FIGURE.height / Math.max(tall, other.tallM),
      );
      shape.style.width = `${Math.max(3, wide * px)}px`;
      shape.style.height = `${Math.max(2, tall * px)}px`;
      svg.style.width = `${otherW * px}px`;
      svg.style.height = `${other.tallM * px}px`;
      box.append(shape, svg);
    });
    return box;
  }
}
