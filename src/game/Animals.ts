/**
 * What the scan card, the close view and the Journal say about an animal.
 *
 * Facts and sources are in `data/life/life.json`. The short words written for these screens, and the
 * length the size picture is drawn at, are in `data/life/closeups.json`: anything missing there falls
 * back to life.json, and anything missing in both is left out.
 */

import { publicUrl } from '../util/publicUrl.js';
import { SPECIES_BY_ID } from '../world/life/catalogue.js';
import { loadLifeDoc } from '../world/life/tables.js';
import type { LifeJournalEntry } from '../world/life/types.js';
import { fetchContentJson, type FetchJson } from './ContentPath.js';

/** What the layout has room for (characters). */
export const CLOSEUP_LIMITS = { line: 70, fact: 110, facts: 3, depth: 40 } as const;

export interface CloseupCopy {
  /** One short line for the card after a scan. */
  line?: string;
  /** Two or three short facts; the first is set larger. */
  facts?: string[];
  /** Real length (m) the size picture is drawn at. */
  lengthM?: number;
  depth?: string;
}

/** Everything a page says about one animal; what is not known is absent. */
export interface AnimalWords {
  id: string;
  name: string;
  latin: string;
  line: string;
  facts: string[];
  /** As in "Length", "Up to about 5 m". */
  size?: { label: string; text: string; lengthM?: number };
  place?: { label: string; text: string };
  source?: { title: string; url: string };
}

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);
const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

export function parseCloseups(raw: unknown): Record<string, CloseupCopy> {
  const out: Record<string, CloseupCopy> = {};
  const species = isObj(raw) && isObj(raw.species) ? raw.species : {};
  for (const [id, v] of Object.entries(species)) {
    if (!isObj(v)) continue;
    const copy: CloseupCopy = {};
    if (str(v.line)) copy.line = str(v.line);
    if (str(v.depth)) copy.depth = str(v.depth);
    const facts = Array.isArray(v.facts) ? v.facts.map(str).filter(Boolean) : [];
    if (facts.length) copy.facts = facts.slice(0, CLOSEUP_LIMITS.facts);
    if (typeof v.lengthM === 'number' && v.lengthM > 0) copy.lengthM = v.lengthM;
    out[id] = copy;
  }
  return out;
}

/** Whole sentences from the start of a longer text, as many as the page has room for. */
function sentences(text: string): string[] {
  const all = text.match(/.+?[.!?]+(?=\s|$)/g)?.map((s) => s.trim()) ?? [];
  let room = CLOSEUP_LIMITS.fact * 2;
  return all.slice(0, CLOSEUP_LIMITS.facts).filter((s, i) => (room -= s.length) >= 0 || i === 0);
}

/** The first part of a recorded value: no asides, no provenance. */
const short = (text: string): string =>
  text
    .split(';')[0]!
    .replace(/\s*\([^)]*\)/g, '')
    .trim();

const SIZES = ['Length', 'Span', 'Colony length', 'Colony diameter', 'Bell diameter'];
const PLACES = ['Depth', 'Dive depth', 'Habitat'];

function pick(
  facts: Record<string, string> | undefined,
  labels: string[],
): { label: string; text: string } | undefined {
  const label = labels.find((l) => facts?.[l]);
  return label ? { label, text: short(facts![label]!) } : undefined;
}

export function animalWords(
  id: string,
  info: LifeJournalEntry | undefined,
  copy: CloseupCopy = {},
): AnimalWords | null {
  const def = SPECIES_BY_ID.get(id);
  if (!def) return null;
  const size = pick(info?.facts, SIZES);
  const place = copy.depth ? { label: 'Depth', text: copy.depth } : pick(info?.facts, PLACES);
  const facts = copy.facts ?? sentences(info?.text ?? '');
  return {
    id,
    name: def.common,
    latin: def.scientific.replace(/ sp\.$/, ' species'),
    line: copy.line ?? info?.fact ?? facts[0] ?? '',
    facts,
    ...(size ? { size: { ...size, ...(copy.lengthM ? { lengthM: copy.lengthM } : {}) } } : {}),
    ...(place ? { place } : {}),
    ...(info?.sourceUrl ? { source: { title: info.sourceTitle, url: info.sourceUrl } } : {}),
  };
}

let loading: Promise<(id: string) => AnimalWords | null> | null = null;

/** Read both files once per page. Never rejects. */
export function loadAnimals(fetchFn?: FetchJson): Promise<(id: string) => AnimalWords | null> {
  loading ??= Promise.all([
    loadLifeDoc(),
    fetchContentJson(publicUrl('/data/life/closeups.json'), fetchFn).then(parseCloseups),
  ]).then(
    ([doc, copy]) =>
      (id) =>
        animalWords(id, doc.species[id], copy[id]),
  );
  return loading;
}
