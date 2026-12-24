/**
 * The ping and the find flow: a pulse on E, PING or the left bumper (and one by
 * itself when a dive begins), the glints that answer it, the mark on the subject
 * that can be recorded, and the next objective for the rest of the frame.
 */

import { Vector3 } from 'three';
import { PING } from '../../core/Config.js';
import { unknownContactsForSite } from '../../game/Contacts.js';
import { scanObjectiveFrom } from '../../game/Mission.js';
import { Helper, Ping, type PingTarget } from '../../game/Ping.js';
import type { ScanTarget } from '../../game/Scanner.js';
import { Glints } from '../../render/Glints.js';
import { OPTICS } from '../../render/waterOptics.js';
import { FindMarks } from '../../ui/FindMarks.js';
import type { GameContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import { press } from './discovery.js';
import type { GameSystem } from '../System.js';
import { drawnHeight } from '../../render/sceneScale.js';

const cleanup = new Disposables();
const helper = new Helper();
let marks: FindMarks;
let glints: Glints;
/** 0..1, how much of the pulse shows. */
let ink = 1;
/** The landscape on show has had its pulse. */
let traced = false;

/** Fixed things only: animals keep quiet, or a shoal would light up like a city. */
function* targets(ctx: GameContext): Generator<PingTarget> {
  const { scanner } = ctx.discovery;
  for (const list of [scanner.getTargets(), scanner.getSupplementalTargets()])
    for (const t of list)
      if (!scanner.isScanned(t.landmarkId, t.id)) yield t.mark ? { id: t.id, position: t.mark } : t;
}

const eye = new Vector3();
const toward = new Vector3();
/** Degrees between the middle of the screen and a point in the world. */
function offCentreDeg(ctx: GameContext, point: Vector3): number {
  const { camera } = ctx.rig;
  camera.getWorldDirection(eye);
  return (eye.angleTo(toward.copy(point).sub(camera.position)) * 180) / Math.PI;
}

/** How to record, in the words of the device in hand. */
function holdWords(ctx: GameContext): string {
  const device = ctx.controlsCard?.device;
  if (device === 'touch') return 'Hold to record';
  return `Hold ${device === 'gamepad' ? 'LB' : ctx.input.primaryKeyLabel('ping')}`;
}

/** The echo's timbre from what answered; anything that is not a mapped find is alive. */
export function echoKind(kind: string | undefined): 'wreck' | 'rock' | 'vent' | 'creature' {
  if (kind === undefined || kind === 'biology') return 'creature';
  if (kind === 'vent') return 'vent';
  return kind === 'geology' || kind === 'other' ? 'rock' : 'wreck';
}

/** What the mark sits on: the thing being recorded, else the one on offer. */
function subject(ctx: GameContext): ScanTarget | undefined {
  const { scanner } = ctx.discovery;
  const { view } = scanner;
  const id = view.phase === 'scanning' ? view.activeId : view.candidateId;
  if (id === null) return undefined;
  for (const list of [
    scanner.getTargets(),
    scanner.getSupplementalTargets(),
    scanner.getExtraTargets(),
  ])
    for (const t of list) if (t.id === id) return t;
  return undefined;
}

function send(ctx: GameContext, from: Vector3, auto: boolean): void {
  if (!ctx.ping.send(from, targets(ctx), ctx.discovery.scanner.view.objectiveId, auto)) return;
  if (!auto) helper.playerPinged();
  ctx.bus.emit('sonar:ping', { origin: { x: from.x, y: from.y, z: from.z }, auto });
}

export const pingSystem: GameSystem = {
  name: 'ping',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    const { bus, discovery, sonar, scene } = ctx;
    const ping = (ctx.ping = new Ping());
    helper.reset();
    marks = ctx.findMarks = new FindMarks((down) => {
      if (down) ctx.input.touchHeld.add('scan');
      else ctx.input.touchHeld.delete('scan');
    }, ctx.canvas);
    discovery.scanner.viewAngle = (point) => offCentreDeg(ctx, point);
    glints = new Glints();
    scene.add(glints.points);
    cleanup.add(() => {
      marks.dispose();
      glints.dispose();
      OPTICS[7] = -1;
    });

    // Which contacts still keep their names to themselves.
    const state = (poi: (typeof discovery.pois)[number]) => {
      const objectives = ctx.route?.def.objectives;
      const primaryIds = objectives
        ? objectives.filter((o) => o.primary).map((o) => o.poi)
        : discovery.pois.filter((p) => p.primary).map((p) => p.id);
      const contacts = unknownContactsForSite(
        discovery.pois,
        primaryIds,
        objectives?.filter((o) => !o.primary).map((o) => o.poi),
      );
      return {
        primary: !contacts.some((p) => p.id === poi.id),
        found:
          discovery.store.isDiscovered(poi.landmarkId, poi.id) ||
          discovery.scanner.isScanned(poi.landmarkId, poi.id),
      };
    };
    sonar.setContactState?.(state);
    discovery.overlay?.setContactState((id) => {
      const poi = discovery.pois.find((p) => p.id === id);
      return poi ? state(poi) : null;
    });
    sonar.setScanState((poi) => discovery.scanner.isScanned(poi.landmarkId, poi.id));
    let disposed = false;
    cleanup.add(() => {
      disposed = true;
    });
    void discovery.ready.then(() => {
      if (!disposed) sonar.setPois(discovery.pois);
    });

    cleanup.add(
      bus.on('scan:complete', ({ poiId }) => {
        helper.found();
        ping.forget(poiId);
        const done = [
          ...discovery.scanner.getTargets(),
          ...discovery.scanner.getSupplementalTargets(),
          ...discovery.scanner.getExtraTargets(),
        ].find((t) => t.id === poiId);
        if (done) marks.complete(done.mark ?? done.position);
      }),
    );
    const restart = (): void => {
      helper.reset();
      ping.reset();
    };
    cleanup.add(bus.on('mission:started', restart));
    cleanup.add(bus.on('mission:restart', restart));
    ctx.expose({ ping, findMarks: marks });
  },
  frame: {
    'guide.waypoints': (f, ctx) => {
      f.nextScanObjective = scanObjectiveFrom(
        ctx.missionRouter?.mission.objectives,
        () => ctx.sub.position,
        () => ctx.discovery.pois,
      );
      const { ping, discovery } = ctx;
      const from = f.renderPosition ?? ctx.sub.position;
      const view = discovery.scanner.view;
      const playing =
        ctx.app.state === 'dive' &&
        !ctx.descent.active &&
        !f.frozen &&
        !f.blocked &&
        !ctx.photoMode.active;
      if (playing && discovery.loaded) {
        const wanted = helper.tick(f.dt, {
          recording: view.phase === 'scanning',
          objectiveId: view.objectiveId,
          distanceM: view.objectiveDistance,
        });
        if (press.ping) send(ctx, from, false);
        else if (wanted) send(ctx, from, true);
      }
      discovery.overlay.setPointing(helper.words && ctx.effective.gameplay.visualHints);
      if (ctx.app.state === 'dive')
        ping.tick(f.dt, (a) =>
          ctx.bus.emit('sonar:return', {
            id: a.id,
            position: { x: a.position.x, y: a.position.y, z: a.position.z },
            distanceM: a.distanceM,
            objective: a.objective,
            kind: echoKind(discovery.pois.find((p) => p.id === a.id)?.kind),
          }),
        );
    },
    'render.prepare': (f, ctx) => {
      const { ping, discovery, rig } = ctx;
      const calm = rig.reduceMotion;
      const revealing = !!discovery.reveal?.active;
      // A find is looked at in lamplight, not through the pulse. Where the find
      // is the ground itself, a faint pulse draws the shape no lamp could reach.
      const landscape = !!discovery.reveal?.landscape;
      if (landscape && !traced) ping.trace(rig.camera.position);
      traced = landscape;
      ink += ((revealing ? (landscape ? 0.5 : 0) : 1) - ink) * Math.min(1, f.dt * 5);
      OPTICS[4] = ping.origin.x;
      OPTICS[5] = ping.origin.y;
      OPTICS[6] = ping.origin.z;
      OPTICS[7] = ctx.descent.active ? -1 : ping.age;
      OPTICS[8] = PING.strength * ink * (ctx.moment?.ink ?? 1) * (calm ? 0.6 : 1);
      // Reduced motion: the picture appears at once, without the sweep.
      OPTICS[9] = calm ? 4000 : PING.speedMps;
      OPTICS[10] = PING.persistS;
      OPTICS[11] = PING.reachM;
      const quiet = !!ctx.moment?.quiet;
      glints.points.visible = !revealing && !quiet && !ctx.photoMode.active;
      glints.update(ping.answers, f.elapsed, drawnHeight(ctx.renderer));
      rig.camera.updateMatrixWorld();
      const active = subject(ctx);
      const view = discovery.scanner.view;
      marks.setHints(ctx.effective.gameplay.visualHints);
      const offered = active && !revealing && !f.blocked && !ctx.descent.active;
      marks.update(rig.camera, f.dt, {
        visible:
          ctx.app.state === 'dive' && !ctx.photoMode.active && !ctx.missionRouter?.debriefOpen,
        subject: offered
          ? {
              position: active.mark ?? active.position,
              name: active.name,
              hint: holdWords(ctx),
              pressed: press.pressing || view.phase === 'scanning',
              progress: view.activeId === active.id ? view.progress : 0,
            }
          : null,
        answers: revealing || quiet ? [] : ping.answers,
        from: f.renderPosition ?? ctx.sub.position,
      });
    },
  },
};
