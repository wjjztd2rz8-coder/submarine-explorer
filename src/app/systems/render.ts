/**
 * Drawing: the scene to an offscreen target and the underwater post pass
 * (`shaders/underwater.ts`) to the screen, or the scene straight to the canvas
 * on the low tier. Also the window resize handler
 * and the `?debugTerrain=1` once-a-second log.
 */

import {
  BackSide,
  Color,
  DoubleSide,
  FrontSide,
  Group,
  InstancedMesh,
  Matrix4,
  Mesh,
  MeshBasicMaterial,
  PlaneGeometry,
} from 'three';

import { smoothstep as smooth } from '../../util/math.js';

import type { PostFrame } from '../../shaders/underwater.js';
import { UnderwaterPass } from '../../shaders/underwater.js';
import { uiScaleFactors } from '../../ui/HUD.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';
import { setWaterOptics } from '../../render/waterOptics.js';
import { drawWithReducedMotion } from '../../render/reducedMotion.js';
import { drawnPixelRatio, sizeCanvas } from '../../render/sceneScale.js';

const cleanup = new Disposables();

/**
 * Seconds after the set pieces land at which every shader in the scene is built,
 * on screen or not: once they cast shadows, and twice more as the animals
 * arrive. No camera move, ping or reveal then waits for a compile.
 */
const WARM_AT_S = [0.6, 2.5, 6];
let warmed = 0;
let warmS = 0;
let specks: Group | null = null;

/** Shadow specks are drawn by the fall's warm-up already: do not cast them again. */
export function skipFirstWarm(): void {
  warmed = Math.max(warmed, 1);
}

/** Invisible casters of every kind (plain, instanced, coloured; one- and two-sided), to draw the shadow shaders they need. */
export function shadowSpecks(): Group {
  const group = new Group();
  for (const side of [FrontSide, BackSide, DoubleSide])
    for (const kind of ['plain', 'instanced', 'coloured']) {
      const parts = [new PlaneGeometry(), new MeshBasicMaterial({ side })] as const;
      let speck = new Mesh(...parts);
      if (kind === 'plain') speck.scale.setScalar(0);
      else {
        const many = new InstancedMesh(...parts, 1);
        many.setMatrixAt(0, new Matrix4().makeScale(0, 0, 0));
        if (kind === 'coloured') many.setColorAt(0, new Color());
        speck = many;
      }
      speck.castShadow = true;
      speck.frustumCulled = false;
      group.add(speck);
    }
  return group;
}

export function dropSpecks(group: Group): void {
  group.removeFromParent();
  for (const speck of group.children as Mesh[]) {
    speck.geometry.dispose();
    (speck.material as MeshBasicMaterial).dispose();
    (speck as Partial<InstancedMesh>).dispose?.();
  }
}

/** God-ray strength by camera depth: none above the surface, best in the top tens of metres, gone by the twilight base. */
export function godRayStrength(base: number, depthM: number): number {
  return base * smooth(0, -6, depthM) * (1 - smooth(-30, -260, depthM));
}

export const renderSystem: GameSystem = {
  name: 'render',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    warmed = warmS = 0;
    const { renderer, rig, save } = ctx;
    const post = new UnderwaterPass(
      window.innerWidth,
      window.innerHeight,
      ctx.config.water.tiers[ctx.tier],
      ctx.headlights,
    );
    cleanup.add(() => post.dispose());
    ctx.post = post;
    ctx.renderStats = { calls: 0, triangles: 0 };
    const resize = (): void => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      sizeCanvas(renderer);
      rig.setAspect(w / h);
      const ratio = drawnPixelRatio(renderer);
      post.setSize(w * ratio, h * ratio);
      // D-INPUT-HUD
      const scale = uiScaleFactors(w, save.get().uiScale);
      document.documentElement.style.setProperty('--ui-auto-scale', String(scale.auto));
      document.documentElement.style.setProperty('--ui-user-scale', String(scale.user));
    };
    ctx.resize = resize;
    cleanup.listen(window, 'resize', resize);
    // Some touch hosts notify rotation before emitting a separate resize.
    // Refresh from the current viewport on either notification.
    cleanup.listen(window, 'orientationchange', resize);
    resize();
  },
  frame: {
    'render.draw': (f, ctx) => {
      const { renderer, scene, rig, post, atmoTier, renderStats, config } = ctx;
      // The fall's ocean hides the site completely; the descent system draws it.
      if (ctx.descent.covers) {
        renderStats.calls = renderStats.triangles = 0;
        return;
      }
      // The ocean of the Line and the Fall is lit without them.
      setWaterOptics(true);
      // The target decides the output colour space, which is part of a program's key.
      renderer.setRenderTarget(atmoTier.post ? post.target : null);
      // A fall does the first round itself, out of sight.
      const due = (): boolean =>
        ctx.descent.rehearse ? warmed === 0 : (warmS += f.dt) >= WARM_AT_S[warmed]!;
      if (warmed < WARM_AT_S.length && ctx.props?.loaded && due()) {
        warmed += 1;
        renderer.compile(scene, rig.camera);
        if (warmed === 1) {
          // compile() cannot reach the shadow pass's own shaders: cast one speck of each kind.
          specks = shadowSpecks();
          scene.add(specks);
          ctx.headlights.refreshShadow();
        }
      }
      if (atmoTier.post) {
        renderer.clear();
        drawWithReducedMotion(scene, rig.reduceMotion, () => renderer.render(scene, rig.camera));
        const a = f.atmo;
        const frame: PostFrame = {
          elapsed: f.elapsed,
          daylight: a.daylight,
          fogColor: a.fogColor,
          fogDensity: a.fogDensity,
          rayStrength: atmoTier.godRays ? godRayStrength(config.water.godRayStrength, a.depth) : 0,
          murk: (0.35 + 0.65 * a.snowDensity) * (1 - 0.7 * a.daylight),
          camera: rig.camera,
          lamps: ctx.headlights,
          boat: f.renderPosition ?? ctx.sub.position,
        };
        post.render(renderer, frame);
        // The post quad's own render() auto-resets info; add the scene's share.
        renderStats.calls = post.sceneDrawCalls + renderer.info.render.calls;
        renderStats.triangles = post.sceneTriangles + renderer.info.render.triangles;
      } else {
        drawWithReducedMotion(scene, rig.reduceMotion, () => renderer.render(scene, rig.camera));
        renderStats.calls = renderer.info.render.calls;
        renderStats.triangles = renderer.info.render.triangles;
      }
      if (specks) {
        dropSpecks(specks);
        specks = null;
      }
    },
    'late.debug': (f, ctx) => {
      if (!f.debugLogDue) return;
      const { terrain, atmosphere, atmoTier, post, renderer } = ctx;
      console.info(
        // The post quad's own render() auto-resets info, so add the scene's calls it captured.
        `[terrain] ${terrain.debugString()} | ${atmosphere.debugString()} | ` +
          `draws ${(atmoTier.post ? post.sceneDrawCalls : 0) + renderer.info.render.calls} | ` +
          `${(1 / Math.max(1e-3, f.dt)).toFixed(0)} fps`,
      );
    },
  },
};
