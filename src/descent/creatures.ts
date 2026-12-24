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
import { clamp01, smoothstep } from '../util/math.js';
import type { Pause } from '../util/pace.js';
import { inSlices } from '../util/slices.js';
import { daylight } from './daylight.js';
import { hazeIn } from './hazeIn.js';
import type { OceanView } from './OceanView.js';

export interface Drifter {
  species: string;
  depthM: number;
  /** -1..1 across the screen as you pass; on the Line it also crosses slowly. */
  x: number;
  /** Length on the Line, as a fraction of the screen height. Not to scale: the depth is. */
  size: number;
  /** Heading: 1 swims right, -1 left. */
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

export const DRIFTERS: readonly Drifter[] = [
  { species: 'sea-lion', depthM: 62, x: -0.52, size: 0.07, heading: 1, away: 30, length: 5 },
  { species: 'humpback-whale', depthM: 118, x: 0.5, size: 0.3, heading: -1, away: 62, length: 34 },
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
}

const HALF_PI = Math.PI / 2;

export class Creatures {
  readonly group = new THREE.Group();
  private readonly placed: Placed[] = [];
  private readonly matrix = new THREE.Matrix4();
  private readonly position = new THREE.Vector3();
  private readonly rotation = new THREE.Quaternion();
  private readonly euler = new THREE.Euler(0, 0, 0, 'YXZ');
  private readonly scale = new THREE.Vector3();
  private time = 0;
  /** Seconds each has been on stage; they come in from the haze one after another. */
  private age = 0;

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
    this.placed.push({ def, mesh, offsets, unit: Math.max(size.x, size.y, size.z) });
  }

  /** `flowAt` gives how much water has streamed past (m) by the time a depth is reached in the Fall. */
  update(
    dt: number,
    water: { r: number; g: number; b: number },
    flowAt: ((depthM: number) => number) | null,
  ): void {
    this.time += dt;
    this.age += dt;
    const { frame, camera, fog } = this.view;
    fog.color.setRGB(water.r, water.g, water.b);
    const day = daylight(frame.origin - camera.position.y);
    fog.density = (0.34 + 0.35 * smoothstep(0.1, 0.8, day)) / frame.reach;
    const camDepth = frame.origin - camera.position.y;
    const span = frame.reach * 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const halfW = (span / 2) * camera.aspect;
    for (const [n, p] of this.placed.entries()) {
      const { def, mesh } = p;
      let near: number;
      const inFall = frame.fall > 0.5;
      if (inFall) {
        if (!flowAt) {
          mesh.mesh.visible = false;
          continue;
        }
        const y = -(flowAt(def.depthM) - frame.flow) * 0.8;
        near = 1 - smoothstep(70, 130, Math.abs(y));
        // Beside and behind the boat as the camera sees it, never between them.
        const right = this.position.set(1, 0, 0).applyQuaternion(camera.quaternion);
        const rx = right.x;
        const rz = right.z;
        const across =
          def.x * 1.15 * def.away * Math.min(1.1, 0.42 + camera.aspect * 0.42) +
          def.heading * y * -0.12;
        this.position.set(
          rx * across + rz * -def.away * 0.75,
          y,
          rz * across + rx * def.away * 0.75,
        );
        this.position.x -= camera.position.x * 0.25;
        this.position.z -= camera.position.z * 0.25;
        this.euler.set(
          0,
          Math.atan2(-rz, rx) + (def.heading > 0 ? -HALF_PI : HALF_PI) + 0.35 * def.heading,
          0,
        );
      } else {
        const passed = (camDepth - def.depthM) / span;
        near = 1 - smoothstep(0.75, 1.15, Math.abs(passed));
        const cross = Math.sin(this.time * 0.016 + def.depthM) * 0.1 + passed * 0.22;
        const wide = Math.min(1, 0.55 + camera.aspect * 0.28);
        this.position.set(
          (def.x + def.heading * cross) * halfW * wide,
          camera.position.y + passed * span * 1.18,
          -60 + 40 * def.x,
        );
        this.euler.set(0, (def.heading > 0 ? -HALF_PI : HALF_PI) + 0.3 * def.heading, 0);
      }
      mesh.mesh.visible = near > 0.01;
      if (!mesh.mesh.visible) continue;
      if (mesh.def.model === 'fish') this.euler.y += Math.PI;
      const upright = ['medusa', 'comb', 'siphonophore', 'vampire', 'octopus'].includes(
        mesh.def.model,
      );
      if (upright)
        this.euler.set(
          0.12 * Math.sin(this.time * 0.4),
          this.time * 0.1,
          0.18 * Math.sin(this.time * 0.31),
        );
      const wanted = inFall ? def.length : def.size * span;
      const here = clamp01((this.age - (n % 5) * 0.5) / 3);
      const scale = (wanted / p.unit) * hazeIn(this.position, camera.position, here);
      const night = 1 - smoothstep(0.02, 0.35, daylight(def.depthM));
      mesh.glowUniform.value = mesh.baseGlow * night;
      const life = mesh.life.array as Float32Array;
      const cx = this.position.x;
      const cy = this.position.y;
      const cz = this.position.z;
      const unit = wanted * 1.6;
      for (let i = 0; i < mesh.mesh.count; i++) {
        const ox = p.offsets[i * 4]!;
        const oy = p.offsets[i * 4 + 1]!;
        const oz = p.offsets[i * 4 + 2]!;
        const ph = p.offsets[i * 4 + 3]!;
        this.position.set(
          cx + ox * unit + Math.sin(this.time * 0.3 + ph) * unit * 0.3,
          cy + oy * unit + Math.sin(this.time * 0.5 + ph) * wanted * 0.12,
          cz + oz * unit,
        );
        this.rotation.setFromEuler(this.euler);
        this.matrix.compose(this.position, this.rotation, this.scale.setScalar(scale));
        mesh.mesh.setMatrixAt(i, this.matrix);
        life[i * 3] = this.time * mesh.def.freq * 0.55 + ph;
        // A slow breath of light that travels: the animals that can, glow.
        const pulse = 0.5 + 0.5 * Math.sin(this.time * 0.9 + ph + def.depthM);
        life[i * 3 + 2] =
          mesh.def.glow === 'none' ? 0 : night * (0.35 + 0.65 * pulse * pulse) * clamp01(near);
      }
      mesh.mesh.instanceMatrix.needsUpdate = true;
      mesh.life.needsUpdate = true;
    }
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
