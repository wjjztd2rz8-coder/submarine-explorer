/** Home: the Line over the ocean stage, and what it knows about the player's progress. */
import {
  LINE_SUB_SCALE,
  STAGE_YAW,
  SUB_DRAFT_M,
  type OceanStage,
} from '../../descent/OceanStage.js';
import { loadMilestones } from '../../descent/milestones.js';
import { LINE_SITES, lineSite } from '../../descent/sites.js';
import {
  nextSite,
  siteComplete,
  siteFinds,
  tourJournal,
  TOUR_ORDER,
  type TourProgress,
} from '../../game/Tour.js';
import type { JournalSite } from '../../game/JournalData.js';
import { Line } from '../../ui/Line.js';
import { SubScreen } from '../../ui/SubScreen.js';
import { missionUrl, tileUrl } from '../../util/navigation.js';
import type { ShellContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { GameSystem } from '../System.js';
import { firstOfVisit, takeReturn } from './shell.js';

/** The dive the Line offers: the one left unfinished, else the next lamp to light. */
export function suggestedSite(progress: TourProgress, lastSite: string | null): string | null {
  const known = TOUR_ORDER.some((id) => id === lastSite);
  return known && !siteComplete(lastSite!, progress) ? lastSite : nextSite(progress);
}

export function createLineSystem(): GameSystem<ShellContext, { dt: number }> {
  const cleanup = new Disposables();
  let line: Line;
  let ocean: OceanStage;
  let started = false;
  let still = 0;
  let heard = -1;
  const fitHull = ({ progress }: ShellContext): void => {
    const site = lineSite(line.attended);
    if (site) void ocean.load(progress.hullFor(site.ratedM[0]), progress.cosmetics);
  };
  return {
    name: 'line',
    init(ctx) {
      const { app, progress, discoveries } = ctx;
      ocean = ctx.ocean!;
      let disposed = false;
      cleanup.add(() => void (disposed = true));
      const subScreen = new SubScreen(() => ctx.progress);
      line = new Line(ocean.view, LINE_SITES, {
        dive: (id, free) => {
          const base = ctx.shellBaseHref();
          ctx.launch(free ? tileUrl(base, id) : missionUrl(base, id));
        },
        journal: () => ctx.journal.open(),
        subScreen: () => subScreen.open(),
        settings: () => ctx.settingsScreen.open(),
        controls: () => ctx.controlsCard.open(),
      });
      ctx.line = line;
      cleanup.add(() => {
        subScreen.dispose();
        line.dispose();
      });
      const back = takeReturn();
      let sites: JournalSite[] = [];
      const refresh = (): void => {
        const next = suggestedSite(progress, app.lastSite);
        line.setNext(next, !app.lastSite);
        line.setProgress((id) => {
          const site = sites.find((s) => s.id === id);
          return {
            lit: siteComplete(id, progress),
            ...(site ? siteFinds(site, discoveries) : { found: 0, total: 0 }),
          };
        });
      };
      refresh();
      cleanup.add(progress.onChange(refresh));
      line.show(lineSite(back)?.depthM ?? 0);
      // The title only stands alone once a visit, and never on the way back from a dive.
      if (firstOfVisit() && !back) line.openTitle();
      ctx.expose({ line, ocean });
      // Nothing below is needed to choose a dive, so it waits for the first frames.
      const later = window.setTimeout(() => {
        fitHull(ctx);
        started = true;
        void loadMilestones().then((list) => !disposed && line.setMilestones(list));
        if (discoveries.keys().length)
          void tourJournal().then((list) => {
            if (disposed) return;
            sites = list;
            refresh();
          });
      }, 60);
      cleanup.add(() => window.clearTimeout(later));
    },
    frame: {
      'play.line': (f, ctx) => {
        // The boat waiting at the surface is the one the next dive needs; swap it while it is out of sight.
        still = Math.abs(line.scroll.speed) > 5 && !line.scroll.atTop ? 0 : still + f.dt;
        if (started && still > 0.25) fitHull(ctx);
        ocean.view.frame.calm = document.documentElement.dataset.reduceMotion === 'true';
        line.update(f.dt);
        const { depth } = line.scroll;
        if (Math.abs(depth - heard) > 0.05) {
          heard = depth;
          ctx.bus.emit('line:depth', { depthM: Math.max(0, depth) });
        }
        if (ocean.sub) {
          ocean.sub.group.position.set(0, -SUB_DRAFT_M, 0);
          ocean.sub.group.scale.setScalar(LINE_SUB_SCALE);
          ocean.sub.yaw = STAGE_YAW;
        }
        ocean.update(f.dt, { places: line.places });
        line.follow(ocean.view.camera.position.x);
      },
      'render.draw': (_f, ctx) => {
        if (ctx.closeUp?.covers) return;
        ocean.render();
        Object.assign(ctx.renderStats, ocean.view.stats);
      },
    },
    dispose: () => cleanup.dispose(),
  };
}
