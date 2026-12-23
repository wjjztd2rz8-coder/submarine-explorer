/**
 * Placed props (docs/props.md): wrecks, rocks and chimneys from the site's
 * props.json, prop collision, `?at=lat,lon[,heading]` spawns (at `?depth=` if
 * given) and the `?debugProps=1` placement tool.
 */

import { contentUrl, landmarkIdFor } from '../../game/ContentPath.js';
import { spawnSettings } from '../../game/Spawn.js';
import { composedFreeDiveSpawn } from '../../game/DeepOpeningSpawn.js';
import { Props } from '../../world/Props.js';
import { PlacementDebug } from '../../world/props/PlacementDebug.js';
import { PropContact, atSpawnPose, parseAtParam } from '../../world/props/Wiring.js';
import type { GameSystem } from '../System.js';
import { siteManifest } from '../../core/SiteManifest.js';
import { pacer } from '../../util/pace.js';
import { Disposables } from '../Disposables.js';

const cleanup = new Disposables();

export const propsSystem: GameSystem = {
  name: 'props',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    const { meta, terrain, config, scene, params, rig, canvas, route, contentLandmark, bus } = ctx;
    const { sub, spawnDepth } = ctx;
    const props = new Props(meta, terrain, config.props, ctx.tier);
    let disposed = false;
    cleanup.add(() => {
      disposed = true;
      props.dispose();
    });
    ctx.props = props;
    scene.add(props.group);
    const propsDebug =
      params.get('debugProps') === '1'
        ? new PlacementDebug(props, scene, rig.camera, canvas, config.props)
        : null;
    ctx.propsDebug = propsDebug;
    if (propsDebug) cleanup.add(() => propsDebug.dispose());
    const propsLandmark = route ? contentLandmark : landmarkIdFor(params, meta.id);
    const initialPosition = sub.position.clone();
    ctx.propsReady = props
      .load(
        contentUrl(propsLandmark, 'props.json'),
        propsLandmark,
        undefined,
        ctx.fall ? pacer(1, () => ctx.fall!.blackout >= 1) : undefined,
      )
      .then((st) => {
        if (disposed) return;
        if (props.placed.some((p) => p.def.clearsGround))
          terrain.scatter.setGroundKeepout((x, z) => props.coversGround(x, z));
        const manifest = siteManifest(propsLandmark);
        const hero = manifest?.scatter?.keepoutHero
          ? props.placed.find((p) => p.def.id === manifest.opening?.freeDive?.hero)
          : undefined;
        if (hero) {
          hero.root.updateMatrixWorld(true);
          terrain.scatter.setBoulderKeepout(
            hero.localBounds.clone().applyMatrix4(hero.root.matrixWorld),
          );
        }
        // Explicit probes and missions keep their poses; don't teleport a pilot
        // who has already moved while optional models were downloading.
        if (
          ctx.app?.state !== 'home' &&
          !route &&
          !['at', 'poi', 'depth'].some((key) => params.has(key)) &&
          sub.position.distanceTo(initialPosition) < 2
        ) {
          const pose = composedFreeDiveSpawn(
            propsLandmark,
            meta,
            terrain,
            props,
            spawnSettings(config),
            sub.getState().ratedDepth,
            ctx.effective.camera,
            ctx.save.get().gameplayMode,
          );
          if (pose) {
            sub.reset(pose.x, pose.y, pose.z, pose.yaw);
            ctx.reanchorFirstMove?.();
            if (manifest?.opening?.camera?.applyDefaults || pose.chaseOffsetY !== undefined)
              rig.setChaseRadiusDefault(
                pose.chaseRadius,
                pose.chaseOffsetX,
                pose.chaseOffsetY,
                pose.portraitChaseOffset,
              );
            else if (pose.chaseRadius) rig.chaseRadius = pose.chaseRadius;
            rig.snap(sub.position, sub.yaw, sub.pitch);
          }
        }
        const { landmarkId, count, models, procedural } = st;
        bus.emit('props:loaded', { landmarkId, count, models, procedural });
        if (count || st.skipped) console.info(`[props] ${landmarkId}: ${props.debugString()}`);
        propsDebug?.refresh();
      });
    const at = parseAtParam(params.get('at'));
    if (at) {
      const c = config.props.atSpawnClearanceM;
      const pose = atSpawnPose(at, meta, terrain, spawnDepth, c, config.submarine.hullRadius);
      sub.reset(pose.x, pose.y, pose.z, pose.yaw);
      rig.snap(sub.position, sub.yaw, sub.pitch);
    }
    ctx.propContact = new PropContact(props, bus, config.props, config.submarine.hullRadius);
    ctx.expose({ props, propsDebug });
  },
  frame: {
    // Prop push-out, after physics.
    'sim.contact': (f, ctx) => {
      if (!f.frozen) ctx.propContact.resolve(ctx.sub, f.dt, f.state.throttle);
    },
    'play.props': (f, ctx) => {
      ctx.props.update(ctx.rig.camera);
      if (f.debugLogDue) console.info(`[props] ${ctx.props.debugString()}`);
    },
  },
};
