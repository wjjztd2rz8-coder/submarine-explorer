/**
 * Who lives where. Each animal hangs at a depth inside its recorded range, so the order you meet them
 * in, on the Line and in the Fall, is the order they live in. Models are the game's own species
 * (`world/life`); here they drift, they do not simulate.
 */
import * as THREE from 'three';
import { SPECIES_BY_ID } from '../world/life/catalogue.js';
import {
  createSpeciesMesh,
  disposeSpeciesMesh,
  type SpeciesMesh,
} from '../world/life/speciesMesh.js';
import type { GraphicsTier } from '../core/Config.js';
import { smoothstep } from '../util/math.js';
import type { Pause } from '../util/pace.js';
import { inSlices } from '../util/slices.js';
import { daylight, waterColour } from './daylight.js';
import type { OceanView } from './OceanView.js';

export interface Drifter {
  species: string;
  depthM: number;
  /** -1..1 across the screen as you come upon it; on the Line it is on its way across. */
  x: number;
  /** Length on the Line, as a fraction of the screen height. Not to scale: the depth is. */
  size: number;
  /** Heading as you come upon it: 1 swims right, -1 left. */
  heading: 1 | -1;
  /** Distance from the sub in the Fall (m), and its length there. */
  away: number;
  length: number;
  /** A shoal or swarm. */
  count?: number;
  spread?: number;
}

/** Only the boat's spill reaches a deep jelly in the Fall: its skin is lifted so it still reads. */
const DEEP_LIFT = 9;
/** How far below the eye the home picture's water is as dark and blue as behind its animals (m). */
const HAZE_BELOW_M = 170;

export const DRIFTERS: readonly Drifter[] = [
  { species: 'sea-lion', depthM: 62, x: -0.52, size: 0.07, heading: 1, away: 30, length: 5 },
  { species: 'humpback-whale', depthM: 168, x: 0.5, size: 0.3, heading: -1, away: 62, length: 34 },
  { species: 'blue-shark', depthM: 290, x: -0.44, size: 0.12, heading: 1, away: 34, length: 8 },
  {
    species: 'pacific-hake',
    depthM: 420,
    x: 0.36,
    size: 0.035,
    heading: -1,
    away: 34,
    length: 2,
    count: 26,
    spread: 7,
  },
  { species: 'comb-jelly', depthM: 560, x: -0.74, size: 0.07, heading: 1, away: 22, length: 3.4 },
  { species: 'giant-squid', depthM: 625, x: -0.66, size: 0.34, heading: 1, away: 44, length: 26 },
  { species: 'nanomia', depthM: 610, x: 0.8, size: 0.26, heading: 1, away: 24, length: 15 },
  { species: 'vampire-squid', depthM: 860, x: 0.66, size: 0.1, heading: -1, away: 20, length: 4.5 },
  { species: 'sperm-whale', depthM: 1215, x: -0.72, size: 0.44, heading: 1, away: 56, length: 42 },
  { species: 'atolla', depthM: 1430, x: 0.46, size: 0.1, heading: 1, away: 16, length: 10.3 },
  { species: 'atolla', depthM: 1780, x: -0.6, size: 0.06, heading: 1, away: 22, length: 7.8 },
  { species: 'comb-jelly', depthM: 1240, x: 0.72, size: 0.05, heading: -1, away: 24, length: 3 },
  { species: 'atolla', depthM: 2400, x: 0.5, size: 0.13, heading: -1, away: 14, length: 11.3 },
  {
    species: 'dumbo-octopus',
    depthM: 3450,
    x: 0.42,
    size: 0.12,
    heading: -1,
    away: 18,
    length: 4.6,
  },
  { species: 'atolla', depthM: 3240, x: -0.36, size: 0.08, heading: 1, away: 19, length: 9.4 },
  { species: 'rattail', depthM: 4600, x: -0.42, size: 0.1, heading: 1, away: 18, length: 5 },
  { species: 'dumbo-octopus', depthM: 5700, x: -0.3, size: 0.1, heading: 1, away: 20, length: 4.4 },
  {
    species: 'mariana-snailfish',
    depthM: 7650,
    x: 0.36,
    size: 0.1,
    heading: -1,
    away: 15,
    length: 3.6,
  },
  {
    species: 'hadal-amphipod',
    depthM: 9200,
    x: -0.3,
    size: 0.026,
    heading: 1,
    away: 16,
    length: 1,
    count: 18,
    spread: 6,
  },
  {
    species: 'hadal-amphipod',
    depthM: 10830,
    x: 0.24,
    size: 0.02,
    heading: -1,
    away: 14,
    length: 1,
    count: 24,
    spread: 8,
  },
];

interface Placed {
  def: Drifter;
  mesh: SpeciesMesh;
  offsets: Float32Array;
  /** Model length in world metres, to turn a wanted length into a scale. */
  unit: number;
  /** Jellies and the like hang upright and go where the water goes. */
  drifts: boolean;
  /** A squid travels fins first, its arms streaming behind (rad). */
  astern: number;
  /** Half of what it covers across and up, in its own lengths. */
  reach: { across: number; up: number };
  /** On the Line: metres from the middle, and which way it is going. */
  x: number;
  heading: 1 | -1;
  /** It has been given a place, on the Line or in the Fall. */
  settled: boolean;
  /** In the Fall: came too late, or would still be about when the site shows. */
  missed: boolean;
}

/** How fast they cross the Line, in screen heights a second. */
const PACE: Record<string, number> = {
  'sea-lion': 0.055,
  'humpback-whale': 0.042,
  'blue-shark': 0.045,
  'sperm-whale': 0.042,
  'mariana-snailfish': 0.02,
};
const SWIM = 0.03;
/** Things nearer than the line go by a little faster than the scroll. */
const PARALLAX = 1.18;
/** Swimmers show a little of their face or their back, not a flat side (rad). */
const LEAN = 0.3;
/** Whales and seals beat flat flukes: a little more of the back shows them (rad). */
const ROLL = 0.38;
/** Spacing in a shoal, in lengths. */
const SHOAL = 1.6;
const DRIFT = 0.011;
/** Beyond this far above or below (m), nothing passed in the Fall can be in the picture. */
const FALL_REACH_M = 130;
const UPRIGHT = ['medusa', 'comb', 'siphonophore', 'vampire', 'octopus', 'dumbo'];

/** What the Fall knows of the water going by; null on the Line. */
export interface Passing {
  flowAt?: ((depthM: number) => number) | undefined;
  flowEnd?: number | undefined;
}

export class Creatures {
  readonly group = new THREE.Group();
  private readonly placed: Placed[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scale = new THREE.Vector3();
  private time = 0;
  private falling = false;

  constructor(
    private readonly view: OceanView,
    tier: GraphicsTier,
    defer = false,
  ) {
    this.group.name = 'ocean-creatures';
    view.scene.add(this.group);
    if (!defer) {
      for (const def of DRIFTERS) this.addDrifter(def, tier);
    }
  }

  /** Build the drifter species one at a time between frames so the fall never stalls. */
  static async inSlices(
    view: OceanView,
    tier: GraphicsTier,
    pause: Pause,
    cancelled: () => boolean,
    deepestM = Infinity,
  ): Promise<Creatures> {
    const creatures = new Creatures(view, tier, true);
    const detail = tier === 'low' ? 0 : 2;
    for (const def of DRIFTERS) {
      if (cancelled()) break;
      if (def.depthM > deepestM) continue;
      const species = SPECIES_BY_ID.get(def.species);
      if (!species) continue;
      const count = def.count ?? 1;
      const mesh = await inSlices(() => createSpeciesMesh(species, detail, count), pause);
      if (cancelled()) {
        disposeSpeciesMesh(mesh);
        break;
      }
      creatures.attach(def, mesh, count);
      const wait = pause();
      if (wait) await wait;
    }
    return creatures;
  }

  private addDrifter(def: Drifter, tier: GraphicsTier): void {
    const species = SPECIES_BY_ID.get(def.species);
    if (!species) return;
    const count = def.count ?? 1;
    this.attach(def, createSpeciesMesh(species, tier === 'low' ? 0 : 2, count), count);
  }

  private attach(def: Drifter, mesh: SpeciesMesh, count: number): void {
    const box = new THREE.Box3().setFromBufferAttribute(
      mesh.mesh.geometry.getAttribute('position') as THREE.BufferAttribute,
    );
    const size = box.getSize(new THREE.Vector3());
    const offsets = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const a = i * 2.39996;
      const r = count > 1 ? Math.sqrt((i + 0.5) / count) * (def.spread ?? 5) : 0;
      offsets.set(
        [Math.cos(a) * r * 1.9, Math.sin(a) * r * 0.5, Math.sin(a * 1.7) * r * 0.6, i * 1.7],
        i * 4,
      );
    }
    // Below the last daylight only the boat's own spill reaches them: lift the skin so it still reads.
    if (def.species === 'atolla')
      (mesh.mesh.material as THREE.MeshStandardMaterial).color.setScalar(DEEP_LIFT);
    mesh.mesh.visible = false;
    mesh.mesh.count = count;
    mesh.mesh.renderOrder = 1;
    this.group.add(mesh.mesh);
    const spread = count > 1 ? (def.spread ?? 5) * SHOAL : 0;
    this.placed.push({
      def,
      mesh,
      offsets,
      unit: Math.max(size.x, size.y, size.z),
      drifts: UPRIGHT.includes(mesh.def.model),
      astern: mesh.def.model === 'squid' ? Math.PI : 0,
      reach: { across: 0.55 + spread * 2.1, up: 0.5 + spread * 0.7 },
      x: 0,
      heading: def.heading,
      settled: false,
      missed: false,
    });
  }

  update(dt: number, water: { r: number; g: number; b: number }, passing: Passing | null): void {
    this.time += dt;
    const { frame, camera, fog } = this.view;
    const depth = frame.origin - camera.position.y;
    const day = smoothstep(0.1, 0.8, daylight(depth));
    // Seen from the line, they swim well below the bright top of the picture: haze from up there
    // would paint a dark whale green.
    const haze = passing ? water : waterColour(depth + HAZE_BELOW_M * day);
    fog.color.setRGB(haze.r, haze.g, haze.b);
    fog.density = (0.34 + (passing ? 0.35 : 0.21) * day) / frame.reach;
    // The Line gives way to the Fall behind the dark: everyone gets a new place.
    if (!!passing !== this.falling) for (const p of this.placed) p.settled = false;
    this.falling = !!passing;
    for (const [n, p] of this.placed.entries()) {
      const shown = passing ? this.pass(p, passing) : this.cross(p, dt, n);
      p.mesh.mesh.visible = shown;
      if (shown) this.draw(p, passing ? p.def.length : p.def.size * this.span);
    }
  }

  /** Metres of water from the top to the bottom of the picture, at the line. */
  private get span(): number {
    const { frame, camera } = this.view;
    return frame.reach * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
  }

  /**
   * On the Line: always under way, at its own pace. You come upon it where `def.x` says; it swims on out
   * of the picture, turns out there and comes back by the way it left. A drifter is carried off one side
   * and others come after it on the other. Sets the pose; false when it cannot be in the picture.
   */
  private cross(p: Placed, dt: number, n: number): boolean {
    const { def, reach } = p;
    const { frame, camera } = this.view;
    const { span } = this;
    const calm = frame.calm ? 0.5 : 1;
    const long = def.size * span;
    const away = -60 + 40 * def.x;
    const passed = (frame.origin - camera.position.y - def.depthM) / span;
    // Seen through more water, everything lies closer to the middle.
    const closer = frame.reach / (frame.reach - away);
    const met = Math.abs(passed * PARALLAX) * closer < 0.5 + reach.up * def.size + 0.06;
    const halfW = (span / 2) * camera.aspect;
    const weave = p.drifts ? 0 : span * 0.035 * calm;
    /** From the middle to where it is wholly out of the picture. */
    const beyond = (halfW * (frame.reach - away + weave)) / frame.reach + reach.across * long;
    if (!met) {
      // Nobody sees it, so it may wait where it looks best.
      p.heading = def.heading;
      p.x = def.x * halfW * Math.min(1, 0.55 + camera.aspect * 0.28);
      p.settled = true;
      return false;
    }
    // On stage for the first time with its place already in the picture: it has to come in. Meanwhile it
    // waits close by the edge, wherever the camera is.
    const off = camera.position.x;
    const edge = beyond + (n % 3) * 0.04 * span;
    if (!p.settled) p.x = -p.heading * 1e6;
    p.x = Math.max(Math.min(0, off) - edge, Math.min(Math.max(0, off) + edge, p.x));
    p.settled = true;
    p.x += p.heading * (p.drifts ? DRIFT : (PACE[def.species] ?? SWIM)) * calm * span * dt;
    if (p.x * p.heading > beyond) {
      if (p.drifts) p.x = -p.heading * beyond;
      else p.heading = p.heading > 0 ? -1 : 1;
    }
    // Its course bends a little toward you and away, up and down.
    const k = 4.2 / span;
    const turn = k * p.x + def.depthM;
    const bend = weave * k * Math.cos(turn);
    const climb = 0.21 * weave * k * Math.cos(turn * 0.7);
    const rise = Math.sin(this.time * 0.21 + def.depthM) * 0.012 * span * calm;
    this.position.set(
      p.x,
      camera.position.y + passed * PARALLAX * span + rise + 0.3 * weave * Math.sin(turn * 0.7),
      away + weave * Math.sin(turn),
    );
    if (p.drifts) this.hang();
    else
      this.euler.set(
        -climb * p.heading,
        Math.atan2(p.heading, p.heading * bend + LEAN) + p.astern,
        -0.25 * weave * k * Math.sin(turn) * p.heading,
      );
    return true;
  }

  /** In the Fall: beside and behind the boat as the camera sees it, never between them. */
  private pass(p: Placed, { flowAt, flowEnd = 0 }: Passing): boolean {
    if (!flowAt) return false;
    const { def } = p;
    const { frame, camera } = this.view;
    const at = flowAt(def.depthM);
    const y = -(at - frame.flow) * 0.8;
    const near = Math.abs(y) < FALL_REACH_M;
    if (!p.settled)
      p.missed = (frame.veil < 0.95 && y > -FALL_REACH_M) || (at - flowEnd) * 0.8 > -FALL_REACH_M;
    p.settled = true;
    if (!near || p.missed) return false;
    const right = this.position.set(1, 0, 0).applyQuaternion(camera.quaternion);
    const rx = right.x;
    const rz = right.z;
    const across =
      def.x * 1.15 * def.away * Math.min(1.1, 0.42 + camera.aspect * 0.42) + def.heading * y * 0.12;
    this.position.set(rx * across + rz * -def.away * 0.75, y, rz * across + rx * def.away * 0.75);
    this.position.x -= camera.position.x * 0.25;
    this.position.z -= camera.position.z * 0.25;
    if (p.drifts) this.hang();
    else
      this.euler.set(
        0,
        Math.atan2(def.heading * rx, def.heading * rz) + LEAN * def.heading + p.astern,
        0,
      );
    return true;
  }

  private hang(): void {
    this.euler.set(
      0.12 * Math.sin(this.time * 0.4),
      this.time * 0.1,
      0.18 * Math.sin(this.time * 0.31),
    );
  }

  /** Every animal of `p` round the pose just set, `long` metres each. */
  private draw(p: Placed, long: number): void {
    const { def, mesh } = p;
    const scale = long / p.unit;
    const night = 1 - smoothstep(0.02, 0.35, daylight(def.depthM));
    mesh.glowUniform.value = mesh.baseGlow * night;
    const life = mesh.life.array as Float32Array;
    const { x: cx, y: cy, z: cz } = this.position;
    const unit = long * SHOAL;
    const stray = mesh.mesh.count > 1 ? unit * 0.3 : 0;
    // Going left or right, it is the back that turns to the viewer.
    if (mesh.def.vertical) this.euler.z += ROLL * Math.sign(Math.sin(this.euler.y));
    this.rotation.setFromEuler(this.euler);
    for (let i = 0; i < mesh.mesh.count; i++) {
      const ox = p.offsets[i * 4]!;
      const oy = p.offsets[i * 4 + 1]!;
      const oz = p.offsets[i * 4 + 2]!;
      const ph = p.offsets[i * 4 + 3]!;
      this.position.set(
        cx + ox * unit + Math.sin(this.time * 0.3 + ph) * stray,
        cy + oy * unit + Math.sin(this.time * 0.5 + ph) * stray * 0.25,
        cz + oz * unit,
      );
      this.matrix.compose(this.position, this.rotation, this.scale.setScalar(scale));
      mesh.mesh.setMatrixAt(i, this.matrix);
      life[i * 3] = this.time * mesh.def.freq * 0.55 + ph;
      // A slow breath of light that travels: the animals that can, glow.
      const pulse = 0.5 + 0.5 * Math.sin(this.time * 0.9 + ph + def.depthM);
      life[i * 3 + 2] = mesh.def.glow === 'none' ? 0 : night * (0.35 + 0.65 * pulse * pulse);
    }
    mesh.mesh.instanceMatrix.needsUpdate = true;
    mesh.life.needsUpdate = true;
  }

  dispose(): void {
    for (const p of this.placed) {
      p.mesh.mesh.removeFromParent();
      disposeSpeciesMesh(p.mesh);
    }
    this.placed.length = 0;
    this.group.removeFromParent();
    this.view.fog.density = 0;
  }
}
