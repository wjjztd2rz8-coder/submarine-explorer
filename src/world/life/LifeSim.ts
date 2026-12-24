/**
 * The life simulation: a fixed pool of animals, grouped into schools,
 * swarms, patches and passing animals, spawned and despawned in a radius
 * around the sub from the site's table. Pure TypeScript (no Three.js, no
 * DOM), driven by an explicit `dt` and a seedable random source, so the
 * unit tests run it headless.
 *
 * What spawns where:
 *  - mobile groups (schools, drifters, cruisers, hoverers, swarms,
 *    cephalopods) are topped up toward each table row's `weight` while the
 *    sub is inside the row's depth band; a species may only start if the
 *    tier's draw-call budget has a slot (`maxSpecies`);
 *  - rooted animals and crawlers are placed by stable grid cell: a cell
 *    always rolls the same patch, so coral stays where it was when you
 *    come back;
 *  - one rare appearance per site, with a chance per minute and a cooldown.
 *
 * Nothing comes or goes in view (`sight.ts`): only the first population, laid down while the fall still
 * covers the site, may stand anywhere. After that animals start where the player cannot see them and swim in,
 * rooted ones are laid out ahead further off than they can be made out, and only unseen animals are let go.
 */

import { Agent, type Group, type SimEnv, type SubInfo } from './agent.js';
import { mulberry32, hash3, clamp, darkness, lerp, type Rand } from './rng.js';
import type { Sight } from './sight.js';
import { integrate, moveHub, tickGroup, type SteerCtx } from './steer.js';
import {
  bandOverlap,
  buildEntries,
  cellChance,
  entryBand,
  inBand,
  isBedBound,
  isCellBound,
  pickActiveSpecies,
  type SpawnRow,
} from './tables.js';
import { SPECIES_BY_ID } from './catalogue.js';
import type { LifeTier, RareRule, SiteTable, SpeciesDef } from './types.js';

/** Steering tick rate. Positions integrate every frame; decisions run at this rate. */
export const TICK = 1 / 15;

interface SimOptions {
  tier: LifeTier;
  table: SiteTable | undefined;
  env: SimEnv;
  rand?: Rand;
  /** Seed for the cell hash (a site always lays out the same corals). */
  seed?: number;
  /** Optional authored habitat, populated before random groups consume the pool. */
  populate?: (sim: LifeSim, sub: SubInfo) => void;
}

interface SimStats {
  agents: number;
  groups: number;
  species: number;
  /** Live species ids. */
  liveSpecies: string[];
}

/** Room beside the picture that is planted as well, for the turn that comes next (rad). */
const BESIDE = 0.5;
/** The biggest of a patch, against the size of its kind. */
const GROWN = 1.4;

/** Nobody sees how fast it comes until it can be seen. */
const HURRY = 3;

interface CellState {
  groups: Group[];
  done: Set<number>;
}

export class LifeSim {
  readonly tier: LifeTier;
  readonly env: SimEnv;
  readonly rand: Rand;
  readonly seed: number;
  readonly rows: SpawnRow[];
  readonly rare: RareRule | null;
  /** The species of the rare appearance: it needs its mesh ready like the rest. */
  readonly rareDef: SpeciesDef | null;
  /** The pool; `alive` marks live entries. */
  readonly pool: Agent[];
  readonly groups: Group[] = [];
  readonly steer: SteerCtx;
  elapsed = 0;
  /** Species allowed to start new groups at the current depth. */
  activeRows: SpawnRow[] = [];
  /** Seconds until the next appearance may roll. */
  rareCooldown = 0;
  /** Called whenever the rare appearance is spawned. */
  onRare: ((def: SpeciesDef) => void) | null = null;
  /** What the player can make out. Without one (tests) everything counts as unseen. */
  sight: Sight | null = null;

  private readonly free: Agent[] = [];
  private readonly cells = new Map<string, CellState>();
  private readonly speciesCount = new Map<string, number>();
  private nextId = 1;
  private tickAcc = 0;
  private spawnAcc = 0;
  private slowAcc = 0;
  private rareAcc = 0;
  private lastX = Infinity;
  private lastZ = Infinity;
  private started = false;
  /** Laying out the site while nobody looks, or placing a preview: anywhere will do. */
  private anywhere = false;
  private readonly populate: SimOptions['populate'];

  constructor(opts: SimOptions) {
    this.tier = opts.tier;
    this.env = opts.env;
    this.rand = opts.rand ?? mulberry32(0x5eed);
    this.seed = opts.seed ?? 1;
    this.populate = opts.populate;
    this.rows = buildEntries(opts.table);
    this.rare = opts.table?.rare ?? null;
    this.rareDef = (this.rare && SPECIES_BY_ID.get(this.rare.species)) ?? null;
    this.pool = Array.from({ length: opts.tier.maxAgents }, (_, i) => {
      const a = new Agent();
      a.id = i;
      return a;
    });
    for (let i = this.pool.length - 1; i >= 0; i--) this.free.push(this.pool[i]!);
    this.steer = {
      env: this.env,
      sub: undefined as unknown as SubInfo,
      rand: this.rand,
      tier: this.tier,
      eye: null,
      elapsed: 0,
    };
  }

  /** Install the bioluminescence callback (the renderer emits sparks). */
  setFlashHandler(fn: ((a: Agent, strength: number) => void) | undefined): void {
    if (fn) this.steer.flash = fn;
    else delete this.steer.flash;
  }

  capacityOf(def: SpeciesDef): number {
    return Math.min(def.maxCount, this.tier.maxAgents);
  }

  get liveCount(): number {
    return this.pool.length - this.free.length;
  }

  countOf(speciesId: string): number {
    return this.speciesCount.get(speciesId) ?? 0;
  }

  stats(): SimStats {
    const live = [...this.speciesCount.entries()].filter(([, n]) => n > 0).map(([id]) => id);
    return {
      agents: this.liveCount,
      groups: this.groups.length,
      species: live.length,
      liveSpecies: live,
    };
  }

  /** Remove every animal at once (a teleport or a restart). */
  clear(): void {
    for (const a of this.pool) if (a.alive) this.release(a);
    this.groups.length = 0;
    this.cells.clear();
    this.speciesCount.clear();
    this.started = false;
  }

  // ------------------------------------------------------------- the frame

  /** Lay out the site when there is nothing yet, or the sub has been put down somewhere else. */
  settle(sub: SubInfo): void {
    this.steer.sub = sub;
    if (this.started && Math.hypot(sub.x - this.lastX, sub.z - this.lastZ) > this.tier.radius * 0.6)
      this.clear();
    if (!this.started) this.fillAround(sub);
    this.lastX = sub.x;
    this.lastZ = sub.z;
  }

  update(dt: number, sub: SubInfo): void {
    this.settle(sub);
    this.elapsed += dt;
    this.steer.elapsed = this.elapsed;

    this.tickAcc += Math.min(dt, 0.25);
    let ticks = 0;
    while (this.tickAcc >= TICK && ticks < 3) {
      this.tickAcc -= TICK;
      ticks++;
      for (const g of this.groups) {
        moveHub(g, this.steer, TICK);
        tickGroup(g, this.steer, TICK);
      }
    }
    if (this.tickAcc > TICK * 3) this.tickAcc = 0;

    this.spawnAcc += dt;
    if (this.spawnAcc >= 0.3) {
      this.spawnAcc = 0;
      this.spawnPass(sub);
      this.cellPass(sub);
      for (const g of this.groups) {
        if (g.hurry > 1 && (g.age > 40 || this.seen(g.def, g.cx, g.cy, g.cz, 2))) g.hurry = 1;
      }
    }
    this.slowAcc += dt;
    if (this.slowAcc >= 0.5) {
      this.slowAcc = 0;
      this.despawnPass(sub);
      this.refreshActive(sub);
    }
    this.rareAcc += dt;
    if (this.rareAcc >= 1) {
      this.rareAcc = 0;
      this.rareTick(sub);
    }

    // Include births from every population pass in this frame's water limits.
    for (const a of this.pool) if (a.alive) integrate(a, this.env, dt);
  }

  /** The first frame, a teleport: populate the whole radius now. */
  private fillAround(sub: SubInfo): void {
    this.started = true;
    this.anywhere = true;
    this.refreshActive(sub);
    this.populate?.(this, sub);
    for (let i = 0; i < 40; i++) this.spawnPass(sub);
    this.cellPass(sub);
    this.anywhere = false;
    // Settle the first positions and glow phases so frame zero is not a snapshot.
    for (let i = 0; i < 12; i++) for (const g of this.groups) tickGroup(g, this.steer, TICK);
  }

  private refreshActive(sub: SubInfo): void {
    const live = new Set<string>();
    for (const [id, n] of this.speciesCount) if (n > 0) live.add(id);
    const reach = this.tier.radius * 0.85;
    // One slot of the budget stays free for the site's rare appearance.
    const cap = Math.max(1, this.tier.maxSpecies - (this.rare ? 1 : 0));
    this.activeRows = pickActiveSpecies(this.rows, -sub.y, reach, cap, live);
  }

  // -------------------------------------------------------------- spawning

  /** Would an animal of this kind, `k` times the usual size and anywhere within `spread` of here, be noticed? */
  private seen(def: SpeciesDef, x: number, y: number, z: number, spread = 0, k = 1.15): boolean {
    if (this.anywhere || !this.sight) return false;
    return this.sight.sees(x, y, z, def.size * def.visScale * k, spread, def.glow !== 'none');
  }

  private seesAnimal(a: Agent): boolean {
    return this.seen(a.def, a.x, a.y, a.z, 0, a.scale);
  }

  /**
   * A spot out of sight, `near` to `far` metres off: beside the picture for the most part, so what starts
   * there soon swims into it. `level` gives the height to use at a spot, or null where it will not do.
   */
  private outOfSight(
    sub: SubInfo,
    def: SpeciesDef,
    spread: number,
    near: number,
    far: number,
    level: (x: number, z: number) => number | null,
  ): { x: number; y: number; z: number } | null {
    const r = this.rand;
    const ahead = this.sight
      ? Math.atan2(this.sight.dirX, this.sight.dirZ)
      : Math.atan2(sub.fx, sub.fz);
    const half = this.sight?.half ?? 0.7;
    for (let attempt = 0; attempt < 12; attempt++) {
      // First just past the edges of the picture, then anywhere, the far end of the view included.
      const off = attempt < 8 ? half + 0.2 + r() * 0.9 : r() * Math.PI;
      const bearing = ahead + (r() < 0.5 ? -off : off);
      // As near as it can be hidden, so it does not take long.
      const dist = near + (far - near) * r() * ((attempt + 1) / 12);
      const x = sub.x + Math.sin(bearing) * dist;
      const z = sub.z + Math.cos(bearing) * dist;
      const y = level(x, z);
      if (y !== null && !this.seen(def, x, y, z, spread)) return { x, y, z };
    }
    return null;
  }

  /** A point in the water `metres` ahead of the camera, a little to one side: where arrivals are headed. */
  private ahead(sub: SubInfo, metres: number): { x: number; z: number } {
    const h = Math.hypot(sub.fx, sub.fz) || 1;
    const dx = this.sight ? this.sight.dirX : sub.fx / h;
    const dz = this.sight ? this.sight.dirZ : sub.fz / h;
    const side = (this.rand() - 0.5) * metres * 0.7;
    return { x: sub.x + dx * metres - dz * side, z: sub.z + dz * metres + dx * side };
  }

  /** Send a new group into view: it swims there from where it started. */
  private headFor(g: Group, x: number, z: number): void {
    const hd = Math.atan2(x - g.hx, z - g.hz);
    g.gx = x;
    g.gz = z;
    g.goalIn = 40;
    g.hurry = HURRY;
    if (g.def.archetype !== 'school' && g.def.archetype !== 'drifter') {
      g.hx = x;
      g.hz = z;
      if (g.def.archetype !== 'swarm') g.spread = Math.min(g.spread, 7);
      g.hy = this.env.groundAt(x, z) + lerp(...(g.def.altitude ?? [1.5, 6]), 0.5);
    }
    for (const a of g.members) {
      const sp = Math.hypot(a.vx, a.vz) || g.def.speed[0];
      a.hd = a.yaw = hd + (this.rand() - 0.5) * 0.5;
      a.vx = Math.sin(a.hd) * sp;
      a.vz = Math.cos(a.hd) * sp;
      a.timer = g.def.archetype === 'swarm' ? 0 : 6 + this.rand() * 6;
    }
  }

  private acquire(): Agent | undefined {
    return this.free.pop();
  }

  private release(a: Agent): void {
    if (!a.alive) return;
    a.alive = false;
    const id = a.def.id;
    this.speciesCount.set(id, Math.max(0, (this.speciesCount.get(id) ?? 1) - 1));
    const g = a.group;
    const i = g.members.indexOf(a);
    if (i >= 0) g.members.splice(i, 1);
    if (g.members.length === 0) {
      const gi = this.groups.indexOf(g);
      if (gi >= 0) this.groups.splice(gi, 1);
    }
    this.free.push(a);
  }

  private groupCount(rowIndex: number): number {
    let n = 0;
    for (const g of this.groups) if (g.row?.index === rowIndex && g.cell === '') n++;
    return n;
  }

  private newGroup(def: SpeciesDef, row: SpawnRow | null, x: number, y: number, z: number): Group {
    return {
      id: this.nextId++,
      def,
      row,
      members: [],
      gx: x,
      gy: y,
      gz: z,
      goalIn: 0,
      hx: x,
      hy: y,
      hz: z,
      spread: 6,
      dx: 0,
      dz: 1,
      targetY: y,
      alarm: 0,
      cx: x,
      cy: y,
      cz: z,
      avx: 0,
      avy: 0,
      avz: 0,
      cell: '',
      rare: false,
      curious: false,
      passed: false,
      hurry: 1,
      age: 0,
    };
  }

  /** Put one animal in a group; returns it, or undefined when the pool or species cap is full. */
  private addAgent(g: Group, x: number, y: number, z: number): Agent | undefined {
    const def = g.def;
    if (this.countOf(def.id) >= this.capacityOf(def)) return undefined;
    const a = this.acquire();
    if (!a) return undefined;
    const r = this.rand;
    a.alive = true;
    a.def = def;
    a.group = g;
    a.x = x;
    a.y = y;
    a.z = z;
    a.vx = a.vy = a.vz = 0;
    a.ex = a.ey = a.ez = 0;
    a.scale = 0.86 + 0.28 * r();
    a.age = 0;
    a.alarm = 0;
    a.glow = 0;
    a.flashIn = 4 + r() * 20;
    a.alt = 0;
    a.seed = r();
    a.hd = r() * Math.PI * 2;
    a.yaw = a.hd;
    a.pitch = 0;
    a.roll = 0;
    a.phase = r() * Math.PI * 2;
    a.timer = r() * 3;
    a.burst = 0;
    a.tx = x;
    a.ty = y;
    a.tz = z;
    a.cellKey = g.cell;
    a.d2 = 0;
    g.members.push(a);
    this.speciesCount.set(def.id, this.countOf(def.id) + 1);
    return a;
  }

  /** Pick the group size for a row, scaled a little by the tier's density. */
  private groupSize(row: SpawnRow | null, def: SpeciesDef, range?: [number, number]): number {
    const g = range ?? row?.entry.group ?? [1, 1];
    const n = lerp(g[0], g[1] + 0.999, this.rand());
    const k =
      def.archetype === 'sessile' || def.archetype === 'crawler'
        ? 1
        : 0.55 + 0.45 * this.tier.density;
    return Math.max(1, Math.floor(n * k));
  }

  /**
   * Create a mobile group of `def` centred at (x, y, z). Positions and the
   * archetype's initial state are set here; the steering takes it from there.
   */
  placeGroup(
    def: SpeciesDef,
    row: SpawnRow | null,
    x: number,
    y: number,
    z: number,
    n: number,
  ): Group | null {
    const r = this.rand;
    const g = this.newGroup(def, row, x, y, z);
    const L = def.size * def.visScale;
    let radius: number;
    switch (def.archetype) {
      case 'school':
        radius = Math.max(1.2, Math.cbrt(n) * Math.max(0.5, L * 2.6));
        break;
      case 'swarm':
        radius = (def.size < 0.05 ? 2.4 : 3.2) + Math.cbrt(n) * 0.7;
        g.spread = radius;
        break;
      case 'drifter':
        radius = 5 + Math.cbrt(n) * 5;
        break;
      case 'hover':
      case 'cephalopod':
        radius = 2 + Math.sqrt(n) * 2;
        g.spread = 9 + radius;
        break;
      default:
        radius = 1;
    }
    const heading = r() * Math.PI * 2;
    g.gx = x + Math.sin(heading) * 20;
    g.gz = z + Math.cos(heading) * 20;
    g.gy = y;
    for (let i = 0; i < n; i++) {
      // Uniform in a sphere (flatter for bed animals).
      const u = r() * 2 - 1;
      const th = r() * Math.PI * 2;
      const rr = radius * Math.cbrt(r());
      const s = Math.sqrt(Math.max(0, 1 - u * u));
      const flat = isBedBound(def) ? 0.35 : 1;
      const px = x + rr * s * Math.cos(th);
      let py = y + rr * u * flat;
      const pz = z + rr * s * Math.sin(th);
      const gnd = this.env.groundAt(px, pz);
      if (isBedBound(def)) {
        const alt = def.altitude ?? [1.5, 6];
        const a = this.addAgent(g, px, gnd + lerp(alt[0], alt[1], r()), pz);
        if (a) a.alt = a.y - gnd;
        continue;
      }
      if (def.archetype !== 'cruiser') py = Math.max(py, gnd + 1.2 + L * 0.5);
      const a = this.addAgent(g, px, Math.min(py, -2.5), pz);
      if (!a) continue;
      a.hd = heading + (r() - 0.5) * 0.6;
      const sp = lerp(def.speed[0], def.speed[1], 0.3);
      a.vx = Math.sin(a.hd) * sp;
      a.vz = Math.cos(a.hd) * sp;
      a.yaw = a.hd;
    }
    if (g.members.length === 0) return null;
    this.groups.push(g);
    return g;
  }

  /** Try to start a mobile group for a table row somewhere around the sub. */
  private spawnMobile(row: SpawnRow, sub: SubInfo): Group | null {
    const def = row.def;
    const R = this.tier.radius;
    const r = this.rand;
    const band = entryBand(row);
    if (!band) return null;
    if (def.archetype === 'cruiser') return this.placePasser(def, row, sub, band, false);
    const subDepth = -sub.y;
    const level = (x: number, z: number): number | null => {
      const gnd = this.env.groundAt(x, z);
      if (isBedBound(def)) {
        if (!inBand(-gnd, band, 4)) return null;
        const alt = def.altitude ?? [1.5, 6];
        const y = gnd + (alt[0] + alt[1]) * 0.5;
        return Math.abs(y - sub.y) > R * 0.85 || y > -2 ? null : y;
      }
      const lo = Math.max(band[0], subDepth - R * 0.7, 2.5);
      const hi = Math.min(band[1], subDepth + R * 0.7, -gnd - 3);
      return hi < lo ? null : -(lo + (hi - lo) * r());
    };
    const n = this.groupSize(row, def);
    if (this.anywhere) {
      for (let attempt = 0; attempt < 6; attempt++) {
        const dist = R * (0.14 + 0.8 * r());
        const bearing = r() * Math.PI * 2;
        const x = sub.x + Math.sin(bearing) * dist;
        const z = sub.z + Math.cos(bearing) * dist;
        const y = level(x, z);
        if (y !== null) return this.placeGroup(def, row, x, y, z, n);
      }
      return null;
    }
    const L = def.size * def.visScale;
    const at = this.outOfSight(
      sub,
      def,
      3 + Math.cbrt(n) * Math.max(2, L * 2.6),
      30,
      R * 1.4,
      level,
    );
    const g = at && this.placeGroup(def, row, at.x, at.y, at.z, n);
    if (g) {
      const to = this.ahead(sub, 16 + 24 * r());
      this.headFor(g, to.x, to.z);
    }
    return g;
  }

  /**
   * Start a passing animal: a straight crossing from out of sight on one side, through the water ahead, to
   * the other. `overhead` crosses above the sub, otherwise at its depth just outside the lights.
   */
  private placePasser(
    def: SpeciesDef,
    row: SpawnRow | null,
    sub: SubInfo,
    band: [number, number],
    overhead: boolean,
    count = 1,
  ): Group | null {
    const r = this.rand;
    const L = def.size * def.visScale;
    const gnd = this.env.groundAt(sub.x, sub.z);
    let y: number;
    if (overhead) y = Math.min(-5, sub.y + 14 + 26 * r());
    else y = sub.y + (r() * 2 - 1) * 6;
    y = clamp(y, -Math.min(band[1], def.depth[1]), -Math.max(band[0], def.depth[0], 3));
    y = Math.max(y, gnd + 4 + L * 0.5);
    y = Math.min(y, -3);
    // Across the view a little way ahead, at a slant; big animals further off.
    const way = 20 + 16 * r() + L * 0.8;
    const over = this.ahead(sub, way);
    const look = Math.atan2(over.x - sub.x, over.z - sub.z);
    const from = look + (r() < 0.5 ? -1 : 1) * (Math.PI / 2 + (r() - 0.35) * 0.7);
    const sx = Math.sin(from);
    const sz = Math.cos(from);
    const tail = (count - 1) * 6;
    let out = this.anywhere ? way * r() : way * 0.8;
    const most = this.tier.radius * 3;
    while (this.seen(def, over.x + sx * out, y, over.z + sz * out, tail)) {
      out += 6;
      if (out > most) return null;
    }
    const x0 = over.x + sx * out;
    const z0 = over.z + sz * out;
    const dx = -sx;
    const dz = -sz;
    const px = -sz;
    const pz = sx;
    const g = this.newGroup(def, row, x0, y, z0);
    g.dx = dx;
    g.dz = dz;
    g.targetY = y;
    g.curious = def.attract > 0.3 && r() < def.attract && !overhead;
    g.rare = row === null;
    g.hurry = HURRY;
    const hd = Math.atan2(dx, dz);
    for (let i = 0; i < count; i++) {
      const ax = x0 + px * i * 4 - dx * i * 6;
      const az = z0 + pz * i * 4 - dz * i * 6;
      const lift = this.env.groundAt(ax, az) + L * 0.7 + 2;
      const a = this.addAgent(g, ax, Math.min(-3, Math.max(lift, y + (r() - 0.5) * 2)), az);
      if (!a) break;
      a.hd = hd;
      a.yaw = hd;
      const sp = lerp(def.speed[0], def.speed[1], 0.35);
      a.vx = dx * sp;
      a.vz = dz * sp;
    }
    if (g.members.length === 0) return null;
    this.groups.push(g);
    return g;
  }

  /** Top up mobile groups toward their weights. */
  private spawnPass(sub: SubInfo): void {
    if (!this.activeRows.length) return;
    let budget = this.anywhere ? 1 : 2;
    const cap = Math.max(1, this.tier.maxSpecies - (this.rare ? 1 : 0));
    for (const row of this.activeRows) {
      if (budget <= 0) break;
      const def = row.def;
      if (isCellBound(def)) continue;
      if (this.liveCount >= this.pool.length * 0.97) break;
      const target = row.entry.weight * this.tier.density;
      const have = this.groupCount(row.index);
      const deficit = target - have;
      if (deficit <= 0) continue;
      if (this.rand() > Math.min(1, deficit) * (this.anywhere ? 1 : 0.4)) continue;
      const speciesLive = this.countOf(def.id) > 0;
      if (!speciesLive && this.liveSpeciesCount() >= cap) continue;
      if (this.spawnMobile(row, sub)) budget--;
    }
  }

  private liveSpeciesCount(): number {
    let n = 0;
    for (const v of this.speciesCount.values()) if (v > 0) n++;
    return n;
  }

  // ----------------------------------------------------------------- cells

  /** Place rooted animals and crawlers in the grid cells that have come into range. */
  private cellPass(sub: SubInfo): void {
    const rows = this.activeRows.filter((r) => isCellBound(r.def));
    if (!rows.length) return;
    const cell = this.tier.cell;
    const R = this.rootedRadius(sub);
    // Ahead they are laid out past the point where they can be made out, so they are there when they show.
    const reach = new Map<SpawnRow, number>();
    let most = R;
    for (const row of rows) {
      const L = row.def.size * row.def.visScale * GROWN;
      const far = this.sight ? this.sight.reach(L, row.def.glow !== 'none') + cell * 1.5 : R;
      reach.set(row, far);
      most = Math.max(most, far);
    }
    const c0x = Math.floor((sub.x - most) / cell);
    const c1x = Math.floor((sub.x + most) / cell);
    const c0z = Math.floor((sub.z - most) / cell);
    const c1z = Math.floor((sub.z + most) / cell);
    let budget = this.anywhere ? 100000 : 40;
    const cap = Math.max(1, this.tier.maxSpecies - (this.rare ? 1 : 0));
    const sharedPool = this.pool.length * 0.7;
    // Nearest cells first, so a full pool never starves the ground under the sub.
    const todo: Array<[number, number, number]> = [];
    for (let cx = c0x; cx <= c1x; cx++) {
      for (let cz = c0z; cz <= c1z; cz++) {
        const d = this.cellDistance(cx, cz, sub, R);
        if (d <= most) todo.push([d, cx, cz]);
      }
    }
    todo.sort((p, q) => p[0] - q[0]);
    for (const [d, cx, cz] of todo) {
      const mx = (cx + 0.5) * cell;
      const mz = (cz + 0.5) * cell;
      const key = `${cx},${cz}`;
      let st = this.cells.get(key);
      if (!st) {
        st = { groups: [], done: new Set() };
        this.cells.set(key, st);
      }
      for (const row of rows) {
        if (st.done.has(row.index) || d > Math.max(R, reach.get(row)!)) continue;
        if (budget <= 0) return;
        const def = row.def;
        const live = this.countOf(def.id) > 0;
        if (!live && this.liveSpeciesCount() >= cap) continue;
        if (this.cellLiveCount() >= sharedPool) return;
        budget--;
        const band = entryBand(row);
        if (!band) {
          st.done.add(row.index);
          continue;
        }
        const gnd = this.env.groundAt(mx, mz);
        if (!inBand(-gnd, band, 6) || Math.abs(gnd - sub.y) > R + 30) {
          // Out of band (or the water is empty here): never roll this cell for this row.
          if (!inBand(-gnd, band, 6)) st.done.add(row.index);
          continue;
        }
        const roll = hash3(cx, cz, row.index * 131 + this.seed);
        const p = cellChance(
          row.entry.weight * (row.entry.star ? 1.25 : 1),
          this.tier.density,
          cell,
          R,
        );
        if (roll < p) {
          const g = this.placePatch(row, key, cx, cz, cell);
          // Somebody is looking at that very spot: it waits until they look away.
          if (g === 'seen') continue;
          if (g) st.groups.push(g);
        }
        st.done.add(row.index);
      }
    }
  }

  /** In the dark only the lit patch around the sub shows; in bright water rooted animals fill the whole radius. */
  private rootedRadius(sub: SubInfo): number {
    return this.tier.radius * (0.5 + 0.5 * (1 - darkness(-sub.y)));
  }

  /** How far off a cell is; what lies neither near nor ahead counts as out of range. */
  private cellDistance(cx: number, cz: number, sub: SubInfo, R: number): number {
    const x = (cx + 0.5) * this.tier.cell;
    const z = (cz + 0.5) * this.tier.cell;
    const d = Math.hypot(x - sub.x, z - sub.z);
    return d <= R || (this.sight?.toward(x, z, BESIDE) ?? false) ? d : Infinity;
  }

  private cellLiveCount(): number {
    let n = 0;
    for (const g of this.groups) if (g.cell !== '') n += g.members.length;
    return n;
  }

  /** A stable patch: its centre, size and every animal's spot come from the cell hash. */
  private placePatch(
    row: SpawnRow,
    key: string,
    cx: number,
    cz: number,
    cell: number,
  ): Group | null | 'seen' {
    const def = row.def;
    const salt = row.index * 131 + this.seed;
    const h = (k: number): number => hash3(cx * 7 + k, cz * 13 - k, salt + k * 17);
    const x = (cx + 0.15 + 0.7 * h(1)) * cell;
    const z = (cz + 0.15 + 0.7 * h(2)) * cell;
    const band = entryBand(row);
    if (!band) return null;
    const g = this.newGroup(def, row, x, this.env.groundAt(x, z), z);
    g.cell = key;
    const range = row.entry.group;
    const n = Math.max(1, Math.floor(lerp(range[0], range[1] + 0.999, h(3))));
    const L = def.size * def.visScale;
    const radius =
      Math.max(0.8, Math.sqrt(n) * Math.max(0.5, L * 0.9)) *
      (def.archetype === 'crawler' ? 2.5 : 1);
    if (this.seen(def, x, g.hy, z, radius, GROWN)) return 'seen';
    g.spread = def.archetype === 'crawler' ? radius + 5 : radius;
    for (let i = 0; i < n; i++) {
      const th = h(10 + i * 3) * Math.PI * 2;
      const rf = Math.sqrt(h(11 + i * 3));
      const rr = radius * rf;
      const px = x + Math.cos(th) * rr;
      const pz = z + Math.sin(th) * rr;
      if (this.env.blocked?.(px, pz)) continue;
      // Depth is judged at the animal's own spot, not the patch centre the cell check used.
      const gy = this.env.groundAt(px, pz);
      if (!inBand(-gy, band, 6)) continue;
      const a = this.addAgent(g, px, gy, pz);
      if (!a) break;
      // Colonies: large old heads at the core, small young ones toward the fringe.
      a.scale = (1.3 - 0.75 * rf) * (0.65 + 0.7 * h(12 + i * 3));
      a.yaw = h(13 + i) * Math.PI * 2;
      a.hd = a.yaw;
      a.vx = a.vy = a.vz = 0;
    }
    if (g.members.length === 0) return null;
    this.groups.push(g);
    return g;
  }

  // ------------------------------------------------------------- despawning

  private despawnPass(sub: SubInfo): void {
    const R = this.tier.radius;
    const near = this.rootedRadius(sub) * 1.2 + this.tier.cell * 0.5;
    // Patches go as a unit, with hysteresis so the edge does not flicker.
    for (const [key, st] of this.cells) {
      const [cx, cz] = key.split(',').map(Number) as [number, number];
      if (this.cellDistance(cx, cz, sub, near) < 400) continue;
      if (st.groups.some((g) => g.members.some((m) => this.seesAnimal(m)))) continue;
      for (const g of st.groups) for (const m of [...g.members]) this.release(m);
      this.cells.delete(key);
    }
    for (const a of this.pool) {
      if (!a.alive || a.group.cell !== '') continue;
      const cruiser = a.def.archetype === 'cruiser';
      const d = Math.sqrt((a.x - sub.x) ** 2 + (a.y - sub.y) ** 2 + (a.z - sub.z) ** 2);
      const ahead = this.sight?.toward(a.x, a.z, BESIDE) ?? false;
      // A passer that has crossed and is heading away leaves.
      const gone =
        cruiser &&
        a.group.age > 30 &&
        d > R * 0.7 &&
        (a.x - sub.x) * a.vx + (a.z - sub.z) * a.vz > 0;
      const done = gone || d > R * (cruiser ? 3.2 : ahead ? 1.7 : 1.45) || a.age > 900;
      if (done && !this.seesAnimal(a)) this.release(a);
    }
  }

  // ------------------------------------------------------------------ rare

  private rareTick(sub: SubInfo): void {
    const rule = this.rare;
    if (!rule) return;
    this.rareCooldown = Math.max(0, this.rareCooldown - 1);
    if (this.rareCooldown > 0) return;
    if (!inBand(-sub.y, rule.depth)) return;
    for (const g of this.groups) if (g.rare && g.members.length) return;
    const p = 1 - Math.exp(-rule.chancePerMin / 60);
    if (this.rand() < p) this.spawnRare(sub);
  }

  /**
   * A full pool must never swallow the rare appearance: free up to `n` slots
   * by releasing the unseen animals farthest from the sub.
   */
  private makeRoom(n: number, sub: SubInfo): void {
    const want = Math.min(n, this.pool.length) - this.free.length;
    if (want <= 0) return;
    const d2 = (a: Agent): number => (a.x - sub.x) ** 2 + (a.y - sub.y) ** 2 + (a.z - sub.z) ** 2;
    const live = this.pool.filter((a) => a.alive && !a.group.rare && !this.seesAnimal(a));
    live.sort((a, b) => d2(b) - d2(a));
    for (let i = 0; i < want && i < live.length; i++) this.release(live[i]!);
  }

  /** Start the site's rare appearance now (also the e2e and screenshot hook). */
  spawnRare(sub: SubInfo): Group | null {
    const rule = this.rare;
    if (!rule) return null;
    const def = this.rareDef;
    if (!def) return null;
    this.steer.sub = sub;
    this.makeRoom(rule.group?.[1] ?? 100, sub);
    const band = bandOverlap(rule.depth, def.depth) ?? rule.depth;
    let g: Group | null;
    if (def.archetype === 'cruiser') {
      g = this.placePasser(def, null, sub, band, rule.pass === 'overhead', rule.group?.[0] ?? 1);
    } else {
      // From out of sight toward the sub; a swarm streams in as if it had scented something.
      const swarm = def.archetype === 'swarm';
      const n = this.groupSize(null, def, rule.group ?? (swarm ? [60, 100] : undefined));
      const alt = def.altitude ?? [0.2, 2];
      const at = this.outOfSight(
        sub,
        def,
        swarm ? 3.2 + Math.cbrt(n) * 0.7 : 3,
        swarm ? 32 : 24,
        swarm ? 55 : 45,
        (x, z) => (isBedBound(def) ? this.env.groundAt(x, z) + lerp(alt[0], alt[1], 0.6) : sub.y),
      );
      g = at && this.placeGroup(def, null, at.x, at.y, at.z, n);
      if (g) {
        g.rare = true;
        if (swarm) g.spread += 2;
        const to = this.ahead(sub, 16 + this.rand() * 6);
        this.headFor(g, to.x, to.z);
      }
    }
    // Nowhere to come from just now: it tries again shortly.
    this.rareCooldown = g ? rule.cooldownS : 5;
    if (g) this.onRare?.(def);
    return g;
  }

  // ------------------------------------------------------------ test hooks

  /**
   * Put a group of `speciesId` `ahead` metres in front of the sub, bypassing
   * the tables while recycling capacity within the tier budget. Used for
   * explicit encounter previews, screenshots and Journal tests.
   */
  spawnNear(speciesId: string, sub: SubInfo, ahead = 14, count?: number): Group | null {
    const def = SPECIES_BY_ID.get(speciesId);
    if (!def) return null;
    this.steer.sub = sub;
    const fh = Math.hypot(sub.fx, sub.fz) || 1;
    const x = sub.x + (sub.fx / fh) * ahead;
    const z = sub.z + (sub.fz / fh) * ahead;
    const gnd = this.env.groundAt(x, z);
    const n = Math.min(
      this.capacityOf(def),
      Math.max(1, Math.floor(count ?? (def.archetype === 'school' ? 12 : 1))),
    );
    if (!Number.isFinite(n)) return null;
    // This explicit preview hook must work even after natural spawning fills the pool.
    // Recycle the most distant animals instead of exceeding any rendering capacity.
    const farthest = (sameSpecies = false): Agent | undefined =>
      this.pool
        .filter((a) => a.alive && (!sameSpecies || a.def.id === speciesId))
        .sort(
          (a, b) =>
            Math.hypot(b.x - sub.x, b.y - sub.y, b.z - sub.z) -
            Math.hypot(a.x - sub.x, a.y - sub.y, a.z - sub.z),
        )[0];
    while (this.countOf(speciesId) + n > this.capacityOf(def)) this.release(farthest(true)!);
    if (!this.countOf(speciesId)) {
      while (this.liveSpeciesCount() >= this.tier.maxSpecies) {
        const group = farthest()!.group;
        for (const a of [...group.members]) this.release(a);
      }
    }
    while (this.free.length < n) this.release(farthest()!);
    this.started = true;
    this.lastX = sub.x;
    this.lastZ = sub.z;
    if (def.archetype === 'sessile' || def.archetype === 'crawler') {
      const row = this.rows.find((r) => r.def.id === speciesId) ?? null;
      const g = this.newGroup(def, row, x, gnd, z);
      g.cell = `test:${this.nextId}`;
      g.spread = 4;
      for (let i = 0; i < n; i++) {
        const a = this.addAgent(
          g,
          x + (i % 3) * 0.9,
          this.env.groundAt(x + (i % 3) * 0.9, z),
          z + Math.floor(i / 3) * 0.9,
        );
        if (a) a.yaw = this.rand() * 6.28;
      }
      if (!g.members.length) return null;
      g.preview = true;
      this.groups.push(g);
      return g;
    }
    if (def.archetype === 'cruiser') {
      this.anywhere = true;
      const g = this.placePasser(def, null, sub, [0, 12000], false);
      this.anywhere = false;
      if (g) {
        const m = g.members[0]!;
        m.x = x;
        m.y = clamp(sub.y, gnd + 3, -3);
        m.z = z;
        g.targetY = m.y;
        // Cross in front of the lamps, left to right.
        g.dx = -sub.fz / fh;
        g.dz = sub.fx / fh;
        m.hd = Math.atan2(g.dx, g.dz);
        g.preview = true;
      }
      return g;
    }
    const y = isBedBound(def)
      ? gnd + ((def.altitude?.[0] ?? 1) + (def.altitude?.[1] ?? 3)) * 0.5
      : clamp(sub.y, gnd + 3, -3);
    const group = this.placeGroup(def, null, x, y, z, n);
    if (group) group.preview = true;
    if (group && n === 1) {
      // "Ahead" is an exact preview position, not a random group-sized cloud.
      const a = group.members[0]!;
      a.x = a.tx = x;
      a.y = a.ty = y;
      a.z = a.tz = z;
    }
    return group;
  }
}
