/** Return to the home route while retaining device preferences across game boots. */
export function shellUrl(href: string, params = new URL(href).searchParams): string {
  const url = new URL('.', href);
  for (const key of ['tier', 'touch']) {
    const value = params.get(key);
    if (value) url.searchParams.set(key, value);
  }
  return url.toString();
}

/** URL for a mission: only `?mission=` plus device preferences (`tier`, `touch`). */
export function missionUrl(href: string, missionId: string): string {
  const url = new URL(href);
  const tier = url.searchParams.get('tier');
  const touch = url.searchParams.get('touch');
  url.search = '';
  url.searchParams.set('mission', missionId);
  if (tier) url.searchParams.set('tier', tier);
  if (touch) url.searchParams.set('touch', touch);
  return url.toString();
}

/** URL for a free dive on a tile: drops `?mission=`, which would otherwise win. */
export function tileUrl(href: string, tileId: string): string {
  const url = new URL(href);
  url.searchParams.delete('mission');
  url.searchParams.delete('daily'); // Daily routing would otherwise override the chosen tile.
  url.searchParams.delete('skipBriefing');
  url.searchParams.set('tile', tileId);
  return url.toString();
}
