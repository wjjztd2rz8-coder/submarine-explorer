/**
 * Every lit shader a dive needs, linked and drawn once before the boat starts to sink. One of them alone
 * stops the picture for a tenth of a second on a Mac, so none may be left for the fall. No site data is
 * needed: a shader depends on the material, the lights, the vertex layout and what it is drawn to, so each
 * surface gets its real material, with blank pictures, on a triangle of no size.
 *
 * A surface missing here is still built, gently, on the way down (`systems/descent.ts`). `?fps=1` names it.
 */
import * as THREE from 'three';
import { MONTEREY_FIDELITY } from '../core/config/terrain.js';
import type { GameConfig, GraphicsTier } from '../core/Config.js';
import { EventsVisual } from '../game/EventsVisual.js';
import { slate } from '../game/moments/hudson.js';
import { atmosphereTier } from '../render/Atmosphere.js';
import { Glints } from '../render/Glints.js';
import { caughtUp, drawWhole, linksDone } from '../render/gently.js';
import { lightSorts, plainSurface, StageLights } from '../render/lights.js';
import { MarineSnow } from '../render/MarineSnow.js';
import { noteDrawn } from '../render/pipelines.js';
import { setWaterOptics } from '../render/waterOptics.js';
import { makeSceneTarget, UnderwaterPass } from '../shaders/underwater.js';
import { Wash } from '../vehicles/Wash.js';
import { createLifeMaterial } from './life/models/material.js';
import { reliefMaterial } from './presets/EnduranceRelief.js';
import { smokeMaterial } from './props/finds/billow.js';
import { poolMaterial } from './props/finds/lostcity.js';
import { relicMaterial, relicSwarmMaterial } from './props/finds/material.js';
import { plaqueMaterial } from './props/finds/titanic.js';
import { geoDetail } from './props/geo/detail.js';
import {
  canyonRockDetail,
  rockSurface,
  vertexGlow,
  type RockSurface,
} from './props/geo/materials.js';
import { calmWithDistance } from './props/geo/scarp.js';
import { openingLight, sedimentBeds } from './props/geo/stalactites.js';
import { wreckDetail } from './props/wrecks/detail.js';
import { letteringMaterial } from './props/wrecks/endurance.js';
import {
  openingMaterial,
  rusticleMaterial,
  steelMaterial,
  timberMaterial,
} from './props/wrecks/materials.js';
import { scatterMaterial } from './scatter/Scatter.js';
import { seabedStandIn } from './TerrainMaterial.js';
import { Sparks } from './life/Sparks.js';
import { Water } from './Water.js';

type Layout = Record<string, number>;

const COLOR: Layout = { color: 3 };
const UV: Layout = { uv: 2 };
const NO_ROCK: RockSurface = { depth: 0, beds: 0, pits: 0, cracks: 0, drip: 0, silt: 0 };

export class ShaderKit {
  /** Everything has been drawn once. */
  readonly built: Promise<void>;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera();
  private readonly lights: StageLights;
  private readonly blank = new THREE.DataTexture(new Uint8Array(4), 1, 1);
  private readonly own: Array<{ dispose(): void }> = [this.blank];
  private target: THREE.WebGLRenderTarget | null = null;
  private disposed = false;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly siteId: string,
    private readonly tier: GraphicsTier,
    private readonly config: GameConfig,
  ) {
    this.blank.needsUpdate = true;
    this.scene.fog = new THREE.FogExp2(0x000000, 0.001);
    this.lights = new StageLights(this.scene, lightSorts(config.water, tier));
    this.everywhere();
    this.water();
    this.wrecks();
    this.rock();
    this.built = this.build();
  }

  /** One triangle of a surface. `many`: instanced; `coloured`: with a colour for each copy. */
  private add(
    material: THREE.Material,
    layout: Layout,
    sort: 'one' | 'many' | 'coloured' = 'one',
    casts = false,
  ): THREE.Mesh {
    const geometry = new THREE.BufferGeometry();
    for (const [name, size] of Object.entries({ position: 3, normal: 3, ...layout }))
      geometry.setAttribute(
        name,
        name === 'aCavity'
          ? new THREE.BufferAttribute(new Uint8Array(3), 1, true)
          : new THREE.BufferAttribute(new Float32Array(size * 3), size),
      );
    let mesh = new THREE.Mesh(geometry, material);
    if (sort !== 'one') {
      const many = new THREE.InstancedMesh(geometry, material, 1);
      if (sort === 'coloured') many.setColorAt(0, new THREE.Color());
      this.own.push(many);
      mesh = many;
    }
    mesh.frustumCulled = false;
    mesh.castShadow = mesh.receiveShadow = casts;
    this.own.push(geometry);
    this.scene.add(mesh);
    return mesh;
  }

  /** For a material nothing else keeps. */
  private mine<T extends THREE.Material>(material: T): T {
    this.own.push(material);
    return material;
  }

  private everywhere(): void {
    const { siteId, tier, config, blank } = this;
    const seabed = seabedStandIn(siteId, tier, config.terrain);
    this.own.push(seabed);
    const bed = { aCavity: 1, ...(seabed.material.vertexColors ? COLOR : {}) };
    this.add(seabed.material, bed, 'one', true);
    this.add(relicMaterial(), { ...COLOR, aSurf: 4, aFx: 3 }, 'coloured', true);
    const plain = this.mine(plainSurface({}));
    this.add(plain, COLOR, 'coloured', true);
    this.add(plain, {}, 'coloured', true);
    const rock = this.mine(scatterMaterial('rock'));
    rock.map = blank;
    this.add(rock, { ...COLOR, ...UV }, 'coloured', true);
    const animal = { mode: 'still', amp: 0, len: 1, wave: 0, glowColor: 0, baseGlow: 0 } as const;
    for (const translucent of [undefined, 0.5])
      this.add(
        this.mine(createLifeMaterial({ ...animal, translucent })),
        { ...COLOR, aAnim: 3, iLife: 3 },
        'many',
      );
    if (siteId === 'hudson-canyon')
      this.add(
        this.mine(slate(createLifeMaterial(animal))),
        { ...COLOR, aAnim: 3, iLife: 3 },
        'many',
        true,
      );
    if (siteId === 'challenger-deep')
      this.add(relicSwarmMaterial(), { ...COLOR, aSurf: 4, aFx: 3, aSwarm: 4 }, 'many');
    if (siteId === 'lost-city') this.add(this.mine(poolMaterial()), { pool: 2 });
    if (siteId === 'axial-seamount-ashes' || siteId === 'beebe-vent-field')
      this.add(this.mine(smokeMaterial()), { aAxis: 3, aRise: 2 });
  }

  /** What hangs in the water: small unlit shaders, but each still costs a Mac a long frame. */
  private water(): void {
    const { scene, config, tier, blank } = this;
    const snow = new MarineSnow(config.water, atmosphereTier(config.water, tier));
    if (snow.points) scene.add(snow.points);
    const surface = new Water(scene, config.water, 1, tier === 'low' ? 0 : 1);
    const glints = new Glints();
    const sparks = new Sparks(1);
    const cloud = new EventsVisual(tier);
    const wash = new Wash(1, 1);
    scene.add(glints.points, sparks.points, cloud.points, wash.points);
    this.own.push(snow, surface, glints, sparks, cloud, wash);
    const flat = { transparent: true, depthWrite: false, fog: false };
    const label = { ...flat, map: blank, toneMapped: false, sizeAttenuation: false };
    const halo = { map: blank, blending: THREE.AdditiveBlending };
    for (const look of [label, halo])
      scene.add(new THREE.Sprite(this.mine(new THREE.SpriteMaterial(look))));
    this.add(this.mine(new THREE.MeshBasicMaterial(flat)), {});
    const grains = new THREE.PointsMaterial({ transparent: true, depthWrite: false });
    // Without normals, as such points are: that too is part of a program.
    const bare = new THREE.BufferGeometry();
    bare.setAttribute('position', new THREE.BufferAttribute(new Float32Array(3), 3));
    this.own.push(bare);
    scene.add(new THREE.Points(bare, this.mine(grains)));
  }

  private wrecks(): void {
    const { siteId, blank } = this;
    const detail = wreckDetail(this.tier);
    const iron = siteId === 'titanic' || siteId === 'bismarck';
    if (iron) {
      this.add(steelMaterial(detail), { ...COLOR, ...UV, uv1: 2 }, 'coloured', true);
      this.add(steelMaterial(detail), { ...COLOR, ...UV }, 'coloured', true);
      if (detail.openings) this.add(openingMaterial(), { ...COLOR, aHole: 1 }, 'coloured');
      this.add(rusticleMaterial(), COLOR, 'coloured');
    }
    if (siteId === 'titanic') this.add(this.mine(plaqueMaterial(blank)), UV, 'one', true);
    if (siteId === 'bismarck' || siteId === 'endurance')
      this.add(
        this.mine(timberMaterial(blank, detail.normalMap ? blank : null)),
        { ...COLOR, ...UV },
        'coloured',
        true,
      );
    if (siteId === 'endurance') {
      this.add(this.mine(letteringMaterial(blank)), UV);
      this.add(this.mine(reliefMaterial()), { color: 4 });
    }
  }

  private rock(): void {
    const { siteId, blank } = this;
    const { bump, rubble } = geoDetail(this.tier);
    const stone = (o: THREE.MeshStandardMaterialParameters, cut = true) => {
      const m = this.mine(new THREE.MeshStandardMaterial({ vertexColors: true, ...o }));
      vertexGlow(m, 1);
      if (cut) rockSurface(m, NO_ROCK);
      return m;
    };
    const drawn = { map: blank, bumpMap: bump ? blank : null };
    const both = { side: THREE.DoubleSide };
    const block = (): void => {
      if (rubble)
        this.add(stone({ ...drawn, flatShading: true }), { ...COLOR, ...UV }, 'coloured', true);
    };
    if (siteId === 'hudson-canyon' || siteId === 'monterey-canyon') {
      const wall = stone({ map: blank, ...both }, false);
      if (this.tier !== 'low') canyonRockDetail(wall, MONTEREY_FIDELITY.normalStrength);
      rockSurface(wall, NO_ROCK);
      calmWithDistance(wall, new THREE.Color());
      this.add(wall, { ...COLOR, ...UV });
      this.add(stone(drawn), { ...COLOR, ...UV }, 'one', true);
      block();
      this.add(stone(both, false), COLOR, 'coloured', true);
      this.add(stone({ ...both, vertexColors: false }, false), {}, 'coloured', true);
    }
    if (siteId === 'great-blue-hole') {
      const cave = (): THREE.MeshStandardMaterial => {
        const m = stone(both, false);
        openingLight(m, new THREE.Vector2());
        return m;
      };
      const wall = cave();
      rockSurface(wall, NO_ROCK);
      this.add(wall, COLOR, 'one', true);
      const silt = cave();
      sedimentBeds(silt, this.config.props.blueHoleApron);
      this.add(silt, { ...COLOR, sedimentRoughness: 1, bedLevel: 1 }, 'one', true);
      block();
    }
    if (siteId === 'kamaehuakanaloa') this.add(stone({}), COLOR, 'one', true);
  }

  /** Work aimed at what the site is drawn to: its formats are part of what the driver builds. */
  private aimed(work: () => void): void {
    const { renderer, target } = this;
    const previous = renderer.getRenderTarget();
    const { autoUpdate } = renderer.shadowMap;
    setWaterOptics(true);
    renderer.shadowMap.autoUpdate = true;
    renderer.setRenderTarget(target);
    if (!target) {
      renderer.setScissor(0, 0, 1, 1);
      renderer.setScissorTest(true);
    }
    work();
    if (!target) renderer.setScissorTest(false);
    renderer.setRenderTarget(previous);
    renderer.shadowMap.autoUpdate = autoUpdate;
  }

  /** The boat is on the ocean's stage already: draw it the way the site will. */
  boat(boat: THREE.Object3D, stage: THREE.Scene, camera: THREE.Camera): void {
    const { renderer } = this;
    drawWhole(boat, () => this.aimed(() => renderer.render(stage, camera)));
    boat.traverse((o) => {
      if ((o as THREE.Mesh).material) noteDrawn(renderer, o);
    });
  }

  private async build(): Promise<void> {
    const { renderer, scene, camera, config, tier } = this;
    const water = config.water.tiers[tier];
    const sorts = lightSorts(config.water, tier);
    const lamps = { shadows: sorts.shadows, key: this.lights.key };
    const passes = atmosphereTier(config.water, tier).post
      ? new UnderwaterPass(4, 4, water, lamps)
      : null;
    this.target = passes ? makeSceneTarget(water.msaa) : null;
    const aimed = (work: () => void): void => this.aimed(work);
    try {
      // All links together, so a browser with compiler threads uses them all.
      drawWhole(scene, () => aimed(() => renderer.compile(scene, camera)));
      passes?.link(renderer, lamps);
      await linksDone(renderer, 0, () => this.disposed);
      if (this.disposed) return;
      drawWhole(scene, () => aimed(() => renderer.render(scene, camera)));
      passes?.touch(renderer, lamps);
      scene.traverse((o) => void ((o as THREE.Mesh).material && noteDrawn(renderer, o)));
      await caughtUp(renderer.getContext() as WebGL2RenderingContext, false);
    } finally {
      if (passes) this.own.push(passes);
      if (this.target) this.own.push(this.target, this.target.depthTexture!);
    }
  }

  /** Let go once the site's own surfaces are there: until then this keeps the shaders alive. */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.lights.dispose();
    for (const thing of this.own) thing.dispose();
  }
}
