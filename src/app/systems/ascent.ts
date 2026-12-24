/**
 * Going up: the Surface button, its key, the ascent and what the closing screen needs to know about
 * the dive. Every way of ending a dive passes through `ctx.ascent.rise`.
 */
import { diveTrace } from '../../game/DiveTrace.js';
import { Ascent } from '../../ui/Ascent.js';
import { onUnhandledKeyDown } from '../../ui/FocusTrap.js';
import { hudBar } from '../../ui/hudRegions.js';
import { keepLastView } from '../../ui/shareCard.js';
import type { GameContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';

const SURFACE_KEY = 'KeyU';
/** D-pad right: nothing else in a dive uses it. */
const SURFACE_PAD = 15;

export interface AscentState {
  /** Going up, or up with the closing screen open: the dive holds still. */
  readonly active: boolean;
  /** Whether the player may end the dive now. */
  readonly ready: boolean;
  /** End the dive by choice. */
  surface(): void;
  /** Go up, then `done`. */
  rise(done: () => void): void;
}

export function createAscentSystem(): GameSystem {
  const cleanup = new Disposables();
  let view: Ascent;
  let button: HTMLButtonElement;
  let padHeld = false;
  let lastView = false;

  const debriefOpen = (ctx: GameContext): boolean =>
    ctx.discovery.debrief.isOpen || !!ctx.missionRouter?.debriefOpen;

  return {
    name: 'ascent',
    dispose: () => cleanup.dispose(),
    init(ctx) {
      view = new Ascent();
      const state: AscentState = {
        get active() {
          return view.shown;
        },
        get ready() {
          if (view.shown || ctx.descent.active || debriefOpen(ctx)) return false;
          return ctx.missionRouter
            ? ctx.missionRouter.canEndDive
            : !ctx.sub.getState().emergencyBlow;
        },
        surface() {
          if (!state.ready) return;
          if (ctx.missionRouter) ctx.missionRouter.endDive();
          else state.rise(() => ctx.discovery.showDebrief());
        },
        rise(done) {
          lastView = true;
          document.exitPointerLock?.();
          const calm =
            ctx.save.get().reduceMotion || matchMedia('(prefers-reduced-motion: reduce)').matches;
          view.rise(-ctx.sub.position.y, calm, done);
        },
      };
      ctx.ascent = state;
      button = document.createElement('button');
      button.type = 'button';
      button.className = 'hud-surface';
      button.title = 'End the dive and go up';
      button.innerHTML =
        '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M8 14V3M3 8l5-5 5 5"/></svg><span>Surface</span><kbd aria-hidden="true">U</kbd>';
      button.hidden = true;
      // A click must leave the flight keys with the boat.
      button.onmousedown = (e) => e.preventDefault();
      button.onclick = () => {
        button.blur();
        state.surface();
      };
      hudBar().append(button);
      cleanup.add(
        onUnhandledKeyDown((e) => {
          if (e.code !== SURFACE_KEY || e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
          if (ctx.app.state !== 'dive' || !free(ctx) || button.hidden) return;
          e.preventDefault();
          state.surface();
        }),
      );
      cleanup.add(ctx.bus.on('mission:started', () => diveTrace.reset()));
      cleanup.add(
        ctx.bus.on('scan:complete', ({ poiId }) => diveTrace.find(poiId, -ctx.sub.position.y)),
      );
      diveTrace.reset();
      cleanup.add(() => {
        view.dispose();
        button.remove();
      });
      ctx.expose({ ascent: state, diveTrace });
    },
    frame: {
      'gate.shell': (f, ctx) => {
        view.update(ctx.app.state === 'dive' ? f.dt : 0);
        if (view.shown && !view.rising && !debriefOpen(ctx)) view.clear();
        if (!view.shown) return;
        ctx.bus.emit('line:depth', { depthM: view.depthM });
        f.blocked = true;
        f.frozen = true;
      },
      'play.mission': (f, ctx) => {
        if (f.clockDt > 0)
          diveTrace.record(f.clockDt, -f.sub.depth, Math.max(0, f.sub.altitude - f.sub.depth));
        const hidden =
          !ctx.ascent.ready || !!ctx.discovery.reveal?.active || !!ctx.photoMode?.active;
        if (button.hidden !== hidden) button.hidden = hidden;
        button.classList.toggle(
          'is-ready',
          ctx.missionRouter?.mission.state === 'primaries-complete',
        );
        const pad = navigator.getGamepads?.().find((p) => p?.connected);
        const down = pad?.buttons[SURFACE_PAD]?.pressed ?? false;
        if (down && !padHeld && !hidden && ctx.app.state === 'dive') ctx.ascent.surface();
        padHeld = down;
      },
      'render.capture': (_f, ctx) => {
        if (!lastView) return;
        lastView = false;
        keepLastView(ctx.renderer.domElement);
      },
    },
  };
}

/** The key has not been given to something else. */
function free(ctx: GameContext): boolean {
  return !ctx.input.actions.some((a) => a.keys.includes(SURFACE_KEY));
}
