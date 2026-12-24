/**
 * The Journal (D-FLOW, docs/missions.md): reads the persistent discovery store
 * for every site, lists this dive's site first, and opens on its front page
 * from home.
 */

import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';

const cleanup = new Disposables();

export const journalSystem: GameSystem = {
  name: 'journal',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    const { discovery, contentLandmark, app, bus } = ctx;
    const journal = discovery.guide;
    ctx.journal = journal;
    journal.setStore(discovery.store);
    journal.setCurrentSite(contentLandmark);
    journal.setHomeMode(app.state === 'home');
    cleanup.add(bus.on('app:state', ({ state }) => journal.setHomeMode(state === 'home')));
    ctx.expose({ journal });
  },
};
