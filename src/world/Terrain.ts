/**
 * Builds a chunked seafloor mesh from a tile heightmap, and answers height /
 * normal queries in world metres.
 *
 * Geometry layout
 * ---------------
 * The grid is split into chunks of `chunkCells` x `chunkCells` SOURCE cells.
 * Each chunk is sampled at `detailSubdiv` vertices per cell edge, owns its own
 * BufferGeometry + Mesh (so Three can frustum-cull it) and carries three index
 * buffers for distance LOD. Adjacent chunks SHARE their boundary row/column of
 * samples, and every chunk evaluates the height function itself one step outside
 * its own edge when computing normals, so seams are watertight and shade
 * identically. See `TerrainChunk.ts` for the per-chunk detail.
 *
 * The rendered surface is *measured data plus a procedural detail term*
 * (`TerrainNoise.ts`). Detail-enabled Low, carved sites and fidelity profiles
 * sample the near mesh triangles for physics. Set `terrain.detailStrength` to 0
 * to remove detail; site reconstructions remain applied to the survey.
 *
 * Coordinates: +X east, +Z south, +Y up, origin at the tile centre
 * (see src/util/geo.ts). Heightmap row 0 is the NORTH edge, so grid row index
 * increases with +Z and grid column index increases with +X -- no flips needed.
 */

import { hashStringSigned as hashString } from '../util/rng.js';

import { terrainCarveFor, type TerrainCarve } from './terrainFeatures.js';
import * as THREE from 'three';
import type { GraphicsTier, TerrainConfig } from '../core/Config.js';
import type { Tile, TileMeta } from '../util/types.js';
import { LOD_LEVELS, TerrainChunk, type ChunkArrays, type ChunkOptions } from './TerrainChunk.js';
import { farArrays, TerrainFar, type FarArrays } from './TerrainFar.js';
import { runThrough, type Steps } from '../util/slices.js';
import type { Pause } from '../util/pace.js';
import { biomeFor, type Biome } from './TerrainBiome.js';
import { createTerrainMaterial } from './TerrainMaterial.js';
import { Scatter } from './scatter/Scatter.js';
import { detailAt, type DetailParams } from './TerrainNoise.js';
import { monotoneCubic, valueNoise2 } from './TerrainNoise.js';
import { latLonToWorld } from '../util/geo.js';
import type { TerrainFidelity } from '../core/config/terrain.js';

interface TerrainStats {
  chunks: number;
  /** Total vertices resident on the GPU, skirts included. */
  vertices: number;
  /** Triangles at LOD 0, i.e. the worst case. */
  triangles: number;
  /** Chunks inside the camera frustum on the last `update()` -- i.e. draw calls. */
  visibleChunks: number;
  /** Triangles actually submitted on the last `update()`. */
  drawnTriangles: number;
  /** How many visible chunks sit at each LOD level. */
  lodCounts: number[];
  /** Vertex subdivisions per source cell edge actually used. */
  subdiv: number;
  /** What the tier asked for; larger than `subdiv` when the vertex budget capped it. */
  requestedSubdiv: number;
  tier: GraphicsTier;
  textureSize: number;
  /** Number of chunks built at each subdivision (local fidelity profiles only). */
  subdivisionCounts?: Record<number, number>;
}

/**
 * The largest subdivision <= `requested` whose surface vertex estimate
 * `cols * rows * subdiv^2` fits in `maxVertices`, never below 1. Big tiles
 * (blake-plateau-corals 1202x1201, endurance 1202 wide) would otherwise hold
 * 6-13M vertices at medium/high; see docs/terrain.md.
 */
export function fitSubdivToBudget(
  cols: number,
  rows: number,
  requested: number,
  maxVertices: number,
): number {
  let sub = Math.max(1, Math.round(requested));
  if (!(maxVertices > 0)) return sub;
  while (sub > 1 && cols * rows * sub * sub > maxVertices) sub--;
  return sub;
}

interface RampStop {
  depth: number;
  r: number;
  g: number;
  b: number;
}

/** Chunks along each side of a block drawn as one mesh in the distance; fewer where chunks are heavy. */
const FAR_BLOCK_CHUNKS = 4;
const FAR_BLOCK_HEAVY_CHUNKS = 2;
const HEAVY_CHUNK_TRIANGLES = 1500;

/** The seabed as plain arrays; a share of it has gaps where the other shares' chunks go. */
export interface SeabedArrays {
  chunks: ChunkArrays[];
  far: FarArrays[];
}

export class Terrain {
  /** Add this to the scene. */
  readonly group = new THREE.Group();
  readonly meta: TileMeta;
  readonly heights: Float32Array;
  stats!: TerrainStats;
  /** The site's seabed palette and scatter table (TerrainBiome.ts). */
  readonly biome: Biome;
  /** Seabed map loads settled, retaining fallbacks after errors; boot stays nonblocking. */
  readonly texturesReady: Promise<void>;

  /** Tile extent in metres. */
  readonly widthM: number;
  readonly depthM: number;

  /** A site feature the grid cannot resolve (the Blue Hole), applied over the survey. */
  private readonly carve: TerrainCarve | null;
  private readonly cols: number;
  private readonly rows: number;
  private readonly dx: number; // metres per column
  private readonly dz: number; // metres per row
  private readonly halfW: number;
  private readonly halfD: number;
  private readonly exaggeration: number;
  private readonly ramp: RampStop[];
  private readonly chunks: TerrainChunk[] = [];
  private readonly far: TerrainFar[] = [];
  /** The chunks to make: what each is sampled with, its name and the block it joins when far away. */
  private readonly plan: Array<{ options: ChunkOptions; name: string; block: [number, number] }> =
    [];
  /** Every chunk is there. Heights and normals can be asked for from the start. */
  meshed: Promise<void> = Promise.resolve();
  private readonly detail: DetailParams;
  private readonly fidelity: TerrainFidelity | null;
  private readonly focus: { x: number; z: number } | null;
  /** The fidelity profile's scour moat, placed in world metres. */
  private readonly scour: { x: number; z: number; cos: number; sin: number } | null;
  private readonly normalSubdiv: number;
  private baseSubdiv = 1;
  private readonly patchSubdivs = new Map<string, number>();
  /**
   * Memo of `surfaceHeight` at the near-mesh lattice corners `sampleHeight` reads. The surface
   * is a pure function of position and corners are shared by every query in the same mesh
   * cell, so physics/camera/prop sampling (thousands of nearby queries per frame) mostly hit.
   */
  private readonly latticeHeights = new Map<number, number>();
  private meshChunkCells = 64;
  private readonly lodNear: number;
  private readonly lodFar: number;
  private readonly textures: THREE.Texture[];
  private readonly material: THREE.Material;
  /** Instanced boulders, corals and mounds streamed around the camera. */
  scatter!: Scatter;

  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly sphere = new THREE.Sphere();

  /**
   * A seabed whose mesh is worked out on another thread, the longest job of a dive, or between frames
   * where there is none.
   */
  static meanwhile(tile: Tile, config: TerrainConfig, tier: GraphicsTier, pause: Pause): Terrain {
    const terrain = new Terrain(tile, config, tier, false);
    const here = async (): Promise<SeabedArrays> => {
      const work = terrain.arrays();
      for (;;) {
        const step = work.next();
        if (step.done) return step.value;
        await pause();
      }
    };
    terrain.meshed = elsewhere(tile, config, tier)
      .catch((reason: unknown) => {
        console.warn('[terrain] meshed between frames instead:', reason);
        return here();
      })
      .then(async (made) => {
        for (const _ of terrain.assemble(made)) await pause();
      });
    return terrain;
  }

  constructor(tile: Tile, config: TerrainConfig, tier: GraphicsTier = 'medium', mesh = true) {
    this.meta = tile.meta;
    this.heights = tile.heights;
    this.carve = terrainCarveFor(tile.meta);
    this.cols = tile.meta.cols;
    this.rows = tile.meta.rows;
    this.dx = tile.meta.cellsize_m_x;
    this.dz = tile.meta.cellsize_m_y;
    this.widthM = (this.cols - 1) * this.dx;
    this.depthM = (this.rows - 1) * this.dz;
    this.halfW = this.widthM / 2;
    this.halfD = this.depthM / 2;
    this.exaggeration = config.verticalExaggeration;
    this.ramp = config.colorRamp
      .map((s) => {
        const c = new THREE.Color(s.color);
        return { depth: s.depth, r: c.r, g: c.g, b: c.b };
      })
      .sort((a, b) => a.depth - b.depth);

    const tierCfg = config.tiers[tier];
    const fidelity = config.fidelity?.[tile.meta.id];
    this.fidelity = tier !== 'low' || fidelity?.resolveLow ? (fidelity ?? null) : null;
    this.focus = this.fidelity
      ? latLonToWorld(tile.meta, this.fidelity.focus.lat, this.fidelity.focus.lon)
      : null;
    const scour = this.fidelity?.scour;
    if (scour) {
      const at = latLonToWorld(tile.meta, scour.lat, scour.lon);
      const a = (scour.headingDeg * Math.PI) / 180;
      this.scour = { ...at, cos: Math.cos(a), sin: Math.sin(a) };
    } else this.scour = null;
    this.normalSubdiv = this.fidelity?.nearSubdiv[tier] ?? tierCfg.detailSubdiv;
    this.biome = biomeFor(tile.meta.id);
    const cellM = Math.min(this.dx, this.dz);
    this.detail = {
      strength: config.detailStrength,
      invWavelengthM: 1 / Math.max(1e-6, config.detailWavelengthCells * cellM),
      octaves: tierCfg.detailOctaves,
      // Smooth-rock biomes are authored by carve terms; generic grain only roughens them.
      amplitudeM: this.biome.smoothRock ? 0 : config.detailAmplitudeCells * cellM,
      sedimentFactor: config.detailSedimentFactor,
      slopeLoDeg: config.detailSlopeLoDeg,
      slopeHiDeg: config.detailSlopeHiDeg,
      seed: config.detailSeed,
    };
    this.lodNear = config.lodDistancesM[0] * tierCfg.lodDistanceScale;
    this.lodFar = config.lodDistancesM[1] * tierCfg.lodDistanceScale;

    const built = createTerrainMaterial({
      config,
      tier,
      biome: this.biome,
      exaggeration: this.exaggeration,
      rockDetailStrength:
        tier === 'low' || this.biome.smoothRock ? undefined : this.fidelity?.normalStrength,
    });
    this.material = built.material;
    this.textures = built.textures;
    this.texturesReady = built.texturesReady;

    this.group.name = `terrain:${tile.meta.id}`;
    const requested = Math.max(1, Math.round(tierCfg.detailSubdiv));
    const fitted = fitSubdivToBudget(this.cols, this.rows, requested, config.maxVertices);
    // Local indices must land on integer nodes and align with the coarse lattice.
    const subdiv = this.fidelity ? 2 ** Math.floor(Math.log2(fitted)) : fitted;
    this.baseSubdiv = subdiv;
    this.stats = this.planChunks(config, tier, subdiv, built.textureSize);
    this.stats.requestedSubdiv = requested;
    if (this.tinted) {
      built.material.vertexColors = true;
      if (this.biome.vertexTint)
        (built.material.userData.uniforms.uStrata.value as THREE.Vector2).y = 0;
    }

    const normal = new THREE.Vector3();
    this.scatter = new Scatter({
      ground: {
        sampleHeight: (x, z) => this.sampleHeight(x, z),
        normalAt: (x, z, out) => {
          this.getNormal(x, z, normal);
          out[0] = normal.x;
          out[1] = normal.y;
          out[2] = normal.z;
        },
        contains: (x, z) => this.contains(x, z),
      },
      biome: this.biome,
      density: tierCfg.scatterDensity,
      rangeM: tierCfg.scatterRangeM,
      seed: config.detailSeed ^ hashString(tile.meta.id),
      rockLo: 1 - Math.cos((config.rockSlopeLoDeg * Math.PI) / 180),
      rockHi: 1 - Math.cos((config.rockSlopeHiDeg * Math.PI) / 180),
      rockTexture: built.rockTexture,
    });
    this.group.add(this.scatter.group);
    if (mesh) for (const _ of this.assemble(runThrough(this.arrays())));
  }

  private get tinted(): boolean {
    const { scour, paleTalus } = this.fidelity ?? {};
    return !!(
      this.biome.vertexTint ||
      this.carve?.tint ||
      (scour?.tint ?? 0) > 0 ||
      (scour?.shade ?? 0) > 0 ||
      paleTalus
    );
  }

  /** Which chunks each of `parts` threads makes. What may join into one far block stays together. */
  private shares(parts: number): number[] {
    const cells = this.meshChunkCells * FAR_BLOCK_CHUNKS;
    const part = new Map<string, number>();
    const load = new Array<number>(parts).fill(0);
    return this.plan.map(({ options, block }) => {
      const key = block.map((at) => Math.floor(at / cells)).join('|');
      let to = part.get(key);
      if (to === undefined) part.set(key, (to = load.indexOf(Math.min(...load))));
      load[to]! += options.nx * options.nz;
      return to;
    });
  }

  /** Work out every chunk, or one share of them, in small steps. The same on any thread. */
  *arrays(share = 0, parts = 1): Steps<SeabedArrays> {
    const chunks: ChunkArrays[] = [];
    const blocks = new Map<string, number[]>();
    const shares = this.shares(parts);
    for (const [i, { options, block }] of this.plan.entries()) {
      if (shares[i] !== share) continue;
      const chunk = yield* TerrainChunk.arrays(options);
      // Reuse every LOD's existing vertices and draw calls.
      if (this.tinted) chunk.colors = yield* this.tint(chunk.positions, chunk.normals);
      const heavy = chunk.indices[LOD_LEVELS - 1]!.length / 3 > HEAVY_CHUNK_TRIANGLES;
      const cells = this.meshChunkCells * (heavy ? FAR_BLOCK_HEAVY_CHUNKS : FAR_BLOCK_CHUNKS);
      const key = [cells, ...block.map((at) => Math.floor(at / cells))].join('|');
      const joined = blocks.get(key);
      if (joined) joined.push(i);
      else blocks.set(key, [i]);
      chunks[i] = chunk;
      yield;
    }
    const far: FarArrays[] = [];
    for (const members of blocks.values()) {
      if (members.length < 2) continue;
      far.push(farArrays(chunks, members));
      yield;
    }
    return { chunks, far };
  }

  private *assemble(made: SeabedArrays): Generator<void, void, void> {
    for (const [i, arrays] of made.chunks.entries()) {
      const chunk = new TerrainChunk(arrays, this.material, this.plan[i]!.name);
      this.group.add(chunk.mesh);
      this.chunks.push(chunk);
      yield;
    }
    const distant = new THREE.Group();
    distant.name = 'far';
    this.group.add(distant);
    for (const arrays of made.far) {
      const far = new TerrainFar(
        arrays,
        arrays.members.map((i) => this.chunks[i]!),
        this.material,
      );
      this.far.push(far);
      distant.add(far.mesh);
      yield;
    }
    this.plan.length = 0;
  }

  /** Vertex tint for bed geometry whose positions are world metres (offset by `at`), in small steps. */
  private *tint(
    positions: ArrayLike<number>,
    normals: ArrayLike<number>,
    at?: THREE.Matrix4,
  ): Steps<Float32Array> {
    const rimTint = this.fidelity?.scour?.tint ?? 0;
    const moatShade = this.fidelity?.scour?.shade ?? 0;
    const pale = this.fidelity?.paleTalus;
    const colors = new Float32Array(positions.length);
    const p = new THREE.Vector3();
    for (let i = 0; i < colors.length / 3; i++) {
      if (i % 500 === 499) yield;
      p.fromArray(positions, i * 3);
      if (at) p.applyMatrix4(at);
      const tint = this.biome.vertexTint?.(
        p.x,
        p.y / this.exaggeration,
        p.z,
        normals[i * 3 + 1]!,
      ) ?? [1, 1, 1];
      const sc = this.scourAt(p.x, p.z);
      let cool: readonly number[] = this.carve?.tint?.(p.x, p.z) ?? [1, 1, 1];
      let rim = (1 + rimTint * sc.rim) * (1 - moatShade * sc.moat);
      if (pale && this.focus) {
        const near =
          1 -
          THREE.MathUtils.smoothstep(
            Math.hypot(p.x - this.focus.x, p.z - this.focus.z),
            pale.radiusM * 0.25,
            pale.radiusM,
          );
        const drift = valueNoise2(p.x / 22, p.z / 22, this.detail.seed ^ 0x7a);
        const lift = pale.amount * near * (0.55 + 0.45 * drift);
        rim *= 1 + lift;
        // Carbonate flour is cooler than the olive silt it drapes.
        cool = [1 - 0.12 * near, 1, 1 + 0.1 * near];
      }
      colors[i * 3] = tint[0] * rim * cool[0];
      colors[i * 3 + 1] = tint[1] * rim * cool[1];
      colors[i * 3 + 2] = tint[2] * rim * cool[2];
    }
    return colors;
  }

  /** Draw a prop's own mud (a drift against a hull) as part of this seabed. */
  dress(mesh: THREE.Mesh): void {
    const n = mesh.geometry.getAttribute('position').count;
    mesh.geometry.setAttribute(
      'aCavity',
      new THREE.BufferAttribute(new Uint8Array(n).fill(128), 1, true),
    );
    if ((this.material as THREE.MeshStandardMaterial).vertexColors) {
      const { position, normal } = mesh.geometry.attributes;
      const colors = this.tint(position!.array, normal!.array, mesh.matrixWorld);
      mesh.geometry.setAttribute('color', new THREE.BufferAttribute(runThrough(colors), 3));
    }
    mesh.material = this.material;
  }

  // ---------------------------------------------------------------- sampling

  /** Raw grid sample, clamped to the grid edge. Metres, negative below sea level. */
  heightAtCell(col: number, row: number): number {
    const c = col < 0 ? 0 : col > this.cols - 1 ? this.cols - 1 : col;
    const r = row < 0 ? 0 : row > this.rows - 1 ? this.rows - 1 : row;
    return this.heights[r * this.cols + c] as number;
  }

  /** World X (east metres) of a grid column. */
  worldXOfCol(col: number): number {
    return col * this.dx - this.halfW;
  }

  /** World Z (south metres) of a grid row. Row 0 is the NORTH edge -> most negative Z. */
  worldZOfRow(row: number): number {
    return row * this.dz - this.halfD;
  }

  /**
   * Bilinearly interpolated survey elevation, exaggeration and any site carve
   * applied, with no procedural detail. Carves are authored reconstructions.
   */
  sampleDataHeight(x: number, z: number): number {
    const fx = (x + this.halfW) / this.dx;
    const fz = (z + this.halfD) / this.dz;
    const c0 = Math.floor(fx);
    const r0 = Math.floor(fz);
    const tx = fx - c0;
    const tz = fz - r0;

    const h00 = this.heightAtCell(c0, r0);
    const h10 = this.heightAtCell(c0 + 1, r0);
    const h01 = this.heightAtCell(c0, r0 + 1);
    const h11 = this.heightAtCell(c0 + 1, r0 + 1);

    const top = h00 + (h10 - h00) * tx;
    const bottom = h01 + (h11 - h01) * tx;
    const measured = (top + (bottom - top) * tz) * this.exaggeration;
    return this.carve ? this.carve.apply(x, z, measured) : measured;
  }

  /**
   * Slope of the measured surface in degrees. Deliberately computed from the
   * data only: the detail amplitude depends on it, and feeding detail back into
   * its own amplitude would make the field non-deterministic across chunks.
   */
  dataSlopeDeg(x: number, z: number): number {
    const gx =
      (this.sampleDataHeight(x + this.dx, z) - this.sampleDataHeight(x - this.dx, z)) /
      (2 * this.dx);
    const gz =
      (this.sampleDataHeight(x, z + this.dz) - this.sampleDataHeight(x, z - this.dz)) /
      (2 * this.dz);
    return (Math.atan(Math.hypot(gx, gz)) * 180) / Math.PI;
  }

  /** The procedural detail displacement alone, in metres. 0 in pure-data mode. */
  detailHeight(x: number, z: number): number {
    if (this.detail.strength <= 0) return 0;
    const slope = this.dataSlopeDeg(x, z);
    const broad = detailAt(x, z, slope, this.detail);
    if (!this.fidelity || !this.focus) return broad;
    const f = this.fidelity;
    const scour = this.scourAt(x, z);
    const distance = Math.hypot(x - this.focus.x, z - this.focus.z);
    const fade =
      1 - THREE.MathUtils.smoothstep(distance, f.focus.radiusM, f.focus.radiusM + f.focus.fadeM);
    const rock = THREE.MathUtils.smoothstep(slope, 8, 28);
    // Rounded erosion rills and resistant beds: resolved relief, not independent shader displacement.
    const u = x / f.reliefWavelengthM;
    const v = z / f.reliefWavelengthM;
    const rill =
      1 - Math.abs(2 * valueNoise2(u, v * (f.rillStretch ?? 0.35), this.detail.seed ^ 0x51) - 1);
    const bed = Math.sin(
      (u * 0.35 + v + valueNoise2(u * 0.3, v * 0.3, this.detail.seed)) * Math.PI * 2,
    );
    return (
      broad +
      scour.height +
      (bed * (f.reliefBed ?? 0.35) - rill * rill * 0.65) *
        f.reliefM *
        rock *
        fade *
        this.detail.strength
    );
  }

  /**
   * Scour moat at a position: height offset (m) and rim weight 0..1. The moat is deepest against
   * the footprint and irregular along its length; the rim is a low silty berm just outside it.
   * A profile with a `bank` is the other case: mud ploughed up against the hull.
   */
  scourAt(x: number, z: number): { height: number; rim: number; moat: number } {
    const s = this.scour;
    const p = this.fidelity?.scour;
    if (!s || !p) return { height: 0, rim: 0, moat: 0 };
    // Footprint frame: +z along the heading.
    const ox = x - s.x;
    const oz = z - s.z;
    const lx = ox * s.cos + oz * s.sin;
    const lz = -ox * s.sin + oz * s.cos;
    const ease = THREE.MathUtils.smoothstep;
    // A ship's plan is fine at the forward end; the bed closes in with it.
    const fine = p.bank
      ? 1 - (1 - THREE.MathUtils.clamp((lz + p.halfLengthM) / p.bank.entryM, 0, 1)) ** 2.3
      : 1;
    const qx = Math.abs(lx) - p.halfWidthM * fine;
    const qz = Math.abs(lz) - p.halfLengthM;
    const d = Math.hypot(Math.max(qx, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qz), 0);
    const irregular = 0.65 + 0.7 * valueNoise2(x / 17, z / 17, this.detail.seed ^ 0x3b);
    if (p.bank) {
      const along = ease(lz, -p.halfLengthM, p.halfLengthM * p.bank.reach);
      const crest = THREE.MathUtils.lerp(p.bank.foreM, p.bank.aftM, along);
      const out = THREE.MathUtils.clamp(d / (p.widthM * (0.7 + 0.5 * irregular)), 0, 1);
      const height = crest * (1 - out) ** 2 * (d > 0 ? 0.8 + 0.2 * irregular : 1);
      return { height: height * this.detail.strength, rim: 0, moat: 0 };
    }
    const hug = 1 - ease(d, 0, p.widthM);
    const moat = p.depthM * irregular * hug;
    const rim =
      ease(d, p.widthM * 0.85, p.widthM * 1.1) * (1 - ease(d, p.widthM * 1.1, p.widthM * 1.9));
    return { height: (rim * p.rimM - moat) * this.detail.strength, rim, moat: hug };
  }

  /**
   * Seabed elevation in metres (negative below sea level). Supported Low detail,
   * carved and fidelity paths interpolate the near mesh triangles for contact.
   * Uncarved pure-data queries remain bilinear; unprofiled Medium/High and
   * out-of-tile queries retain the continuous surface reconstruction.
   */
  sampleHeight(x: number, z: number): number {
    if (this.detail.strength <= 0 && !this.carve) return this.sampleDataHeight(x, z);
    if (
      (!this.fidelity && !this.carve && this.stats.tier !== 'low') ||
      !this.contains(x, z) ||
      this.patchSubdivs.size === 0
    )
      return this.surfaceHeight(x, z);
    // Coarse Low detail and sharp carves can deviate substantially between vertices.
    // Reuse the near triangles for contact, keeping surfaceHeight as the vertex source.
    const c = Math.min(this.cols - 2, Math.floor((x + this.halfW) / this.dx));
    const r = Math.min(this.rows - 2, Math.floor((z + this.halfD) / this.dz));
    const c0 = Math.floor(c / this.meshChunkCells) * this.meshChunkCells;
    const r0 = Math.floor(r / this.meshChunkCells) * this.meshChunkCells;
    const s = this.patchSubdivs.get(`${c0}|${r0}`) ?? 1;
    const fx = (x - this.worldXOfCol(c0)) / (this.dx / s);
    const fz = (z - this.worldZOfRow(r0)) / (this.dz / s);
    const i = Math.floor(fx);
    const j = Math.floor(fz);
    const tx = fx - i;
    const tz = fz - j;
    const x0 = this.worldXOfCol(c0) + (i * this.dx) / s;
    const z0 = this.worldZOfRow(r0) + (j * this.dz) / s;
    const gx = c0 * s + i;
    const gz = r0 * s + j;
    const b = this.latticeHeight(gx + 1, gz, s, x0 + this.dx / s, z0);
    const d = this.latticeHeight(gx, gz + 1, s, x0, z0 + this.dz / s);
    if (tx + tz <= 1) {
      const a = this.latticeHeight(gx, gz, s, x0, z0);
      return a + (b - a) * tx + (d - a) * tz;
    }
    const e = this.latticeHeight(gx + 1, gz + 1, s, x0 + this.dx / s, z0 + this.dz / s);
    return e + (d - e) * (1 - tx) + (b - e) * (1 - tz);
  }

  /** Cached `surfaceHeight` at lattice corner (gx, gz) of a patch with `s` subdivisions per cell. */
  private latticeHeight(gx: number, gz: number, s: number, x: number, z: number): number {
    const key = (gz + 1024) * 1048576 + (gx + 1024) + s * 1099511627776;
    let h = this.latticeHeights.get(key);
    if (h === undefined) {
      if (this.latticeHeights.size >= 400_000) this.latticeHeights.clear();
      h = this.surfaceHeight(x, z);
      this.latticeHeights.set(key, h);
    }
    return h;
  }

  /** Continuous reconstruction used by the vertex sampler and derivative normals. */
  private surfaceHeight(x: number, z: number): number {
    let base = this.sampleDataHeight(x, z);
    if (this.fidelity && this.detail.strength > 0) {
      const fx = THREE.MathUtils.clamp((x + this.halfW) / this.dx, 0, this.cols - 1);
      const fz = THREE.MathUtils.clamp((z + this.halfD) / this.dz, 0, this.rows - 1);
      const c = Math.floor(fx);
      const r = Math.floor(fz);
      const measured =
        monotoneCubic(
          this.cubicRow(c, r - 1, fx - c),
          this.cubicRow(c, r, fx - c),
          this.cubicRow(c, r + 1, fx - c),
          this.cubicRow(c, r + 2, fx - c),
          fz - r,
        ) * this.exaggeration;
      // The cubic replaces the bilinear survey surface, so the site carve must be reapplied.
      base = this.carve ? this.carve.apply(x, z, measured) : measured;
    }
    return base + this.detailHeight(x, z);
  }

  private cubicRow(c: number, r: number, t: number): number {
    return monotoneCubic(
      this.heightAtCell(c - 1, r),
      this.heightAtCell(c, r),
      this.heightAtCell(c + 1, r),
      this.heightAtCell(c + 2, r),
      t,
    );
  }

  private normalStepScale(x: number, z: number): number {
    if (!this.fidelity || !this.focus) return 1;
    const f = this.fidelity.focus;
    const fade = THREE.MathUtils.smoothstep(
      Math.hypot(x - this.focus.x, z - this.focus.z),
      f.radiusM,
      f.radiusM + f.fadeM,
    );
    return this.baseSubdiv / THREE.MathUtils.lerp(this.normalSubdiv, this.baseSubdiv, fade);
  }

  /**
   * Upward surface normal at a world position, from central differences on the
   * sampled height field (detail included). Always a unit vector with positive Y.
   */
  getNormal(x: number, z: number, out = new THREE.Vector3()): THREE.Vector3 {
    const scale = this.normalStepScale(x, z);
    const ex = this.fidelity ? (this.dx / this.baseSubdiv) * scale : this.dx;
    const ez = this.fidelity ? (this.dz / this.baseSubdiv) * scale : this.dz;
    const hL = this.surfaceHeight(x - ex, z);
    const hR = this.surfaceHeight(x + ex, z);
    const hN = this.surfaceHeight(x, z - ez);
    const hS = this.surfaceHeight(x, z + ez);
    // Tangents: (2ex, hR-hL, 0) along +X and (0, hS-hN, 2ez) along +Z.
    // Their cross product, normalised and oriented upward.
    return out.set(-(hR - hL) * 2 * ez, 4 * ex * ez, -(hS - hN) * 2 * ex).normalize();
  }

  /** True if a world XZ position lies inside the tile footprint. */
  contains(x: number, z: number): boolean {
    return Math.abs(x) <= this.halfW && Math.abs(z) <= this.halfD;
  }

  /** Colour for a depth, from the configured ramp (linear RGB interpolation). */
  colorForDepth(depth: number, out = new THREE.Color()): THREE.Color {
    const ramp = this.ramp;
    const first = ramp[0] as RampStop;
    const last = ramp[ramp.length - 1] as RampStop;
    if (depth <= first.depth) return out.setRGB(first.r, first.g, first.b);
    if (depth >= last.depth) return out.setRGB(last.r, last.g, last.b);
    for (let i = 1; i < ramp.length; i++) {
      const b = ramp[i] as RampStop;
      if (depth <= b.depth) {
        const a = ramp[i - 1] as RampStop;
        const t = (depth - a.depth) / (b.depth - a.depth || 1);
        return out.setRGB(a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
      }
    }
    return out.setRGB(last.r, last.g, last.b);
  }

  // --------------------------------------------------------------------- LOD

  /**
   * Pick a LOD level per chunk from its distance to the camera, and refresh the
   * visibility statistics. Call once per rendered frame, before `render`.
   *
   * Three does its own frustum culling at draw time using each chunk's bounding
   * sphere; we repeat the test here purely to *report* how many chunks are
   * actually submitted, which is the number that matters for the draw-call
   * budget and is otherwise invisible.
   */
  update(camera: THREE.Camera): void {
    camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);
    const eye = camera.position;

    let visible = 0;
    let drawn = 0;
    const counts = [0, 0, 0];
    for (const chunk of this.chunks) {
      // Large spherical bounds overstate proximity to distant survey patches. The fidelity
      // profile spends near detail by distance to the actual footprint/height extent instead.
      const d = this.fidelity
        ? chunk.bounds.distanceToPoint(eye)
        : eye.distanceTo(chunk.center) - chunk.radius;
      const level = d < this.lodNear ? 0 : d < this.lodFar ? 1 : 2;
      chunk.setLod(level);
      this.sphere.center.copy(chunk.center);
      this.sphere.radius = chunk.radius;
      // Steep chunks have broad spheres that can reach the view while every
      // triangle is offscreen. The bounds include skirts, so reject those boxes too.
      chunk.mesh.visible =
        this.frustum.intersectsSphere(this.sphere) && this.frustum.intersectsBox(chunk.bounds);
      if (chunk.mesh.visible) {
        visible++;
        drawn += chunk.activeTriangles;
        counts[chunk.currentLod] = (counts[chunk.currentLod] as number) + 1;
      }
    }
    for (const block of this.far) block.update(LOD_LEVELS - 1);
    this.scatter.update(camera);
    this.stats.visibleChunks = visible;
    this.stats.drawnTriangles = drawn;
    this.stats.lodCounts = counts;
  }

  /** One-line summary for the debug overlay / console. */
  debugString(): string {
    const s = this.stats;
    return (
      `terrain ${this.meta.id} [${s.tier}] ` +
      `${s.chunks} chunks / ${(s.vertices / 1e6).toFixed(2)}M verts (subdiv ${s.subdiv}` +
      (s.requestedSubdiv > s.subdiv ? `, capped from ${s.requestedSubdiv} by vertex budget` : '') +
      `) | ` +
      `drawn ${s.visibleChunks} chunks, ${(s.drawnTriangles / 1e3).toFixed(0)}k tris | ` +
      `lod ${s.lodCounts.join('/')} | tex ${s.textureSize}px` +
      (s.subdivisionCounts
        ? ` | subdivisions ${Object.entries(s.subdivisionCounts)
            .map(([sub, count]) => `${sub}:${count}`)
            .join('/')}`
        : '')
    );
  }

  dispose(): void {
    this.latticeHeights.clear();
    this.scatter.dispose();
    for (const chunk of this.chunks) chunk.dispose();
    this.chunks.length = 0;
    for (const block of this.far) block.mesh.geometry.dispose();
    this.far.length = 0;
    this.material.dispose();
    for (const t of this.textures) t.dispose();
    this.group.clear();
  }

  // ----------------------------------------------------------------- meshing

  private planChunks(
    config: TerrainConfig,
    tier: GraphicsTier,
    subdiv: number,
    textureSize: number,
  ): TerrainStats {
    const sub = Math.max(1, Math.round(subdiv));
    const chunkCells = Math.max(4, this.fidelity?.chunkCells ?? config.chunkCells);
    this.meshChunkCells = chunkCells;
    const field = { surfaceY: (x: number, z: number): number => this.surfaceHeight(x, z) };

    const patches: Array<{
      c0: number;
      c1: number;
      r0: number;
      r1: number;
      sub: number;
      distance: number;
    }> = [];
    const cost = (p: (typeof patches)[number], s: number): number => {
      const nx = (p.c1 - p.c0) * s + 1;
      const nz = (p.r1 - p.r0) * s + 1;
      return nx * nz + 2 * nx + 2 * nz;
    };
    const addPatch = (c0: number, r0: number, cells: number): void => {
      const c1 = Math.min(c0 + cells, this.cols - 1);
      const r1 = Math.min(r0 + cells, this.rows - 1);
      const x = this.focus?.x ?? 0;
      const z = this.focus?.z ?? 0;
      // Distance to the footprint, not its centre: every chunk touching the detail envelope qualifies.
      const distance = Math.hypot(
        Math.max(this.worldXOfCol(c0) - x, 0, x - this.worldXOfCol(c1)),
        Math.max(this.worldZOfRow(r0) - z, 0, z - this.worldZOfRow(r1)),
      );
      patches.push({ c0, c1, r0, r1, sub, distance });
    };
    // Keep distant survey chunks large. Only split chunks touching the playable envelope;
    // refining the entire 40 km tile would spend hundreds of extra draws on invisible detail.
    const outerCells = this.fidelity ? Math.max(chunkCells, config.chunkCells) : chunkCells;
    for (let r0 = 0; r0 < this.rows - 1; r0 += outerCells) {
      for (let c0 = 0; c0 < this.cols - 1; c0 += outerCells) {
        addPatch(c0, r0, outerCells);
        const parent = patches[patches.length - 1]!;
        if (
          this.fidelity &&
          outerCells > chunkCells &&
          parent.distance <= this.fidelity.focus.radiusM + this.fidelity.focus.fadeM
        ) {
          patches.pop();
          for (let r = r0; r < parent.r1; r += chunkCells) {
            for (let c = c0; c < parent.c1; c += chunkCells) addPatch(c, r, chunkCells);
          }
        }
      }
    }
    if (this.fidelity) {
      // Include skirts and duplicate boundaries in the local budget. Preserve the old allocation
      // for other sites. Closest patches get first claim on the remaining resident vertices.
      let resident = patches.reduce((sum, p) => sum + cost(p, sub), 0);
      for (const p of [...patches].sort((a, b) => a.distance - b.distance)) {
        if (p.distance > this.fidelity.focus.radiusM + this.fidelity.focus.fadeM) continue;
        let wanted = Math.max(sub, this.fidelity.nearSubdiv[tier]);
        while (
          wanted > sub &&
          config.maxVertices > 0 &&
          resident + cost(p, wanted) - cost(p, sub) > config.maxVertices
        )
          wanted = Math.max(sub, wanted / 2);
        resident += cost(p, wanted) - cost(p, sub);
        p.sub = wanted;
      }
    }

    let vertices = 0;
    let triangles = 0;

    const subdivisionCounts: Record<number, number> = {};
    for (const { c0, c1, r0, r1, sub: localSub } of patches) {
      for (let r = r0; r < r1; r += chunkCells) {
        for (let c = c0; c < c1; c += chunkCells) this.patchSubdivs.set(`${c}|${r}`, localSub);
      }
      subdivisionCounts[localSub] = (subdivisionCounts[localSub] ?? 0) + 1;
      const options: ChunkOptions = {
        field,
        x0: this.worldXOfCol(c0),
        z0: this.worldZOfRow(r0),
        nx: (c1 - c0) * localSub + 1,
        nz: (r1 - r0) * localSub + 1,
        stepX: this.dx / localSub,
        stepZ: this.dz / localSub,
        normalStepX: this.fidelity ? this.dx / sub : undefined,
        normalStepZ: this.fidelity ? this.dz / sub : undefined,
        normalStepScaleAt: this.fidelity
          ? (x: number, z: number) => this.normalStepScale(x, z)
          : undefined,
        lodStrides:
          this.fidelity && localSub > sub
            ? ([1, localSub / sub, (localSub * 2) / sub] as const)
            : undefined,
        skirtDepthM: config.skirtDepthM,
      };
      this.plan.push({ options, name: `chunk_${c0}_${r0}`, block: [c0, r0] });
      const { nx, nz } = options;
      vertices += nx * nz + 2 * nx + 2 * nz;
      triangles += 2 * (nx - 1) * (nz - 1) + 4 * (nx + nz - 2);
    }

    return {
      chunks: patches.length,
      vertices,
      triangles,
      visibleChunks: patches.length,
      drawnTriangles: triangles,
      lodCounts: new Array(LOD_LEVELS).fill(0),
      subdiv: sub,
      requestedSubdiv: sub,
      tier,
      textureSize,
      ...(this.fidelity ? { subdivisionCounts } : {}),
    };
  }
}

/** The seabed's arrays from a few workers, a share each; some cores stay free for the game itself. */
async function elsewhere(
  tile: Tile,
  config: TerrainConfig,
  tier: GraphicsTier,
): Promise<SeabedArrays> {
  const parts = Math.min(3, Math.max(1, (navigator.hardwareConcurrency || 4) - 3));
  const workers: Worker[] = [];
  const share = (part: number): Promise<SeabedArrays> =>
    new Promise((done, failed) => {
      const worker = new Worker(new URL('./seabed.worker.ts', import.meta.url), { type: 'module' });
      workers.push(worker);
      worker.onmessage = ({ data }: MessageEvent<SeabedArrays>) => done(data);
      worker.onerror = failed;
      worker.postMessage({ tile, config, tier, part, parts });
    });
  try {
    const made = await Promise.all(Array.from({ length: parts }, (_, part) => share(part)));
    const chunks: ChunkArrays[] = [];
    for (const some of made) some.chunks.forEach((chunk, i) => (chunks[i] = chunk));
    const far = made.flatMap((some) => some.far);
    return { chunks, far: far.sort((a, b) => a.members[0]! - b.members[0]!) };
  } finally {
    for (const worker of workers) worker.terminate();
  }
}
