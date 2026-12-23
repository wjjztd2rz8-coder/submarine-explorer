/** The words over a fall: how deep, what is passing, where it ends. Nothing here needs reading. */
import type { Milestone } from '../descent/milestones.js';
import { clamp01, smoothstep } from '../util/math.js';
import { el } from './dom.js';
import { FocusTrap } from './FocusTrap.js';

export interface FallScreenOptions {
  name: string;
  depthM: number;
  memorial?: string | undefined;
  /** Near the surface the boat rides high in the picture, so its name goes below. */
  shallow?: boolean;
  hint: boolean;
  onSkip(): void;
  onKeyDown(e: KeyboardEvent): void;
}

export interface FallScreenFrame {
  depthM: number;
  progress: number;
  seconds: number;
  /** 0..1 falling faster. */
  fast: number;
  /** Control is near: the words clear. */
  leaving: boolean;
  /** 0..1 daylight, so type can sit back in the dark. */
  light: number;
  memorial: boolean;
  waiting: boolean;
}

/** How long a passing line stays readable (s). */
const PASS_S = 4.6;

export class FallScreen {
  readonly root = el('div', 'fall');
  private readonly depth = el('strong');
  private readonly place = el('div', 'fall-place');
  private readonly memorial = el('p', 'fall-memorial');
  private readonly hint = el('p', 'fall-hint', 'Hold to fall faster. Drag to look around.');
  private readonly skipButton = el('button', 'fall-skip', 'Skip');
  private readonly passing: Array<{ root: HTMLElement; age: number }> = [];
  private readonly trap: FocusTrap;
  private lastText = '';
  private quieted = false;
  /** Once something passes, how to fall has been said. */
  private told = false;

  constructor(
    private readonly options: FallScreenOptions,
    parent: HTMLElement = document.body,
  ) {
    const { root, place } = this;
    root.setAttribute('role', 'region');
    root.setAttribute('aria-label', `Falling to ${options.name}`);
    const readout = el('p', 'fall-depth');
    readout.setAttribute('aria-hidden', 'true');
    readout.append(this.depth);
    place.append(
      el('span', undefined, 'Falling to'),
      el('strong', undefined, options.name),
      el('span', undefined, `${Math.round(options.depthM).toLocaleString('en-US')} m`),
    );
    this.memorial.textContent = options.memorial ?? '';
    root.classList.toggle('is-shallow', !!options.shallow);
    this.hint.hidden = !options.hint;
    this.skipButton.type = 'button';
    this.skipButton.addEventListener('click', options.onSkip);
    root.append(readout, place, this.memorial, this.hint, this.skipButton);
    parent.append(root);
    this.trap = new FocusTrap(root, { onEscape: options.onSkip, onKeyDown: options.onKeyDown });
    this.trap.activate();
  }

  /** A true thing at this depth goes by: up from below, slow where it can be read, then gone. */
  pass(m: Milestone, side: 'left' | 'right'): void {
    if (this.quieted) return;
    this.told = true;
    const root = el('p', `fall-pass is-${side}`);
    root.append(
      el('span', 'fall-pass-depth', `${Math.round(m.depth_m).toLocaleString('en-US')} m`),
      el('strong', undefined, m.title),
      el('span', undefined, m.line),
    );
    this.root.append(root);
    this.passing.push({ root, age: 0 });
  }

  /** Skipped: no more words. */
  quiet(): void {
    this.quieted = true;
  }

  update(dt: number, f: FallScreenFrame): void {
    const text = `${Math.round(f.depthM).toLocaleString('en-US')} m`;
    if (text !== this.lastText) this.depth.textContent = this.lastText = text;
    const { root } = this;
    root.classList.toggle('is-leaving', f.leaving);
    root.classList.toggle('is-fast', f.fast > 0.5);
    root.classList.toggle('is-waiting', f.waiting);
    root.classList.toggle('is-dark', f.light < 0.2);
    this.place.classList.toggle('is-shown', f.seconds > 0.3 && f.seconds < 4.2 && f.fast < 0.5);
    this.hint.classList.toggle('is-shown', f.seconds > 1.6 && f.seconds < 9 && !this.told);
    this.memorial.classList.toggle(
      'is-shown',
      f.memorial && !!this.options.memorial && !this.quieted,
    );
    for (const p of [...this.passing]) {
      p.age += dt * (1 + f.fast * 1.4);
      const x = p.age / PASS_S;
      if (x >= 1 || this.quieted) {
        p.root.remove();
        this.passing.splice(this.passing.indexOf(p), 1);
        continue;
      }
      // Fast in, nearly still in the middle, fast out.
      const c = x * 2 - 1;
      const y = -(0.09 * c + 0.52 * c ** 5) * (window.innerWidth < 720 ? 0.5 : 1);
      p.root.style.transform = `translate3d(0, ${(y * 100).toFixed(2)}vh, 0)`;
      p.root.style.opacity = String(
        clamp01(smoothstep(0.07, 0.22, x) * (1 - smoothstep(0.84, 1, x))),
      );
    }
  }

  /** The dive is on. A skip lifts its dark; otherwise there is nothing left to see. */
  leave(dark: number): void {
    this.trap.deactivate();
    this.root.inert = true;
    this.root.classList.add('is-over');
    if (dark > 0) this.root.classList.add('is-lifting');
    window.setTimeout(() => this.dispose(), 700);
  }

  set dark(value: number) {
    this.root.style.setProperty('--dark', value.toFixed(3));
  }

  dispose(): void {
    this.trap.dispose();
    this.root.remove();
  }
}
