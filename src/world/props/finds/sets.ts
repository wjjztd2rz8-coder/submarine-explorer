/** Find sets (`"set"` in props.json). Free of three.js, so the loader can validate cheaply. */
export const FIND_SETS = [
  'titanic-double-bottom',
  'titanic-crate-bottles',
  'titanic-boots',
  'titanic-hull-fragment',
  'titanic-plaque',
  'ice-rafted-boulder',
  'lost-city-biofilm',
  'vent-shrimp',
  'fallen-chimneys',
  'split-ridge',
  'conch-graveyard',
  'reef-wall',
  'reef-block',
  'coral-ledge',
  'mudstone-wall',
  'bubblegum-ledge',
  'hadal-face',
  'lava-wall',
  'ash-wall',
  'collapse-wall',
  'sand-scarp',
  'felled-tripod',
  'smart-boulder',
  'mars-node',
  'bait-lander',
  'sounding-sinkers',
  'wood-fall',
  'plastic-bag',
  'coral-thicket',
  'aged-mound',
  'rubble-apron',
  'sea-pens',
  'fallen-blocks',
  'drift-kelp',
  'sea-pig-herd',
  'xenophyophores',
  'worm-bush',
  'pumice-field',
  'ploughed-scar',
] as const;

export type FindSetId = (typeof FIND_SETS)[number];

export function isFindSet(v: unknown): v is FindSetId {
  return typeof v === 'string' && (FIND_SETS as readonly string[]).includes(v);
}
