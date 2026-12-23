/**
 * Drawing: the scene to an offscreen target and the underwater post pass
 * (`shaders/underwater.ts`) to the screen, or the scene straight to the canvas
 * on the low tier / with post-processing off. Also the window resize handler
 * and the `?debugTerrain=1` once-a-second log.
 */

import { smoothstep as smooth } from '../../util/math.js';

import type { PostFrame } from '../../shaders/underwater.js';
import { UnderwaterPass } from '../../shaders/underwater.js';
import { uiScaleFactors } from '../../ui/HUD.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';
import { setWaterOptics } from '../../render/waterOptics.js';
import { drawWithReducedMotion } from '../../render/reducedMotion.js';

const cleanup = new Disposables();

/** God-ray strength by camera depth: none above the surface, best in the top tens of metres, gone by the twilight base. */
export function godRayStrength(base: number, depthM: number): number {
  return base * smooth(0, -6, depthM) * (1 - smooth(-30, -260, depthM));
}

export const renderSystem: GameSystem = {
  name: 'render',
  dispose: () => cleanup.dispose(),
  init(ctx) {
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
      renderer.setSize(w, h, false);
      rig.setAspect(w / h);
      post.setSize(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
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
      // F-TITLE-E: the home menu owns the canvas; skip the gameplay draw/post path.
      setWaterOptics(!ctx.titleScene.ownsCanvas);
      if (ctx.titleScene.ownsCanvas) {
        ctx.titleScene.present(renderer);
        renderStats.calls = ctx.titleScene.calls;
        renderStats.triangles = ctx.titleScene.triangles;
        return;
      }
      // Post-processing can be switched off in Settings.
      if (atmoTier.post && ctx.postFx) {
        renderer.setRenderTarget(post.target);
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
        renderer.setRenderTarget(null);
        drawWithReducedMotion(scene, rig.reduceMotion, () => renderer.render(scene, rig.camera));
        renderStats.calls = renderer.info.render.calls;
        renderStats.triangles = renderer.info.render.triangles;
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
