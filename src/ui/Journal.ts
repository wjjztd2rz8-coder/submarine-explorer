/**
 * The Journal: what the player has seen, as pictures. Three kinds of page on one dark sheet: the front
 * (places with finds as pictures, the rest as a list), a place (its finds as pictures), and a find (its
 * picture, its words, sources folded away). The same pages serve a desktop and a phone; the back button
 * goes one page up.
 *
 * Entries come from `game/JournalData.ts` and unlock from the persistent discovery store. Locked ones are
 * only counted, unless "Show what I have not found" is on. The front page says once what is survey data and
 * what is recreated; entries carry a small tag, and every one lists its sources.
 *
 * All content is untrusted JSON, so it is only ever assigned via textContent; URLs were already filtered
 * to http(s)/site-relative by Guide.ts.
 *
 * It keeps the FieldGuide surface Discovery drives, so `ui/FieldGuide.ts` re-exports this class.
 */

import { el } from './dom.js';

import type { GameEvents } from '../core/EventBus.js';
import {
  isEntryUnlocked,
  isSiteUnlocked,
  journalEntryTag,
  lifeDiscoveryId,
  loadJournalSites,
  siteProgress,
  type DiscoveryReader,
  type JournalEntry,
  type JournalSite,
} from '../game/JournalData.js';
import { lineSite } from '../descent/sites.js';
import { siteName as placeName, SITE_NAMES } from '../game/Tour.js';
import { fetchContentJson } from '../game/ContentPath.js';
import { formatDepthRange, OBIS_HOME_URL, obisTaxonUrl, type SpeciesDoc } from '../game/Species.js';
import { publicUrl } from '../util/publicUrl.js';
import { FocusTrap } from './FocusTrap.js';
import { aboutLists, dataCreditFor } from './journalAbout.js';
// --- D-PHOTO begin ---
import { PhotoGallery } from './PhotoGallery.js';
import { PHOTO_LIMIT, type Photo, type PhotoStore } from '../game/PhotoStore.js';
// --- D-PHOTO end ---

interface GuideEmitter {
  emit<K extends keyof GameEvents>(name: K, payload: GameEvents[K]): void;
}

/** The statement the front page makes once, instead of per-entry caveats. */
const JOURNAL_HONESTY =
  'Dives use real public seafloor maps. Recreation tags mark plausible landforms, wrecks, structures ' +
  'and scan markers based on published sources. Game addition tags mark secrets and staged animal ' +
  'encounters. Sonar echoes are slowed about 5 times so they can be heard as separate answers. ' +
  'Species lists use OBIS survey records: counts reflect sampling effort and recorded depths ' +
  'reflect sampled occurrences, rather than complete habitat limits.';

/** Draws animals and shows them close up (`app/systems/closeView.ts`). */
export interface AnimalHost {
  picture(id: string): Promise<HTMLCanvasElement | null>;
  open(id: string): void;
}

/** This many animals stand on the front page; the rest have a page of their own. */
const FRONT_ANIMALS = 6;

type View =
  | { kind: 'front' }
  | { kind: 'animals' }
  | { kind: 'photos' }
  | { kind: 'site'; siteId: string }
  | { kind: 'entry'; key: string; focus?: string };

/** Site and POI entries come from the guide (and fire `guide:opened`); species and wildlife do not. */
const isGuideEntry = (e: JournalEntry): boolean =>
  e.kind === 'site' || e.kind === 'poi' || e.kind === 'secret';

const NO_STORE: DiscoveryReader = { isDiscovered: () => false };

/** Entry groups on a site page, in reading order. */
const GROUPS: ReadonlyArray<readonly [label: string, kind: JournalEntry['kind']]> = [
  ['Landmarks', 'poi'],
  ['Species', 'species'],
  ['Hidden finds', 'secret'],
  ['The place', 'site'],
];

/** `data/tiles/index.json` -> tile id to data source (for the site's data credit). */
async function loadTileSources(): Promise<Map<string, string>> {
  const doc = await fetchContentJson(publicUrl('/data/tiles/index.json'));
  const out = new Map<string, string>();
  const tiles = (doc as { tiles?: unknown } | null)?.tiles;
  if (!Array.isArray(tiles)) return out;
  for (const t of tiles as Array<{ id?: unknown; source?: unknown }>) {
    if (typeof t?.id === 'string' && typeof t.source === 'string') out.set(t.id, t.source);
  }
  return out;
}

function link(url: string, text: string): HTMLAnchorElement {
  const a = el('a', undefined, text);
  a.href = url;
  a.target = '_blank';
  a.rel = 'noopener noreferrer';
  return a;
}

/** A reference link's text: its site, not the whole URL. */
function linkLabel(l: { title: string; url?: string }): string {
  if (l.title !== l.url || !l.url) return l.title;
  try {
    return new URL(l.url).hostname.replace(/^www\./, '');
  } catch {
    return l.title;
  }
}

/** As deep as home says it is. */
const metresDown = (s: JournalSite): number | null => lineSite(s.id)?.depthM ?? s.depthM;
const depthOf = (s: JournalSite): string =>
  metresDown(s) === null ? '' : `${Math.round(metresDown(s)!).toLocaleString('en-US')} m`;

export class Journal {
  readonly root: HTMLDivElement;
  private readonly backBtn: HTMLButtonElement;
  private readonly spoilerBtn: HTMLButtonElement;
  private readonly body: HTMLDivElement;
  private readonly page: HTMLDivElement;
  private readonly closeBtn: HTMLButtonElement;
  private readonly trap: FocusTrap;

  private store: DiscoveryReader = NO_STORE;
  private sites: JournalSite[] = [];
  private tileSources = new Map<string, string>();
  private loading: Promise<void> | null = null;
  private loaded = false;
  private showLoading = false;
  private loadingHint: ReturnType<typeof setTimeout> | undefined;
  private currentSiteId: string | null = null;
  private homeMode = false;
  private spoilers_ = false;
  private view: View = { kind: 'front' };
  private pendingFocus: string | null = null;
  private opened = false;
  // --- D-PHOTO begin ---
  private photos: PhotoStore | null = null;
  private photoGallery: PhotoGallery | null = null;
  // --- D-PHOTO end ---
  private animals: AnimalHost | null = null;

  constructor(
    private readonly bus: GuideEmitter | null = null,
    parent: HTMLElement = document.body,
  ) {
    // `field-guide` keeps the shell's stacking rules (styles.css, D-SHELL).
    this.root = el('div', 'field-guide journal');
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Journal');

    const header = el('div', 'jr-header');
    this.backBtn = el('button', 'jr-back');
    this.backBtn.type = 'button';
    this.backBtn.addEventListener('click', () => this.back());
    const close = el('button', 'jr-close', 'Close');
    close.type = 'button';
    close.setAttribute('aria-label', 'Close Journal');
    close.addEventListener('click', () => this.close());
    this.closeBtn = close;
    header.append(this.backBtn, close);

    this.spoilerBtn = el('button', 'jr-link jr-spoilers');
    this.spoilerBtn.type = 'button';
    this.spoilerBtn.addEventListener('click', () => this.setSpoilers(!this.spoilers_));

    this.body = el('div', 'jr-body');
    this.body.tabIndex = -1;
    this.body.setAttribute('role', 'region');
    this.body.setAttribute('aria-label', 'Journal page');
    this.page = el('div', 'jr-page');
    this.body.append(this.page);
    this.root.append(header, this.body);
    parent.appendChild(this.root);
    this.trap = new FocusTrap(this.root, { onEscape: () => this.close() });
  }

  get isOpen(): boolean {
    return this.trap.active;
  }

  get isTop(): boolean {
    return this.trap.isTop;
  }

  get spoilers(): boolean {
    return this.spoilers_;
  }

  /** The guide entry id on screen when it belongs to the current dive's site, else null. */
  get selectedId(): string | null {
    const e = this.view.kind === 'entry' ? this.entryByKey(this.view.key) : null;
    return e && e.siteId === this.currentSiteId && isGuideEntry(e) ? e.id : null;
  }

  /** What is on screen: 'front', a site id, or an entry key (for tests). */
  get viewKey(): string {
    const v = this.view;
    return v.kind === 'front' || v.kind === 'photos' || v.kind === 'animals'
      ? v.kind
      : v.kind === 'site'
        ? v.siteId
        : v.key;
  }

  // --- D-PHOTO begin ---
  setPhotoGallery(store: PhotoStore, gallery: PhotoGallery): void {
    this.photoGallery?.dispose();
    this.photos = store;
    this.photoGallery = gallery;
    this.refresh();
  }

  /** A place is called what home calls it; other tiles by the catalogue, or their id until it loads. */
  siteName(id: string): string {
    if (id in SITE_NAMES) return placeName(id);
    return (
      this.sites.find((site) => site.id === id)?.name ??
      id
        .replace(/[-_]+/g, ' ')
        .trim()
        .replace(/\b\w/g, (c) => c.toUpperCase())
    );
  }
  // --- D-PHOTO end ---

  setAnimals(host: AnimalHost): void {
    this.animals = host;
    this.refresh();
  }

  /** The persistent discovery store the unlocks read. */
  setStore(store: DiscoveryReader): void {
    this.store = store;
    this.refresh();
  }

  /** The current dive's content folder (listed first, and the default page in a dive). */
  setCurrentSite(id: string | null): void {
    this.currentSiteId = id;
  }

  /** On the home screen the Journal opens on its front page. */
  setHomeMode(home: boolean): void {
    this.homeMode = home;
  }

  setSpoilers(on: boolean): void {
    this.spoilers_ = on;
    this.refresh();
  }

  /** Discovery's current-site content. The Journal loads its own; this only refreshes. */
  setContent(): void {
    this.refresh();
  }

  /** Species arrive with the site content; kept for the FieldGuide surface. */
  setSpecies(_doc: SpeciesDoc | null): void {
    this.refresh();
  }

  /** Re-read unlock state (after a discovery). */
  refresh(): void {
    if (this.isOpen) this.render();
  }

  /** Next open shows this current-site guide id or relative entry key (e.g. life/ray). */
  focus(entryId: string): void {
    this.pendingFocus = entryId;
  }

  setFooter(text: string): void {
    this.closeBtn.title = text;
  }

  /** Load once, publishing the current site before the full catalogue settles. */
  load(): Promise<void> {
    this.loading ??= Promise.all([
      loadJournalSites(this.currentSiteId ? [this.currentSiteId] : [], undefined, (site) => {
        // A slow file at another site must not hide this dive's ready entries.
        if (site.id === this.currentSiteId) {
          this.sites = [site];
          this.refresh();
        }
      }),
      loadTileSources(),
    ]).then(([sites, sources]) => {
      this.sites = sites;
      this.tileSources = sources;
      this.loaded = true;
      this.refresh();
    });
    return this.loading;
  }

  /**
   * Open on an explicit `entryId`, or the front page from Home. During a dive,
   * prefer the entry a scan just logged, then the current site's page.
   */
  open(entryId?: string): void {
    const focus = entryId ?? (this.homeMode ? null : this.pendingFocus);
    this.pendingFocus = null;
    const site = this.currentSiteId;
    if (focus && site) {
      this.view = { kind: 'entry', key: `${site}/poi/${focus}`, focus };
      this.resolveFocus();
    } else if (this.homeMode || !site) {
      this.view = { kind: 'front' };
    } else if (!this.opened || this.view.kind === 'front') {
      this.view = { kind: 'site', siteId: site };
    }
    this.opened = true;
    this.showLoading = false;
    clearTimeout(this.loadingHint);
    // Reveal the scroll container before rendering/resetting its scroll position.
    if (!this.trap.active && typeof document !== 'undefined') document.exitPointerLock?.();
    this.trap.show();
    this.render();
    // A newly focused scan must start at its heading, not the previous entry's scroll.
    this.body.scrollTop = 0;
    // Fast cached reads need no loading message. Slow reads keep the same page.
    const hint = (this.loadingHint = setTimeout(() => {
      this.showLoading = true;
      this.refresh();
    }, 200));
    void this.load().then(() => {
      clearTimeout(hint);
      this.resolveFocus();
      this.refresh();
    });
  }

  close(): void {
    clearTimeout(this.loadingHint);
    this.trap.hide();
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else this.open();
  }

  /** Show the front page, a site page (site id) or an entry (entry key). */
  show(target: 'front' | string): void {
    if (target === 'front') this.view = { kind: 'front' };
    else if (target === 'photos' || target === 'animals') this.view = { kind: target };
    else if (this.sites.some((s) => s.id === target)) this.view = { kind: 'site', siteId: target };
    else this.view = { kind: 'entry', key: target };
    this.render();
    this.announce();
    this.body.scrollTop = 0;
  }

  /** One level up: an entry to its site, a site or the photos to the front page. */
  private back(): void {
    const v = this.view;
    const entry = v.kind === 'entry' ? this.entryByKey(v.key) : null;
    this.show(entry ? entry.siteId : 'front');
    this.body.focus({ preventScroll: true });
  }

  /** Scans supply either a guide id or a relative key for wildlife and other finds. */
  private fixEntryKey(siteId: string, id: string): void {
    const site = this.sites.find((s) => s.id === siteId);
    const e = site?.entries.find(
      (x) => x.key === `${siteId}/${id}` || (isGuideEntry(x) && x.id === id),
    );
    if (e) {
      this.view = { kind: 'entry', key: e.key };
    }
  }

  /**
   * A focused scan resolves to its entry once that site's content is present.
   * Any later show/back replaces the view, which drops the pending focus.
   */
  private resolveFocus(): void {
    const v = this.view;
    if (v.kind === 'entry' && v.focus && this.currentSiteId)
      this.fixEntryKey(this.currentSiteId, v.focus);
  }

  private entryByKey(key: string): JournalEntry | null {
    for (const s of this.sites) {
      const e = s.entries.find((x) => x.key === key);
      if (e) return e;
    }
    return null;
  }

  private announce(): void {
    const e = this.view.kind === 'entry' ? this.entryByKey(this.view.key) : null;
    if (!e || !isGuideEntry(e) || e.siteId !== this.currentSiteId) return;
    const site = this.sites.find((s) => s.id === e.siteId);
    if (site && isEntryUnlocked(site, e, this.store)) {
      this.bus?.emit('guide:opened', { entryId: e.id });
    }
  }

  /** Current site first during a dive, then the mission index order. */
  private orderedSites(): JournalSite[] {
    if (this.homeMode || !this.currentSiteId) return this.sites;
    const cur = this.sites.filter((s) => s.id === this.currentSiteId);
    return [...cur, ...this.sites.filter((s) => s.id !== this.currentSiteId)];
  }

  private render(): void {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const target = focused?.dataset.target;
    const inside = !!focused && this.root.contains(focused);
    this.renderContent();
    if (!inside || (focused?.isConnected && focused.getClientRects().length)) return;
    // A re-render replaced what had the focus: take its successor, else the page.
    const next = target
      ? this.trap.focusables().find((control) => control.dataset.target === target)
      : undefined;
    (next ?? this.body).focus({ preventScroll: true });
  }

  private renderContent(): void {
    this.resolveFocus();
    const sites = this.orderedSites();
    const v = this.view;
    const entry = v.kind === 'entry' ? this.entryByKey(v.key) : null;
    const siteId =
      v.kind === 'site'
        ? v.siteId
        : (entry?.siteId ?? (v.kind === 'entry' ? v.key.split('/')[0] : null));
    const site = sites.find((s) => s.id === siteId) ?? null;
    this.root.dataset.page = v.kind;
    this.backBtn.hidden = v.kind === 'front';
    this.backBtn.textContent = v.kind === 'entry' && siteId ? this.siteName(siteId) : 'Journal';
    this.backBtn.setAttribute('aria-label', `Back to ${this.backBtn.textContent}`);
    this.spoilerBtn.textContent = this.spoilers_
      ? 'Hide what I have not found'
      : 'Show what I have not found';
    this.spoilerBtn.setAttribute('aria-pressed', String(this.spoilers_));
    this.page.replaceChildren();
    this.renderBody(sites, site, entry);
  }

  private renderBody(
    sites: JournalSite[],
    site: JournalSite | null,
    entry: JournalEntry | null,
  ): void {
    const v = this.view;
    // --- D-PHOTO begin ---
    if (v.kind === 'photos' && this.photoGallery) {
      const list = this.photos?.photos ?? [];
      this.photoGallery.render(this.page, list, 'Photos');
      if (list.length)
        this.page.append(
          el(
            'p',
            'jr-small',
            `${list.length} kept. The newest ${PHOTO_LIMIT} stay in this browser.`,
          ),
        );
      return;
    }
    // --- D-PHOTO end ---
    if (!this.sites.length) {
      if (this.loaded || this.showLoading)
        this.page.append(
          el('p', 'jr-empty', this.loaded ? 'No Journal sites available.' : 'Loading the Journal…'),
        );
      return;
    }
    if (v.kind === 'animals') this.renderAnimals();
    else if (entry && site) this.renderEntry(site, entry);
    else if (site) this.renderSite(site);
    else this.renderFront(sites);
  }

  /** One group's rows: only entries the player has earned, unless spoilers are on. */
  private groupRows(site: JournalSite, list: JournalEntry[]): JournalEntry[] {
    return list.filter((e) => this.spoilers_ || isEntryUnlocked(site, e, this.store));
  }

  /** A picture with a name under it, or a name alone where there is no picture yet. */
  private tile(target: string, name: string, note: string, image?: string): HTMLButtonElement {
    const b = el('button', image ? 'jr-tile' : 'jr-row');
    b.type = 'button';
    b.dataset.target = target;
    if (image) {
      const img = el('img');
      img.src = image;
      img.alt = '';
      b.append(img);
    }
    b.append(el('span', 'jr-name', name));
    if (note) b.append(el('span', 'jr-note', note));
    b.addEventListener('click', () => this.show(target));
    return b;
  }

  private hasSeen = (e: JournalEntry): boolean =>
    this.sites.some(
      (s) =>
        (s.id === e.siteId || this.view.kind !== 'site') &&
        this.store.isDiscovered(s.id, lifeDiscoveryId(e.id)),
    );

  /** Every animal there is to meet, those met first; each once, however many places it lives in. */
  private allAnimals(): JournalEntry[] {
    const once = new Map<string, JournalEntry>();
    for (const site of this.sites)
      for (const e of site.entries) if (e.kind === 'life' && !once.has(e.id)) once.set(e.id, e);
    return [...once.values()].sort(
      (a, b) => Number(this.hasSeen(b)) - Number(this.hasSeen(a)) || a.title.localeCompare(b.title),
    );
  }

  /** Animals as pictures. One not met yet is only its outline, and has no name. */
  private animalGrid(list: readonly JournalEntry[]): HTMLElement {
    const grid = el('div', 'jr-animals');
    for (const e of list) {
      const seen = this.hasSeen(e);
      const named = seen || this.spoilers_;
      const cell = named ? el('button', 'jr-animal') : el('div', 'jr-animal');
      const frame = el('span', 'jr-animal-frame');
      cell.append(frame);
      if (named) cell.append(el('span', 'jr-name', e.title));
      else {
        // The outline says it; words under every one would only repeat.
        cell.classList.add('is-unmet');
        cell.setAttribute('role', 'img');
        cell.setAttribute('aria-label', 'An animal not met yet');
      }
      if (cell instanceof HTMLButtonElement) {
        cell.type = 'button';
        cell.dataset.target = e.key;
        cell.addEventListener('click', () => this.animals?.open(e.id));
        if (!seen) cell.append(el('span', 'jr-note', 'Not met yet'));
      }
      this.fillAnimal(frame, e.id);
      grid.append(cell);
    }
    return grid;
  }

  private fillAnimal(frame: HTMLElement, id: string): void {
    void this.animals?.picture(id).then((picture) => {
      if (!picture || !frame.isConnected) return;
      picture.setAttribute('aria-hidden', 'true');
      frame.append(picture);
    });
  }

  private animalCount(list: readonly JournalEntry[]): string {
    return `${list.filter(this.hasSeen).length} of ${list.length} met`;
  }

  private renderAnimals(): void {
    const list = this.allAnimals();
    this.page.append(
      el('h1', 'jr-title', 'Animals'),
      el('p', 'jr-meta', this.animalCount(list)),
      this.animalGrid(list),
    );
    const more = el('div', 'jr-links');
    more.append(this.spoilerBtn);
    this.page.append(more);
  }

  private renderFront(sites: JournalSite[]): void {
    const b = this.page;
    b.append(el('h1', 'jr-title', 'Journal'));
    const seen = sites.filter((s) => isSiteUnlocked(s, this.store));
    const rest = sites
      .filter((s) => !seen.includes(s))
      .sort((a, z) => (metresDown(a) ?? 0) - (metresDown(z) ?? 0));
    const finds = seen.reduce((n, s) => n + siteProgress(s, this.store).logged, 0);
    b.append(
      seen.length
        ? el(
            'p',
            'jr-meta',
            `${finds} ${finds === 1 ? 'find' : 'finds'} in ${seen.length} ${seen.length === 1 ? 'place' : 'places'}`,
          )
        : el('p', 'jr-lead', 'What you record on a dive is kept here, with its picture.'),
    );
    const note = (s: JournalSite): string => {
      // Nobody keeps count at a grave.
      if (s.memorialNote) return '';
      const { logged, total } = siteProgress(s, this.store);
      return `${logged} of ${total} found`;
    };
    const image = (s: JournalSite): string | undefined => this.sitePhoto(s.id)?.image;
    const tiles = el('div', 'jr-tiles');
    for (const s of seen)
      if (image(s)) tiles.append(this.tile(s.id, this.siteName(s.id), note(s), image(s)));
    if (tiles.childElementCount) b.append(tiles);
    const list = (heading: string, places: JournalSite[], line: (s: JournalSite) => string) => {
      if (!places.length) return;
      const rows = el('div', 'jr-rows');
      for (const s of places) rows.append(this.tile(s.id, this.siteName(s.id), line(s)));
      if (heading) b.append(el('h2', 'jr-heading', heading));
      b.append(rows);
    };
    list(
      '',
      seen.filter((s) => !image(s)),
      note,
    );
    const animals = this.allAnimals();
    if (this.animals && animals.some(this.hasSeen)) {
      const all = el('button', 'jr-link', `All animals (${this.animalCount(animals)})`);
      all.type = 'button';
      all.dataset.target = 'animals';
      all.addEventListener('click', () => this.show('animals'));
      b.append(
        el('h2', 'jr-heading', 'Animals'),
        this.animalGrid(animals.slice(0, FRONT_ANIMALS)),
        all,
      );
    }
    list(seen.length ? 'Still to visit' : 'Places to visit', rest, depthOf);
    const more = el('div', 'jr-links');
    if (this.photoGallery && this.photos?.photos.length) {
      const photos = el('button', 'jr-link', `All photos (${this.photos.photos.length})`);
      photos.type = 'button';
      photos.dataset.target = 'photos';
      photos.addEventListener('click', () => this.show('photos'));
      more.append(photos);
    }
    more.append(this.spoilerBtn);
    b.append(more, el('p', 'jr-small', JOURNAL_HONESTY));
  }

  private renderSite(site: JournalSite): void {
    const b = this.page;
    const unlocked = isSiteUnlocked(site, this.store);
    const open = unlocked || this.spoilers_;
    b.append(el('h1', 'jr-title', this.siteName(site.id)));
    const { logged, total } = siteProgress(site, this.store);
    const meta = [
      site.region,
      depthOf(site),
      unlocked && !site.memorialNote ? `${logged} of ${total} found` : '',
    ].filter(Boolean);
    const line = el('p', 'jr-meta');
    for (const text of meta) line.append(el('span', undefined, text));
    b.append(line);
    // The mission overview reads before the first scan; the catalogue text after.
    const summary = open ? site.summary || site.briefing?.summary : site.briefing?.summary;
    if (summary) b.append(el('p', 'jr-lead', summary));
    if (site.memorialNote) b.append(el('p', 'jr-memorial', site.memorialNote));

    if (open) this.renderFinds(site);
    else b.append(el('p', 'jr-meta', 'Nothing recorded here yet.'));
    const more = el('div', 'jr-links');
    more.append(this.spoilerBtn);
    b.append(more);
    this.renderAbout(site, open, summary ?? '', b);
    const credit = dataCreditFor(this.tileSources.get(site.id));
    if (credit) {
      const p = el('p', 'jr-credit', `${credit.label}: `);
      for (const [text, href] of credit.links) p.append(link(href, text));
      b.append(p);
    }
  }

  /** What was seen there: everything with a picture together, then the rest by name under quiet headings. */
  private renderFinds(site: JournalSite): void {
    const image = (e: JournalEntry): string | undefined => this.entryPhotos(site, e)[0]?.image;
    const shown = this.groupRows(site, site.entries).filter((e) => e.kind !== 'life');
    const pictured = shown.filter(image);
    if (pictured.length) {
      const tiles = el('div', 'jr-tiles');
      for (const e of pictured) tiles.append(this.tile(e.key, e.title, '', image(e)));
      this.page.append(tiles);
    }
    const animals = site.entries.filter((e) => e.kind === 'life');
    if (this.animals && animals.length) {
      animals.sort((a, z) => Number(this.hasSeen(z)) - Number(this.hasSeen(a)));
      this.page.append(el('h2', 'jr-heading', 'Animals'), this.animalGrid(animals));
    }
    for (const [label, kind] of GROUPS) {
      const list = shown.filter((e) => e.kind === kind && !pictured.includes(e));
      if (!list.length) continue;
      const rows = el('div', 'jr-rows');
      for (const e of list) {
        const found = isEntryUnlocked(site, e, this.store);
        const row = this.tile(e.key, e.title, found ? '' : 'Not found yet');
        row.classList.toggle('is-locked', !found);
        rows.append(row);
      }
      this.page.append(el('h2', 'jr-heading', label), rows);
    }
  }

  private disclosure(label: string): HTMLDetailsElement {
    const more = el('details', 'jr-site-more');
    const summary = el('summary', undefined, label);
    summary.setAttribute('aria-expanded', String(more.open));
    more.addEventListener('toggle', () => summary.setAttribute('aria-expanded', String(more.open)));
    more.append(summary);
    return more;
  }

  /** Facts, hazards and references: one collapsed disclosure, nothing said twice. */
  private renderAbout(
    site: JournalSite,
    catalogue: boolean,
    shown: string,
    into: HTMLElement,
  ): void {
    const { overview, facts, hazards } = aboutLists(site, catalogue, shown);
    const links = catalogue ? site.links : [];
    if (!overview && !facts.length && !hazards.length && !links.length) return;
    const more = this.disclosure('About this place');
    if (overview) more.append(el('p', 'jr-para', overview));
    for (const [title, items] of [
      ['Facts', facts],
      ['Hazards', hazards],
    ] as const) {
      if (!items.length) continue;
      more.append(el('h3', 'jr-heading', title));
      const list = el('ul', 'jr-facts-list');
      for (const item of items) list.append(el('li', undefined, item));
      more.append(list);
    }
    this.renderSources(
      links.map((l) => ({ ...l, title: linkLabel(l) })),
      more,
    );
    into.append(more);
  }

  /** A find: its picture beside its words, or the words alone. */
  private renderEntry(site: JournalSite, entry: JournalEntry): void {
    const open = isEntryUnlocked(site, entry, this.store);
    if (!open && !this.spoilers_) {
      this.page.append(
        el('h1', 'jr-title', 'Not found yet'),
        el(
          'p',
          'jr-lead',
          entry.kind === 'species'
            ? 'Record the place it lives in to name this species.'
            : 'Find it on a dive and record it.',
        ),
      );
      const more = el('div', 'jr-links');
      more.append(this.spoilerBtn);
      this.page.append(more);
      return;
    }
    const title = el('h1', 'jr-title', entry.title);
    if (entry.kind === 'species' && !entry.species?.commonName) title.classList.add('is-latin');
    const latin = entry.life?.def.scientific ?? entry.species?.scientificName;
    const meta = el('p', 'jr-meta');
    if (latin && latin !== entry.title) meta.append(el('i', undefined, latin));
    for (const text of [
      entry.life?.def.group ?? entry.species?.group,
      entry.life?.rare ? 'Rare sighting' : '',
      journalEntryTag(entry),
      open ? '' : 'Not found yet',
    ])
      if (text) meta.append(el('span', undefined, text));
    const spread = el('div', 'jr-spread');
    const words = el('div', 'jr-words');
    const picture = this.renderPicture(site, entry);
    if (picture) spread.append(picture);
    spread.append(words);
    this.page.append(title);
    if (meta.childElementCount) this.page.append(meta);
    this.page.append(spread);
    if (entry.life) this.renderLife(entry, words);
    else if (entry.species) this.renderSpecies(site, entry, words);
    else if (entry.guide) {
      const g = entry.guide;
      const [lead, ...rest] = g.paragraphs;
      if (lead) words.append(el('p', 'jr-lead', lead));
      for (const para of rest) words.append(el('p', 'jr-para', para));
      if (g.facts.length || g.sources.length) {
        const more = this.disclosure('Details and sources');
        if (g.facts.length) more.append(this.factsTable(g.facts.map((f) => [f.label, f.value])));
        this.renderSources(g.sources, more);
        words.append(more);
      }
    }
    this.renderEntryPhotos(site, entry);
  }

  /** The player's own picture of it first, else the guide's. */
  private renderPicture(site: JournalSite, entry: JournalEntry): HTMLElement | null {
    // The animal itself: a scan's own photo rarely shows more of it than a speck.
    if (entry.life && this.animals) {
      const box = el('div', 'jr-figure jr-animal-frame');
      this.fillAnimal(box, entry.id);
      return box;
    }
    const own = this.entryPhotos(site, entry)[0];
    const guide = entry.guide?.image;
    if (!own && !guide) return null;
    const fig = el('figure', 'jr-figure');
    const img = el('img');
    img.src = own?.image ?? guide!.url;
    img.alt = own ? (own.poiName ?? entry.title) : (guide!.alt ?? entry.title);
    fig.append(img);
    const credit = own ? '' : [guide!.credit, guide!.license].filter(Boolean).join(' · ');
    if (credit) fig.append(el('figcaption', undefined, credit));
    return fig;
  }

  // --- D-PHOTO begin ---
  /** Photos of this entry's place or animal, newest first. */
  private entryPhotos(site: JournalSite, entry: JournalEntry) {
    if ((entry.kind !== 'poi' && entry.kind !== 'life') || !this.photoGallery || !this.photos)
      return [];
    const ids = entry.kind === 'life' ? [lifeDiscoveryId(entry.id)] : entry.poiIds;
    return this.photos.photos.filter(
      (photo) => photo.siteId === site.id && photo.poiId !== null && ids.includes(photo.poiId),
    );
  }

  /** The picture that stands for a place: the newest find framed there, else any photo. */
  private sitePhoto(siteId: string): Photo | undefined {
    const here = this.photos?.photos.filter((p) => p.siteId === siteId) ?? [];
    return here.find((p) => p.framedReveal) ?? here[0];
  }

  /** The full set, when there is more than the hero to browse. */
  private renderEntryPhotos(site: JournalSite, entry: JournalEntry): void {
    const photos = this.entryPhotos(site, entry);
    // An animal's page leads with the animal, so even one photo of it is still to be shown.
    if (photos.length < (entry.kind === 'life' ? 1 : 2) || !this.photoGallery) return;
    const section = el('section', 'jr-entry-photos');
    this.page.append(section);
    this.photoGallery.render(
      section,
      photos,
      entry.kind === 'life' ? 'Photos of this animal' : 'Photos of this place',
    );
  }
  // --- D-PHOTO end ---

  /** A scanned animal: its text, a few facts and one source. */
  private renderLife(entry: JournalEntry, b: HTMLElement): void {
    const { info } = entry.life!;
    b.append(el('p', 'jr-lead', info.text));
    if (this.animals) {
      const look = el('button', 'jr-look', 'Look closer');
      look.type = 'button';
      look.dataset.target = `${entry.key}/look`;
      look.addEventListener('click', () => this.animals?.open(entry.id));
      b.append(look);
    }
    const more = this.disclosure('Details and sources');
    if (info.facts) more.append(this.factsTable(Object.entries(info.facts)));
    this.renderSources(
      [{ title: info.sourceTitle, ...(info.sourceUrl ? { url: info.sourceUrl } : {}) }],
      more,
    );
    b.append(more);
  }

  private renderSpecies(site: JournalSite, entry: JournalEntry, b: HTMLElement): void {
    const r = entry.species!;
    const rows: Array<[string, string]> = [];
    rows.push(['Survey records here', r.records.toLocaleString('en-US')]);
    rows.push(['Recorded depth', formatDepthRange(r.depthRange_m)]);
    b.append(this.factsTable(rows));
    const linked = entry.linkedEntryIds
      .map((id) => site.entries.find((e) => e.kind === 'poi' && e.id === id))
      .filter((e): e is JournalEntry => !!e);
    if (linked.length) {
      const p = el('p', 'jr-linked', 'Described in: ');
      linked.forEach((e, i) => {
        const a = el('button', 'jr-link', e.title);
        a.type = 'button';
        a.addEventListener('click', () => this.show(e.key));
        if (i) p.append(', ');
        p.append(a);
      });
      b.append(p);
    }
    const sources: Array<{ title: string; url?: string }> = [];
    const taxon = obisTaxonUrl(r);
    if (taxon) sources.push({ title: `OBIS taxon ${r.aphiaID}`, url: taxon });
    const doc = site.species;
    sources.push({
      title: doc?.source_url ? `${doc.source} occurrence query` : 'OBIS',
      url: doc?.source_url ?? OBIS_HOME_URL,
    });
    const more = this.disclosure('Details and sources');
    this.renderSources(sources, more);
    b.append(more);
  }

  private factsTable(rows: ReadonlyArray<readonly [string, string]>): HTMLTableElement {
    const table = el('table', 'jr-facts');
    for (const [k, v] of rows) {
      const tr = el('tr');
      tr.append(el('th', undefined, k), el('td', undefined, v));
      table.append(tr);
    }
    return table;
  }

  private renderSources(
    list: ReadonlyArray<{ title: string; url?: string }>,
    into: HTMLElement,
  ): void {
    if (!list.length) return;
    into.append(el('h3', 'jr-heading', 'Sources'));
    const ol = el('ol', 'jr-sources');
    for (const s of list) {
      const li = el('li');
      if (s.url) li.append(link(s.url, s.title));
      else li.textContent = s.title;
      ol.append(li);
    }
    into.append(ol);
  }

  dispose(): void {
    clearTimeout(this.loadingHint);
    this.photoGallery?.dispose();
    this.trap.dispose();
    this.root.remove();
  }
}
