/**
 * The two marks a dive draws over the water, both quiet:
 *
 *   - a ring on the subject that can be recorded, with its name and how to do
 *     it; the ring closes while the control is held (pressing on it works too);
 *   - a short tick around the edge of the view for each answer to a ping that
 *     lies out of sight, pointing the way to turn. The objective's carries its
 *     distance.
 *
 * Pure DOM; the pings' own light is drawn in the scene (`render/Glints.ts`).
 */

import { Vector3, type Camera } from 'three';
import type { Answer } from '../game/Ping.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const RING_R = 30;
/** The box the ring is drawn in, wide enough for the swell as it closes. */
const RING_BOX = 100;
const TICKS = 5;
/** A press this close to the mark (px) is a press on the subject; dragging farther is looking around. */
const PRESS_R = 64;
const DRAG_PX = 18;

export interface MarkedSubject {
  position: Vector3;
  name: string;
  /** How to record it on the device in hand. */
  hint: string;
  /** The control is down on it. */
  pressed: boolean;
  progress: number;
}

interface Tick {
  root: HTMLDivElement;
  label: HTMLSpanElement;
}

/** Where a world point lies relative to the view: on screen (0..1), or the way to turn (radians, screen axes). */
export function locate(
  camera: Camera,
  point: { x: number; y: number; z: number },
  scratch = new Vector3(),
): { onScreen: boolean; x: number; y: number; angle: number } {
  const v = scratch.set(point.x, point.y, point.z).applyMatrix4(camera.matrixWorldInverse);
  const behind = v.z > 0;
  // Behind the lens there is no projection: point to the side, and down the middle for "turn around".
  const angle = behind
    ? Math.atan2(Math.max(0.3, v.z / Math.max(1, Math.abs(v.x))), v.x)
    : Math.atan2(-v.y, v.x);
  v.applyMatrix4(camera.projectionMatrix);
  const onScreen = !behind && Math.abs(v.x) < 0.94 && Math.abs(v.y) < 0.92;
  return { onScreen, x: (v.x + 1) / 2, y: (1 - v.y) / 2, angle };
}

export class FindMarks {
  readonly root: HTMLDivElement;
  private readonly mark: HTMLDivElement;
  private readonly name: HTMLElement;
  private readonly hint: HTMLElement;
  private readonly circles: SVGCircleElement[];
  private readonly arc: SVGCircleElement;
  private radius = RING_R;
  private readonly ticks: Tick[] = [];
  private readonly scratch = new Vector3();
  private hints = true;
  private closing = 0;
  private closed: Vector3 | null = null;
  /** Where the offered subject is drawn (CSS px); null when none is. */
  private at: { x: number; y: number } | null = null;
  private pointer: { id: number; x: number; y: number } | null = null;
  private readonly offs: Array<() => void> = [];

  /** @param onPress the view itself was pressed on the marked subject, or let go */
  constructor(
    private readonly onPress: (down: boolean) => void = () => {},
    view: HTMLElement | null = null,
    parent: HTMLElement = document.body,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'find-marks';
    this.root.setAttribute('aria-hidden', 'true');
    // Plain circles in whole pixels, one unit to the pixel, with no transform or filter of their own: Safari
    // drew the old ring's halves in two places. The mark as a whole moves as one layer (find.css).
    const ring = document.createElementNS(SVG_NS, 'svg');
    ring.setAttribute('class', 'find-ring');
    ring.setAttribute('width', String(RING_BOX));
    ring.setAttribute('height', String(RING_BOX));
    this.circles = ['shade', 'track', 'arc'].map((part) => {
      const c = document.createElementNS(SVG_NS, 'circle');
      c.setAttribute('class', `find-ring-${part}`);
      c.setAttribute('cx', String(RING_BOX / 2));
      c.setAttribute('cy', String(RING_BOX / 2));
      c.setAttribute('r', String(RING_R));
      return c;
    });
    this.arc = this.circles[2]!;
    ring.append(...this.circles);
    this.mark = document.createElement('div');
    this.mark.className = 'find-mark';
    this.mark.hidden = true;
    this.name = document.createElement('b');
    this.hint = document.createElement('span');
    this.mark.append(this.name, this.hint, ring);
    this.root.append(this.mark);
    for (let i = 0; i < TICKS; i++) {
      const root = document.createElement('div');
      root.className = 'find-tick';
      root.hidden = true;
      const label = document.createElement('span');
      root.append(label);
      this.root.append(root);
      this.ticks.push({ root, label });
    }
    parent.append(this.root);
    if (view) this.listen(view);
  }

  /** Pressing on the subject records it; the same press may still turn into a drag to look. */
  private listen(view: HTMLElement): void {
    const on = (type: string, fn: (e: PointerEvent) => void): void => {
      window.addEventListener(type, fn as EventListener, true);
      this.offs.push(() => window.removeEventListener(type, fn as EventListener, true));
    };
    on('pointerdown', (e) => {
      if (this.pointer || !this.at || e.target !== view || e.button > 0) return;
      // A locked pointer has no place of its own: it aims with the middle of the view.
      const locked = document.pointerLockElement != null;
      const x = locked ? window.innerWidth / 2 : e.clientX;
      const y = locked ? window.innerHeight / 2 : e.clientY;
      if (Math.hypot(x - this.at.x, y - this.at.y) > PRESS_R * (locked ? 3 : 1)) return;
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY };
      this.onPress(true);
    });
    on('pointermove', (e) => {
      const p = this.pointer;
      if (p?.id === e.pointerId && Math.hypot(e.clientX - p.x, e.clientY - p.y) > DRAG_PX)
        this.release();
    });
    for (const type of ['pointerup', 'pointercancel'])
      on(type, (e) => {
        if (this.pointer?.id === e.pointerId) this.release();
      });
  }

  private release(): void {
    if (!this.pointer) return;
    this.pointer = null;
    this.onPress(false);
  }

  /** Off in Realistic: the glints stay, the pointing does not. */
  setHints(on: boolean): void {
    this.hints = on;
  }

  setReducedMotion(on: boolean): void {
    this.root.dataset.reduceMotion = String(on);
  }

  /** The ring closes for good and fades where the find is. */
  complete(at: Vector3): void {
    this.closed = at.clone();
    this.closing = 0.9;
  }

  update(
    camera: Camera,
    dt: number,
    s: {
      visible: boolean;
      subject: MarkedSubject | null;
      answers: readonly Answer[];
      from: Vector3;
    },
  ): void {
    this.root.hidden = !s.visible;
    this.at = null;
    if (!s.visible) return this.release();
    const w = window.innerWidth;
    const h = window.innerHeight;

    this.closing = Math.max(0, this.closing - dt);
    const { subject } = s;
    const at = subject?.position ?? (this.closing > 0 ? this.closed : null);
    this.mark.hidden = !at;
    if (at) {
      const p = locate(camera, at, this.scratch);
      const tall = h > w;
      const side = Math.min(0.3, 100 / w);
      const x = Math.min(1 - side, Math.max(side, p.x)) * w;
      // On the subject wherever it is, short of the top edge (the words stand over the ring), the
      // guidance and the thumbs.
      const y = Math.min(tall ? 0.62 : 0.78, Math.max(0.17, p.y)) * h;
      this.at = subject && { x, y };
      const radius = subject ? RING_R : Math.round(RING_R + (0.9 - this.closing) * 15);
      this.mark.style.opacity = subject ? '1' : (this.closing / 0.9).toFixed(2);
      this.mark.style.transform = `translate3d(${Math.round(x)}px, ${Math.round(y)}px, 0)`;
      if (radius !== this.radius) {
        this.radius = radius;
        for (const c of this.circles) c.setAttribute('r', String(radius));
      }
      this.mark.classList.toggle('is-pressed', !!subject?.pressed);
      // A circle's outline begins at three o'clock; the dash is moved on three quarters to begin at the top.
      const length = 2 * Math.PI * radius;
      const drawn = length * (subject?.progress ?? 1);
      this.arc.setAttribute('stroke-dasharray', `${drawn} ${length - drawn}`);
      this.arc.setAttribute('stroke-dashoffset', String(-0.75 * length));
      for (const [el, text] of [
        [this.name, subject?.name ?? ''],
        [this.hint, subject?.hint ?? ''],
      ] as const)
        if (el.textContent !== text) el.textContent = text;
    }

    let n = 0;
    if (this.hints && !(s.subject && s.subject.progress > 0))
      for (const pass of [true, false])
        for (const a of s.answers) {
          if (n >= TICKS) break;
          if (a.objective !== pass || a.age < 0) continue;
          const p = locate(camera, a.position, this.scratch);
          if (p.onScreen) continue;
          const tick = this.ticks[n++]!;
          // An ellipse inside the frame: clear of the instruments, close to the eye.
          const x = w / 2 + Math.cos(p.angle) * w * 0.43;
          const y = h / 2 + Math.sin(p.angle) * h * (h > w ? 0.24 : 0.36);
          const fade = Math.min(1, a.age * 3, (a.lifeS - a.age) / 2);
          tick.root.hidden = false;
          tick.root.dataset.main = String(a.objective);
          tick.root.dataset.angle = p.angle.toFixed(3);
          tick.root.style.opacity = Math.max(0, fade * (a.objective ? 1 : 0.5)).toFixed(2);
          tick.root.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%)`;
          tick.root.style.setProperty('--turn', `${p.angle.toFixed(3)}rad`);
          const text = a.objective ? `${Math.round(this.distance(a, s.from) / 10) * 10} m` : '';
          if (tick.label.textContent !== text) tick.label.textContent = text;
        }
    for (; n < TICKS; n++) this.ticks[n]!.root.hidden = true;
  }

  private distance(a: Answer, from: Vector3): number {
    return Math.hypot(a.position.x - from.x, a.position.y - from.y, a.position.z - from.z);
  }

  dispose(): void {
    this.release();
    for (const off of this.offs.splice(0)) off();
    this.root.remove();
  }
}
