/**
 * Signature moments (`src/game/moments`): the trigger, the clock, the words, the bus events and the
 * Journal entry around one site's own event. Runs once a dive and never blocks finishing it.
 * `?moment=1` starts beside it, at once.
 */

import { Vector3 } from 'three';
import { landmarkIdFor } from '../../game/ContentPath.js';
import { MOMENTS } from '../../game/moments/index.js';
import { MOMENT_NOTES } from '../../game/moments/notes.js';
import type { Moment, Stage } from '../../game/moments/types.js';
import type { GameContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';

/** Let the reveal's camera come home and the player breathe before anything starts (s). */
const REST_S = 1.2;

export function createMomentsSystem(): GameSystem {
  const cleanup = new Disposables();
  let moment: Moment | null = null;
  let stage: Stage | null = null;
  let phase: 'armed' | 'running' | 'done' = 'armed';
  let rest = 0;
  let placed = false;
  let sentTension = 0;
  const before = new Vector3();

  const finish = (ctx: GameContext): void => {
    if (phase !== 'running' || !moment || !stage) return;
    phase = 'done';
    delete document.body.dataset.moment;
    stage.say(null);
    stage.lampTarget = stage.keyLight = null;
    stage.holdFinds = stage.quiet = false;
    stage.ink = 1;
    moment.end(stage);
    ctx.bus.emit('moment:end', { site: ctx.contentLandmark, id: moment.id });
  };

  return {
    name: 'moments',
    async prepare(ctx, pause) {
      const landmark = ctx.route?.landmarkId ?? landmarkIdFor(ctx.params, ctx.meta.id);
      moment = MOMENTS[landmark]?.() ?? null;
      await moment?.prepare?.(ctx, pause);
    },
    init(ctx) {
      moment ??= MOMENTS[ctx.contentLandmark]?.() ?? null;
      if (!moment) return;
      const current = moment;
      const { bus } = ctx;
      const objects = current.build(ctx);
      for (const o of objects) ctx.scene.add(o);
      const s: Stage = {
        ctx,
        lift: current.lift ?? 0,
        t: 0,
        calm: false,
        finds: 0,
        skipped: false,
        lampTarget: null,
        keyLight: null,
        holdFinds: false,
        quiet: false,
        ink: 1,
        say: (text, detail) =>
          ctx.guidance.offer(
            'moment',
            'discovery',
            text
              ? { kicker: '', text, detail, tone: 'cyan', onSkip: () => (s.skipped = true) }
              : null,
          ),
        tension: (value) => {
          if (Math.abs(value - sentTension) < 0.01 && value !== 0) return;
          if (value === sentTension) return;
          sentTension = value;
          bus.emit('moment:tension', { value });
        },
        control: (action) => {
          const device = ctx.controlsCard.device;
          if (action === 'lamps')
            return device === 'touch'
              ? 'Tap LIGHTS'
              : `Press ${device === 'gamepad' ? 'X' : ctx.input.primaryKeyLabel('toggleLights')}`;
          if (action === 'ping')
            return device === 'touch'
              ? 'Tap PING'
              : `Press ${device === 'gamepad' ? 'LB' : ctx.input.primaryKeyLabel('ping')}`;
          if (action === 'turn')
            return device === 'touch' || device === 'gamepad'
              ? 'Stick left and right'
              : `${ctx.input.primaryKeyLabel('yawPort')} and ${ctx.input.primaryKeyLabel('yawStarboard')}`;
          const up = action === 'rise';
          if (device === 'touch') return up ? 'Slider up' : 'Slider down';
          return `Hold ${
            device === 'gamepad'
              ? up
                ? 'A'
                : 'B'
              : ctx.input.primaryKeyLabel(up ? 'ballastBlow' : 'ballastFlood')
          }`;
        },
      };
      stage = s;
      ctx.moment = s;
      const rearm = (): void => {
        finish(ctx);
        phase = 'armed';
        s.t = s.finds = rest = 0;
        s.skipped = false;
      };
      cleanup.add(bus.on('mission:restart', rearm));
      cleanup.add(bus.on('mission:ended', () => finish(ctx)));
      cleanup.add(
        bus.on('scan:complete', () => {
          s.finds += 1;
          rest = REST_S;
        }),
      );
      cleanup.add(() => {
        ctx.moment = null;
        delete document.body.dataset.moment;
        for (const o of objects) o.removeFromParent();
        current.dispose?.();
      });
      ctx.expose({
        moment: {
          id: current.id,
          stage: s,
          get phase() {
            return phase;
          },
        },
      });
    },
    frame: {
      'camera.photo': (f, ctx) => {
        const { rig } = ctx;
        before.copy(rig.camera.position);
        if (phase === 'running' && stage && !f.frozen) moment?.camera?.(stage, f);
        // While a moment has the view, a drag would only make it jump on the way back.
        rig.held = before.distanceToSquared(rig.camera.position) > 1;
      },
      'env.presets': (f, ctx) => {
        if (!moment || !stage) return;
        const s = stage;
        s.calm = ctx.rig.reduceMotion;
        const playing =
          ctx.app.state === 'dive' &&
          !ctx.descent.active &&
          !f.frozen &&
          !f.blocked &&
          !ctx.photoMode.active &&
          ctx.discovery.loaded &&
          ctx.props.loaded;
        const dt = playing ? f.clockDt : 0;
        if (dt > 0) {
          const forced = ctx.params.get('moment') === '1';
          if (forced && !placed) {
            placed = true;
            moment.place?.(ctx);
            s.finds = Math.max(s.finds, 1);
          }
          if (phase === 'armed') {
            rest -= dt;
            const recording = ctx.discovery.scanner.view.phase === 'scanning';
            if (rest <= 0 && !recording && moment.ready(s, f)) {
              phase = 'running';
              s.t = 0;
              document.body.dataset.moment = moment.id;
              s.skipped = false;
              moment.start(s, f);
              ctx.bus.emit('moment:start', { site: ctx.contentLandmark, id: moment.id });
              const note = MOMENT_NOTES[ctx.contentLandmark];
              if (note) {
                if (!ctx.discovery.store.isDiscovered(ctx.contentLandmark, note.id))
                  ctx.discovery.store.record(ctx.contentLandmark, note.id);
                ctx.journal.refresh();
              }
            }
          } else if (phase === 'running') {
            s.t += dt;
            if (moment.update(s, f, dt)) finish(ctx);
          }
        }
        moment.draw?.(s, f, !!ctx.discovery.reveal?.active);
      },
    },
    dispose: () => cleanup.dispose(),
  };
}
