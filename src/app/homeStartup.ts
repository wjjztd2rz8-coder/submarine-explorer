import { registerServiceWorker } from '../core/Pwa.js';
import { Input } from '../core/Input.js';
import { Time } from '../core/Time.js';
import { DiscoveryStore } from '../game/DiscoveryStore.js';
import { PhotoStore } from '../game/PhotoStore.js';
import { screenRate } from '../util/frameClock.js';
import { framePace } from '../util/framePace.js';
import { uiScaleFactors } from '../ui/HUD.js';
import { Journal } from '../ui/Journal.js';
import { PhotoGallery } from '../ui/PhotoGallery.js';
import type { ShellContext } from './context.js';
import { Disposables } from './Disposables.js';
import type { GameSystem } from './System.js';
import { createControlsSystem } from './systems/controls.js';
import { createCloseViewSystem } from './systems/closeView.js';
import { createDailySystem } from './systems/daily.js';
import { initializeProgressMenus } from './systems/progress.js';
import { settingsSystem } from './systems/settings.js';
import { createLineSystem } from './systems/line.js';
import { createQualitySystem } from './systems/quality.js';
import { sizeCanvas } from '../render/sceneScale.js';

/** Home needs the Line, its water and the dialogs: no tile, vehicle or dive simulation. */
export function createHomeSystems(): GameSystem<
  ShellContext,
  { dt: number; nowMs: number; frozen: boolean }
>[] {
  const cleanup = new Disposables();
  return [
    {
      name: 'menuData',
      init(ctx) {
        ctx.discoveries = new DiscoveryStore();
        ctx.journal = new Journal(ctx.bus);
        ctx.journal.setStore(ctx.discoveries);
        ctx.journal.setHomeMode(true);
        ctx.photos = new PhotoStore();
        ctx.journal.setPhotoGallery(
          ctx.photos,
          new PhotoGallery(ctx.photos, () => ctx.journal.refresh()),
        );
        ctx.input = new Input(ctx.canvas);
        ctx.input.attach();
        registerServiceWorker();
        ctx.expose({
          journal: ctx.journal,
          fieldGuide: ctx.journal,
          discoveries: ctx.discoveries,
          photos: ctx.photos,
          input: ctx.input,
          progress: ctx.progress,
        });
        cleanup.add(() => ctx.journal.dispose());
        cleanup.add(() => ctx.input.dispose());
        cleanup.listen(window, 'keydown', (event) => {
          if (event.code === 'Escape' && ctx.journal.isOpen) ctx.journal.close();
        });
      },
      frame: {
        'scan.discovery': (_f, ctx) => {
          if (
            ctx.input.state.toggleGuide &&
            !ctx.settingsScreen.isOpen &&
            !ctx.controlsCard.isOpen &&
            // A covering dialog (including Your sub) owns shortcuts until it closes.
            (ctx.journal.isOpen ? ctx.journal.isTop : ctx.line!.isTop)
          )
            ctx.journal.toggle();
        },
        'late.input': (_f, ctx) => ctx.input.endFrame(),
      },
      dispose: () => cleanup.dispose(),
    },
    settingsSystem,
    createControlsSystem(),
    // After the dialogs it opens, so they stack above it.
    createLineSystem(),
    createCloseViewSystem(),
    createDailySystem(),
    {
      name: 'menuProgress',
      start(ctx) {
        initializeProgressMenus(ctx, cleanup);
      },
    },
    {
      name: 'homeSize',
      init(ctx) {
        ctx.renderStats = { calls: 0, triangles: 0 };
        const resize = () => {
          sizeCanvas(ctx.renderer);
          const scale = uiScaleFactors(window.innerWidth, ctx.save.get().uiScale);
          document.documentElement.style.setProperty('--ui-auto-scale', String(scale.auto));
          document.documentElement.style.setProperty('--ui-user-scale', String(scale.user));
        };
        ctx.resize = resize;
        cleanup.listen(window, 'resize', resize);
        resize();
      },
    },
    createQualitySystem(),
  ];
}

/** Home's own frame loop. */
export function startHomeLoop(
  ctx: ShellContext,
  frame: (f: { dt: number; nowMs: number; frozen: boolean }) => void,
): () => void {
  const time = new Time(ctx.config.physicsHz);
  let ready = false;
  let frameId = requestAnimationFrame(draw);
  function draw(nowMs: number): void {
    frameId = requestAnimationFrame(draw);
    screenRate.at(nowMs);
    if (!framePace.draws(nowMs)) return;
    ctx.input.sample();
    time.tick(nowMs);
    frame({ dt: time.frameDelta, nowMs, frozen: false });
    if (!ready) {
      ready = true;
      window.__gameReady = true;
    }
  }
  return () => cancelAnimationFrame(frameId);
}
