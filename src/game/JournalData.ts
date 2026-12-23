/**
 * The Journal's content model (D-FLOW, plan/PHASE-D-CONTRACTS.md §4): one
 * site per mission folder, each with entries for the site, its POIs and its
 * survey species, derived from `landmarks.json`, `guide.json`, `pois.json`
 * and `species.json`. Pure TS apart from the loaders; the DOM lives in
 * `ui/Journal.ts`.
 *
 * Unlocks read the discovery store (`subexplorer.discoveries.v1`, unchanged):
 * - a site unlocks when any of its targets or wildlife has been scanned;
 * - a POI entry unlocks when a POI that points at it has been scanned;
 * - a site-level guide entry (no POI points at it) unlocks with the site;
 * - a species unlocks only through a documented linkage: a POI entry whose
 *   text names the species. Species with no linkage stay spoiler-only until a
 *   future encounter system.
 */

import { MOMENT_NOTES } from './moments/notes.js';
import { eventKinds, type ExploreEventKind } from './Events.js';
import { loadSecrets, secretDiscoveryId, type SampleDef, type SecretDef } from './Secrets.js';
import { contentUrl, fetchContentJson, isSafeLandmarkId, type FetchJson } from './ContentPath.js';
import {
  buildGuideEntries,
  entryIdForPoi,
  loadGuide,
  safeUrl,
  type GuideDoc,
  type GuideEntry,
  type GuidePoi,
  type GuideSource,
} from './Guide.js';
import {
  MISSION_INDEX_URL,
  parseMissionIndex,
  parseMission,
  type MissionBriefing,
} from './Mission.js';
import { loadPois, type PoiDef } from './Pois.js';
import { loadSpecies, type SpeciesDoc, type SpeciesRecord } from './Species.js';
import { publicUrl } from '../util/publicUrl.js';
import { SPECIES_BY_ID } from '../world/life/catalogue.js';
import { loadLifeDoc } from '../world/life/tables.js';
import type { LifeDoc, LifeJournalEntry, SpeciesDef } from '../world/life/types.js';

/** Persisted by witnessing, with the same idempotent reward identity as events. */
export const eventDiscoveryId = (kind: ExploreEventKind): string => `event:${kind}`;

/** Sources already cited in docs/research/sites.md; staged encounters are recreations. */
export const EVENT_SIGHTINGS: Record<ExploreEventKind, GuideEntry> = {
  plume: {
    id: 'event:plume',
    title: 'Sighting: Vent plume',
    paragraphs: [
      'Warm, mineral-rich vent fluid rises because it is less dense than the surrounding cold seawater. Mixing with seawater can cause minerals to precipitate into tiny particles.',
    ],
    facts: [],
    reconstruction: true,
    sources: [
      {
        title: 'Mid-Cayman hydrothermal vents — discovery study',
        url: 'https://www.nature.com/articles/ncomms1636',
      },
    ],
  },
  turbidity: {
    id: 'event:turbidity',
    title: 'Sighting: Silt cloud',
    paragraphs: [
      'Suspended sediment makes water denser, so a turbidity current can flow downslope along the seabed. These flows carry sand and mud through submarine canyons.',
    ],
    facts: [],
    reconstruction: true,
    sources: [
      {
        title: 'MBARI — observations inside an underwater landslide',
        url: 'https://www.mbari.org/news/high-tech-smart-boulders-give-the-first-look-from-inside-an-underwater-landslide/',
      },
    ],
  },
  whale: {
    id: 'event:whale',
    title: 'Sighting: Whale passing',
    paragraphs: [
      'Submarine canyon waters provide habitat and feeding grounds for whales. Whales breathe air and return to the surface between dives.',
    ],
    facts: [],
    reconstruction: true,
    sources: [
      {
        title: 'NOAA — Hudson Canyon sanctuary overview',
        url: 'https://sanctuaries.noaa.gov/hudson-canyon/',
      },
    ],
  },
};

/** The id a scanned animal is stored under in the discovery store (`<site>/life:<species>`). */
export const lifeDiscoveryId = (speciesId: string): string => `life:${speciesId}`;

type JournalEntryKind = 'site' | 'poi' | 'species' | 'life' | 'secret';

export interface JournalEntry {
  /** Unique across the Journal: `<site>/<kind>/<id>`. */
  key: string;
  siteId: string;
  kind: JournalEntryKind;
  /** Guide entry id, or the scientific name for a species. */
  id: string;
  title: string;
  guide?: GuideEntry;
  species?: SpeciesRecord;
  /** POIs whose scan unlocks this entry (POI entries only). */
  poiIds: string[];
  /** Species only: POI entries whose text names this species. */
  linkedEntryIds: string[];
  /** A POI entry for a recreated object (`reconstruction: true` in pois.json). */
  recreation: boolean;
  /** Wildlife only: the animal and its Journal text. */
  life?: { def: SpeciesDef; info: LifeJournalEntry; rare: boolean };
}

/** One provenance tag; staged encounters do not establish a local survey record. */
export function journalEntryTag(entry: JournalEntry): 'Game addition' | 'Recreation' | null {
  if (entry.kind === 'secret' || entry.kind === 'life') return 'Game addition';
  return entry.recreation ? 'Recreation' : null;
}

/** What `landmarks.json` says about a site. */
interface CatalogueInfo {
  name: string;
  region: string;
  depthM: number | null;
  summary: string;
  facts: string[];
  links: GuideSource[];
}

export interface JournalSite {
  id: string;
  name: string;
  region: string;
  depthM: number | null;
  summary: string;
  facts: string[];
  /** Catalogue references for the site page. */
  links: GuideSource[];
  memorialNote?: string;
  missionTitle?: string;
  /** The verified mission overview, retained even before the first scan. */
  briefing?: MissionBriefing;
  /** Site-level entries, then POI entries (file order), then species (most records first). */
  entries: JournalEntry[];
  /** Every POI id at the site: any of them scanned unlocks the site page. */
  poiIds: string[];
  species: SpeciesDoc | null;
}

/** `(landmark, poi) -> scanned before` (DiscoveryStore satisfies it). */
export interface DiscoveryReader {
  isDiscovered(landmarkId: string, poiId: string): boolean;
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' && v.trim() ? v.trim() : '');

/** Parse `data/landmarks.json` into the site page fields, keyed by id. */
export function parseJournalCatalogue(doc: unknown): Map<string, CatalogueInfo> {
  const list = Array.isArray(doc)
    ? doc
    : isObj(doc) && Array.isArray(doc.landmarks)
      ? doc.landmarks
      : [];
  const out = new Map<string, CatalogueInfo>();
  for (const raw of list) {
    if (!isObj(raw)) continue;
    const id = str(raw.id);
    if (!id || out.has(id)) continue;
    const depth =
      typeof raw.depth_m === 'number' && Number.isFinite(raw.depth_m) ? raw.depth_m : null;
    const links: GuideSource[] = [];
    const rawLinks = Array.isArray(raw.external_links) ? raw.external_links : [];
    for (const l of rawLinks) {
      const url = safeUrl(l);
      if (url && !links.some((x) => x.url === url)) links.push({ title: url, url });
    }
    out.set(id, {
      name: str(raw.name) || id,
      region: str(raw.region),
      depthM: depth === null ? null : Math.abs(depth),
      summary: str(raw.summary),
      facts: Array.isArray(raw.facts) ? raw.facts.map(str).filter(Boolean) : [],
      links,
    });
  }
  return out;
}

function escapeRe(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Searchable text of a guide entry (title, paragraphs, facts). */
function entryText(e: GuideEntry): string {
  return [e.title, ...e.paragraphs, ...e.facts.map((f) => `${f.label} ${f.value}`)].join('\n');
}

interface JournalSiteInput {
  id: string;
  catalogue?: CatalogueInfo;
  missionTitle?: string;
  briefing?: MissionBriefing;
  guide: GuideDoc | null;
  pois: PoiDef[];
  species: SpeciesDoc | null;
  /** The marine-life tables and texts; wildlife entries come from the site's table. */
  life?: LifeDoc | null;
  secrets?: SecretDef[];
  samples?: SampleDef[];
}

/** Wildlife entries for a site: every animal its spawn table can show, rare appearance included. */
function lifeEntries(siteId: string, doc: LifeDoc | null): JournalEntry[] {
  const table = doc?.sites[siteId];
  if (!doc || !table) return [];
  const out: JournalEntry[] = [];
  const seen = new Set<string>();
  const add = (speciesId: string, rare: boolean): void => {
    const def = SPECIES_BY_ID.get(speciesId);
    const info = doc.species[speciesId];
    if (!def || !info || seen.has(speciesId)) return;
    seen.add(speciesId);
    out.push({
      key: `${siteId}/life/${speciesId}`,
      siteId,
      kind: 'life',
      id: speciesId,
      title: def.common,
      poiIds: [],
      linkedEntryIds: [],
      recreation: false,
      life: { def, info, rare },
    });
  };
  for (const row of table.spawns) add(row.species, false);
  if (table.rare) add(table.rare.species, true);
  return out;
}

/** Build one site's entries from its content files. */
export function buildJournalSite(input: JournalSiteInput): JournalSite {
  const { id, catalogue, guide, pois } = input;
  const guidePois: GuidePoi[] = pois.map((p) => ({
    id: p.id,
    name: p.name,
    kind: p.kind,
    guideEntry: p.guide_entry ?? null,
    def: p,
  }));
  const guideEntries = buildGuideEntries(guide, guidePois);
  const siteEntries: JournalEntry[] = [];
  const poiEntries: JournalEntry[] = [];
  for (const g of guideEntries) {
    const linked = guidePois.filter((p) => entryIdForPoi(p, guideEntries) === g.id);
    const kind: JournalEntryKind = linked.length ? 'poi' : 'site';
    const entry: JournalEntry = {
      key: `${id}/${kind}/${g.id}`,
      siteId: id,
      kind,
      id: g.id,
      title: g.title,
      guide: g,
      poiIds: linked.map((p) => p.id),
      linkedEntryIds: [],
      recreation: linked.some((p) => p.def.reconstruction === true) || g.reconstruction === true,
    };
    (kind === 'poi' ? poiEntries : siteEntries).push(entry);
  }
  const speciesEntries: JournalEntry[] = (input.species?.species ?? []).map((rec) => {
    const re = new RegExp(`(^|[^A-Za-z])${escapeRe(rec.scientificName)}([^A-Za-z]|$)`, 'i');
    return {
      key: `${id}/species/${rec.scientificName}`,
      siteId: id,
      kind: 'species',
      id: rec.scientificName,
      title: rec.commonName ?? rec.scientificName,
      species: rec,
      poiIds: [],
      linkedEntryIds: poiEntries
        .filter((e) => e.guide && re.test(entryText(e.guide)))
        .map((e) => e.id),
      recreation: false,
    };
  });
  const wildlife = lifeEntries(id, input.life ?? null);
  // Use the existing explained-entry surface; Journal layout stays unchanged.
  const staged = eventKinds(id).map((kind) => EVENT_SIGHTINGS[kind]);
  if (MOMENT_NOTES[id]) staged.push(MOMENT_NOTES[id]);
  const sightings: JournalEntry[] = staged.map((guide) => {
    return {
      key: `${id}/poi/${guide.id}`,
      siteId: id,
      kind: 'poi',
      id: guide.id,
      title: guide.title,
      poiIds: [guide.id],
      linkedEntryIds: [],
      recreation: true,
      guide,
    };
  });
  const secrets: JournalEntry[] = (input.secrets ?? []).map((d) => ({
    key: `${id}/secret/${d.id}`,
    siteId: id,
    kind: 'secret',
    id: d.id,
    title: d.name,
    poiIds: [secretDiscoveryId(d.id)],
    linkedEntryIds: [],
    recreation: false,
    guide: {
      id: d.id,
      title: d.name,
      paragraphs: [d.text],
      facts: [],
      reconstruction: false,
      sources: [],
    },
  }));
  const samples: JournalEntry[] = (input.samples ?? []).map((d) => ({
    key: `${id}/sample/${d.id}`,
    siteId: id,
    kind: 'secret',
    id: `sample:${d.id}`,
    title: d.name,
    poiIds: [`sample:${d.id}`],
    linkedEntryIds: [],
    recreation: false,
    guide: {
      id: `sample:${d.id}`,
      title: d.name,
      paragraphs: ['Logged during a dive.'],
      facts: [],
      sources: [],
      reconstruction: false,
    },
  }));
  const site: JournalSite = {
    id,
    name: guide?.title ?? catalogue?.name ?? input.missionTitle ?? id,
    region: catalogue?.region ?? '',
    depthM: catalogue?.depthM ?? null,
    summary: catalogue?.summary ?? '',
    facts: catalogue?.facts ?? [],
    links: catalogue?.links ?? [],
    entries: [
      ...siteEntries,
      ...poiEntries,
      ...speciesEntries,
      ...wildlife,
      ...secrets,
      ...samples,
      ...sightings,
    ],
    poiIds: [...pois.map((p) => p.id), ...sightings.flatMap((e) => e.poiIds)],
    species: input.species,
  };
  if (guide?.memorial_note) site.memorialNote = guide.memorial_note;
  if (input.missionTitle) site.missionTitle = input.missionTitle;
  if (input.briefing) site.briefing = input.briefing;
  return site;
}

/** Any logged target or animal opens the site page containing its Journal entry. */
export function isSiteUnlocked(site: JournalSite, store: DiscoveryReader): boolean {
  return (
    site.poiIds.some((p) => store.isDiscovered(site.id, p)) ||
    site.entries.some(
      (e) =>
        (e.kind === 'secret' && e.poiIds.some((p) => store.isDiscovered(site.id, p))) ||
        (e.kind === 'life' && store.isDiscovered(site.id, lifeDiscoveryId(e.id))),
    )
  );
}

export function isEntryUnlocked(
  site: JournalSite,
  entry: JournalEntry,
  store: DiscoveryReader,
): boolean {
  if (entry.kind === 'site') return isSiteUnlocked(site, store);
  if (entry.kind === 'poi' || entry.kind === 'secret')
    return entry.poiIds.some((p) => store.isDiscovered(site.id, p));
  if (entry.kind === 'life') return store.isDiscovered(site.id, lifeDiscoveryId(entry.id));
  return entry.linkedEntryIds.some((id) => {
    const e = site.entries.find((x) => x.kind === 'poi' && x.id === id);
    return !!e && e.poiIds.some((p) => store.isDiscovered(site.id, p));
  });
}

interface SiteProgress {
  /** Points of interest logged / total; automatic overview unlocks do not count. */
  logged: number;
  total: number;
  /** Species identified / total. */
  species: number;
  speciesTotal: number;
}

export function siteProgress(site: JournalSite, store: DiscoveryReader): SiteProgress {
  const out: SiteProgress = { logged: 0, total: 0, species: 0, speciesTotal: 0 };
  for (const e of site.entries) {
    const open = isEntryUnlocked(site, e, store);
    if (e.kind === 'species') {
      out.speciesTotal++;
      if (open) out.species++;
    } else if (e.kind === 'poi') {
      out.total++;
      if (open) out.logged++;
    }
  }
  return out;
}

/** Animals scanned / animals the site can show. */
export function wildlifeProgress(
  site: JournalSite,
  store: DiscoveryReader,
): { scanned: number; total: number } {
  let scanned = 0;
  let total = 0;
  for (const e of site.entries) {
    if (e.kind !== 'life') continue;
    total++;
    if (isEntryUnlocked(site, e, store)) scanned++;
  }
  return { scanned, total };
}

/** Fetch one site's content. Never throws; missing files are empty. */
export async function loadJournalSite(
  id: string,
  catalogue: Map<string, CatalogueInfo>,
  fetchFn?: FetchJson,
): Promise<JournalSite> {
  const quiet = (): void => {};
  const [guide, pois, species, mission, life, secrets] = await Promise.all([
    loadGuide(id, fetchFn),
    loadPois(id, fetchFn, quiet),
    loadSpecies(id, fetchFn, quiet),
    fetchContentJson(contentUrl(id, 'mission.json'), fetchFn),
    // The animals' texts load with the site only for the real game (a test fetch has none).
    fetchFn ? Promise.resolve(null) : loadLifeDoc(),
    loadSecrets(id, fetchFn),
  ]);
  const input: JournalSiteInput = {
    id,
    guide,
    pois,
    species,
    life,
    secrets: secrets.secrets,
    samples: secrets.samples,
  };
  const info = catalogue.get(id);
  if (info) input.catalogue = info;
  const title = isObj(mission) ? str(mission.title) : '';
  if (title) input.missionTitle = title;
  const missionDef = parseMission(mission, id, quiet);
  if (missionDef) input.briefing = missionDef.briefing;
  return buildJournalSite(input);
}

/** URL of the landmark catalogue. */
const JOURNAL_CATALOGUE_URL = publicUrl('/data/landmarks.json');

/**
 * Every site with a mission (index.json order), plus `extraIds` (the current
 * dive's content folder when it is not listed, e.g. the `_test` fixture).
 * `onSite` receives each ready site without waiting for the others.
 */
export async function loadJournalSites(
  extraIds: readonly string[] = [],
  fetchFn?: FetchJson,
  onSite?: (site: JournalSite) => void,
): Promise<JournalSite[]> {
  const [catDoc, indexDoc] = await Promise.all([
    fetchContentJson(JOURNAL_CATALOGUE_URL, fetchFn),
    fetchContentJson(MISSION_INDEX_URL, fetchFn),
  ]);
  const catalogue = parseJournalCatalogue(catDoc);
  const ids = parseMissionIndex(indexDoc);
  for (const id of extraIds) if (isSafeLandmarkId(id) && !ids.includes(id)) ids.push(id);
  return Promise.all(
    ids.map(async (id) => {
      const site = await loadJournalSite(id, catalogue, fetchFn);
      onSite?.(site);
      return site;
    }),
  );
}
