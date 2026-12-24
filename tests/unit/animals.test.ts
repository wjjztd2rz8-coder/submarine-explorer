// @ts-expect-error Node types are intentionally absent from the browser tsconfig.
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { animalWords, CLOSEUP_LIMITS, parseCloseups } from '../../src/game/Animals.js';
import { buildSponge } from '../../src/world/life/models/sessile.js';
import { SPECIES, SPECIES_BY_ID } from '../../src/world/life/catalogue.js';

const read = (name: string) => JSON.parse(readFileSync(`data/life/${name}.json`, 'utf8'));
const copy = parseCloseups(read('closeups'));
const life = read('life').species;

describe('animals close up', () => {
  it('has something to say about every animal, within what the page holds', () => {
    expect(Object.keys(copy).filter((id) => !SPECIES_BY_ID.has(id))).toEqual([]);
    for (const { id } of SPECIES) {
      const words = animalWords(id, life[id], copy[id])!;
      expect(words.line, id).not.toBe('');
      expect(words.facts.length, id).toBeGreaterThan(0);
      const own = copy[id] ?? {};
      expect(own.line?.length ?? 0, id).toBeLessThanOrEqual(CLOSEUP_LIMITS.line);
      expect(own.depth?.length ?? 0, id).toBeLessThanOrEqual(CLOSEUP_LIMITS.depth);
      for (const f of own.facts ?? [])
        expect(f.length, `${id}: ${f}`).toBeLessThanOrEqual(CLOSEUP_LIMITS.fact);
    }
  });

  it('leaves out what is not known', () => {
    const bare = animalWords('atolla', undefined)!;
    expect(bare).toMatchObject({ name: 'Crown jelly', line: '', facts: [] });
    expect(bare.size ?? bare.place ?? bare.source).toBeUndefined();
  });

  it('a sponge, which grows straight up, has a width', () => {
    const g = buildSponge({}, 1, 1);
    g.computeBoundingBox();
    expect(g.boundingBox!.max.x - g.boundingBox!.min.x).toBeGreaterThan(0.3);
  });
});
