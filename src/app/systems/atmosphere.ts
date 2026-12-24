/**
 * Atmosphere: depth-driven fog, lighting and caustics, the submarine's lamps,
 * marine snow and the surface lid. Updated in two stages around the
 * environment preset: the preset reads this frame's atmosphere sample, and the
 * lights, snow and water read the preset's result.
 */

import { Color, Mesh, type MeshStandardMaterial, type Object3D, type Vector3 } from 'three';
import { siteWater } from '../../core/config/atmosphere.js';
import { Atmosphere, atmosphereTier } from '../../render/Atmosphere.js';
import { LampRig } from '../../render/LampRig.js';
import { MarineSnow } from '../../render/MarineSnow.js';
import { Water } from '../../world/Water.js';
import type { GameContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';
import { drawnHeight } from '../../render/sceneScale.js';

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

/** What the lamps swing onto: only the thing being recorded. Otherwise they keep to the heading. */
function lampSubject(ctx: GameContext): Vector3 | null {
  const { scanner } = ctx.discovery ?? {};
  if (!scanner?.isScanning) return null;
  for (const list of [
    scanner.getTargets(),
    scanner.getSupplementalTargets(),
    scanner.getExtraTargets(),
  ])
    for (const t of list) if (t.id === scanner.view.activeId) return t.position;
  return null;
}

export const atmosphereSystem: GameSystem = {
  name: 'atmosphere',
  dispose: () => cleanup.dispose(),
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
      // Paint loses its red and its brightness with the water above it, like everything around it.
      const red = 0.7 + 0.3 * Math.sqrt(f.atmo.sunColor.r);
      const shade = day * Math.min(1, 0.4 + 0.4 * f.atmo.sunIntensity);
      hull.uKeyColor.value
        .copy(keyColor.setRGB(0.3 * red, 0.42, 0.46))
        .multiplyScalar(0.12 + 0.88 * shade);
      hull.uRimColor.value.copy(rimColor.setRGB(0.05, 0.13, 0.19)).multiplyScalar(0.75 + 0.6 * day);
      const ground = ctx.terrain.sampleHeight.bind(ctx.terrain);
      const picture = ctx.discovery?.reveal;
      // A find's light is set up once, for its authored view, and then stands still.
      if (picture?.subject && picture.eye)
        ctx.headlights.picture(picture.subject, picture.eye, ground);
      else {
        ctx.headlights.picture(null);
        ctx.headlights.stage(ctx.moment?.keyLight ?? null, rig.camera.position, ground);
      }
      ctx.headlights.track(ctx.moment?.lampTarget ?? lampSubject(ctx));
      ctx.headlights.update(f.renderPosition ?? sub.position, f.forward, f.dt, day);
      ctx.snow.update(rig.camera, f.atmo, f.dt, drawnHeight(renderer), ctx.presets.current);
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
