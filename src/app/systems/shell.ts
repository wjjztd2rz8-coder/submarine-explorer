/**
 * The shell around a dive: the pause menu, app state (dive / pause), the Escape key and the way back
 * to the Line. Home has its own system (`systems/line.ts`).
 */

import { contentUrl, fetchContentJson } from '../../game/ContentPath.js';
import { loadSpecies } from '../../game/Species.js';
import { buildDataCredits } from '../../ui/DataCredits.js';
import { onUnhandledKeyDown } from '../../ui/FocusTrap.js';
import { PauseMenu } from '../../ui/PauseMenu.js';
import { SubScreen } from '../../ui/SubScreen.js';
import type { AppState, ShellContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';

const cleanup = new Disposables();
const keysCleanup = new Disposables();

/** localStorage key for the last mission dived. */
export const LAST_SITE_KEY = 'subexplorer.lastSite.v1';
/** sessionStorage key: the site just left, so the Line opens beside it. */
const RETURN_KEY = 'bathyline.return';
/** sessionStorage key: this tab has already opened the game. */
const VISIT_KEY = 'bathyline.visit';
/** How long the picture takes to go dark on the way out of a dive (ms). */
const LEAVE_MS = 450;

/** The saved last mission id, or null when absent or malformed. */
export function readLastSite(): string | null {
  try {
    const value = JSON.parse(localStorage.getItem(LAST_SITE_KEY) ?? 'null') as unknown;
    if (typeof value !== 'object' || value === null) return null;
    const id = (value as { missionId?: unknown }).missionId;
    return typeof id === 'string' && /^[a-z0-9-]+$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/** The site a dive has just come back from, once. */
export function takeReturn(): string | null {
  try {
    const id = sessionStorage.getItem(RETURN_KEY);
    sessionStorage.removeItem(RETURN_KEY);
    return id;
  } catch {
    return null;
  }
}

/** True the first time it is asked in this tab. A dive counts as having been here. */
export function firstOfVisit(): boolean {
  try {
    if (sessionStorage.getItem(VISIT_KEY)) return false;
    sessionStorage.setItem(VISIT_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

/** Let the picture go dark, then open another page of the game. Each dive gets a clean one. */
export function leaveTo(href: string, fromSite: string | null = null): void {
  if (document.body.dataset.leaving) return;
  document.body.dataset.leaving = 'true';
  try {
    if (fromSite) sessionStorage.setItem(RETURN_KEY, fromSite);
  } catch {
    /* optional */
  }
  window.setTimeout(() => window.location.assign(href), LEAVE_MS);
}

export const shellSystem: GameSystem = {
  name: 'shell',
  dispose: () => cleanup.dispose(),
  init: initializeShell,
  frame: {
    // Modals, the shell and the fall freeze the dive without queuing input.
    'gate.shell': (f, ctx) => {
      const { app, missionRouter, settingsScreen, discovery } = ctx;
      f.shellFrozen =
        !!globalThis.document?.hidden ||
        app.state !== 'dive' ||
        ctx.descent.active ||
        (missionRouter?.frozen ?? false) ||
        settingsScreen.isOpen ||
        discovery.guide.isOpen;
      f.blocked =
        f.shellFrozen || discovery.debrief.isOpen || (missionRouter?.debriefOpen ?? false);
      f.frozen = f.shellFrozen || discovery.debrief.isOpen;
    },
  },
};

export function initializeShell(ctx: ShellContext): void {
  firstOfVisit();
  const { meta, route, bus, app, contentLandmark } = ctx;
  // Going back in history from a dive boots the page that was there.
  cleanup.listen(window, 'popstate', () => window.location.reload());
  // A page restored by the browser's Back button must not come back dark.
  cleanup.listen(window, 'pageshow', () => delete document.body.dataset.leaving);
  const subScreen = new SubScreen(() => ctx.progress);
  const objectiveHints = new Map<string, string>();
  const pause = meta
    ? new PauseMenu({
        resume: () => ctx.setAppState('dive'),
        journal: () => ctx.journal.open(),
        subScreen: () => subScreen.open(),
        resetCamera: () => {
          ctx.rig?.resetView();
          ctx.setAppState('dive');
        },
        settings: () => ctx.settingsScreen.open(),
        controls: () => ctx.controlsCard?.open(),
        controlsLabel: () => (ctx.controlsCard?.device === 'touch' ? 'How to play' : 'Controls'),
        credits: () => buildDataCredits(meta),
        surface: () => {
          ctx.setAppState('dive');
          ctx.ascent?.surface();
        },
        canSurface: () => ctx.ascent?.ready ?? false,
        quit: () => ctx.setAppState('home'),
        objectives: () =>
          ctx.missionRouter?.mission.objectives.map((objective) => ({
            title: objective.title,
            hint: objectiveHints.get(objective.id) ?? 'Explore the site to locate this objective.',
            complete: objective.complete,
            primary: objective.primary,
          })) ?? [],
      })
    : undefined;
  ctx.pause = pause;
  cleanup.add(() => {
    pause?.dispose();
    subScreen.dispose();
  });
  if (route)
    void fetchContentJson(contentUrl(route.missionId, 'mission.json')).then((raw) => {
      if (typeof raw !== 'object' || raw === null) return;
      const objectives = (raw as { objectives?: unknown }).objectives;
      if (!Array.isArray(objectives)) return;
      for (const entry of objectives) {
        if (typeof entry?.id === 'string' && typeof entry?.hint === 'string')
          objectiveHints.set(entry.id, entry.hint);
      }
    });
  if (contentLandmark) void loadSpecies(contentLandmark).then((doc) => ctx.journal.setSpecies(doc));
  cleanup.add(
    bus.on('mission:started', ({ missionId }) => {
      app.lastSite = missionId;
      try {
        localStorage.setItem(LAST_SITE_KEY, JSON.stringify({ missionId }));
      } catch {
        /* optional */
      }
    }),
  );
  ctx.setAppState = (state: AppState): void => {
    subScreen.close();
    app.state = state;
    document.body.dataset.appState = state;
    if (state === 'pause') {
      document.exitPointerLock?.();
      pause?.open();
    } else pause?.close();
    bus.emit('app:state', { state });
    // The dive is over: everything has heard so, and the Line opens where it ended.
    if (state === 'home') leaveTo(ctx.shellBaseHref(), contentLandmark ?? null);
  };
  ctx.expose({
    pause,
    get appState() {
      return app.state;
    },
  });
}

/** Escape pauses a dive only after the overlay stack leaves it unhandled. */
export const shellKeysSystem: GameSystem<ShellContext, unknown> = {
  name: 'shellKeys',
  dispose: () => keysCleanup.dispose(),
  init(ctx) {
    const { app } = ctx;
    keysCleanup.add(
      onUnhandledKeyDown((e) => {
        if (app.state !== 'dive' && (e.code === 'ControlLeft' || e.code === 'ControlRight')) {
          e.stopPropagation();
          return;
        }
        if (e.code !== 'Escape' || e.repeat || app.state !== 'dive') return;
        e.preventDefault();
        e.stopImmediatePropagation();
        document.exitPointerLock?.();
        ctx.setAppState('pause');
      }),
    );
    if (app.state === 'dive') ctx.bus.emit('app:state', { state: 'dive' });
  },
};
