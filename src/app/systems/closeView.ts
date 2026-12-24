/**
 * Animals close up: the card after a scan, the close view, and the Journal's pictures of them. The same
 * system serves a dive and home. Everything heavy is made when first asked for; while the player flies
 * this only counts down a card.
 */

import { loadAnimals, type AnimalWords } from '../../game/Animals.js';
import { lightSorts } from '../../render/lights.js';
import { AnimalCard } from '../../ui/AnimalCard.js';
import { CloseView } from '../../ui/CloseView.js';
import { onUnhandledKeyDown } from '../../ui/FocusTrap.js';
import { SPECIES_BY_ID } from '../../world/life/catalogue.js';
import type { AnimalStage } from '../../world/life/AnimalStage.js';
import type { ShellContext } from '../context.js';
import { Disposables } from '../Disposables.js';
import type { FrameState, GameSystem } from '../System.js';

const LIFE = 'life:';

/** What the rest of the game sees of it. */
export interface CloseUp {
  readonly isOpen: boolean;
  /** The canvas is this view's: nothing else need be drawn. */
  readonly covers: boolean;
  open(id: string): void;
  close(): void;
  /** A small still, made one a frame. `side`: its outline, square on. */
  picture(id: string, side?: boolean): Promise<HTMLCanvasElement | null>;
}

type Frame = { dt: number } & Partial<FrameState>;

export function createCloseViewSystem(): GameSystem<ShellContext, Frame> {
  const cleanup = new Disposables();
  let stage: AnimalStage | null = null;
  let making: Promise<AnimalStage | null> | null = null;
  let words: ((id: string) => AnimalWords | null) | null = null;
  let view: CloseView;
  let card: AnimalCard | null = null;
  let disposed = false;
  let drawn = false;
  let opened = 0;
  const pictures = new Map<string, Promise<HTMLCanvasElement | null>>();
  const wanted: Array<() => void> = [];

  const ready = (ctx: ShellContext): Promise<AnimalStage | null> =>
    (making ??= import('../../world/life/AnimalStage.js').then((m) =>
      disposed
        ? null
        : (stage = new m.AnimalStage(ctx.renderer, lightSorts(ctx.config.water, ctx.tier))),
    ));

  return {
    name: 'closeView',
    init(ctx) {
      const picture: CloseUp['picture'] = (id, side = false) => {
        const key = side ? `${id}/side` : id;
        const have = pictures.get(key);
        if (have) return have;
        const def = SPECIES_BY_ID.get(id);
        if (!def) return Promise.resolve(null);
        const made = new Promise<HTMLCanvasElement | null>((done) => {
          void ready(ctx).then((s) => {
            if (!s) return done(null);
            wanted.push(() => void s.picture(def, side).then(done, () => done(null)));
          });
        });
        pictures.set(key, made);
        return made;
      };
      view = new CloseView({
        outline: (id) => picture(id, true),
        onClose: () => {
          opened++;
          drawn = false;
          stage?.hide();
        },
      });
      const open = (id: string): void => {
        const def = SPECIES_BY_ID.get(id);
        const animal = words?.(id);
        if (!def || !animal || view.isOpen) return;
        const token = ++opened;
        card?.drop();
        view.open(animal);
        // The page is up before the animal is built: a tap answers at once.
        void ready(ctx).then((s) =>
          requestAnimationFrame(() => {
            if (!s || token !== opened) return;
            void s.show(def).then(() => {
              if (token === opened) drawn = true;
            });
          }),
        );
      };
      const closeUp: CloseUp = {
        get isOpen() {
          return view.isOpen;
        },
        get covers() {
          return drawn;
        },
        open,
        close: () => view.close(),
        picture,
      };
      ctx.closeUp = closeUp;
      ctx.expose({ closeUp });
      ctx.journal.setAnimals(closeUp);
      void loadAnimals().then((read) => (words = read));
      cleanup.add(() => view.dispose());
      if (!ctx.discovery) return;

      card = new AnimalCard(open, 'Enter');
      cleanup.add(() => card?.dispose());
      cleanup.add(
        ctx.bus.on('scan:complete', ({ poiId }) => {
          // A find has its own picture; an animal's card would talk over it.
          if (!poiId.startsWith(LIFE)) return card?.drop();
          const animal = words?.(poiId.slice(LIFE.length));
          if (animal) card?.show(animal);
        }),
      );
      cleanup.add(ctx.bus.on('mission:restart', () => card?.drop()));
      cleanup.add(
        ctx.bus.on('app:state', ({ state }) => {
          if (state === 'home') view.close();
        }),
      );
      cleanup.add(
        onUnhandledKeyDown((e) => {
          const id = card?.offered;
          if (!id || e.code !== 'Enter' || e.repeat) return;
          if ((e.target as Element | null)?.closest?.('button, input, a')) return;
          e.preventDefault();
          e.stopImmediatePropagation();
          open(id);
        }),
      );
    },
    frame: {
      'gate.shell': (f) => {
        if (view.isOpen) f.blocked = f.frozen = f.shellFrozen = true;
      },
      'hud.draw': (f, ctx) => {
        card?.update(
          f.dt,
          !f.frozen && !ctx.discovery?.reveal?.active && ctx.guidance?.kind !== 'urgent',
        );
      },
      // Before the frame itself, which then draws over whatever this did to the renderer.
      'render.prepare': () => {
        if (wanted.length) wanted.shift()!();
      },
      'render.draw': (f) => {
        if (!drawn || !stage) return;
        const calm =
          document.documentElement.dataset.reduceMotion === 'true' ||
          matchMedia('(prefers-reduced-motion: reduce)').matches;
        view.turn(stage, f.dt);
        stage.draw(f.dt, view.slot, calm, view.gestures.dragging);
        view.reach = stage.reach;
        view.light();
      },
    },
    dispose() {
      disposed = true;
      cleanup.dispose();
      wanted.length = 0;
      stage?.dispose();
      stage = null;
    },
  };
}
