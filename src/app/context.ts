/**
 * The shared game context.
 *
 * `BootContext` is what `app/boot.ts` produces before any system runs: URL
 * params, config, event bus, saved settings, the resolved quality tier,
 * renderer and scene. `GameContext` adds the objects each system
 * publishes during its `init`, in `app/systems.ts` order. A system may read
 * another's field at init time only if that system comes earlier in the list;
 * callbacks and frame hooks may read any field.
 *
 * `expose()` adds debug handles to `window.__game` (assigned by `main.ts` after
 * every system has initialised).
 */

import type { EffectiveSettings } from '../game/EffectiveSettings.js';
import type { DailySave } from '../game/DailySave.js';
import type { DailyDive } from '../game/Daily.js';
import type { Progress } from '../game/Progress.js';
import type * as THREE from 'three';
import type { Fall } from '../descent/Fall.js';
import type { OceanStage } from '../descent/OceanStage.js';
import type { DescentState } from './systems/descent.js';
import type { AscentState } from './systems/ascent.js';
import type { AudioSystem } from '../audio/AudioSystem.js';
import type { AtmosphereTier, GameConfig, GraphicsTier } from '../core/Config.js';
import type { EventBus } from '../core/EventBus.js';
import type { Input } from '../core/Input.js';
import type { QualityResolution } from '../core/Quality.js';
import type { Save, SettingsData } from '../core/Save.js';
import type { Discovery } from '../game/Discovery.js';
import type { MissionRoute, MissionRouter, MissionStartPosition } from '../game/MissionRouter.js';
import type { PhotoStore } from '../game/PhotoStore.js';
import type { Power } from '../game/Power.js';
import type { applyFreeDiveHull } from '../game/Spawn.js';
import type { Atmosphere } from '../render/Atmosphere.js';
import type { LampRig } from '../render/LampRig.js';
import type { MarineSnow } from '../render/MarineSnow.js';
import type { UnderwaterPass } from '../shaders/underwater.js';
import type { CameraRig } from '../sub/CameraRig.js';
import type { SubMesh } from '../sub/SubMesh.js';
import type { Submarine } from '../sub/Submarine.js';
import type { ControlsCard } from '../ui/ControlsCard.js';
import type { Captions } from '../ui/Captions.js';
import type { GuidanceSlot } from '../ui/GuidanceSlot.js';
import type { HUD } from '../ui/HUD.js';
import type { Journal } from '../ui/Journal.js';
import type { Line } from '../ui/Line.js';
import type { PauseMenu } from '../ui/PauseMenu.js';
import type { PhotoMode } from '../ui/PhotoMode.js';
import type { SettingsScreen } from '../ui/Settings.js';
import type { Sonar } from '../ui/Sonar.js';
import type { FindMarks } from '../ui/FindMarks.js';
import type { Ping } from '../game/Ping.js';
import type { Tile, TileIndexEntry, TileMeta } from '../util/types.js';
import type { Currents } from '../world/Currents.js';
import type { Landmarks } from '../world/Landmarks.js';
import type { PresetSystem } from '../world/presets/Presets.js';
import type { Life } from '../world/life/Life.js';
import type { Props } from '../world/Props.js';
import type { PlacementDebug } from '../world/props/PlacementDebug.js';
import type { PropContact } from '../world/props/Wiring.js';
import type { TileLoader } from '../world/TileLoader.js';
import type { Water } from '../world/Water.js';
import type { ShaderKit } from '../world/shaderKit.js';
import type { Terrain } from '../world/Terrain.js';

export type AppState = 'home' | 'dive' | 'pause';

export interface BootContext {
  /** Water, sub and animals shared by the Line and the Fall. */
  ocean: OceanStage | null;
  /** The fall this dive opens with, until the player has the controls. */
  fall: Fall | null;
  /** The dive's shaders, kept from the still picture before the fall until the site has its own surfaces. */
  kit?: ShaderKit;
  /** `ctx.descent.active` is true while falling. */
  descent: DescentState;
  /** Leave the Line for the dive at this address. */
  launch(href: string): void;
  daily: DailyDive | null;
  dailySave: DailySave;
  params: URLSearchParams;
  config: GameConfig;
  bus: EventBus;
  /** Shell state: which screen is up. `setAppState` (shell system) changes it. */
  app: {
    state: AppState;
    /** Mission id of the last dive (Continue on the home screen). */
    lastSite: string | null;
  };
  /** The page URL without dive params, keeping `?tier=` (shell links). */
  shellBaseHref(): string;
  loader: TileLoader;
  index: TileIndexEntry[];
  /** `?mission=` route, or null for a free dive. */
  route: MissionRoute | null;
  tileId: string;
  save: Save;
  progress: Progress;
  /** Saved settings as they were at boot. */
  settings: SettingsData;
  effective: EffectiveSettings;
  /** The graphics tier this dive runs at, and how it was chosen. */
  tier: GraphicsTier;
  quality: QualityResolution;
  /** `?debugTerrain=1`. */
  debugTerrain: boolean;
  /** `?depth=` in metres, or null. */
  spawnDepth: number | null;
  canvas: HTMLCanvasElement;
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  /** Animals close up, over a dive or home (`systems/closeView.ts`). */
  closeUp?: import('./systems/closeView.js').CloseUp;
  /** Debug handles for `window.__game`; add with `expose()`. */
  exposed: Record<string, unknown>;
  /** Copy the given properties (getters included) onto `window.__game`. */
  expose(fields: object): void;
}

export interface GameContext extends BootContext {
  /** Ending the dive: the way up. */
  ascent: AscentState;
  tile: Tile;
  meta: TileMeta;
  discoveries: import('../game/DiscoveryStore.js').DiscoveryStore;
  // world (terrain, atmosphere, landmarks)
  terrain: Terrain;
  atmoTier: AtmosphereTier;
  atmosphere: Atmosphere;
  headlights: LampRig;
  snow: MarineSnow;
  water: Water;
  landmarks: Landmarks;
  // submarine
  sub: Submarine;
  subMesh: SubMesh;
  /** Hull fitted for a free dive; null on a mission. */
  freeDiveHull: ReturnType<typeof applyFreeDiveHull> | null;
  /** Content folder for POIs, guide and props: the mission's, else `?landmark=` / the tile. */
  contentLandmark: string;
  rig: CameraRig;
  hud: HUD;
  sonar: Sonar;
  discovery: Discovery;
  /** The single guidance card; sources offer messages to it. */
  guidance: GuidanceSlot;
  power: Power;
  ping: Ping;
  findMarks: FindMarks;
  /** POI scan radii before the sensor preset multiplier. */
  baseScanRadii: Map<string, number>;
  props: Props;
  /** Placement completes even when optional props are missing or fail to build. */
  propsReady: Promise<void>;
  propsDebug: PlacementDebug | null;
  propContact: PropContact;
  currents: Currents;
  presets: PresetSystem;
  /** The site's signature moment, while it asks something of the game (`systems/moments.ts`). */
  moment?: import('../game/moments/types.js').Stage | null;
  /** Marine life; null until `data/life/life.json` has loaded (or with `?life=0`). */
  life: Life | null;
  // shell
  /** Home. Only the shell context has one. */
  line: Line;
  pause: PauseMenu;
  setAppState(state: AppState): void;
  input: Input;
  /** True once the pilot has made the first deliberate move or turn of the dive. */
  cameraTips: { moved: boolean };
  /** Authored opening placement restarts an unlearned movement anchor. */
  reanchorFirstMove?(): void;
  keyboard: { lock(): Promise<void>; unlock(): void };
  pointerLook: { updateHint(): void; syncCtrlTip?(frozen: boolean): void };
  settingsScreen: SettingsScreen;
  /** Device layout card. */
  controlsCard: ControlsCard;
  missionRouter: MissionRouter | null;
  applyMissionStart(choice: MissionStartPosition): void;
  journal: Journal;
  photos: PhotoStore;
  photoMode: PhotoMode;
  /** Leave photo mode (no-op when it is not active). */
  exitPhotoMode(): void;
  audio: AudioSystem;
  captions: Captions;
  post: UnderwaterPass;
  /** Re-apply the window size (and the current pixel ratio) to renderer, camera and post. */
  resize(): void;
  /** Draw calls and triangles of the last frame, post pass included. */
  renderStats: { calls: number; triangles: number };
}

/** Add `expose` bookkeeping to a boot context. */
export function makeExposer(): Pick<BootContext, 'exposed' | 'expose'> {
  const exposed: Record<string, unknown> = {};
  return {
    exposed,
    expose(fields: object): void {
      Object.defineProperties(exposed, Object.getOwnPropertyDescriptors(fields));
    },
  };
}

/** Menu capabilities exist without terrain, a vehicle or a dive simulation. */
export type ShellContext = BootContext &
  Pick<
    GameContext,
    | 'setAppState'
    | 'input'
    | 'settingsScreen'
    | 'controlsCard'
    | 'journal'
    | 'discoveries'
    | 'photos'
    | 'renderStats'
    | 'resize'
  > &
  Partial<
    Pick<
      GameContext,
      | 'atmoTier'
      | 'line'
      | 'ascent'
      | 'pause'
      | 'tile'
      | 'meta'
      | 'contentLandmark'
      | 'discovery'
      | 'guidance'
      | 'rig'
      | 'ping'
      | 'findMarks'
      | 'sonar'
      | 'captions'
      | 'keyboard'
      | 'pointerLook'
      | 'missionRouter'
      | 'photoMode'
      | 'exitPhotoMode'
      | 'presets'
      | 'hud'
      | 'headlights'
    >
  >;
