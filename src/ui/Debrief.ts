/**
 * The end of a dive: the place, what was seen there with its pictures, one fact and the next dive.
 * The mission router (D-FLOW) opens it when the player surfaces and passes its own actions;
 * `?debrief=1` opens the free-dive variant for screenshots.
 */

import {
  nextSiteAfter,
  siteFinds,
  siteHook,
  siteLandmarkEntries,
  tourJournal,
  siteName,
} from '../game/Tour.js';
import type { DiscoveryReader, JournalSite } from '../game/JournalData.js';
import { PhotoStore, type Photo } from '../game/PhotoStore.js';
import { el } from './dom.js';
import { revealExcerpt } from '../game/Reveal.js';

import { Progress, type DiveRating } from '../game/Progress.js';
import { missionUrl } from '../util/navigation.js';
import type { DebriefStats } from '../game/Objectives.js';
import { FocusTrap } from './FocusTrap.js';
import { lineSite } from '../descent/sites.js';
import { diveTime, drawCard, shareDive, type CardDive } from './shareCard.js';

/** One debrief button. `id` becomes `data-action` (stable for tests and CSS). */
export interface DebriefAction {
  id: string;
  label: string;
  primary?: boolean;
  siteId?: string;
  run: () => void;
}

export interface ExplorationSummary {
  found: number;
  total: number;
  secrets: string[];
  samples: string[];
  events: string[];
}

export interface DebriefContext {
  siteId: string;
  primaryIds: string[];
  store: DiscoveryReader;
}

/** Pure content model: only this dive's fixed targets and scanned wildlife become tiles. */
export function debriefModel(
  stats: DebriefStats,
  site?: JournalSite,
  store?: DiscoveryReader,
  photos: readonly Photo[] = [],
  _primaryIds: readonly string[] = [],
) {
  const finds = [
    ...new Map(
      stats.discoveries
        .filter((d) => d.poiId.startsWith('life:') || !d.poiId.includes(':'))
        .map((d) => [d.poiId, d]),
    ).values(),
  ].map((d) => {
    const entry = site?.entries.find(
      (e) =>
        (e.kind === 'poi' || e.kind === 'life') &&
        (e.kind === 'life' ? `life:${e.id}` === d.poiId : e.poiIds.includes(d.poiId)),
    );
    const image = photos.find(
      (p) => p.siteId === site?.id && p.poiId === d.poiId && p.framedReveal === true,
    )?.image;
    return {
      ...d,
      image,
      kind:
        entry?.kind === 'life' || d.poiId.startsWith('life:')
          ? 'Wildlife'
          : entry?.kind === 'poi'
            ? 'Landmark'
            : undefined,
    };
  });
  const tileRank = (kind: (typeof finds)[number]['kind']) =>
    kind === 'Landmark' ? 0 : kind === 'Wildlife' ? 1 : 2;
  const orderedFinds = finds
    .map((find, index) => ({ find, index }))
    .sort((a, b) => tileRank(a.find.kind) - tileRank(b.find.kind) || a.index - b.index)
    .map(({ find }) => find);
  const scanned = new Set(orderedFinds.map((d) => d.poiId));
  const attachedToScan = (entry: NonNullable<typeof site>['entries'][number]) =>
    entry.poiIds.some((id) => scanned.has(id)) ||
    (entry.kind === 'life' && scanned.has(`life:${entry.id}`));
  const entryFact = (entry: NonNullable<typeof site>['entries'][number]) =>
    entry.guide?.fact ?? revealExcerpt(entry.guide?.paragraphs.join(' ') ?? '');
  const normalise = (text: string) => text.trim().replace(/\s+/g, ' ').toLowerCase();
  const landmarks = site ? siteLandmarkEntries(site) : [];
  const seen = new Set(landmarks.filter(attachedToScan).map(entryFact).map(normalise));
  const fact =
    landmarks
      .filter((entry) => !attachedToScan(entry))
      .map(entryFact)
      .find((text) => text.trim() && !seen.has(normalise(text))) ??
    landmarks.map(entryFact).find((text) => text.trim());
  // A mission counts its own route; a free dive counts the site's Journal finds.
  const counts = stats.finds ?? (site && store ? siteFinds(site, store) : null);
  return {
    counts,
    title: counts ? `You found ${counts.found} of ${counts.total}` : 'Dive ended',
    finds: orderedFinds,
    fact: fact ?? null,
  };
}

export function primaryDebriefAction(actions: DebriefAction[]): DebriefAction | undefined {
  return (
    actions.find((a) => a.id === 'next-dive') ??
    actions.find((a) => a.id === 'dive-sites') ??
    actions.find((a) => a.primary && a.id !== 'dive-again') ??
    actions.find((a) => a.id !== 'dive-again')
  );
}

interface DebriefOptions {
  context?: DebriefContext;
  /** Default: reload the same URL. Used when `show()` gets no actions. */
  onDiveAgain?: () => void;
  /** Opens the Journal. Used when `show()` gets no actions. */
  onFieldGuide?: () => void;
  parent?: HTMLElement;
}

export class Debrief {
  readonly root: HTMLDivElement;
  private readonly panel: HTMLDivElement;
  private sites: JournalSite[] = [];
  private photos: PhotoStore | null = null;
  private escape: (() => void) | null = null;
  private card: { blob: Blob; url: string } | null = null;
  /** Read when shown, so both free dives and mission debriefs include curiosity. */
  exploration: (() => ExplorationSummary) | null = null;
  /** The stats last shown, exposed for tests. */
  last: DebriefStats | null = null;
  /** Tab stays inside the debrief while it is open. */
  private readonly trap: FocusTrap;

  constructor(private readonly options: DebriefOptions = {}) {
    this.root = el('div', 'debrief');
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-label', 'Dive debrief');
    this.root.setAttribute('aria-modal', 'true');
    this.panel = el('div', 'debrief-panel');
    this.root.append(this.panel);
    (options.parent ?? document.body).appendChild(this.root);
    this.trap = new FocusTrap(this.root, { onEscape: () => this.escape?.() });
  }

  get isOpen(): boolean {
    return this.trap.active;
  }

  /** Default: dismiss on Escape. Null keeps an aborted dive as a decision point. */
  show(
    stats: DebriefStats,
    actions?: DebriefAction[],
    rating?: DiveRating,
    onEscape?: (() => void) | null,
  ): void {
    if (this.options.context) this.photos = new PhotoStore();
    if (this.options.context && !this.sites.length) {
      void tourJournal().then((sites) => {
        if (!this.isOpen || this.last !== stats || !sites.length) return;
        this.sites = sites;
        if (!this.trap.isTop) return;
        this.show(stats, actions, rating, onEscape);
      });
    }
    const context = this.options.context;
    const site = this.sites.find((s) => s.id === context?.siteId);
    const model = debriefModel(
      stats,
      site,
      context?.store,
      this.photos?.photos,
      context?.primaryIds,
    );
    this.escape = onEscape === undefined ? () => this.hide() : onEscape;
    this.last = stats;
    const p = this.panel;
    p.replaceChildren();

    const place = context ? siteName(context.siteId) : (stats.landmarkName ?? 'The dive');
    p.append(el('h1', 'debrief-title', place));
    const summary = el('p', 'debrief-found');
    summary.append(
      el('span', 'debrief-depth', `${Math.round(stats.maxDepthM).toLocaleString('en-US')} m down`),
    );
    // Nobody keeps count at a grave.
    const memorial = !!site?.memorialNote || !!lineSite(context?.siteId)?.memorial;
    summary.append(el('span', undefined, diveTime(stats.elapsedS)));
    if (!memorial) summary.append(el('span', 'debrief-count', model.title));
    p.append(summary);
    if (stats.subtitle) p.append(el('p', 'debrief-cause', stats.subtitle));

    const pictured = model.finds.filter((find) => find.image);
    const others = model.finds.filter((find) => !find.image);
    if (pictured.length) {
      const finds = el('div', 'debrief-finds');
      finds.setAttribute('role', 'group');
      finds.setAttribute('aria-label', 'Seen on this dive');
      for (const find of pictured) {
        const tile = el('div', 'debrief-find');
        const img = el('img', 'debrief-thumb');
        img.src = find.image!;
        img.alt = '';
        tile.append(img, el('span', 'debrief-find-name', find.name));
        finds.append(tile);
      }
      p.append(finds);
    }
    if (others.length)
      p.append(
        el(
          'p',
          'debrief-also',
          `${pictured.length ? 'Also seen' : 'Seen'}: ${others.map((o) => o.name).join(', ')}`,
        ),
      );
    if (model.fact) p.append(el('p', 'debrief-fact', model.fact));

    const next = context ? nextSiteAfter(context.siteId, new Progress()) : null;
    const list = actions ?? [
      ...(next
        ? [
            {
              id: 'next-dive',
              siteId: next,
              label: `Next dive: ${siteName(next)}`,
              primary: true,
              run: () => {
                window.location.href = missionUrl(window.location.href, next);
              },
            },
          ]
        : [
            {
              id: 'dive-sites',
              label: 'All dives',
              primary: true,
              run: () => {
                window.location.href = './';
              },
            },
          ]),
      ...(next
        ? [
            {
              id: 'dive-sites',
              label: 'All dives',
              run: () => {
                window.location.href = './';
              },
            },
          ]
        : []),
      { id: 'keep-exploring', label: 'Keep exploring', run: () => this.hide() },
      {
        id: 'dive-again',
        label: 'Dive again',
        primary: false,
        run: () => {
          if (this.options.onDiveAgain) this.options.onDiveAgain();
          else window.location.reload();
        },
      },
      { id: 'journal', label: 'Journal', run: () => this.options.onFieldGuide?.() },
    ];
    const primary = primaryDebriefAction(list);
    const mk = (label: string, cls: string, run: () => void, id: string): HTMLButtonElement => {
      const b = el('button', cls, label);
      b.type = 'button';
      b.dataset.action = id;
      b.addEventListener('click', run);
      return b;
    };
    const onward = el('div', 'debrief-next');
    const primaryButton = primary
      ? mk(primary.label, 'debrief-btn is-primary', () => primary.run(), primary.id)
      : null;
    if (primaryButton) onward.append(primaryButton);
    const hook = primary?.id === 'next-dive' ? siteHook(primary.siteId) : null;
    if (hook) onward.append(el('p', 'debrief-hook', hook));
    const order = ['dive-sites', 'keep-exploring', 'dive-again', 'journal'];
    const rest = list.filter((a) => a !== primary);
    rest.sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id));
    const more = el('div', 'debrief-more');
    for (const a of rest) more.append(mk(a.label, 'debrief-btn', () => a.run(), a.id));
    p.append(onward, more);
    if (context) {
      const dive: CardDive = {
        siteId: context.siteId,
        name: place,
        depthM: stats.maxDepthM,
        seconds: stats.elapsedS,
        found: memorial ? null : model.counts,
        names: new Map(stats.discoveries.map((d) => [d.poiId, d.name])),
      };
      const share = el('figure', 'debrief-share');
      const picture = el('img');
      picture.alt = `Your dive at ${place}: a photograph and the course of the dive`;
      picture.width = 1200;
      picture.height = 630;
      share.append(
        picture,
        mk(
          'Share this picture',
          'debrief-btn',
          () => void shareDive(dive, this.card?.blob),
          'share',
        ),
      );
      p.append(share);
      // Drawn ahead, so a phone's share sheet opens inside the tap that asked for it.
      void drawCard(dive).then((blob) => {
        if (!blob || this.last !== stats || !picture.isConnected) return;
        this.dropCard();
        this.card = { blob, url: URL.createObjectURL(blob) };
        picture.src = this.card.url;
        share.classList.add('is-drawn');
      });
    }

    this.trap.show();
    primaryButton?.focus?.();
    // Returning from Keep exploring creates a new summary in the same panel.
    this.root.scrollTop = 0;
  }

  hide(): void {
    this.trap.hide();
    this.dropCard();
  }

  private dropCard(): void {
    if (this.card) URL.revokeObjectURL(this.card.url);
    this.card = null;
  }

  dispose(): void {
    this.trap.dispose();
    this.dropCard();
    this.last = null;
    this.root.remove();
  }
}
