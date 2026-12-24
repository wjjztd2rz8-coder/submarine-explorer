/**
 * Atmosphere: depth-driven fog, lighting and caustics, the submarine's lamps,
 * marine snow and the surface lid. Updated in two stages around the
 * environment preset: the preset reads this frame's atmosphere sample, and the
 * lights, snow and water read the preset's result.
 */

import { Color, Mesh, type MeshStandardMaterial, type Object3D, type Vector3 } from 'three';
import { siteWater } from '../../core/config/atmosphere.js';
import { Atmosphere, atmosphereTier } from '../../render/Atmosphere.js';
import { prepareCausticFrames } from '../../render/caustics.js';
import { LampRig } from '../../render/LampRig.js';
import { MarineSnow } from '../../render/MarineSnow.js';
import { Water } from '../../world/Water.js';
import type { GameContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';

const cleanup = new Disposables();

/** Seconds between sweeps that let newly loaded set pieces cast and catch lamp shadows. */
const SHADOW_SWEEP_S = 0.5;
let sweepIn = 0;
const keyColor = new Color();
const rimColor = new Color();

/** Opaque lit meshes cast; the boat holds the lamp, and swimming animals are too thin to matter. */
function castsShadow(o: Object3D): o is Mesh {
  if (!(o instanceof Mesh) || o.userData.noShadow) return false;
  const m = o.material as MeshStandardMaterial | MeshStandardMaterial[];
  return !Array.isArray(m) && m.isMeshStandardMaterial === true && !m.transparent;
}

/** Farther than this the lamps rest on the heading. */
const LAMP_SUBJECT_M = 260;

/** What the lamps swing onto: the thing being recorded, else the next objective once it is near. */
function lampSubject(ctx: GameContext, from: Vector3): Vector3 | null {
  const discovery = ctx.discovery;
  const view = discovery?.scanner.view;
  const id = view?.activeId ?? view?.objectiveId ?? view?.candidateId;
  if (!id) return null;
  const { scanner } = discovery;
  for (const list of [
    scanner.getTargets(),
    scanner.getSupplementalTargets(),
    scanner.getExtraTargets(),
  ])
    for (const t of list)
      if (t.id === id) return t.position.distanceTo(from) < LAMP_SUBJECT_M ? t.position : null;
  return null;
}

export const atmosphereSystem: GameSystem = {
  name: 'atmosphere',
  dispose: () => cleanup.dispose(),
  prepare: (ctx, pause) =>
    prepareCausticFrames(atmosphereTier(ctx.config.water, ctx.tier).causticsSize, pause),
  init(ctx) {
    const { config, tier, scene, bus, terrain, renderer } = ctx;
    const atmoTier = atmosphereTier(config.water, tier);
    const atmosphere = new Atmosphere(scene, siteWater(ctx.meta.id, config.water), atmoTier, bus);
    cleanup.add(() => atmosphere.dispose());
    const headlights = new LampRig(config.water.lamp, tier);
    cleanup.add(() => headlights.dispose());
    renderer.shadowMap.enabled = headlights.shadows;
    // D-MODES: the lights preset from the gameplay options.
    headlights.setPreset(ctx.effective.light);
    scene.add(headlights.group);
    const snow = new MarineSnow(config.water, atmoTier);
    cleanup.add(() => snow.dispose());
    if (snow.points) scene.add(snow.points);
    const water = new Water(
      scene,
      config.water,
      Math.max(terrain.widthM, terrain.depthM),
      tier === 'low' ? 0 : 1,
    );
    cleanup.add(() => water.dispose());
    sweepIn = 0;
    Object.assign(ctx, { atmoTier, atmosphere, headlights, snow, water });
    ctx.expose({ water, atmosphere, headlights });
  },
  frame: {
    'env.atmosphere': (f, ctx) => {
      f.atmo = ctx.atmosphere.update(ctx.rig.camera.position.y, ctx.sub.position, f.dt);
    },
    'env.lighting': (f, ctx) => {
      const { rig, sub, renderer, scene } = ctx;
      f.fog = { color: f.atmo.fogColor, density: f.atmo.fogDensity };
      // The hull is lit by what is there: open water by day, a cold edge in the dark.
      const hull = ctx.subMesh.vehicle.materials.uniforms;
      const day = f.atmo.daylight;
      hull.uKeyColor.value.copy(keyColor.setRGB(0.3, 0.42, 0.46)).multiplyScalar(0.12 + 0.88 * day);
      hull.uRimColor.value.copy(rimColor.setRGB(0.05, 0.13, 0.19)).multiplyScalar(0.75 + 0.6 * day);
      const shown = ctx.discovery?.reveal?.subject ?? ctx.moment?.keyLight ?? null;
      ctx.headlights.stage(shown, rig.camera.position, ctx.terrain.sampleHeight.bind(ctx.terrain));
      ctx.headlights.track(
        ctx.moment?.lampTarget ?? lampSubject(ctx, f.renderPosition ?? sub.position),
      );
      ctx.headlights.update(f.renderPosition ?? sub.position, f.forward, f.dt, day);
      ctx.snow.update(rig.camera, f.atmo, f.dt, renderer.domElement.height, ctx.presets.current);
      ctx.water.update(rig.camera.position.y, sub.position, f.elapsed, f.fog, rig.camera.position);
      if (ctx.headlights.shadows && (sweepIn -= f.dt) <= 0) {
        sweepIn = SHADOW_SWEEP_S;
        const own = ctx.subMesh.group;
        const life = ctx.life?.render.group;
        for (const root of scene.children) {
          if (root === own || root === life) continue;
          root.traverse((o) => {
            if (o.castShadow || !castsShadow(o)) return;
            o.castShadow = o.receiveShadow = true;
          });
        }
      }
    },
  },
};
