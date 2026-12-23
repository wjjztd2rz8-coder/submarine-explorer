/**
 * The Fall: from the surface down the line to a site, while the site loads behind the water.
 *
 * The controller owns time, input and the camera. It starts on the picture the Line left, runs on the
 * ocean stage, and for the last hundred metres hands over to the real scene: the game's descent system
 * (`app/systems/descent.ts`) reads `height`, `settle` and `oceanAlpha` and draws the site underneath.
 */
import * as THREE from 'three';
import type { EventBus } from '../core/EventBus.js';
import { clamp, clamp01, smoothstep } from '../util/math.js';
import { FallScreen } from '../ui/FallScreen.js';
import { waterColour } from './daylight.js';
import { FallCurve, fallShape, shownSpeed } from './fallCurve.js';
import { chooseMilestones, loadMilestones, type TimedMilestone } from './milestones.js';
import { distanceForSpan, OCEAN_FOV } from './OceanView.js';
import { LINE_SUB_SCALE, STAGE_YAW, SUB_DRAFT_M, type OceanStage } from './OceanStage.js';

export interface FallOptions {
  site: { id: string; name: string; depthM: number };
  /** Where the dive opens (m). */
  endM: number;
  /** Been here before: the short version. */
  repeat: boolean;
  /** Reduced motion: a still frame that darkens. */
  calm: boolean;
  /** Said near the end at wrecks where people died. */
  memorial?: string | undefined;
  /** From the Line: the depth and height of water it was showing. Absent on a direct entry. */
  from?: { depthM: number; spanM: number } | undefined;
  /** First fall ever: say what the controls are. */
  first: boolean;
}

/** The game's camera seen from the sub, with the sub's heading taken out. */
export interface ArrivalView {
  /** Where the fall ends (m, positive down). */
  depthM: number;
  position: THREE.Vector3;
  quaternion: THREE.Quaternion;
  fov: number;
}

const SEEN_KEY = 'bathyline.milestones.v1';
const HELD_KEYS = new Set(['Space', 'ArrowDown', 'KeyS', 'ControlLeft', 'ControlRight', 'KeyC']);
const LOOK_KEYS: Record<string, readonly [number, number]> = {
  ArrowLeft: [-1, 0],
  KeyA: [-1, 0],
  ArrowRight: [1, 0],
  KeyD: [1, 0],
  ArrowUp: [0, 1],
  KeyW: [0, 1],
};
/** Seconds the ocean and the real site overlap. */
const CROSSFADE_S = 1.5;
const SKIP_S = 0.35;
/** A passing line starts early, so its depth and the readout agree while it is being read. */
const PASS_LEAD_S = 1.5;
const FASTER = 3.2;
const DEG = Math.PI / 180;

/** Camera keys round the boat: seconds share of the ocean phase, azimuth off the stern, elevation, distance. */
const SHOTS: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 128, -17, 62],
  [0.2, 104, -13, 50],
  [0.34, 70, -4, 50],
  [0.5, 40, 10, 58],
  // The middle of the dark: one small lit thing in a great deal of nothing.
  [0.68, 20, 28, 124],
  [0.86, 62, 8, 50],
];

export class Fall {
  active = true;
  readonly curve: FallCurve;
  readonly screen: FallScreen;
  /** Seconds along the curve. */
  t = 0;
  /** Seconds since the start, whatever the curve is doing. */
  private clock = 0;
  private readonly preroll: number;
  private rate = 1;
  private hold = 0;
  private skipAt: number | null = null;
  private skipBlack = 0;
  private arrival: ArrivalView | null = null;
  private arrivalAt = 0;
  private depthError = 0;
  private milestones: TimedMilestone[] = [];
  private nextMilestone = 0;
  private lastReport = -1;
  private lastDepth = 0;
  private readonly held = new Set<string>();
  private pointer: { id: number; x: number; y: number; at: number; moved: boolean } | null = null;
  private padDown = true;
  /** Player's look, on top of the authored camera. */
  private readonly look = { az: 0, el: 0, goalAz: 0, goalEl: 0 };
  private readonly disposers: Array<() => void> = [];
  private readonly relative = new THREE.Vector3();
  private readonly shotPosition = new THREE.Vector3();
  private readonly shotRotation = new THREE.Quaternion();
  private readonly helper = new THREE.PerspectiveCamera();
  private readonly turn = new THREE.Quaternion();
  private readonly goal = { position: new THREE.Vector3(), rotation: new THREE.Quaternion() };

  constructor(
    private readonly stage: OceanStage,
    private readonly bus: EventBus,
    private readonly options: FallOptions,
  ) {
    const { site, endM, repeat, calm, from } = options;
    this.curve = new FallCurve(endM, fallShape(endM, options));
    // Coming up from deep on the Line takes a moment; coming from nowhere, the dark opens.
    this.preroll = calm ? 0.8 : from ? (from.depthM > 900 ? 2.6 : 1.7) : 0.9;
    this.t = -this.preroll * (repeat ? 0.8 : 1);
    this.screen = new FallScreen({
      name: site.name,
      depthM: site.depthM,
      memorial: repeat ? undefined : options.memorial,
      shallow: this.shallow,
      hint: options.first,
      onSkip: () => this.skip(),
      onKeyDown: (e) => this.onKeyDown(e),
    });
    if (stage.sub) stage.sub.yaw = STAGE_YAW;
    this.listen();
    void loadMilestones().then((all) => {
      const seen = readSeen();
      const slow = repeat ? 3 : 3.7;
      const last = this.curve.approachAt - (options.memorial && !repeat ? 8 : 1.4);
      this.milestones = chooseMilestones(
        all,
        (d) => this.curve.timeAt(d),
        { startS: Math.max(this.t + 0.5, repeat ? 1 : 4.6), endS: last, maxDepthM: endM - 20 },
        slow,
        seen,
      );
      this.nextMilestone = 0;
      writeSeen(seen, this.milestones);
    });
    bus.emit('descent:start', { site: site.id, toDepthM: site.depthM });
  }

  private get shallow(): boolean {
    return this.options.endM < 200;
  }

  // ------------------------------------------------------------ what the game reads

  get siteId(): string {
    return this.options.site.id;
  }
  get depthM(): number {
    return this.lastDepth;
  }
  /** The site is built: the fall may end. */
  get ready(): boolean {
    return this.arrival !== null;
  }
  /** Nothing of the real scene shows yet. */
  get covers(): boolean {
    return this.active && (this.skipBlack >= 1 || this.t < this.curve.approachAt || !this.arrival);
  }
  /** How much of the ocean still lies over the real scene. */
  get oceanAlpha(): number {
    if (!this.arrival) return 1;
    const over = this.curve.shape.approachS < 4 ? 2.2 : CROSSFADE_S;
    return 1 - smoothstep(0, 1, (this.t - this.curve.approachAt) / over);
  }
  /** Black over everything, for a skip. */
  get blackout(): number {
    return this.skipBlack;
  }
  /** Metres above the arrival pose. */
  get height(): number {
    return this.options.calm ? 0 : this.curve.heightAt(this.t);
  }
  /** Turn round the boat that is still to be undone: azimuth and elevation in radians. */
  settle(out: { az: number; el: number }): typeof out {
    const left =
      1 - smoothstep(0, 1, (this.t - this.curve.approachAt) / this.curve.shape.approachS);
    const authored = this.options.calm ? 0 : left;
    const closing = 1 - smoothstep(0.55, 1, 1 - left);
    out.az = 24 * DEG * authored + this.look.az * closing;
    // In shallow water there is no room above the boat to look down from.
    out.el = (this.shallow ? 0 : 21 * DEG) * authored + this.look.el * closing;
    return out;
  }

  /** The site has loaded and its opening picture is known. */
  arrive(view: ArrivalView): void {
    this.arrival = view;
    this.arrivalAt = this.t;
    this.depthError = view.depthM - this.options.endM;
  }

  skip(): void {
    if (!this.active || this.skipAt !== null) return;
    this.skipAt = this.clock;
    this.screen.quiet();
  }

  // ------------------------------------------------------------ frame

  /** Advance time and everything on the stage. */
  update(rawDt: number): void {
    // Building the site can hold a frame up; the fall waits rather than jumps.
    const dt = Math.min(rawDt, 1 / 24);
    this.clock += dt;
    this.readPad(dt);
    this.advance(dt);
    const { curve, options } = this;
    const t = Math.max(0, this.t);
    const correction =
      this.arrival && curve.approachAt > this.arrivalAt
        ? this.depthError *
          smoothstep(0, 1, (this.t - this.arrivalAt) / (curve.approachAt - this.arrivalAt))
        : this.arrival
          ? this.depthError
          : 0;
    const depth = Math.max(this.lastDepth, curve.depthAt(t) + correction);
    const speed = dt > 0 ? (depth - this.lastDepth) / dt : 0;
    this.lastDepth = depth;

    const f = this.stage.view.frame;
    const calm = options.calm;
    const dive = smoothstep(0, 1, (this.t + this.preroll * 0.75) / (this.preroll * 0.75 + 0.5));
    f.origin = SUB_DRAFT_M + depth;
    f.fall = calm ? 1 : dive;
    f.flow = calm ? depth * 0.03 : curve.flowAt(t);
    f.speed = calm ? 3 : shownSpeed(speed) * Math.sign(speed);
    f.lamps = smoothstep(190, 420, depth) + smoothstep(8, 40, depth) * 0.25;
    f.lamps = Math.min(1, f.lamps);
    f.stir = clamp01(0.35 + shownSpeed(speed) / 120);
    f.line = 0.62 + 0.38 * dive;
    f.calm = calm;
    f.veil = options.from ? 0 : 1 - smoothstep(0, 0.9, this.clock);
    this.stage.view.veilColor.setHex(0x01050a);
    this.stage.view.lineTop = -7;
    this.aim(dt, dive);
    const sub = this.stage.sub;
    if (sub) {
      sub.yaw = STAGE_YAW;
      sub.lit = smoothstep(curve.approachAt - 2.2, curve.approachAt + 0.4, this.t);
      sub.group.position.set(0, 0, 0);
      sub.group.scale.setScalar(options.from ? LINE_SUB_SCALE + (1 - LINE_SUB_SCALE) * dive : 1);
    }
    const settle = this.t > curve.approachAt ? 0 : 1;
    this.stage.update(dt, {
      flowAt: calm || this.shallow ? undefined : (d) => curve.flowAt(curve.timeAt(d)),
      tilt: calm ? 0 : -0.17 * smoothstep(0, 3, this.t) * this.tiltLeft() * settle,
      sway: calm ? 0 : Math.sin(this.clock * 0.7) * 0.025 * this.tiltLeft(),
    });

    this.report(depth, speed);
    this.screen.update(dt, {
      depthM: depth,
      progress: this.t / curve.seconds,
      seconds: this.clock - this.preroll,
      fast: this.hold,
      leaving: this.t > curve.approachAt + curve.shape.approachS * 0.62 || this.skipAt !== null,
      light: waterColour(depth).b / 0.64,
      memorial: this.t > curve.approachAt - 5 && this.t < curve.approachAt + 0.4,
      waiting: !this.arrival && this.t > curve.approachAt - 0.8,
    });
    if (this.t >= curve.seconds && this.arrival) this.finish();
  }

  /** The nose comes level before the real boat, which hangs level, takes its place. */
  private tiltLeft(): number {
    return 1 - smoothstep(this.curve.approachAt - 2.6, this.curve.approachAt - 0.2, this.t);
  }

  private advance(dt: number): void {
    const { curve } = this;
    if (this.skipAt !== null) {
      this.skipBlack = Math.min(1, this.skipBlack + dt / SKIP_S);
      if (this.skipBlack >= 1 && this.arrival) {
        this.t = curve.seconds;
        this.lastDepth = this.arrival.depthM;
      }
      return;
    }
    const pressed =
      [...this.held].some((k) => HELD_KEYS.has(k)) ||
      (!!this.pointer && !this.pointer.moved && this.clock - this.pointer.at > 0.16) ||
      this.padFast;
    this.hold += ((pressed ? 1 : 0) - this.hold) * (1 - Math.exp(-dt * 5));
    const inApproach = this.t > curve.approachAt;
    let rate = 1 + this.hold * ((inApproach ? 1.9 : FASTER) - 1);
    if (this.t < 0) rate = 1;
    // Still loading: ease towards the last of the dark and hang there, never stop dead.
    if (!this.arrival) rate = Math.min(rate, Math.max(0, (curve.approachAt - 0.25 - this.t) / 2.4));
    this.rate = rate < this.rate ? Math.max(rate, this.rate - dt * 6) : rate;
    if (!this.arrival) this.t = Math.min(this.t + dt * this.rate, curve.approachAt - 0.05);
    else this.t += dt * this.rate;
  }

  private aim(dt: number, dive: number): void {
    const { look, curve, options, stage } = this;
    const { camera, frame } = stage.view;
    for (const code of this.held) {
      const k = LOOK_KEYS[code];
      if (k) this.turnBy(k[0] * dt * 1.5, k[1] * dt * 1.1);
    }
    const ease = 1 - Math.exp(-dt * 7);
    look.az += (look.goalAz - look.az) * ease;
    look.el += (look.goalEl - look.el) * ease;

    const portrait = camera.aspect < 1;
    const share = options.calm ? 0.45 : clamp01(this.t / Math.max(1, curve.approachAt));
    const shot = shotAt(share);
    const az = shot[0] * DEG + look.az;
    const el = clamp(shot[1] * DEG + look.el, -70 * DEG, 78 * DEG);
    const distance = shot[2] * (portrait ? 1.42 : 1);
    this.shotPosition.set(
      Math.sin(az) * Math.cos(el) * distance,
      Math.sin(el) * distance,
      Math.cos(az) * Math.cos(el) * distance,
    );
    // The boat sits a little high, so there is water to fall into.
    this.helper.position.copy(this.shotPosition);
    this.helper.up.set(0, 1, 0);
    this.helper.lookAt(0, -distance * 0.07, 0);
    this.shotRotation.copy(this.helper.quaternion);
    let fov = OCEAN_FOV;

    // The last seconds of the ocean settle on exactly what the game's camera will show.
    if (this.arrival) {
      const blend = smoothstep(curve.approachAt - 3.6, curve.approachAt - 0.05, this.t);
      if (blend > 0) {
        const turned = this.settle({ az: 0, el: 0 });
        const goal = applySettle(this.arrival, turned, this.goal, this.turn);
        const from = this.shotPosition.length();
        const to = goal.position.length();
        this.shotPosition.normalize().lerp(this.relative.copy(goal.position).normalize(), blend);
        this.shotPosition.normalize().multiplyScalar(from + (to - from) * blend);
        this.shotRotation.slerp(goal.rotation, blend);
        fov += (this.arrival.fov - fov) * blend;
      }
    }

    // Once under, the picture stays under.
    if (this.lastDepth > 3) {
      const ceiling = this.lastDepth + SUB_DRAFT_M - 4 * smoothstep(3, 9, this.lastDepth);
      this.shotPosition.y = Math.min(this.shotPosition.y, ceiling);
    }

    // Boat frame to stage frame: undo nothing, just turn by the boat's heading there.
    this.turn.setFromAxisAngle(UP, -STAGE_YAW);
    this.shotPosition.applyQuaternion(this.turn);
    this.shotRotation.premultiply(this.turn);

    const from = options.from;
    if (from && dive < 1) {
      // Rise from wherever the Line was, then move in on the boat.
      const rise = smoothstep(0, 1, clamp01(1 + this.t / this.preroll) * 1.15);
      const wide = distanceForSpan(from.spanM);
      const near = this.shotPosition.length();
      const reach = wide * (near / wide) ** dive;
      this.relative.set(0, 0, 1).lerp(this.shotPosition.normalize(), dive).normalize();
      camera.position.copy(this.relative).multiplyScalar(reach);
      camera.position.y += -(from.depthM - SUB_DRAFT_M) * (1 - rise);
      camera.quaternion.identity().slerp(this.shotRotation, dive);
      frame.reach = reach;
    } else {
      camera.position.copy(this.shotPosition);
      camera.quaternion.copy(this.shotRotation);
      frame.reach = camera.position.length();
    }
    if (Math.abs(camera.fov - fov) > 1e-3) {
      camera.fov = fov;
      camera.updateProjectionMatrix();
    }
  }

  private report(depth: number, speed: number): void {
    if (this.clock - this.lastReport >= 0.1) {
      this.lastReport = this.clock;
      this.bus.emit('descent:depth', {
        depthM: depth,
        speed01: clamp01(speed / Math.max(1, this.curve.topSpeed)),
      });
    }
    if (this.skipAt !== null) return;
    const next = this.milestones[this.nextMilestone];
    if (!next || this.t < next.at - PASS_LEAD_S) return;
    this.nextMilestone++;
    // Falling fast, or loaded late: what has gone by has gone by.
    const following = this.milestones[this.nextMilestone];
    if (following && this.t >= following.at - PASS_LEAD_S) return;
    this.bus.emit('descent:milestone', { id: next.milestone.id, depthM: next.milestone.depth_m });
    this.screen.pass(next.milestone, this.nextMilestone % 2 === 0 ? 'left' : 'right');
  }

  private finish(): void {
    if (!this.active) return;
    this.active = false;
    this.releaseHeldKeys();
    this.screen.leave(this.skipBlack);
    for (const d of this.disposers.splice(0)) d();
    this.bus.emit('descent:arrive', { site: this.siteId });
  }

  // ------------------------------------------------------------ input

  private turnBy(az: number, el: number): void {
    this.look.goalAz = clamp(this.look.goalAz + az, -Math.PI, Math.PI);
    this.look.goalEl = clamp(this.look.goalEl + el, -1.3, 1.3);
  }

  private onKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (!e.repeat) this.skip();
    } else if (HELD_KEYS.has(e.code) || LOOK_KEYS[e.code]) this.held.add(e.code);
    else return;
    e.preventDefault();
    e.stopPropagation();
  }

  private padFast = false;
  private readPad(dt: number): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    this.padFast = !!pad && !!(pad.buttons[0]?.pressed || pad.buttons[7]?.pressed);
    if (!pad) return;
    const dead = (v: number | undefined): number => (Math.abs(v ?? 0) > 0.18 ? v! : 0);
    this.turnBy(dead(pad.axes[2]) * dt * 1.8, -dead(pad.axes[3]) * dt * 1.3);
    const skip = !!(pad.buttons[1]?.pressed || pad.buttons[9]?.pressed);
    // A button already down when the fall began belongs to the menu.
    if (skip && !this.padDown) this.skip();
    this.padDown = skip;
  }

  private listen(): void {
    const { root } = this.screen;
    const on = <K extends keyof WindowEventMap>(
      target: Window | HTMLElement,
      type: K,
      handler: (e: WindowEventMap[K]) => void,
    ): void => {
      target.addEventListener(type, handler as EventListener);
      this.disposers.push(() => target.removeEventListener(type, handler as EventListener));
    };
    on(root, 'pointerdown', (e) => {
      if (this.pointer || (e.target as HTMLElement).closest('button')) return;
      this.pointer = { id: e.pointerId, x: e.clientX, y: e.clientY, at: this.clock, moved: false };
    });
    on(window, 'pointermove', (e) => {
      const p = this.pointer;
      if (!p || p.id !== e.pointerId) return;
      const dx = e.clientX - p.x;
      const dy = e.clientY - p.y;
      if (!p.moved && Math.hypot(dx, dy) < 9) return;
      p.moved = true;
      p.x = e.clientX;
      p.y = e.clientY;
      this.turnBy(-dx * 0.0052, dy * 0.0042);
    });
    const up = (e: PointerEvent): void => {
      if (this.pointer?.id === e.pointerId) this.pointer = null;
    };
    on(window, 'pointerup', up);
    on(window, 'pointercancel', up);
    on(window, 'keyup', (e) => void this.held.delete(e.code));
    on(window, 'blur', () => {
      this.held.clear();
      this.pointer = null;
    });
  }

  /** A key still held at the handover must be pressed again before it steers the boat. */
  private releaseHeldKeys(): void {
    const waiting = new Set(this.held);
    if (!waiting.size) return;
    const swallow = (e: KeyboardEvent): void => {
      if (!waiting.has(e.code)) return;
      if (e.type === 'keyup') waiting.delete(e.code);
      else e.stopImmediatePropagation();
      if (waiting.size) return;
      window.removeEventListener('keydown', swallow, true);
      window.removeEventListener('keyup', swallow, true);
    };
    window.addEventListener('keydown', swallow, true);
    window.addEventListener('keyup', swallow, true);
  }

  dispose(): void {
    this.active = false;
    for (const d of this.disposers.splice(0)) d();
    this.screen.dispose();
  }
}

const UP = new THREE.Vector3(0, 1, 0);
const TILT = new THREE.Quaternion();
const RIGHT = new THREE.Vector3(1, 0, 0);

/** Turn a camera round the boat. `az` swings it to the boat's right, `el` lifts it. */
export function applySettle<T extends { position: THREE.Vector3; rotation: THREE.Quaternion }>(
  view: { position: THREE.Vector3; quaternion: THREE.Quaternion },
  turned: { az: number; el: number },
  out: T,
  scratch = new THREE.Quaternion(),
): T {
  scratch.setFromAxisAngle(UP, turned.az).multiply(TILT.setFromAxisAngle(RIGHT, -turned.el));
  out.position.copy(view.position).applyQuaternion(scratch);
  out.rotation.copy(view.quaternion).premultiply(scratch);
  return out;
}

function shotAt(share: number): [number, number, number] {
  let i = 0;
  while (i < SHOTS.length - 2 && share > SHOTS[i + 1]![0]) i++;
  const a = SHOTS[i]!;
  const b = SHOTS[i + 1]!;
  const k = clamp01((share - a[0]) / (b[0] - a[0]));
  const s = k * k * (3 - 2 * k);
  return [a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s, a[3] + (b[3] - a[3]) * s];
}

function readSeen(): Set<string> {
  try {
    const raw = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown;
    return new Set(Array.isArray(raw) ? raw.filter((x) => typeof x === 'string') : []);
  } catch {
    return new Set();
  }
}
function writeSeen(seen: ReadonlySet<string>, now: readonly TimedMilestone[]): void {
  try {
    const next = [...seen, ...now.map((m) => m.milestone.id)];
    localStorage.setItem(SEEN_KEY, JSON.stringify([...new Set(next)].slice(-80)));
  } catch {
    /* optional */
  }
}
