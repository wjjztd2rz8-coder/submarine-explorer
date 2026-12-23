import type { Progress } from './Progress.js';
import type { ProgressRecord } from '../core/Save.js';
import { loadJournalSites, type JournalSite, type DiscoveryReader } from './JournalData.js';

/** A guided introduction, followed by contrasting terrain and wreck dives. */
export const TOUR_ORDER = [
  'titanic',
  'lost-city',
  'great-blue-hole',
  'beebe-vent-field',
  'monterey-canyon',
  'endurance',
  'kamaehuakanaloa',
  'hudson-canyon',
  'challenger-deep',
  'bismarck',
  'axial-seamount-ashes',
  'blake-plateau-corals',
  'hunga-tonga-caldera',
] as const;
/** What each place is called on the Line, in the Fall and between dives. */
export const SITE_NAMES: Record<(typeof TOUR_ORDER)[number], string> = {
  titanic: 'Titanic',
  'lost-city': 'Lost City',
  'great-blue-hole': 'Great Blue Hole',
  'beebe-vent-field': 'Beebe Vents',
  'monterey-canyon': 'Monterey Canyon',
  endurance: 'Endurance',
  kamaehuakanaloa: 'Kamaʻehuakanaloa',
  'hudson-canyon': 'Hudson Canyon',
  'challenger-deep': 'Challenger Deep',
  bismarck: 'Bismarck',
  'axial-seamount-ashes': 'Axial Seamount',
  'blake-plateau-corals': 'Blake Plateau',
  'hunga-tonga-caldera': 'Hunga Tonga',
};
export function siteName(id: string): string {
  return (SITE_NAMES as Record<string, string>)[id] ?? id.replaceAll('-', ' ');
}
/** One plain line per site: what you will see, so the next dive has a reason. Claims come from each site's guide. */
export const SITE_HOOKS: Record<(typeof TOUR_ORDER)[number], string> = {
  titanic: "Drop 3.8 km into the North Atlantic, where Titanic's broken halves rest 600 m apart.",
  'lost-city': 'White carbonate towers rise 60 m from mantle rock, built without a trace of magma.',
  'great-blue-hole':
    'Drop through a turquoise reef into a 125 m flooded ice-age cave with no oxygen at the bottom.',
  'beebe-vent-field':
    'Five kilometres down, 400 °C chimneys vent water too squeezed to boil, beside swarming shrimp.',
  'monterey-canyon':
    'A Grand Canyon-sized gorge starts off a California beach, scoured by underwater avalanches.',
  endurance:
    "Shackleton's wooden ship sits upright 3 km under Antarctic ice, her wheel still standing.",
  kamaehuakanaloa:
    "Descend into Pele's Pit, a collapsed crater atop Hawai'i's youngest undersea volcano.",
  'hudson-canyon':
    'Follow the drowned Hudson River off New York down rocky walls hung with cold-water corals.',
  'challenger-deep':
    'Fall nearly eleven kilometres to the deepest known seafloor, under a thousand atmospheres.',
  bismarck:
    'A 251 m battleship sits upright on an extinct volcano, her gun turrets fallen clean away.',
  'axial-seamount-ashes':
    "Live cables wire Oregon's most active volcano, where tube worms crowd scalding black smokers.",
  'blake-plateau-corals':
    'Cross the largest known deep-sea coral reef, tens of thousands of coral hills in the dark.',
  'hunga-tonga-caldera':
    "Dive Hunga Tonga's shallow caldera as it was before the 2022 eruption dropped it to 850 m.",
};
export function siteHook(id: string | undefined): string | null {
  return (id && (SITE_HOOKS as Record<string, string>)[id]) || null;
}
/** Guide entries about each site's landmarks, excluding survey transects and surrounding terrain.
 * Geologic sites retain the features that define the destination itself.
 */
export const SITE_LANDMARK_ENTRIES: Record<(typeof TOUR_ORDER)[number], readonly string[]> = {
  titanic: [
    'bow',
    'stern',
    'debris-coal',
    'missing-piece',
    'boilers',
    'debris-field',
    'big-piece',
    'memorial',
  ],
  'lost-city': ['poseidon', 'beehive', 'imax-tower', 'microbial-mat'],
  'great-blue-hole': ['the-hole', 'lower-water', 'eastern-gallery'],
  'beebe-vent-field': ['vents', 'shrimp', 'sulfide-mounds'],
  'monterey-canyon': ['canyon-head', 'upper-canyon', 'mars-node'],
  endurance: ['wreck-hull', 'stern-nameplate', 'helm-and-life', 'structural-damage'],
  kamaehuakanaloa: ['vents', 'hiolo-south', 'peles-pit'],
  'hudson-canyon': ['canyon-wall', 'sanctuary'],
  'challenger-deep': ['hadal-life', 'three-pools', 'eastern-pool'],
  bismarck: ['wreck-hull', 'turret-debris', 'sinking-and-debate', 'memorial'],
  'axial-seamount-ashes': ['mushroom-chimney', 'mushroom-inferno', 'minor-chimneys', 'vent-life'],
  'blake-plateau-corals': ['mound-field', 'coral-thicket', 'second-mound'],
  'hunga-tonga-caldera': ['rim-wall', 'caldera-floor'],
};

/** Only fixed POI-linked guide entries may supply a debrief fact. */
export function siteLandmarkEntries(site: JournalSite): JournalSite['entries'] {
  const ids = (SITE_LANDMARK_ENTRIES as Record<string, readonly string[]>)[site.id] ?? [];
  return site.entries.filter(
    (entry) => entry.kind === 'poi' && !!entry.guide && ids.includes(entry.id),
  );
}

export type TourProgress =
  | (Pick<Progress, 'rating'> & Partial<Pick<Progress, 'snapshot'>>)
  | (Pick<ProgressRecord, 'ratings'> & Partial<Pick<ProgressRecord, 'awarded'>>);
export function siteComplete(id: string, progress: TourProgress): boolean {
  const awarded = 'rating' in progress ? progress.snapshot?.().awarded : progress.awarded;
  return (
    ('rating' in progress ? progress.rating(id) : (progress.ratings[id] ?? 0)) > 0 ||
    !!awarded?.includes(`primary:${id}`)
  );
}
export function nextSite(progress: TourProgress): string | null {
  return TOUR_ORDER.find((id) => !siteComplete(id, progress)) ?? null;
}
export function nextSiteAfter(siteId: string, progress: TourProgress): string | null {
  const start = TOUR_ORDER.findIndex((id) => id === siteId);
  for (let offset = 1; offset <= TOUR_ORDER.length; offset++) {
    const id = TOUR_ORDER[(start + offset) % TOUR_ORDER.length];
    if (id !== siteId && !siteComplete(id, progress)) return id;
  }
  return null;
}
/** Count fixed, Journal-linked POIs, once each; species and game additions are separate. */
export function siteFinds(
  site: JournalSite,
  store: DiscoveryReader,
): { found: number; total: number } {
  const ids = new Set(
    site.entries
      .filter((e) => e.kind === 'poi')
      .flatMap((e) => e.poiIds)
      .filter((id) => !id.includes(':')),
  );
  return {
    total: ids.size,
    found: [...ids].filter((id) => store.isDiscovered(site.id, id)).length,
  };
}
let journal: Promise<JournalSite[]> | undefined;
export function tourJournal(): Promise<JournalSite[]> {
  return (journal ??= loadJournalSites());
}
