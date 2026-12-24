/** Resolve route, saved preferences, renderer and quality before starting Home or a selected dive. */

import { DailySave } from '../game/DailySave.js';
import { dailyDive, dailyMission, utcDate, type DailyDive } from '../game/Daily.js';
import { loadMissionSummaries } from '../game/Mission.js';
import { unlockedDailySites } from './systems/daily.js';
import { loadSavedProgress } from './systems/progress.js';
import * as THREE from 'three';
import { makeConfig } from '../core/Config.js';
import { EventBus } from '../core/EventBus.js';
import {
  isHandheld,
  qualityPixelRatio,
  readDeviceCaps,
  resolveQuality,
  tooHeavyTier,
} from '../core/Quality.js';
import { Save } from '../core/Save.js';
import { chooseTileId, resolveMissionRoute } from '../game/MissionRouter.js';
import { installWaterOptics } from '../render/waterOptics.js';
import { loaded } from '../ui/loading.js';
import { reserveGlowLights } from '../world/presets/shared.js';
import { TileLoader } from '../world/TileLoader.js';
import { makeExposer, type AppState, type BootContext } from './context.js';
import { resolveEffective } from '../game/EffectiveSettings.js';
import { NO_DESCENT } from './systems/descent.js';
import { readLastSite } from './systems/shell.js';
import { shellUrl } from '../util/navigation.js';

/** Show the "Dive aborted" card and record the message for tests. */
export function showFatal(message: string): void {
  loaded(1);
  window.__gameError = message;
  const el = document.createElement('div');
  el.className = 'fatal';
  el.innerHTML = `<h1>Dive could not start</h1><p></p>
    <p class="fatal-hint">Reload the page to try again, or <a href="./">return to All dives</a>.</p>`;
  (el.querySelector('p') as HTMLParagraphElement).textContent = message;
  document.body.appendChild(el);
  console.error('[main]', message);
}

/** URL params that skip the home screen and go straight into a dive. */
const BYPASS_HOME_PARAMS = [
  'mission',
  'tile',
  'skipBriefing',
  'poi',
  'at',
  'depth',
  'debrief',
  'landmark',
  'preset',
  'debugTerrain',
  'debugProps',
];

/** The dive an address asks for: mission, daily or free, its tile and the settings it runs with. */
export async function resolveDive(
  params: URLSearchParams,
  { index, config, save }: Pick<BootContext, 'index' | 'config' | 'save'>,
  bootDate = utcDate(),
) {
  const settings = save.get();
  // `?mission=<id>` (docs/missions.md) names the tile and the content
  // folder; without it (or if its mission.json is missing) this is the free dive.
  let route = await resolveMissionRoute(params);
  let daily: DailyDive | null = null;
  if (params.get('daily') === bootDate) {
    const summaries = await loadMissionSummaries();
    daily = dailyDive(bootDate, unlockedDailySites(summaries, index));
    if (daily) {
      route = await resolveMissionRoute(new URLSearchParams({ mission: daily.site }));
      if (route) route.def = dailyMission(route.def, daily);
      else daily = null;
    }
  }
  const requested = route?.tileId ?? params.get('tile');
  // `?depth=300` spawns the boat 300 m down (clamped above the seabed),
  // for the depth-band screenshots in docs/atmosphere.md.
  const depthParam = Number(params.get('depth'));
  return {
    params,
    route,
    daily,
    tileId: chooseTileId(requested, index, config.defaultTileId),
    settings,
    // Saved settings (docs/settings.md). The saved graphics tier applies
    // unless `?tier=` is given; terrain detail is read once, when the terrain is built.
    effective: resolveEffective(settings, settings.gameplayMode, daily, config),
    debugTerrain: params.get('debugTerrain') === '1',
    spawnDepth: Number.isFinite(depthParam) && depthParam > 0 ? depthParam : null,
  };
}

/** What the graphics card is, asked of a throwaway context: the real one is shaped by the answer. */
function probeCaps(): ReturnType<typeof readDeviceCaps> {
  const gl = document
    .createElement('canvas')
    .getContext('webgl2', { powerPreference: 'high-performance' });
  const caps = readDeviceCaps(gl);
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return caps;
}

/** Build the boot context, or return null after showing a fatal error. */
export async function boot(): Promise<BootContext | null> {
  const config = makeConfig();
  const bus = new EventBus();
  const params = new URLSearchParams(window.location.search);
  // Capture before any loading: crossing UTC midnight must not change this run's seed.
  const bootDate = utcDate();
  // Daily route selection must use the saved mode, just like ordinary missions.
  const save = new Save({ config, bus });
  const settings = save.get();
  // D-SHELL: the home screen unless a dive param is present.
  const bypassHome = BYPASS_HOME_PARAMS.some((key) => params.has(key));
  const appState: AppState = bypassHome ? 'dive' : 'home';
  document.body.dataset.appState = appState;
  const lastSite = readLastSite();
  const shellBaseHref = (): string => shellUrl(window.location.href, params);
  const loader = new TileLoader();
  const [index, progress] = await Promise.all([loader.loadIndex(), loadSavedProgress()]);
  const dive = await resolveDive(params, { index, config, save }, bootDate);

  // ---------------------------------------------------------------- renderer
  const canvas = document.getElementById('viewport') as HTMLCanvasElement;
  // Quality tiers v2: `?tier=low|medium|high` beats the saved setting,
  // and `auto` (the default) detects from the GPU and device (core/Quality.ts).
  const caps = probeCaps();
  const quality = resolveQuality(params.get('tier'), settings.graphicsTier, caps, tooHeavyTier());
  const tier = quality.tier;
  // Only Low draws the scene to the canvas. The others lay one finished picture on it: four samples a
  // pixel and a depth buffer there would be some 200 MB on a Retina screen, written every frame.
  const direct = !config.water.tiers[tier].post;
  const renderer = new THREE.WebGLRenderer({
    canvas,
    // On a phone's tiled card that is nearly free; on a weak laptop's it can cost more than the picture.
    antialias: direct && isHandheld(caps),
    depth: direct,
    powerPreference: 'high-performance',
  });
  // Before the first shader compiles: Low draws the sonar pulse in the materials themselves.
  installWaterOptics(tier === 'low');
  console.info(`[quality] ${tier} (${quality.source}: ${quality.reason})`);
  // Reading back every program's log stalls the first use of each shader; players do not need it.
  renderer.debug.checkShaderErrors = import.meta.env.DEV || params.has('debugShaders');
  renderer.setPixelRatio(qualityPixelRatio(tier, caps, config.quality));
  renderer.setSize(window.innerWidth, window.innerHeight, false);
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  // ACES lifts the very dark midtones the abyss lives in and keeps the
  // headlight's hot spot from clipping to white.
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  // Whether there are shadows is part of every lit shader: settled before the first.
  renderer.shadowMap.enabled = config.water.lamp.shadowSize[tier] > 0;

  const scene = new THREE.Scene();
  reserveGlowLights(scene);

  return {
    ...dive,
    dailySave: new DailySave(),
    config,
    bus,
    app: { state: appState, lastSite },
    shellBaseHref,
    loader,
    index,
    save,
    progress,
    tier,
    quality,
    canvas,
    renderer,
    scene,
    ocean: null,
    fall: null,
    descent: NO_DESCENT,
    launch: (href) => window.location.assign(href),
    ...makeExposer(),
  };
}
