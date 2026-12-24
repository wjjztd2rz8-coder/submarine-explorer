/**
 * Home and dives share one page on the way in. A dive opens on a still picture, its name on the dark, for
 * as long as its shaders take to build; then the boat sinks, and the site loads behind the water. A direct address (`?mission=`) opens on the fall; `?skipBriefing=1` and the probe
 * parameters go straight to the site.
 */
import { Fall } from '../descent/Fall.js';
import { OceanStage } from '../descent/OceanStage.js';
import { lineSite, type LineSite } from '../descent/sites.js';
import { DiscoveryStore } from '../game/DiscoveryStore.js';
import { siteName } from '../game/Tour.js';
import { FrameClock } from '../util/frameClock.js';
import { pacer } from '../util/pace.js';
import type { Tile } from '../util/types.js';
import { resolveDive, showFatal } from './boot.js';
import { makeExposer, type BootContext, type GameContext, type ShellContext } from './context.js';
import { DeferredStartup } from './deferredStartup.js';
import { createHomeSystems, startHomeLoop } from './homeStartup.js';
import { startLoop } from './loop.js';
import { SystemRunner } from './System.js';
import { createHomeAudioSystem } from './systems/audio.js';
import { descentState } from './systems/descent.js';
import { caughtUp } from '../render/gently.js';
import { lightSorts } from '../render/lights.js';
import { loaded } from '../ui/loading.js';
import { reserveGlowLights } from '../world/presets/shared.js';
import * as THREE from 'three';

/** Addresses that place the boat themselves, for tests and tools. */
const NO_FALL = ['skipBriefing', 'tile', 'poi', 'at', 'depth', 'debrief', 'preset', 'debugProps'];

function publish(ctx: BootContext): void {
  const { scene, renderer, bus, config } = ctx;
  window.__game = Object.defineProperties(
    { scene, renderer, bus, config },
    Object.getOwnPropertyDescriptors(ctx.exposed),
  );
}

/** Tiles asked for ahead of time, so choosing the suggested site finds it already here. */
class TileShelf {
  private readonly tiles = new Map<string, Promise<Tile>>();
  constructor(private readonly loader: BootContext['loader']) {}
  fetchAhead(id: string): void {
    if (this.tiles.has(id)) return;
    const tile = this.loader.load(id);
    this.tiles.set(id, tile);
    tile.catch(() => this.tiles.delete(id));
  }
  take(id: string, signal: AbortSignal): Promise<Tile> {
    const ahead = this.tiles.get(id);
    this.tiles.delete(id);
    return ahead ?? this.loader.load(id, signal);
  }
}

const loadSystems = () => import('./systems.js');

/**
 * Sound from the first gesture on, whichever way the player came in. The dive's own audio system joins
 * it, so it is let go only once that one is up: the fall plays on without a gap.
 */
function openSound(ctx: BootContext): {
  idle(): void;
  dispose(): void;
  tryNow(): Promise<boolean>;
} {
  const system = createHomeAudioSystem();
  system.init!(ctx);
  return {
    idle: () => system.frame!['play.audio']!(undefined, ctx),
    dispose: () => system.dispose!(),
    tryNow: () => system.tryNow(),
  };
}

/** Draw the fall while there is no game loop to do it. */
function fallAlone(ctx: BootContext, idle: () => void): () => void {
  const clock = new FrameClock();
  let id = requestAnimationFrame(function draw(now) {
    id = requestAnimationFrame(draw);
    const dt = Math.min(0.1, clock.tick(now) / 1000);
    ctx.fall!.update(dt);
    idle();
    if (ctx.fall!.still) return;
    ctx.fall!.screen.dark = ctx.fall!.blackout;
    ctx.ocean!.render();
  });
  return () => cancelAnimationFrame(id);
}

function openFall(ctx: BootContext, site: LineSite, free: boolean): void {
  const store = new DiscoveryStore();
  ctx.fall = new Fall(ctx.ocean!, ctx.bus, {
    site,
    endM: site.opensM[free ? 1 : 0],
    memorial: site.memorial,
    repeat: ctx.progress.rating(site.id) > 0 || visited(store, site.id),
    calm: reducedMotion(ctx),
  });
  ctx.descent = descentState(ctx.fall);
}

/** The boat fitted for a dive there, as `systems/submarine.ts` will choose it. */
const hullOf = (ctx: BootContext, site: LineSite, free: boolean): string =>
  ctx.progress.hullFor(site.ratedM[free ? 1 : 0]);

/** Anything logged there means the player has been. */
const visited = (store: DiscoveryStore, id: string): boolean =>
  store.keys().some((key) => key.startsWith(`${id}/`));

const reducedMotion = (ctx: BootContext): boolean =>
  ctx.save.get().reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;

/** The site a dive ends at: a listed one, or any other tile by its own depth. */
function siteFor(ctx: BootContext): LineSite {
  const id = ctx.route?.landmarkId ?? ctx.tileId;
  const depthM = Math.abs(ctx.route?.def.briefing.depth_m ?? 1000);
  return (
    lineSite(ctx.route?.missionId) ??
    lineSite(id) ?? {
      id,
      name: siteName(id),
      hook: '',
      depthM,
      opensM: [depthM, depthM],
      ratedM: [depthM, depthM],
    }
  );
}

/** Page navigation still resolves each selected route once and presents readiness on its first frame. */
export async function startRuntime(ctx: BootContext): Promise<() => void> {
  const shelf = new TileShelf(ctx.loader);
  let stopAlone: (() => void) | null = null;
  let sound: ReturnType<typeof openSound> | null = null;
  const closeSound = (): void => {
    sound?.dispose();
    sound = null;
  };
  const idle = (): void => sound?.idle();
  const startup = new DeferredStartup({
    async load(request: BootContext, signal: AbortSignal) {
      const [tile, { createSystems }] = await Promise.all([
        shelf.take(request.tileId, signal),
        loadSystems(),
      ]);
      return { tile, systems: createSystems() };
    },
    // Tiles are CPU arrays; dropping the attempt releases them. Systems own GPU resources.
    release() {},
    async initialize(request, loaded, lifetime) {
      const ctx = Object.assign(request, {
        tile: loaded.tile,
        meta: loaded.tile.meta,
      }) as GameContext;
      ctx.bus.emit('tile:loaded', { meta: ctx.meta });
      const runner = new SystemRunner(ctx);
      lifetime.addCleanup(() => runner.dispose());
      if (ctx.fall) {
        await runner.initBetweenFrames(
          loaded.systems,
          pacer(6, () => ctx.fall!.blackout >= 1),
          () => lifetime.signal.aborted,
        );
        if (lifetime.signal.aborted) return;
      } else runner.init(loaded.systems);
      publish(ctx);
      stopAlone?.();
      stopAlone = null;
      closeSound();
      lifetime.addCleanup(startLoop(ctx, runner));
    },
  });
  let home: { stop(): void; dispose(): void } | null = null;
  let current = ctx;
  let disposed = false;
  let cancelAhead = (): void => {};
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    cancelAhead();
    home?.stop();
    home?.dispose();
    stopAlone?.();
    closeSound();
    startup.dispose();
    current.kit?.dispose();
    current.fall?.dispose();
    current.ocean?.dispose();
    window.removeEventListener('pagehide', onPageHide);
  };
  const onPageHide = (event: PageTransitionEvent) => {
    // Cached pages resume their existing loop and controls on Back navigation.
    if (!event.persisted) dispose();
  };
  window.addEventListener('pagehide', onPageHide);
  const failed = (error: unknown): void => {
    dispose();
    const message = error instanceof Error ? error.message : String(error);
    ctx.bus.emit('tile:error', { id: current.tileId, error: message });
    showFatal(`Could not start dive "${current.tileId}": ${message}`);
  };

  /** Build the dive's shaders and boat behind the still picture, then let it sink. */
  const behindStill = async (dive: BootContext): Promise<void> => {
    const { fall, ocean, renderer, tileId, tier, config } = dive;
    try {
      const { ShaderKit } = await loadSystems();
      if (disposed) return;
      dive.kit = new ShaderKit(renderer, tileId, tier, config);
      await Promise.all([dive.kit.built, ocean!.subReady()]);
      const { sub, view } = ocean!;
      if (!disposed && sub) {
        dive.kit.boat(sub.group, view.scene, view.camera);
        // The draws are only queued: a Mac spends up to 0.2 s on them, and nothing may move meanwhile.
        await caughtUp(renderer.getContext() as WebGL2RenderingContext, false);
      }
    } catch (error) {
      console.warn('[startup] shaders are built on the way down instead:', error);
    }
    if (disposed) return;
    ocean!.hidden = false;
    fall!.open();
  };

  /** From the Line into a dive, without leaving the page. */
  const launch = async (href: string): Promise<void> => {
    const params = new URL(href).searchParams;
    const site = lineSite(params.get('mission') ?? params.get('tile'));
    const line = (ctx as ShellContext).line!;
    if (!site || !home || current !== ctx) return;
    const dive: BootContext = {
      ...ctx,
      app: { ...ctx.app, state: 'dive' },
      scene: new THREE.Scene(),
      ...makeExposer(),
    };
    reserveGlowLights(dive.scene);
    current = dive;
    line.leave();
    home.stop();
    document.body.dataset.appState = 'dive';
    document.body.dataset.descent = 'true';
    history.pushState({}, '', href);
    const free = params.has('tile');
    void ctx.ocean!.load(
      hullOf(ctx, site, free),
      ctx.progress.cosmetics,
      site.opensM[free ? 1 : 0],
    );
    openFall(dive, site, free);
    stopAlone = fallAlone(dive, idle);
    try {
      shelf.fetchAhead(site.id);
      void loadSystems();
      // The dark closes over the Line; its pieces go after that.
      const closed = new Promise((done) => window.setTimeout(done, 300));
      const [resolved] = await Promise.all([resolveDive(params, ctx), closed]);
      if (disposed) return;
      ctx.ocean!.hidden = true;
      home.dispose();
      Object.assign(dive, resolved);
      void behindStill(dive);
      await startup.start({ state: 'dive', dive: { key: params.toString(), request: dive } });
    } catch (error) {
      failed(error);
    }
  };

  try {
    if (ctx.app.state === 'home') {
      if ((await startup.start({ state: 'home' })) !== 'home' || disposed) return dispose;
      const shell = ctx as ShellContext;
      ctx.ocean = new OceanStage(ctx.renderer, ctx.tier, lightSorts(ctx.config.water, ctx.tier));
      ctx.launch = (href) => void launch(href);
      const runner = new SystemRunner<ShellContext, { dt: number; nowMs: number; frozen: boolean }>(
        shell,
      );
      home = { stop() {}, dispose: () => runner.dispose() };
      runner.init(createHomeSystems());
      sound = openSound(ctx);
      publish(ctx);
      home.stop = startHomeLoop(shell, (f) => {
        runner.frame(f);
        idle();
      });
      loaded(1);
      // With the Line up, bring in what the suggested dive needs.
      const { tryNow } = sound;
      cancelAhead = afterFirstFrames(() => {
        void tryNow().then((playing) => !disposed && shell.line!.soundReady(playing));
        void loadSystems();
        const next = shell.line!.suggested;
        const { connection } = navigator as { connection?: { saveData?: boolean } };
        if (next && !connection?.saveData) shelf.fetchAhead(next);
      });
    } else {
      if (!NO_FALL.some((key) => ctx.params.has(key))) {
        const site = siteFor(ctx);
        // Start fetching the site tile while the ocean, the boat and the shaders warm.
        shelf.fetchAhead(ctx.tileId);
        ctx.ocean = new OceanStage(ctx.renderer, ctx.tier, lightSorts(ctx.config.water, ctx.tier));
        ctx.ocean.hidden = true;
        sound = openSound(ctx);
        void ctx.ocean.load(
          hullOf(ctx, site, !ctx.route),
          ctx.progress.cosmetics,
          site.opensM[ctx.route ? 0 : 1],
        );
        openFall(ctx, site, !ctx.route);
        void sound.tryNow();
        document.body.dataset.descent = 'true';
        loaded(1);
        stopAlone = fallAlone(ctx, idle);
        void behindStill(ctx);
      }
      await startup.start({ state: 'dive', dive: { key: ctx.params.toString(), request: ctx } });
      loaded(1);
    }
  } catch (error) {
    failed(error);
  }
  return dispose;
}

/** Run once the first frames are out. Returns a cancel. */
function afterFirstFrames(run: () => void): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let frame = requestAnimationFrame(() => {
    frame = requestAnimationFrame(() => (timer = setTimeout(run, 120)));
  });
  return () => {
    cancelAnimationFrame(frame);
    clearTimeout(timer);
  };
}
