/**
 * The two marks a dive draws over the water, both quiet:
 *
 *   - a hairline ring on the subject that closes while it is being recorded;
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
const RING_LEN = 2 * Math.PI * RING_R;
const TICKS = 5;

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
  private readonly ring: SVGSVGElement;
  private readonly arc: SVGCircleElement;
  private readonly ticks: Tick[] = [];
  private readonly scratch = new Vector3();
  private hints = true;
  private closing = 0;
  private closed: Vector3 | null = null;

  constructor(parent: HTMLElement = document.body) {
    this.root = document.createElement('div');
    this.root.className = 'find-marks';
    this.root.setAttribute('aria-hidden', 'true');
    const size = (RING_R + 6) * 2;
    this.ring = document.createElementNS(SVG_NS, 'svg');
    this.ring.setAttribute('class', 'find-ring');
    this.ring.setAttribute('viewBox', `${-size / 2} ${-size / 2} ${size} ${size}`);
    this.arc = document.createElementNS(SVG_NS, 'circle');
    const track = document.createElementNS(SVG_NS, 'circle');
    track.setAttribute('class', 'find-ring-track');
    this.arc.setAttribute('class', 'find-ring-arc');
    for (const c of [track, this.arc]) {
      c.setAttribute('r', String(RING_R));
      this.ring.append(c);
    }
    this.arc.setAttribute('transform', 'rotate(-90)');
    this.arc.setAttribute('stroke-dasharray', String(RING_LEN));
    this.ring.style.display = 'none';
    this.root.append(this.ring);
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
      recording: { position: Vector3; progress: number } | null;
      answers: readonly Answer[];
      from: Vector3;
    },
  ): void {
    this.root.hidden = !s.visible;
    if (!s.visible) return;
    const w = window.innerWidth;
    const h = window.innerHeight;

    this.closing = Math.max(0, this.closing - dt);
    const at = s.recording?.position ?? (this.closing > 0 ? this.closed : null);
    if (at) {
      const p = locate(camera, at, this.scratch);
      const x = Math.min(0.92, Math.max(0.08, p.x)) * w;
      const y = Math.min(0.84, Math.max(0.16, p.y)) * h;
      const progress = s.recording?.progress ?? 1;
      const swell = s.recording ? 1 : 1 + (0.9 - this.closing) * 0.5;
      this.ring.style.display = '';
      this.ring.style.opacity = s.recording ? '1' : (this.closing / 0.9).toFixed(2);
      this.ring.style.transform = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px) translate(-50%, -50%) scale(${swell.toFixed(3)})`;
      this.arc.setAttribute('stroke-dashoffset', (RING_LEN * (1 - progress)).toFixed(1));
    } else this.ring.style.display = 'none';

    let n = 0;
    if (this.hints && !s.recording)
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
    this.root.remove();
  }
}
