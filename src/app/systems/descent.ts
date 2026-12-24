/**
 * The game's half of the Fall (`src/descent`). While the ocean covers the screen this prepares the
 * site: opening pose, shaders, textures. For the last hundred metres it lowers the real boat onto the
 * opening pose with the opening camera, under a dissolving ocean, and then starts the dive.
 */
import * as THREE from 'three';
import { applySettle, type Fall } from '../../descent/Fall.js';
import { compileGently, programWatch } from '../../render/gently.js';
import { pacer } from '../../util/pace.js';
import { inSlices } from '../../util/slices.js';
import type { GameContext } from '../context.js';
import type { GameSystem } from '../System.js';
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
    fall.arrive({
      depthM: -spawn.y,
      position: view.position.clone(),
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

/** Every loaded picture a set of materials samples, uploaded one at a time rather than on first draw. */
function texturesOf(materials: Iterable<THREE.Material | THREE.Material[]>): Set<THREE.Texture> {
  const out = new Set<THREE.Texture>();
  const take = (value: unknown): void => {
    const t = value as THREE.Texture | null;
    if (t?.isTexture && !t.isRenderTargetTexture && t.image) out.add(t);
  };
  for (const material of [...materials].flat()) {
    Object.values(material).forEach(take);
    const { uniforms } = material as THREE.ShaderMaterial;
    for (const u of Object.values(uniforms ?? {})) take(u?.value);
  }
  return out;
}

/** Compile and upload before the site is on screen, a little per frame. */
async function warm(ctx: GameContext, cancelled: () => boolean): Promise<void> {
  const { renderer, scene, rig } = ctx;
  const pause = pacer(4, () => (ctx.fall?.blackout ?? 0) >= 1);
  // Every animal that may turn up here, so none is built or compiled on its first appearance.
  const { life } = ctx;
  const animals: THREE.InstancedMesh[] = [];
  for (const { def } of life?.sim.rows ?? []) {
    const made = await inSlices(() => life!.render.ensure(def, life!.sim), pause);
    animals.push(made.mesh);
    if (made.far) animals.push(made.far.mesh);
    if (cancelled()) return;
  }
  // Layers, not `visible`: the systems keep running and own that flag.
  const waiting: Array<{ object: THREE.Mesh; mask: number }> = [];
  scene.traverseVisible((object) => {
    if ((object as THREE.Mesh).isMesh && !animals.includes(object as THREE.InstancedMesh))
      waiting.push({ object: object as THREE.Mesh, mask: object.layers.mask });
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
  scene.traverse((o) => {
    const { material } = o as THREE.Mesh;
    if (material) materials.add(material);
  });
  for (const texture of texturesOf(materials)) {
    renderer.initTexture(texture);
    await pause();
    if (cancelled()) return;
  }

  // What a signature moment or a far view brings out later: one of each material not drawn above.
  const drawn = new Set([...waiting.map((w) => w.object), ...animals].map((o) => o.material));
  const later: THREE.Object3D[] = [];
  scene.traverse((object) => {
    const { material } = object as THREE.Mesh;
    if (!material || drawn.has(material) || animals.includes(object as THREE.InstancedMesh)) return;
    drawn.add(material);
    later.push(object);
  });
  const linked = programWatch(renderer);
  if (ctx.atmoTier.post) await ctx.post.compile(renderer, linked);
  if (cancelled()) return;
  // compile() cannot reach the shadow pass's own shaders: cast one speck of each kind.
  const specks = shadowSpecks();
  scene.add(specks);
  for (const speck of specks.children as THREE.Mesh[])
    waiting.push({ object: speck, mask: speck.layers.mask });
  for (const w of waiting) w.object.layers.mask = 0;
  const draw = (): void => {
    ctx.headlights.refreshShadow();
    aimed(() => renderer.render(scene, rig.camera));
  };
  /** Draw one object whether or not the camera or its owner shows it yet: a turn or a cue will. */
  const drawAlone = (object: THREE.Object3D): void => {
    const { frustumCulled } = object;
    const shown: THREE.Object3D[] = [];
    for (let o: THREE.Object3D | null = object; o; o = o.parent)
      if (!o.visible) {
        o.visible = true;
        shown.push(o);
      }
    object.frustumCulled = false;
    draw();
    object.frustumCulled = frustumCulled;
    for (const o of shown) o.visible = false;
  };
  try {
    for (const w of waiting) {
      w.object.layers.mask = w.mask;
      // Only what is new gets uploaded; the rest of the draw is a few small calls.
      drawAlone(w.object);
      w.object.layers.mask = 0;
      await (linked() ?? pause());
      if (cancelled()) return;
    }
    for (const mesh of animals) {
      // As many as may come, of no size (all zero until the life system writes them): some drivers
      // build another shader once a draw is big.
      const { count } = mesh;
      mesh.count = mesh.instanceMatrix.count;
      drawAlone(mesh);
      mesh.count = count;
      await (linked() ?? pause());
      if (cancelled()) return;
    }
    for (const object of later) {
      drawAlone(object);
      await (linked() ?? pause());
      if (cancelled()) return;
    }
  } finally {
    for (const w of waiting) w.object.layers.mask = w.mask;
    dropSpecks(specks);
  }
  skipFirstWarm();
}
