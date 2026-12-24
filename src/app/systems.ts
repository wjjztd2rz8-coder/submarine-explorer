/**
 * The ordered system list. `init` runs top to bottom, so this is also
 * the order objects are built, DOM is appended and listeners are registered;
 * `app:state` listeners depend on this order (see the notes). Frame hooks run by stage
 * (`FRAME_STAGES` in `System.ts`), then in this order within a stage.
 *
 * To add a system: write `app/systems/<name>.ts` and append it here. Put it
 * earlier only when another system reads its `ctx` field during `init`.
 */

import { createRevealSystem } from './systems/reveal.js';
export { ShaderKit } from '../world/shaderKit.js';
import { createControlsSystem } from './systems/controls.js';
import { createCloseViewSystem } from './systems/closeView.js';
import { createDailySystem } from './systems/daily.js';
import { createAscentSystem } from './systems/ascent.js';
import { createDescentSystem } from './systems/descent.js';
import { createExploreSystem } from './systems/explore.js';
import { createProgressSystem } from './systems/progress.js';
import { createMomentsSystem } from './systems/moments.js';
import { inputGateSystem } from './loop.js';
import type { GameSystem } from './System.js';
import { atmosphereSystem } from './systems/atmosphere.js';
import { audioSystem } from './systems/audio.js';
import { cameraControlsSystem, cameraSystem } from './systems/camera.js';
import { currentsSystem } from './systems/currents.js';
import { createLifeSystem } from './systems/life.js';
import { discoverySystem } from './systems/discovery.js';
import { hudSystem } from './systems/hud.js';
import { createInputSystem } from './systems/input.js';
import { journalSystem } from './systems/journal.js';
import { createOnboardSystem } from './systems/onboard.js';
import { missionSystem } from './systems/mission.js';
import { modesSystem } from './systems/modes.js';
import { createPhotoSystem } from './systems/photo.js';
import { createPointerSystem } from './systems/pointer.js';
import { createPowerSystem } from './systems/power.js';
import { presetsSystem } from './systems/presets.js';
import { propsSystem } from './systems/props.js';
import { createQualitySystem } from './systems/quality.js';
import { renderSystem } from './systems/render.js';
import { settingsSystem } from './systems/settings.js';
import { shellKeysSystem, shellSystem } from './systems/shell.js';
import { sonarControlsSystem, sonarSystem } from './systems/sonar.js';
import { createTouchSystem } from './systems/touch.js';
import { createSubmarineSystem } from './systems/submarine.js';
import { pingSystem } from './systems/ping.js';
import { landmarksSystem, terrainSystem } from './systems/world.js';

/** A fresh list (systems with per-dive state are built by factories). */
export function createSystems(): GameSystem[] {
  return [
    // Mission access is checked before vehicles and discovery initialise.
    createProgressSystem(),
    // World and vehicle, in scene-build order.
    terrainSystem,
    atmosphereSystem,
    landmarksSystem,
    createSubmarineSystem(),
    cameraSystem,
    // Dive UI and discovery.
    hudSystem,
    sonarSystem,
    discoverySystem,
    createPowerSystem(),
    pingSystem,
    modesSystem,
    propsSystem,
    currentsSystem,
    presetsSystem,
    createLifeSystem(),
    // Shell: pause, app state and the way home.
    shellSystem,
    // Input and the controls that need it.
    createInputSystem(),
    cameraControlsSystem,
    createPointerSystem(),
    createTouchSystem(),
    createControlsSystem(),
    createOnboardSystem(),
    settingsSystem,
    sonarControlsSystem,
    missionSystem,
    createAscentSystem(),
    createDailySystem(),
    journalSystem,
    createPhotoSystem(),
    // `app:state` listener order: journal, audio, then the initial `dive`
    // emit (shellKeys); photo mode registers in start and misses that emit.
    audioSystem,
    shellKeysSystem,
    renderSystem,
    // Draws the fall's ocean over the frame the render system has just made.
    createDescentSystem(),
    createQualitySystem(),
    createExploreSystem(),
    createRevealSystem(),
    createMomentsSystem(),
    // Draws over the frame too, and freezes the dive under it.
    createCloseViewSystem() as GameSystem,
    // Frame-only: `gate.input`.
    inputGateSystem,
  ];
}
