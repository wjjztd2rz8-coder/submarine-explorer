/**
 * Streams instanced seabed scatter (boulders, dropstones, pillow lava, coral
 * rubble, sponges, sea pens, whip corals, sediment mounds) around the camera.
 *
 * The bed is divided into square cells. Cells inside `rangeM` of the camera are
 * generated on demand (`ScatterPlacement.placeCell`, deterministic per cell) at
 * a small per-frame budget, cached, and dropped when the camera has moved on.
 * The instances of all resident cells are gathered into ONE `InstancedMesh` per
 * kind, so the layer costs at most one draw call per kind that the biome uses
 * (four to six), regardless of how many cells are live. The gather re-runs when
 * a cell finishes or the camera has moved half a cell.
 *
 * Tiers: `scatterDensity` scales every kind's density and `scatterRangeM` the
 * streaming radius; a density of 0 builds nothing at all.
 */

import * as THREE from 'three';
import { plainSurface } from '../../render/lights.js';
import { growIn } from '../../render/growIn.js';
import type { Biome, ScatterKind } from '../TerrainBiome.js';
import {
  placeCell,
  type CellOptions,
  type CellResult,
  type ScatterGround,
} from './ScatterPlacement.js';
import { SCATTER_TYPES, type ScatterMaterialKind } from './ScatterTypes.js';
import { fracturedBasaltGeometry } from './ScatterGeometry.js';

export interface ScatterOptions {
  ground: ScatterGround;
  biome: Biome;
  /** Tier multiplier on density; 0 disables the layer. */
  density: number;
  /** Stream radius around the camera, metres. */
  rangeM: number;
  /** Deterministic per-tile seed. */
  seed: number;
  rockLo: number;
  rockHi: number;
  exclude?: (x: number, z: number) => boolean;
  /** The site's hard-substrate albedo, for rock-like kinds (resolves once loaded). */
  rockTexture?: Promise<THREE.Texture | null>;
}

const CELL_M = 64;
/** The camera moves this far between two gathers, so instances are gathered from this much beyond. */
const STEP_M = CELL_M * 0.5;
/** Pieces grow to their size over this share of the draw range, outermost first. */
const GROW_SHARE = 0.3;
/** Cells generated per update() call (each is ~100-400 height/normal queries). */
const CELLS_PER_FRAME = 2;
/** Hard cap on instances per kind (memory and vertex cost). */
const CAP_PER_KIND = 4096;

export const scatterMaterial = (kind: ScatterMaterialKind): THREE.MeshStandardMaterial =>
  kind === 'rock'
    ? new THREE.MeshStandardMaterial({ roughness: 0.88, metalness: 0, vertexColors: true })
    : plainSurface({ roughness: 0.85, metalness: 0 });

interface ScatterStats {
  cells: number;
  instances: number;
  drawCalls: number;
}

export class Scatter {
  readonly group = new THREE.Group();
  readonly stats: ScatterStats = { cells: 0, instances: 0, drawCalls: 0 };

  private readonly opts: ScatterOptions;
  private readonly cellOpts: CellOptions;
  private readonly cells = new Map<string, CellResult>();
  private readonly meshes = new Map<ScatterKind, THREE.InstancedMesh>();
  private readonly geometries = new Map<ScatterKind, THREE.BufferGeometry>();
  private readonly materials = new Map<ScatterKind, THREE.MeshStandardMaterial>();
  private rockMap: THREE.Texture | null = null;
  private lastX = Number.NaN;
  private lastZ = Number.NaN;
  private dirty = true;
  private disposed = false;

  private readonly m4 = new THREE.Matrix4();
  private readonly q = new THREE.Quaternion();
  private readonly qYaw = new THREE.Quaternion();
  private readonly axis = new THREE.Vector3();
  private readonly pos = new THREE.Vector3();
  private readonly scl = new THREE.Vector3();
  private readonly up = new THREE.Vector3(0, 1, 0);
  private readonly color = new THREE.Color();
  private boulderKeepout: THREE.Box3 | null = null;
  private groundKeepout: ((x: number, z: number) => boolean) | null = null;
  private readonly instanceBounds = new THREE.Box3();

  /** Reserve a loaded prop's world bounds without regenerating any scatter cells. */
  setBoulderKeepout(bounds: THREE.Box3): void {
    this.boulderKeepout = bounds.clone();
    this.dirty = true;
  }

  /** Drop every kind where a prop already dresses the ground (applied when instances gather). */
  setGroundKeepout(covers: (x: number, z: number) => boolean): void {
    this.groundKeepout = covers;
    this.dirty = true;
  }

  constructor(opts: ScatterOptions) {
    this.opts = opts;
    this.group.name = 'scatter';
    this.cellOpts = {
      cellSizeM: CELL_M,
      density: opts.density,
      rockLo: opts.rockLo,
      rockHi: opts.rockHi,
      seed: opts.seed,
      exclude: opts.exclude,
    };
    if (this.enabled)
      void opts.rockTexture?.then((map) => {
        if (!map || this.disposed) return;
        this.rockMap = map;
        for (const [kind, material] of this.materials)
          if (SCATTER_TYPES[kind].material === 'rock') this.dress(material);
      });
  }

  get enabled(): boolean {
    return this.opts.density > 0 && typeof document !== 'undefined';
  }

  /** Call once per frame with the camera. Cheap when nothing changed. */
  update(camera: THREE.Camera): void {
    if (!this.enabled || this.disposed) return;
    const cx = camera.position.x;
    const cz = camera.position.z;
    const R = this.opts.rangeM;
    const c0 = Math.floor((cx - R) / CELL_M);
    const c1 = Math.floor((cx + R) / CELL_M);
    const r0 = Math.floor((cz - R) / CELL_M);
    const r1 = Math.floor((cz + R) / CELL_M);

    // Generate the nearest missing cells first, within the frame budget.
    let budget = CELLS_PER_FRAME;
    const missing: Array<[number, number, number]> = [];
    for (let j = r0; j <= r1; j++) {
      for (let i = c0; i <= c1; i++) {
        const mx = (i + 0.5) * CELL_M - cx;
        const mz = (j + 0.5) * CELL_M - cz;
        const d = Math.hypot(mx, mz) - CELL_M * 0.7;
        if (d > R) continue;
        if (!this.cells.has(`${i},${j}`)) missing.push([i, j, d]);
      }
    }
    if (missing.length) {
      missing.sort((a, b) => a[2] - b[2]);
      for (const [i, j] of missing) {
        if (budget-- <= 0) break;
        this.cells.set(
          `${i},${j}`,
          placeCell(i, j, this.opts.ground, this.opts.biome, this.cellOpts),
        );
        this.dirty = true;
      }
    }
    // Drop cells that have fallen well outside the stream radius.
    for (const key of this.cells.keys()) {
      const [i, j] = key.split(',').map(Number) as [number, number];
      const d = Math.hypot((i + 0.5) * CELL_M - cx, (j + 0.5) * CELL_M - cz);
      if (d > R + CELL_M * 2.2) {
        this.cells.delete(key);
        this.dirty = true;
      }
    }

    const moved = Math.hypot(cx - this.lastX, cz - this.lastZ);
    if (this.dirty || !(moved < STEP_M)) this.rebuild(cx, cz);
  }

  /** Gather resident cells into the per-kind instanced meshes. */
  private rebuild(cx: number, cz: number): void {
    this.dirty = false;
    this.lastX = cx;
    this.lastZ = cz;
    const R = this.opts.rangeM;
    const perKind = new Map<ScatterKind, number>();
    let total = 0;
    for (const spec of this.opts.biome.scatter) perKind.set(spec.kind, 0);

    for (const kind of perKind.keys()) {
      const def = SCATTER_TYPES[kind];
      const r2 = Math.min(R, def.drawRangeM + STEP_M) ** 2;
      const mesh = this.meshFor(kind);
      let n = 0;
      for (const cell of this.cells.values()) {
        const list = cell[kind];
        if (!list) continue;
        for (const inst of list) {
          const dx = inst.x - cx;
          const dz = inst.z - cz;
          if (dx * dx + dz * dz > r2) continue;
          if (n >= CAP_PER_KIND) break;
          if (this.groundKeepout?.(inst.x, inst.z)) continue;
          this.axis.set(inst.tiltX, 0, inst.tiltZ);
          if (inst.tilt > 1e-6) this.q.setFromAxisAngle(this.axis, inst.tilt);
          else this.q.identity();
          this.qYaw.setFromAxisAngle(this.up, inst.yaw);
          this.q.multiply(this.qYaw);
          this.pos.set(inst.x, inst.y, inst.z);
          this.scl.set(inst.sx, inst.sy, inst.sz);
          this.m4.compose(this.pos, this.q, this.scl);
          if (kind === 'boulder' && this.boulderKeepout) {
            if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox();
            this.instanceBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(this.m4);
            if (this.instanceBounds.intersectsBox(this.boulderKeepout)) continue;
          }
          mesh.setMatrixAt(n, this.m4);
          this.color.setRGB(inst.r, inst.g, inst.b);
          mesh.setColorAt(n, this.color);
          n++;
        }
      }
      mesh.count = n;
      mesh.visible = n > 0;
      for (const buffer of [mesh.instanceMatrix, mesh.instanceColor!]) {
        buffer.clearUpdateRanges();
        buffer.addUpdateRange(0, n * buffer.itemSize);
        buffer.needsUpdate = n > 0;
      }
      total += n;
    }
    this.stats.cells = this.cells.size;
    this.stats.instances = total;
    let draws = 0;
    for (const m of this.meshes.values()) if (m.visible) draws++;
    this.stats.drawCalls = draws;
  }

  private meshFor(kind: ScatterKind): THREE.InstancedMesh {
    let mesh = this.meshes.get(kind);
    if (mesh) return mesh;
    const def = SCATTER_TYPES[kind];
    const geo =
      this.opts.biome.scatterRock === 'fractured-basalt' && def.material === 'rock'
        ? fracturedBasaltGeometry(kind, this.opts.biome)
        : def.geometry();
    this.geometries.set(kind, geo);
    const material = scatterMaterial(def.material);
    if (def.material === 'rock') this.dress(material);
    const goneM = Math.min(this.opts.rangeM - STEP_M, def.drawRangeM);
    growIn(material, goneM * (1 - GROW_SHARE), goneM);
    this.materials.set(kind, material);
    mesh = new THREE.InstancedMesh(geo, material, CAP_PER_KIND);
    mesh.name = `scatter:${kind}`;
    // Fist-sized litter by the thousand: its shadows are too small to see and dear to draw.
    mesh.userData.noShadow = def.material !== 'rock' || kind === 'dropstone' || kind === 'rubble';
    mesh.count = 0;
    mesh.frustumCulled = false; // instances span the whole stream radius
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    // Allocate the colour buffer up front so the first rebuild does not resize.
    mesh.setColorAt(0, this.color.setRGB(1, 1, 1));
    this.group.add(mesh);
    this.meshes.set(kind, mesh);
    return mesh;
  }

  /** Rock uvs are metre-scale box projections; the map is a luminance pattern (mean 0.5), so brighten it back to neutral. */
  private dress(material: THREE.MeshStandardMaterial): void {
    if (!this.rockMap || material.map) return;
    material.map = this.rockMap;
    material.color.setScalar(4.2);
    material.needsUpdate = true;
  }

  dispose(): void {
    this.disposed = true;
    for (const m of this.meshes.values()) m.dispose();
    for (const g of this.geometries.values()) g.dispose();
    for (const m of this.materials.values()) m.dispose();
    this.meshes.clear();
    this.geometries.clear();
    this.materials.clear();
    this.cells.clear();
    this.group.clear();
  }
}
