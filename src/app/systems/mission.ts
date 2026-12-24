import { legacyFoundContactIds } from '../../game/Contacts.js';
/**
 * Missions (docs/missions.md): objectives panel, completion and the mission debrief.
 * The mission starts when the fall hands over the controls, or at once without one
 * (`?skipBriefing=1`).
 */

import { dailyRatingKey, utcDate } from '../../game/Daily.js';
import {
  MissionRouter,
  missionStartPose,
  type MissionStartPosition,
} from '../../game/MissionRouter.js';
import type { GameSystem } from '../System.js';
import { missionApproachScanRadius, spawnHeight, spawnSettings } from '../../game/Spawn.js';
import { composedMissionSpawn } from '../../game/DeepOpeningSpawn.js';
import { siteManifest } from '../../core/SiteManifest.js';
import { Disposables } from '../Disposables.js';
import { leaveTo } from './shell.js';
import { resolveScanRadius } from '../../game/Scanner.js';

const cleanup = new Disposables();
let approachOpening = false;

export const missionSystem: GameSystem = {
  name: 'mission',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    let disposed = false;
    cleanup.add(() => {
      disposed = true;
    });
    approachOpening = false;
    const { route, params, discovery, meta, terrain, config, sub, rig, headlights, bus } = ctx;
    const originalScanRadii = new Map<string, number>();
    // The fall resolves this pose first, so the dive starts without a teleport.
    const applyMissionStart = (choice: MissionStartPosition): void => {
      if (disposed || ctx.app?.state === 'home') return;
      if (!route || params.has('poi') || params.has('at') || params.has('depth')) return;
      // Cap only mission primaries: Extended sensors must still leave a transit.
      approachOpening = choice === 'near-site';
      const sensor = ctx.effective.sensor;
      for (const objective of route.def.objectives.filter((o) => o.primary)) {
        const poi = discovery.pois.find((p) => p.id === objective.poi);
        if (!poi) continue;
        const original =
          originalScanRadii.get(poi.id) ??
          ctx.baseScanRadii.get(poi.id) ??
          poi.radius / sensor.scanRadiusMultiplier;
        originalScanRadii.set(poi.id, original);
        const radius =
          choice === 'near-site' ? missionApproachScanRadius(route.landmarkId, original) : original;
        ctx.baseScanRadii.set(poi.id, radius);
        poi.radius = resolveScanRadius(radius * sensor.scanRadiusMultiplier, ctx.effective.scan);
      }
      const opening =
        choice === 'near-site'
          ? composedMissionSpawn(
              route.landmarkId,
              route.def.objectives
                .filter((o) => o.primary)
                .flatMap((o) => {
                  const poi = discovery.pois.find((p) => p.id === o.poi);
                  return poi ? [poi] : [];
                }),
              meta,
              terrain,
              ctx.props,
              spawnSettings(config),
              sub.getState().ratedDepth,
              ctx.effective.camera,
            )
          : null;
      const pose =
        opening ??
        missionStartPose(
          { ...route.def, hull_class: sub.getState().hullClass },
          choice,
          discovery.pois,
          meta,
          terrain,
          config,
        );
      if (ctx.daily && !opening) {
        pose.x += ctx.daily.start.x;
        pose.z += ctx.daily.start.z;
        // Keep the small approach variation above the local seabed.
        pose.y = spawnHeight(terrain.sampleHeight(pose.x, pose.z), -pose.y, spawnSettings(config));
        pose.yaw = (ctx.daily.start.headingDeg * Math.PI) / 180;
      }
      // A moment may want the dive to open higher up.
      if (choice === 'near-site') pose.y += ctx.moment?.lift ?? 0;
      sub.reset(pose.x, pose.y, pose.z, pose.yaw);
      ctx.reanchorFirstMove?.();
      rig.setChaseRadiusDefault(
        opening?.chaseRadius,
        opening?.chaseOffsetX,
        opening?.chaseOffsetY,
        opening?.portraitChaseOffset,
      );
      rig.snap(sub.position, sub.yaw, sub.pitch);
      headlights.setEnabled(true);
    };
    ctx.applyMissionStart = applyMissionStart;
    // Register before the router resolves contacts; migration is idempotent in the discovery store.
    void discovery.ready.then(() => {
      if (disposed || !route) return;
      for (const id of legacyFoundContactIds(
        route.def.objectives,
        route.missionId,
        ctx.progress?.snapshot?.().awarded,
      )) {
        if (
          discovery.pois.some((p) => p.id === id) &&
          !discovery.store.isDiscovered(route.landmarkId, id)
        )
          discovery.store.record(route.landmarkId, id);
      }
    });
    const missionRouter = route
      ? new MissionRouter({
          route: {
            ...route,
            def: { ...route.def, hull_class: sub.getState().hullClass },
            // The fall starts the mission when it hands over the controls.
            skipBriefing: !ctx.fall,
          },
          stars: () => ctx.progress.previewStars(ctx.missionRouter!.mission.objectives),
          rating: () => {
            const rating = ctx.progress.finish(
              ctx.daily ? dailyRatingKey(ctx.daily) : route.missionId,
              ctx.missionRouter!.mission.objectives,
              ctx.missionRouter!.mission.endReason === 'abort',
            );
            if (
              ctx.daily &&
              rating.stars > 0 &&
              // Credit the date this run started, even when it ends after UTC midnight.
              ctx.daily.date <= utcDate()
            ) {
              ctx.dailySave.complete(ctx.daily.date);
              ctx.progress.recordDailyStreak(ctx.dailySave.get().streak);
            }
            return rating;
          },
          bus,
          config,
          meta,
          discovery,
          get defaultStartPosition() {
            return ctx.effective.gameplay.startPosition;
          },
          applyStart: applyMissionStart,
          startReady: ctx.propsReady,
          // The debrief leads back to the Line, or straight down to the next site.
          onHome: () => ctx.setAppState('home'),
          navigate: (url) => leaveTo(url ?? window.location.href),
          simSpeed: sub.simSpeed,
          ascend: (done) => ctx.ascent.rise(done),
        })
      : null;
    ctx.missionRouter = missionRouter;
    if (missionRouter) {
      cleanup.add(() => missionRouter.dispose());
      // Home leaves this mission.
      cleanup.add(
        bus.on('app:state', ({ state }) => {
          if (state === 'home') missionRouter.dispose();
        }),
      );
    }
    ctx.expose({ mission: missionRouter?.mission ?? null, missionRouter });
  },
  frame: {
    // fix S: `sub` lets the router turn the end of an emergency blow into the
    // "Dive aborted" debrief (plan/DECISIONS.md failure model).
    'play.mission': (f, ctx) => {
      const mission = ctx.missionRouter?.mission;
      const first = mission?.objectives.find((o) => o.primary);
      const target = ctx.discovery.pois.find((p) => p.id === first?.poiId);
      if (first && target) {
        const distance = ctx.sub.position.distanceTo(target.position);
        const navigating = approachOpening && !first.complete && distance > target.radius;
        const destination =
          siteManifest(ctx.route!.landmarkId)?.opening?.mission?.destinationLabel ?? target.name;
        first.approachTo = navigating ? destination : undefined;
      }
      ctx.missionRouter?.update(f.clockDt, f.dt, ctx.sub.position, f.sub.headingDeg, f.sub);
    },
  },
};
