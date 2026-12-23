/**
 * Atmosphere: depth-driven fog, lighting and caustics, the headlights,
 * marine snow and the surface lid. Updated in two stages around the
 * environment preset: the preset reads this frame's atmosphere sample, and the
 * lights, snow and water read the preset's result.
 */

import { Atmosphere, atmosphereTier } from '../../render/Atmosphere.js';
import { prepareCausticFrames } from '../../render/caustics.js';
import { Headlights } from '../../render/Headlights.js';
import { MarineSnow } from '../../render/MarineSnow.js';
import { Water } from '../../world/Water.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';
import { deepOpeningFor, deepSiteWater } from '../../core/Config.js';
import { siteManifest } from '../../core/SiteManifest.js';
import { DirectionalLight, HemisphereLight } from 'three';
import { siteLightWater } from '../../core/config/atmosphere.js';

const cleanup = new Disposables();

export const atmosphereSystem: GameSystem = {
  name: 'atmosphere',
  dispose: () => cleanup.dispose(),
  prepare: (ctx, pause) =>
    prepareCausticFrames(atmosphereTier(ctx.config.water, ctx.tier).causticsSize, pause),
  init(ctx) {
    const { config, tier, scene, bus, terrain } = ctx;
    const atmoTier = atmosphereTier(config.water, tier);
    const atmosphere = new Atmosphere(
      scene,
      siteLightWater(ctx.meta.id, tier, deepSiteWater(ctx.meta.id, config.water)),
      atmoTier,
      bus,
    );
    cleanup.add(() => atmosphere.dispose());
    const policy = siteManifest(ctx.meta.id)?.atmosphere;
    const deep = deepOpeningFor(ctx.meta.id);
    if (deep) {
      const fill = deep.hemisphere;
      const hemisphere = new HemisphereLight(fill.sky, fill.ground, fill.intensity);
      hemisphere.name = `${ctx.meta.id}Fill`;
      atmosphere.group.add(hemisphere);
    }
    if (policy?.hemisphere) {
      const fill = policy.hemisphere;
      const hemisphere = new HemisphereLight(fill.sky, fill.ground, fill.intensity);
      hemisphere.name = fill.name;
      atmosphere.group.add(hemisphere);
    }
    if (policy?.key) {
      const key = new DirectionalLight(policy.key.color, policy.key.intensity);
      key.name = policy.key.name;
      key.position.set(...policy.key.direction);
      atmosphere.group.add(key);
    }
    const headlights = new Headlights(config.water, atmoTier, deep?.lamps ?? policy?.lamps);
    cleanup.add(() => headlights.dispose());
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
      atmoTier.beamDetail,
    );
    cleanup.add(() => water.dispose());
    Object.assign(ctx, { atmoTier, atmosphere, headlights, snow, water });
    ctx.expose({ water, atmosphere, headlights });
  },
  frame: {
    'env.atmosphere': (f, ctx) => {
      f.atmo = ctx.atmosphere.update(ctx.rig.camera.position.y, ctx.sub.position, f.dt);
    },
    'env.lighting': (f, ctx) => {
      const { rig, sub, renderer } = ctx;
      ctx.subMesh.vehicle.materials.uniforms.uHullLight.value = f.atmo.hullLight;
      f.fog = { color: f.atmo.fogColor, density: f.atmo.fogDensity };
      // Beams show in dark, particle-laden water and wash out in daylight.
      const dark = 1 - Math.min(1, f.atmo.ambientIntensity / 0.9);
      const murk = f.atmo.snowDensity * (0.25 + 0.75 * dark);
      ctx.headlights.update(sub.position, f.forward, f.fog, f.elapsed, murk);
      // Snow drifts with the preset's current.
      const lamp = ctx.headlights.lights[0]!;
      ctx.snow.update(rig.camera, f.atmo, f.dt, renderer.domElement.height, ctx.presets.current, {
        origin: sub.position,
        forward: f.forward,
        angle: lamp.angle,
        range: lamp.distance,
        on: ctx.headlights.on,
      });
      ctx.water.update(rig.camera.position.y, sub.position, f.elapsed, f.fog, rig.camera.position);
    },
  },
};
