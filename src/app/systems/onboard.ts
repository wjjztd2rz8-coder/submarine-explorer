/**
 * Onboarding: the controls a player has not used yet, named on screen until
 * they have, and one-shot contextual hints offered to the guidance slot. Reads
 * input state and game events without changing piloting input.
 */

import type { InputDevice } from '../../ui/ControlsCard.js';
import { HINT_TEXT, HintEngine, creatureHintAllowed, hullHintAllowed } from '../../game/Hints.js';
import type { HintLabels } from '../../game/Hints.js';
import { ControlCues, type CueId } from '../../game/ControlCues.js';
import { ControlCuesView, type CueWords } from '../../ui/ControlCues.js';
import { TutorialSave } from '../../game/TutorialSave.js';
import type { GuidanceKind } from '../../game/Guidance.js';
import type { ActionId } from '../../core/Input.js';
import { FIRST_MINUTE_GUIDANCE } from '../../core/Config.js';
import type { GameContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';

const slotBusy = (kind: GuidanceKind | null): boolean =>
  kind === 'urgent' || kind === 'scan' || kind === 'discovery';

export function createOnboardSystem(): GameSystem {
  const cleanup = new Disposables();
  let ctxRef: GameContext | null = null;
  let cues = new ControlCues();
  let view: ControlCuesView | null = null;
  let hints = new HintEngine();
  let store = new TutorialSave(null);
  let diveS = 0;
  let startDepth: number | null = null;
  let creatureHint = false;

  const padLabel = (id: ActionId, fallback: string): string =>
    ctxRef?.input.actions.find((a) => a.id === id)?.pad ?? fallback;

  const words =
    (device: InputDevice) =>
    (id: CueId): CueWords => {
      const key = (action: ActionId): string => ctxRef!.input.primaryKeyLabel(action);
      // "A / cross": the first name is enough in a line this short.
      const pad = (action: ActionId, fallback: string): string =>
        padLabel(action, fallback).split(' / ')[0]!;
      const pick = <T extends CueWords['control']>(keyboard: T, gamepad: T, touch: T): T =>
        device === 'touch' ? touch : device === 'gamepad' ? gamepad : keyboard;
      switch (id) {
        case 'move': {
          const keys = [
            key('thrustForward'),
            key('yawPort'),
            key('thrustReverse'),
            key('yawStarboard'),
          ] as const;
          return {
            verb: pick('Hold', 'Push', 'Drag'),
            control: pick<CueWords['control']>(keys, 'Left stick', 'the left pad'),
            does: 'to move and turn',
          };
        }
        case 'ping':
          return {
            verb: pick('Press', 'Press', 'Tap'),
            control: pick(key('ping'), pad('ping', 'Left bumper'), 'Ping'),
            does: 'to ping',
          };
        case 'up':
          return {
            verb: pick('Hold', 'Hold', 'Push'),
            control: pick(key('ballastBlow'), pad('ballastBlow', 'A'), 'the right slider up'),
            does: pick('to go up', 'to go up', 'to rise'),
          };
        case 'down':
          return {
            verb: pick('Hold', 'Hold', 'Pull'),
            control: pick(key('ballastFlood'), pad('ballastFlood', 'B'), 'the right slider down'),
            does: pick('to go down', 'to go down', 'to sink'),
          };
      }
    };

  const hintLabels = (device: InputDevice): HintLabels => {
    const input = ctxRef!.input;
    if (device === 'touch') return { photo: 'Photo', lights: 'Lights', record: 'hold' };
    if (device === 'gamepad')
      return {
        photo: padLabel('togglePhotoMode', 'Start'),
        lights: padLabel('toggleLights', 'X'),
        record: `hold ${padLabel('ping', 'LB').split(' / ')[0]}`,
      };
    return {
      photo: input.primaryKeyLabel('togglePhotoMode'),
      lights: input.primaryKeyLabel('toggleLights'),
      record: `hold ${input.primaryKeyLabel('ping')}`,
    };
  };

  const learned = (): void => store.save({ used: [...cues.used] });

  return {
    name: 'onboard',
    dispose: () => cleanup.dispose(),
    init(ctx) {
      ctxRef = ctx;
      const { bus } = ctx;
      store = new TutorialSave();
      const record = store.get();
      cues = new ControlCues(record.used);
      hints = new HintEngine(record.seenHints);
      view = new ControlCuesView();
      cleanup.add(() => view?.dispose());
      cleanup.add(
        bus.on('sonar:ping', ({ auto }) => {
          if (!auto && cues.pinged()) learned();
        }),
      );
      cleanup.add(bus.on('scan:complete', () => cues.restart()));
      cleanup.add(
        bus.on('mission:started', () => {
          diveS = 0;
          startDepth = null;
          cues.restart();
        }),
      );

      ctx.expose({
        onboard: {
          cues,
          hints,
          store,
        },
      });
    },
    start(ctx) {
      // Retain the existing dive Settings shortcut to the shared device guide.
      const open =
        ctx.settingsScreen.root.querySelector<HTMLButtonElement>('.settings-controls-open');
      if (!open) return;
      const layout = document.createElement('button');
      layout.type = 'button';
      layout.className = open.className.replace('settings-controls-open', 'settings-layout-open');
      layout.textContent = 'Device layout';
      cleanup.listen(layout, 'click', () => ctx.controlsCard.open());
      open.after(layout);
      cleanup.add(() => layout.remove());
    },
    frame: {
      'hud.draw': (f, ctx) => {
        const { controlsCard } = ctx;
        const device = controlsCard.device;
        const dive = ctx.app.state === 'dive';
        const playing = dive && !f.frozen && !ctx.photoMode.active;

        if (dive && !f.frozen) diveS += f.dt;
        // Props and POIs can move the initial pose asynchronously. Capture the
        // actual approach, rather than interpreting that teleport as descent.
        if (playing && startDepth === null && ctx.props.loaded && ctx.discovery.loaded)
          startDepth = f.sub.depth;
        const firstTarget = f.nextScanObjective
          ? ctx.discovery.scanner.getTargets().find((t) => t.id === f.nextScanObjective?.poiId)
          : undefined;
        const targetGapM =
          firstTarget && startDepth !== null
            ? Math.abs(f.sub.depth - firstTarget.position.y)
            : undefined;
        const offered = ctx.discovery.scanner.view.candidateId !== null;
        const running = playing && !f.blocked && !ctx.descent.active;
        if (
          running &&
          cues.update({
            dt: f.dt,
            throttle: f.state.throttle,
            yaw: f.state.yaw,
            ballast: f.state.ballast,
            inReach: offered,
            depthGapM: targetGapM,
          })
        )
          learned();
        // A signature moment says for itself what to press; the end-of-dive question has the same spot.
        const quiet = !!document.body.dataset.moment || !!ctx.missionRouter?.asking;
        const visible = running && !quiet ? cues.visible : [];
        view?.show(visible, words(device));

        const guidance = ctx.guidance;
        if (!playing) {
          guidance.offer('hint', 'hint', null);
          return;
        }
        if (controlsCard.isOpen) return;
        const power = ctx.power.state;
        if (creatureHint && ctx.cameraTips.moved) guidance.offer('hint', 'hint', null);
        const id = hints.update(f.elapsed, {
          battery: power.enabled ? power.battery : null,
          ratedRatio: f.sub.ratedRatio,
          hullHintEligible:
            startDepth !== null &&
            hullHintAllowed(diveS, f.sub.depth, startDepth, f.sub.ratedDepth),
          // A warning, scan card or result holds the slot; the animal hint waits
          // for it rather than being used up unseen.
          creatureInView:
            creatureHintAllowed(diveS, guidance.visible) &&
            !slotBusy(guidance.kind) &&
            !ctx.cameraTips.moved &&
            (ctx.life?.targets.length ?? 0) > 0,
          canShow: !ctx.moment && visible.length === 0,
        });
        if (id) {
          creatureHint = id === 'creature';
          store.save({ seenHints: hints.seen });
          // Battery and pressure tips are warnings; the rest are one-shot hints.
          const safety = id === 'battery-low' || id === 'near-hull';
          guidance.flash(
            'hint',
            safety ? 'urgent' : 'hint',
            {
              kicker: '',
              text: HINT_TEXT[id](hintLabels(device)),
              tone: safety ? 'amber' : 'cyan',
            },
            id === 'creature' ? FIRST_MINUTE_GUIDANCE.lifetimeMs / 1000 : 9,
          );
        }
      },
    },
  };
}
