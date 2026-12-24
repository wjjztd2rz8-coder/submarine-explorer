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
  eachSide,
  hasParallelCompile,
  linksDone,
  nextFrame,
  runShaderStep,
} from '../../render/gently.js';
import { doing } from '../../util/doing.js';
import { pacer } from '../../util/pace.js';
import { inSlices } from '../../util/slices.js';
import type { GameContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { releasePrewarmedSeabed } from '../../world/TerrainMaterial.js';
import { skipWarmRounds } from './render.js';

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
    doing.now = 'rehearse';
    ctx.headlights.refreshShadow();
    ctx.descent.rehearse = true;
    for (let i = 0; i < 3; i++) await new Promise(requestAnimationFrame);
    ctx.descent.rehearse = false;
    await caughtUp(ctx.renderer.getContext() as WebGL2RenderingContext);
    doing.now = '';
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
/** Buffer bytes sent to the GPU per frame, and the size from which a buffer goes by itself. */
const BYTES_PER_FRAME = 400_000;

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

/** Which shader the shadow pass will use for a caster (three picks it the same way). */
function shadowKind(object: Renderable): string | null {
  const material = object.material as THREE.Material | undefined;
  if (!object.castShadow || !material || Array.isArray(material)) return null;
  const many = object as THREE.InstancedMesh;
  const cut = material.alphaTest > 0 ? material.uuid : '';
  const { side, shadowSide } = material;
  return `${side}/${shadowSide}/${many.isInstancedMesh ? (many.instanceColor ? 'coloured' : 'many') : 'one'}/${cut}`;
}

/** The depth material three will draw a caster with. */
function depthTwin(material: THREE.MeshStandardMaterial): THREE.MeshDepthMaterial {
  const turned = { [THREE.FrontSide]: THREE.BackSide, [THREE.BackSide]: THREE.FrontSide };
  const { side, shadowSide, alphaTest, alphaMap, map } = material;
  return new THREE.MeshDepthMaterial({
    side: shadowSide ?? (turned as Record<number, THREE.Side>)[side] ?? side,
    alphaTest,
    alphaMap: alphaMap ?? null,
    map: map ?? null,
  });
}

/**
 * Compile, upload and draw everything once before the site is on screen. One new shader at a time, each
 * drawn alone and waited for (see `gently.ts`); textures and buffers a little per frame.
 */
async function warm(ctx: GameContext, cancelled: () => boolean): Promise<void> {
  const { renderer, scene, rig } = ctx;
  const skipping = (): boolean => (ctx.fall?.blackout ?? 0) >= 1;
  const pause = pacer(4, skipping);
  const gl = renderer.getContext() as WebGL2RenderingContext;
  // The preset puts its lights and particles in once the pieces are down: a light changes every shader.
  for (let i = 0; i < 120 && !ctx.presets?.entered && !cancelled(); i++) await nextFrame();
  // Every animal that may turn up here, so none is built or compiled on its first appearance.
  doing.now = 'animals';
  const { life } = ctx;
  const animals = new Set<THREE.Object3D>();
  for (const { def } of life?.sim.rows ?? []) {
    const made = await inSlices(() => life!.render.ensure(def, life!.sim), pause);
    animals.add(made.mesh);
    if (made.far) animals.add(made.far.mesh);
    if (cancelled()) return;
    await pause();
    if (cancelled()) return;
  }
  // Wait for seabed maps so texturesOf uploads the real 1024px pictures one per frame, not 1x1 stand-ins.
  await ctx.terrain.texturesReady;
  if (cancelled()) return;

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
  doing.now = 'link site shaders';
  await compileGently(renderer, scene, rig.camera, scene, aimed, cancelled);
  if (cancelled()) return;

  const materials = new Set<THREE.Material | THREE.Material[]>();
  const lightMaps: Array<THREE.Texture | null | undefined> = [];
  // Everything there is, shown or not: far chunks, both forms of a prop, scatter, moments. Layers, not
  // `visible`: the systems keep running and own that flag.
  const pieces: Array<{ object: Renderable; mask: number }> = [];
  scene.traverse((o) => {
    if (isRenderable(o) && o.material) {
      materials.add(o.material);
      pieces.push({ object: o, mask: o.layers.mask });
    }
    const map = (o as THREE.SpotLight).map;
    if (map) lightMaps.push(map);
  });
  doing.now = 'upload textures';
  for (const texture of texturesOf(materials, lightMaps)) {
    renderer.initTexture(texture);
    // IPC uploads are async on the main thread: yield a frame per texture so they never bunch up.
    await (skipping() ? pause() : nextFrame());
    if (cancelled()) return;
  }

  // One caster of each kind goes first: the shadow map must exist before a shader that reads it draws.
  const casters = new Map<string, Renderable>();
  if (ctx.headlights.shadows)
    for (const { object } of pieces) {
      const kind = shadowKind(object);
      if (kind && !casters.has(kind)) casters.set(kind, object);
    }
  const first = new Set<THREE.Object3D>(casters.values());
  pieces.sort((a, b) => Number(first.has(b.object)) - Number(first.has(a.object)));
  // compile() does not reach the shadow pass's own shaders. Link them as three will ask for them.
  const twins: THREE.Material[] = [];
  const plain = {
    isScene: true,
    fog: null,
    environment: null,
    background: null,
    traverseVisible: (visit: (o: THREE.Object3D) => void) => scene.traverseVisible(visit),
  } as unknown as THREE.Scene;
  const small = new THREE.WebGLRenderTarget(1, 1);
  doing.now = 'link shadow shaders';
  for (const object of casters.values()) {
    const material = depthTwin(object.material as THREE.MeshStandardMaterial);
    twins.push(material);
    const twin = Object.create(object, { material: { value: material } }) as THREE.Object3D;
    const alone = {
      traverse: (visit: (o: THREE.Object3D) => void) => visit(twin),
      traverseVisible: () => undefined,
    } as unknown as THREE.Object3D;
    const previous = renderer.getRenderTarget();
    renderer.setRenderTarget(small);
    renderer.compile(alone, rig.camera, plain);
    renderer.setRenderTarget(previous);
    await (hasParallelCompile(gl) ? nextFrame() : caughtUp(gl));
    if (cancelled()) return;
  }
  await linksDone(renderer, 0, cancelled);

  /** Draw one object whether or not the camera or its owner shows it yet: a turn or a cue will. */
  const drawAlone = (object: Renderable, mask: number, shadowOnly = false): void => {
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
    // As many animals as may come, of no size (all zero until the life system writes them): some
    // drivers build another shader once a draw is big.
    const many = object as THREE.InstancedMesh;
    const count = many.isInstancedMesh ? many.count : -1;
    if (animals.has(object)) many.count = many.instanceMatrix.count;
    else if (count === 0) many.count = Math.min(1, many.instanceMatrix.count);
    object.frustumCulled = false;
    object.layers.mask = mask;
    if (shadowOnly) {
      ctx.headlights.refreshShadow();
      // Leaves after its shadow is cast, before the picture is drawn: the two shaders get a frame each.
      const { onAfterShadow } = object;
      object.onAfterShadow = () => (object.layers.mask = 0);
      aimed(() => renderer.render(scene, rig.camera));
      object.onAfterShadow = onAfterShadow;
    } else aimed(() => renderer.render(scene, rig.camera));
    object.layers.mask = 0;
    object.frustumCulled = frustumCulled;
    if (count >= 0) many.count = count;
    for (const lod of lods) lod.autoUpdate = true;
    for (const o of shown) o.visible = false;
  };

  // three uploads the buffers of whatever it finds in a scene, even with a material that is not drawn.
  const sent = new WeakSet<object>();
  const carrier = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshBasicMaterial({ visible: false }),
  );
  carrier.frustumCulled = false;
  const hold = new THREE.Scene();
  hold.add(carrier);
  const sendBigBuffers = async (geometry: THREE.BufferGeometry | undefined): Promise<void> => {
    for (const attribute of Object.values(geometry?.attributes ?? {})) {
      if (attribute.array.byteLength < BYTES_PER_FRAME || sent.has(attribute)) continue;
      sent.add(attribute);
      carrier.geometry = new THREE.BufferGeometry().setAttribute('position', attribute);
      carrier.geometry.boundingSphere = new THREE.Sphere();
      aimed(() => renderer.render(hold, rig.camera));
      await (skipping() ? pause() : nextFrame());
      if (cancelled()) return;
    }
  };

  /** What a driver builds a pipeline for: program, blending, and how the vertices are laid out. */
  const drawn = new Set<string>();
  const isNew = (object: Renderable): boolean => {
    let fresh = false;
    for (const m of [object.material!].flat()) {
      const { currentProgram } = renderer.properties.get(m) as { currentProgram?: { id: number } };
      const layout = Object.entries(object.geometry?.attributes ?? {})
        .map(([name, a]) => `${name}${a.itemSize}${a.array.constructor.name}${a.normalized}`)
        .sort()
        .join();
      const key = `${currentProgram?.id}/${m.blending}/${m.transparent}/${m.colorWrite}/${layout}`;
      if (!drawn.has(key)) fresh = true;
      drawn.add(key);
    }
    return fresh;
  };

  const { autoUpdate } = renderer.shadowMap;
  let bytes = 0;
  for (const { object } of pieces) object.layers.mask = 0;
  try {
    renderer.shadowMap.autoUpdate = true;
    for (const { object, mask } of pieces) {
      await sendBigBuffers(object.geometry);
      if (cancelled()) return;
      doing.now = `first draw: ${object.name || object.parent?.name || object.type}`;
      // One at a time with the ocean's own first draws.
      if (first.has(object))
        await runShaderStep(async () => {
          if (cancelled()) return;
          drawAlone(object, mask, true);
          await caughtUp(gl, !skipping());
        });
      await runShaderStep(() =>
        eachSide(object.material!, async () => {
          if (cancelled()) return;
          drawAlone(object, mask);
          if (isNew(object)) {
            bytes = 0;
            await caughtUp(gl, !skipping());
          }
        }),
      );
      bytes += geometryBytes(object);
      if (cancelled()) return;
      if (bytes >= BYTES_PER_FRAME) {
        bytes = 0;
        await (skipping() ? pause() : nextFrame());
      } else await pause();
    }
    doing.now = 'first draw: post';
    if (ctx.atmoTier.post) await ctx.post.warm(renderer, ctx.headlights, cancelled);
  } finally {
    renderer.shadowMap.autoUpdate = autoUpdate;
    for (const { object, mask } of pieces) object.layers.mask = mask;
    for (const twin of twins) twin.dispose();
    small.dispose();
    carrier.material.dispose();
    releasePrewarmedSeabed();
  }
  if (!cancelled()) skipWarmRounds();
}
