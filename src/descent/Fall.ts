/**
 * The Fall: from the surface down the line to a site, while the site loads behind the water.
 *
 * The controller owns time and the camera; the player can only skip it. It starts on the picture the Line left, runs on the
 * ocean stage, and for the last hundred metres hands over to the real scene: the game's descent system
 * (`app/systems/descent.ts`) reads `height`, `settle` and `oceanAlpha` and draws the site underneath.
 */
import * as THREE from 'three';
import type { EventBus } from '../core/EventBus.js';
import { clamp01, smoothstep } from '../util/math.js';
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
/** Seconds the ocean and the real site overlap. */
const CROSSFADE_S = 1.2;
const SKIP_S = 0.35;
/** A passing line starts early, so its depth and the readout agree while it is being read. */
const PASS_LEAD_S = 1.5;
const DEG = Math.PI / 180;

/**
 * The one shot of the fall: share of the ocean phase, azimuth off the stern, elevation, distance. It
 * turns one way only, from under the bow at the surface to the stern, where the dive's own view is.
 */
const SHOT: ReadonlyArray<readonly [number, number, number, number]> = [
  [0, 122, -15, 60],
  [0.3, 94, -6, 54],
  [0.65, 58, 8, 68],
  [1, 34, 15, 58],
];
/** Seconds before the site shows in which the shot closes on the dive's own view. */
const CLOSING_S = 3;
const CLOSING_SHALLOW_S = 1.8;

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
  private skipAt: number | null = null;
  private skipBlack = 0;
  private arrival: ArrivalView | null = null;
  private arrivalAt = 0;
  private depthError = 0;
  private milestones: TimedMilestone[] = [];
  private nextMilestone = 0;
  private lastDepth = 0;
  private padDown = true;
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
      onSkip: () => this.skip(),
      onKeyDown: (e) => this.onKeyDown(e),
    });
    if (stage.sub) stage.sub.yaw = STAGE_YAW;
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
    return 1 - smoothstep(0, 1, (this.t - this.curve.approachAt) / CROSSFADE_S);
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
    out.az = 14 * DEG * authored;
    // In shallow water there is no room above the boat to look down from.
    out.el = (this.shallow ? 0 : 5 * DEG) * authored;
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
    this.readPad();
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
    this.aim(dive);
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
    });

    this.report(depth, speed);
    this.screen.update(dt, {
      depthM: depth,
      progress: this.t / curve.seconds,
      seconds: this.clock - this.preroll,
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

  private get closingS(): number {
    return this.shallow ? CLOSING_SHALLOW_S : CLOSING_S;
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
    // Still loading: ease towards the last of the open water and hang there, never stop dead. The shot
    // only closes on the site's own view once that is known, so it never has to jump to it.
    const last = curve.approachAt - this.closingS;
    const rate = this.arrival ? 1 : clamp01((last - this.t) / 2.4);
    this.rate = rate < this.rate ? rate : Math.min(rate, this.rate + dt * 0.8);
    this.t += dt * this.rate;
  }

  private aim(dive: number): void {
    const { curve, options, stage } = this;
    const { camera, frame } = stage.view;
    const portrait = camera.aspect < 1;
    const share = options.calm ? 0.45 : clamp01(this.t / Math.max(1, curve.approachAt));
    const shot = shotAt(share);
    const az = shot[0] * DEG;
    const el = shot[1] * DEG;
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
      const blend = smoothstep(curve.approachAt - this.closingS, curve.approachAt, this.t);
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
    this.bus.emit('descent:depth', {
      depthM: depth,
      speed01: clamp01(speed / Math.max(1, this.curve.topSpeed)),
    });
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
    this.screen.leave(this.skipBlack);
    this.bus.emit('descent:arrive', { site: this.siteId });
  }

  // ------------------------------------------------------------ input

  private onKeyDown(e: KeyboardEvent): void {
    if (e.code === 'Enter' || e.code === 'NumpadEnter') {
      if (!e.repeat) this.skip();
      e.preventDefault();
    } else if (e.ctrlKey || e.metaKey || e.altKey) return;
    // Nothing steers on the way down.
    else if (/^(Arrow|Space|Page)/.test(e.code)) e.preventDefault();
    e.stopPropagation();
  }

  private readPad(): void {
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (!pad) return;
    const skip = !!(pad.buttons[1]?.pressed || pad.buttons[9]?.pressed);
    // A button already down when the fall began belongs to the menu.
    if (skip && !this.padDown) this.skip();
    this.padDown = skip;
  }

  dispose(): void {
    this.active = false;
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

/** The shot at a share of the ocean phase: a smooth curve through the keys that never stops between them. */
function shotAt(share: number): [number, number, number] {
  const slope = (k: number, c: 1 | 2 | 3): number => {
    const a = SHOT[k - 1];
    const b = SHOT[k + 1];
    return a && b ? (b[c] - a[c]) / (b[0] - a[0]) : 0;
  };
  let i = 0;
  while (i < SHOT.length - 2 && share > SHOT[i + 1]![0]) i++;
  const a = SHOT[i]!;
  const b = SHOT[i + 1]!;
  const h = b[0] - a[0];
  const s = clamp01((share - a[0]) / h);
  const at = (c: 1 | 2 | 3): number =>
    a[c] * (1 + 2 * s) * (1 - s) ** 2 +
    slope(i, c) * h * s * (1 - s) ** 2 +
    b[c] * s * s * (3 - 2 * s) +
    slope(i + 1, c) * h * s * s * (s - 1);
  return [at(1), at(2), at(3)];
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
