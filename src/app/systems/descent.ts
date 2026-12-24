/**
 * The game's half of the Fall (`src/descent`). While the ocean covers the screen this prepares the
 * site: opening pose, shaders, textures. For the last hundred metres it lowers the real boat onto the
 * opening pose with the opening camera, under a dissolving ocean, and then starts the dive.
 */
import * as THREE from 'three';
import { applySettle, type Fall } from '../../descent/Fall.js';
import {
  caughtUp,
  compileGently,
  hasParallelCompile,
  nextFrame,
  programWatch,
  runShaderStep,
} from '../../render/gently.js';
import { pacer } from '../../util/pace.js';
import { inSlices } from '../../util/slices.js';
import type { GameContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { releasePrewarmedSeabed } from '../../world/TerrainMaterial.js';
import { dropSpecks, shadowSpecks, skipFirstWarm } from './render.js';

export interface DescentState {
  /** The player is falling: no HUD, no piloting. */
  readonly active: boolean;
  readonly siteId: string | null;
  readonly depthM: number;
  /** The real scene is not on screen at all. */
  readonly covers: boolean;
  /** Draw the real scene under the ocean anyway: its first full frame, while nobody can see it. */
  rehearse: boolean;
}

export const NO_DESCENT: DescentState = {
  active: false,
  siteId: null,
  depthM: 0,
  covers: false,
  rehearse: false,
};

/** The live view of a fall that systems read; it goes quiet by itself when the fall ends. */
export function descentState(fall: Fall): DescentState {
  return {
    rehearse: false,
    get active() {
      return fall.active;
    },
    get siteId() {
      return fall.active ? fall.siteId : null;
    },
    get depthM() {
      return fall.active ? fall.depthM : 0;
    },
    get covers() {
      return fall.covers && !this.rehearse;
    },
  };
}

export function createDescentSystem(): GameSystem {
  let disposed = false;
  let armed = false;
  let handed = false;
  const spawn = new THREE.Vector3();
  let spawnYaw = 0;
  const settle = { az: 0, el: 0 };
  const view = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() };
  const turned = { position: new THREE.Vector3(), rotation: new THREE.Quaternion() };
  const heading = new THREE.Quaternion();

  const readView = (ctx: GameContext): void => {
    const { camera } = ctx.rig;
    heading.setFromAxisAngle(UP, ctx.sub.yaw);
    view.position.copy(camera.position).sub(ctx.sub.position).applyQuaternion(heading);
    view.quaternion.copy(camera.quaternion).premultiply(heading);
  };

  const prepare = async (ctx: GameContext, fall: Fall): Promise<void> => {
    await Promise.all([ctx.discovery.ready, ctx.propsReady]);
    if (disposed) return;
    if (ctx.route) ctx.applyMissionStart('near-site');
    spawn.copy(ctx.sub.position);
    spawnYaw = ctx.sub.yaw;
    ctx.rig.snap(ctx.sub.position, ctx.sub.yaw, ctx.sub.pitch);
    ctx.rig.camera.updateMatrixWorld();
    ctx.terrain.update(ctx.rig.camera);
    await warm(ctx, () => disposed);
    if (disposed) return;
    // Then whole frames behind the opaque ocean: shadows, post passes, the lamps' first swing.
    ctx.descent.rehearse = true;
    for (let i = 0; i < 4; i++) await new Promise(requestAnimationFrame);
    ctx.descent.rehearse = false;
    if (disposed) return;
    readView(ctx);
    const { camera } = ctx.rig;
    // The ocean stages a 26 m boat: from proportionally further off, the two line up exactly.
    const staged = STAGED_LENGTH_M / ctx.config.submarine.drawnLengthM;
    fall.arrive({
      depthM: -spawn.y,
      position: view.position.clone().multiplyScalar(staged),
      quaternion: view.quaternion.clone(),
      fov: camera.fov,
    });
    armed = true;
  };

  const hand = (ctx: GameContext): void => {
    handed = true;
    ctx.sub.reset(spawn.x, spawn.y, spawn.z, spawnYaw);
    ctx.rig.snap(ctx.sub.position, ctx.sub.yaw, ctx.sub.pitch);
    delete document.body.dataset.descent;
    ctx.missionRouter?.begin('near-site');
    ctx.input.endFrame();
    // The ocean has nothing left to do; let go of its memory once play is steady.
    window.setTimeout(() => ctx.ocean?.dispose(), 1500);
  };

  return {
    name: 'descent',
    start(ctx) {
      const { fall } = ctx;
      if (!fall) return;
      document.body.dataset.descent = 'true';
      void prepare(ctx, fall);
    },
    frame: {
      'gate.shell': (f, ctx) => {
        // Nobody steers, looks round or zooms until the dive is handed over.
        if (ctx.fall && !handed) f.frozen = true;
      },
      'gate.input': (f, ctx) => {
        const { fall } = ctx;
        if (!fall || handed) return;
        fall.update(f.dt);
        fall.screen.dark = fall.blackout;
        if (!fall.active) hand(ctx);
        else if (armed) ctx.sub.position.set(spawn.x, spawn.y + fall.height, spawn.z);
      },
      'camera.photo': (_f, ctx) => {
        const { fall } = ctx;
        if (!fall || handed || !armed) return;
        // The opening camera, swung round the boat by whatever is left to settle.
        const { camera } = ctx.rig;
        ctx.rig.snap(ctx.sub.position, ctx.sub.yaw, ctx.sub.pitch);
        readView(ctx);
        applySettle(view, fall.settle(settle), turned);
        heading.invert();
        camera.position.copy(turned.position).applyQuaternion(heading).add(ctx.sub.position);
        camera.quaternion.copy(turned.rotation).premultiply(heading);
        camera.updateMatrixWorld();
      },
      'render.draw': (_f, ctx) => {
        const { fall, ocean } = ctx;
        if (!fall || !ocean || handed) return;
        const alpha = fall.oceanAlpha;
        if (alpha <= 0.002) return;
        ocean.render(alpha);
        ctx.renderStats.calls += ocean.view.stats.calls;
        ctx.renderStats.triangles += ocean.view.stats.triangles;
      },
    },
    dispose() {
      disposed = true;
    },
  };
}

const UP = new THREE.Vector3(0, 1, 0);
/** Length of the boat in the fall (`SubActor`). */
const STAGED_LENGTH_M = 26;
/** Maximum buffer bytes uploaded to the GPU per fall frame once shaders are compiled. */
const WARM_BYTES_PER_FRAME = 160_000;

type Renderable = THREE.Object3D & {
  material?: THREE.Material | THREE.Material[];
  geometry?: THREE.BufferGeometry;
};

function isRenderable(o: THREE.Object3D): o is Renderable {
  return !!(
    (o as THREE.Mesh).isMesh ||
    (o as THREE.Points).isPoints ||
    (o as THREE.Line).isLine ||
    (o as THREE.Sprite).isSprite
  );
}

function geometryBytes(o: Renderable): number {
  const g = o.geometry;
  if (!g) return 0;
  let bytes = g.index ? g.index.array.byteLength : 0;
  for (const attr of Object.values(g.attributes)) bytes += attr.array.byteLength;
  const inst = o as THREE.InstancedMesh;
  if (inst.isInstancedMesh) {
    bytes += inst.instanceMatrix.array.byteLength;
    if (inst.instanceColor) bytes += inst.instanceColor.array.byteLength;
  }
  return bytes;
}

/** Every loaded picture a set of materials (or lights) samples, uploaded one per frame. */
function texturesOf(
  materials: Iterable<THREE.Material | THREE.Material[]>,
  extra: Iterable<THREE.Texture | null | undefined> = [],
): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  const take = (value: unknown): void => {
    const t = value as THREE.Texture | null;
    if (t?.isTexture && !t.isRenderTargetTexture && t.image) out.add(t);
  };
  for (const t of extra) take(t);
  for (const material of [...materials].flat()) {
    Object.values(material).forEach(take);
    const { uniforms } = material as THREE.ShaderMaterial;
    for (const u of Object.values(uniforms ?? {})) take(u?.value);
    const custom = material.userData?.uniforms as Record<string, THREE.IUniform> | undefined;
    for (const u of Object.values(custom ?? {})) take(u?.value);
  }
  return out;
}

/** Compile and upload before the site is on screen, a little per frame. */
async function warm(ctx: GameContext, cancelled: () => boolean): Promise<void> {
  const { renderer, scene, rig } = ctx;
  const skipping = (): boolean => (ctx.fall?.blackout ?? 0) >= 1;
  const pause = pacer(4, skipping);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const parallel = hasParallelCompile(gl);
  // Every animal that may turn up here, so none is built or compiled on its first appearance.
  const { life } = ctx;
  const animals: THREE.InstancedMesh[] = [];
  for (const { def } of life?.sim.rows ?? []) {
    const made = await inSlices(() => life!.render.ensure(def, life!.sim), pause);
    animals.push(made.mesh);
    if (made.far) animals.push(made.far.mesh);
    if (cancelled()) return;
    await pause();
    if (cancelled()) return;
  }
  const animalSet = new Set<THREE.Object3D>(animals);
  // Wait for seabed maps so texturesOf uploads the real 1024px pictures one per frame, not 1x1 stand-ins.
  await ctx.terrain.texturesReady;
  if (cancelled()) return;

  // Layers, not `visible`: the systems keep running and own that flag.
  const waiting: Array<{ object: Renderable; mask: number }> = [];
  const waitingSet = new Set<THREE.Object3D>();
  scene.traverseVisible((object) => {
    if (isRenderable(object) && !animalSet.has(object)) {
      waiting.push({ object, mask: object.layers.mask });
      waitingSet.add(object);
    }
  });
  // Warm the very target the frame draws to, one pixel of it: its colour space is part of a program's
  // key and its format part of the driver's. Under the ocean nobody sees it.
  const target = ctx.atmoTier.post ? ctx.post.target : null;
  const aimed = (work: () => void): void => {
    const previous = renderer.getRenderTarget();
    if (target) {
      target.scissor.set(0, 0, 1, 1);
      target.scissorTest = true;
    }
    renderer.setRenderTarget(target);
    if (!target) {
      renderer.setScissor(0, 0, 1, 1);
      renderer.setScissorTest(true);
    }
    work();
    if (target) {
      target.scissor.set(0, 0, target.width, target.height);
      target.scissorTest = false;
    } else renderer.setScissorTest(false);
    renderer.setRenderTarget(previous);
  };
  await compileGently(renderer, scene, rig.camera, scene, aimed, cancelled);
  if (cancelled()) return;

  const materials = new Set<THREE.Material | THREE.Material[]>();
  const lightMaps: Array<THREE.Texture | null | undefined> = [
    ...(ctx.atmosphere?.causticFrames ?? []),
  ];
  scene.traverse((o) => {
    const { material } = o as Renderable;
    if (material) materials.add(material);
    const map = (o as THREE.SpotLight).map;
    if (map) lightMaps.push(map);
  });
  for (const texture of texturesOf(materials, lightMaps)) {
    renderer.initTexture(texture);
    // IPC uploads are async on the main thread: yield a frame per texture so they never bunch up.
    await (skipping() ? pause() : nextFrame());
    if (cancelled()) return;
  }

  // Every renderable currently hidden (far terrain chunks, impostor/full prop LODs, scatter, moments):
  // upload their geometries in small per-frame budgets so turning or revealing never uploads a burst.
  const hidden: Array<{ object: Renderable; mask: number }> = [];
  scene.traverse((object) => {
    if (!isRenderable(object) || !object.material) return;
    if (waitingSet.has(object) || animalSet.has(object)) return;
    hidden.push({ object, mask: object.layers.mask });
  });

  const linked = programWatch(renderer);
  if (ctx.atmoTier.post) await ctx.post.compile(renderer, linked);
  if (cancelled()) return;
  // compile() cannot reach the shadow pass's own shaders: cast one speck of each kind.
  const specks = shadowSpecks();
  scene.add(specks);
  const speckList = (specks.children as THREE.Mesh[]).map((object) => ({
    object,
    mask: object.layers.mask,
  }));
  for (const w of waiting) w.object.layers.mask = 0;
  for (const h of hidden) h.object.layers.mask = 0;
  for (const s of speckList) s.object.layers.mask = 0;

  /** Draw one object whether or not the camera or its owner shows it yet: a turn or a cue will. */
  const drawAlone = (object: Renderable, refreshShadow: boolean): void => {
    const { frustumCulled } = object;
    const shown: THREE.Object3D[] = [];
    const lods: THREE.LOD[] = [];
    for (let o: THREE.Object3D | null = object; o; o = o.parent) {
      if (!o.visible) {
        o.visible = true;
        shown.push(o);
      }
      // Pause autoUpdate on LOD ancestors (e.g. wreck BoxLod) so render() does not hide near detail again.
      if ((o as THREE.LOD).isLOD && (o as THREE.LOD).autoUpdate) {
        (o as THREE.LOD).autoUpdate = false;
        lods.push(o as THREE.LOD);
      }
    }
    object.frustumCulled = false;
    if (refreshShadow) ctx.headlights.refreshShadow();
    aimed(() => renderer.render(scene, rig.camera));
    object.frustumCulled = frustumCulled;
    for (const lod of lods) lod.autoUpdate = true;
    for (const o of shown) o.visible = false;
  };

  const drawnMaterials = new Set<THREE.Material | THREE.Material[]>();
  let frameBytes = 0;
  const paceDraw = async (object: Renderable): Promise<void> => {
    const fresh = !!object.material && !drawnMaterials.has(object.material);
    if (object.material) drawnMaterials.add(object.material);
    const linkWait = linked();
    if (linkWait) {
      frameBytes = 0;
      await linkWait;
      return;
    }
    if (fresh) {
      frameBytes = 0;
      if (!skipping()) await (parallel ? nextFrame() : caughtUp(gl));
      else await pause();
      return;
    }
    const bytes = geometryBytes(object);
    frameBytes += bytes;
    if (bytes >= 500_000) {
      frameBytes = 0;
      await (skipping() ? pause() : caughtUp(gl));
    } else if (frameBytes >= WARM_BYTES_PER_FRAME) {
      frameBytes = 0;
      await (skipping() ? pause() : nextFrame());
    } else {
      const wait = pause();
      if (wait) {
        frameBytes = 0;
        await wait;
      }
    }
  };

  /** Serialize any draw that might link or inspect a shader so it cannot overlap OceanStage. */
  const drawLocked = async (
    object: Renderable,
    refreshShadow: boolean,
    before?: () => void,
    after?: () => void,
  ): Promise<void> => {
    const fresh = refreshShadow || (!!object.material && !drawnMaterials.has(object.material));
    const run = async (): Promise<void> => {
      if (cancelled()) return;
      before?.();
      drawAlone(object, refreshShadow);
      after?.();
      if (refreshShadow) {
        await (linked() ?? (skipping() ? pause() : parallel ? nextFrame() : caughtUp(gl)));
      } else {
        await paceDraw(object);
      }
    };
    if (fresh) await runShaderStep(run);
    else await run();
  };

  const prevShadowAuto = renderer.shadowMap.autoUpdate;
  try {
    // Warm all shadow-pass shader variants first, one speck per frame.
    renderer.shadowMap.autoUpdate = true;
    for (const s of speckList) {
      await drawLocked(
        s.object,
        true,
        () => (s.object.layers.mask = s.mask),
        () => (s.object.layers.mask = 0),
      );
      if (cancelled()) return;
    }
    // Shadow shaders are warm; skip re-rendering the shadow map for each individual object upload.
    renderer.shadowMap.autoUpdate = false;
    for (const w of waiting) {
      await drawLocked(
        w.object,
        false,
        () => (w.object.layers.mask = w.mask),
        () => (w.object.layers.mask = 0),
      );
      if (cancelled()) return;
    }
    for (const mesh of animals) {
      // As many as may come, of no size (all zero until the life system writes them): some drivers
      // build another shader once a draw is big.
      const { count } = mesh;
      await drawLocked(
        mesh,
        false,
        () => (mesh.count = mesh.instanceMatrix.count),
        () => (mesh.count = count),
      );
      if (cancelled()) return;
    }
    for (const h of hidden) {
      const { object, mask } = h;
      const inst = object as THREE.InstancedMesh;
      const savedCount = inst.isInstancedMesh ? inst.count : -1;
      await drawLocked(
        object,
        false,
        () => {
          if (inst.isInstancedMesh && savedCount === 0)
            inst.count = Math.min(1, inst.instanceMatrix.count);
          object.layers.mask = mask;
        },
        () => {
          object.layers.mask = 0;
          if (inst.isInstancedMesh) inst.count = savedCount;
        },
      );
      if (cancelled()) return;
    }
  } finally {
    renderer.shadowMap.autoUpdate = prevShadowAuto;
    for (const w of waiting) w.object.layers.mask = w.mask;
    for (const h of hidden) h.object.layers.mask = h.mask;
    dropSpecks(specks);
    releasePrewarmedSeabed();
  }
  skipFirstWarm();
}
