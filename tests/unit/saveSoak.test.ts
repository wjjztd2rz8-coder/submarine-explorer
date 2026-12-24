import { Progress } from '../../src/game/Progress.js';
import { COSMETIC_CHOICES, type CosmeticSlot } from '../../src/game/Cosmetics.js';
import spentKit from '../fixtures/legacy-save-spent-kit.json';
import secretSample from '../fixtures/legacy-save-secret-sample.json';
import heroStars from '../fixtures/legacy-save-hero-stars.json';
import { describe, expect, it, vi } from 'vitest';
import { loadSavedProgress } from '../../src/app/systems/progress.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import {
  BINDINGS_STORAGE_KEY,
  LEGACY_BINDINGS_STORAGE_KEY,
  PREVIOUS_BINDINGS_STORAGE_KEY,
  Input,
} from '../../src/core/Input.js';
import {
  PROGRESS_STORAGE_KEY,
  SETTINGS_STORAGE_KEY,
  ProgressSave,
  Save,
  defaultSettings,
  type SettingsStorage,
} from '../../src/core/Save.js';
import { DISCOVERY_STORAGE_KEY, DiscoveryStore } from '../../src/game/DiscoveryStore.js';
import { DAILY_STORAGE_KEY, DailySave } from '../../src/game/DailySave.js';
import { PHOTO_STORAGE_KEY, PhotoStore, type Photo } from '../../src/game/PhotoStore.js';
import { ONBOARD_STORAGE_KEY, TutorialSave } from '../../src/game/TutorialSave.js';

class MemoryStorage implements SettingsStorage {
  readonly data = new Map<string, string>();
  getItem(key: string): string | null {
    return this.data.get(key) ?? null;
  }
  setItem(key: string, value: string): void {
    this.data.set(key, value);
  }
  removeItem(key: string): void {
    this.data.delete(key);
  }
}
const at = '2026-09-01T12:00:00.000Z';
const now = () => new Date(at);
const photo: Photo = {
  id: 'old-photo',
  image: 'data:image/jpeg;base64,YQ==',
  siteId: 'titanic',
  siteName: 'Titanic',
  poiId: 'bow',
  poiName: 'Bow',
  at,
  depthM: 3800,
};
const legacySettingsKey = 'subexplorer.settings.v1';
const damaged = [null, '', '{broken', '{"version":1,"discovered":', 'null', '[]', '42'];

it.each(['quota', 'dropped write', 'interrupted reward'])(
  'repairs modern discovery credit after a partial save caused by %s without finishing the mission',
  async (failure) => {
    const storage = new MemoryStorage();
    const progress = new Progress(new ProgressSave(storage));
    progress.completeLegacyCredit();
    progress.finish('previous-site', [{ primary: true, complete: true }]);
    const before = progress.snapshot();
    const original = storage.getItem(PROGRESS_STORAGE_KEY);
    const write = vi.spyOn(storage, 'setItem').mockImplementation((key, value) => {
      if (key === PROGRESS_STORAGE_KEY) {
        if (failure === 'quota') throw new DOMException('Full', 'QuotaExceededError');
        return;
      }
      storage.data.set(key, value);
    });
    const discoveries = new DiscoveryStore(storage, now);
    for (const subject of ['bow', 'life:shark', 'secret:cabin', 'sample:rust', 'event:whale']) {
      discoveries.record('titanic', subject);
      if (failure !== 'interrupted reward') progress.creditDiscovery(`titanic/${subject}`);
    }
    expect(new PhotoStore(storage).save(photo).saved).toBe(true);
    if (failure !== 'interrupted reward') progress.award('photo', 'titanic/bow');
    expect(storage.getItem(PROGRESS_STORAGE_KEY)).toBe(original);
    const journalBytes = storage.getItem(DISCOVERY_STORAGE_KEY);
    const photoBytes = storage.getItem(PHOTO_STORAGE_KEY);
    write.mockRestore();

    vi.stubGlobal('localStorage', storage);
    const fetch = vi.fn(() => {
      throw new Error('Modern discoveries must not trigger legacy mission credit');
    });
    vi.stubGlobal('fetch', fetch);
    try {
      const restored = await loadSavedProgress();
      expect(restored.snapshot().awarded).toEqual([
        ...before.awarded,
        'poi:titanic/bow',
        'species:shark',
        'secret:titanic/cabin',
        'sample:titanic/rust',
        'photo:titanic/bow',
      ]);
      expect(restored.snapshot().ratings).toEqual(before.ratings);
      expect(restored.snapshot().cosmeticGrants).toEqual(before.cosmeticGrants);
      expect(restored.bonus).toBe(false);
      expect(restored.divePoints).toBe(0);
      expect(fetch).not.toHaveBeenCalled();
      expect(new ProgressSave(storage).get()).toEqual(restored.snapshot());
      const repairedBytes = storage.getItem(PROGRESS_STORAGE_KEY);
      expect((await loadSavedProgress()).snapshot()).toEqual(restored.snapshot());
      expect(storage.getItem(PROGRESS_STORAGE_KEY)).toBe(repairedBytes);
      expect(storage.getItem(DISCOVERY_STORAGE_KEY)).toBe(journalBytes);
      expect(storage.getItem(PHOTO_STORAGE_KEY)).toBe(photoBytes);
    } finally {
      vi.unstubAllGlobals();
    }
  },
);

describe('save schema soak', () => {
  it.each([undefined, 0, 1, 2])(
    'mutation-fuzzes progress v%s fields without losing intact evidence across reloads',
    (version) => {
      const intact = {
        version,
        points: 75,
        lifetime: 400,
        awarded: ['poi:survey/a', 'species:ray', 'rating:survey/2'],
        upgrades: { boost: 1 },
        ratings: { archive: 3, survey: 2 },
        cosmeticGrants: ['paint:violet'],
        cosmetics: { paint: 'violet', trim: 'stock', decal: 'stock', frame: 'stock' },
        dailyBestStreak: 4,
        legacyCredited: false,
        legacyPending: [{ site: 'survey', keys: ['survey/a'], bonus: false }],
      };
      // Exhaustive single-field mutations make failures reproducible without random seeds.
      const mutations = [undefined, null, false, -1, 1.5, 'damaged', [], { extra: true }];
      for (const field of Object.keys(intact).filter((key) => key !== 'version')) {
        for (const mutation of mutations) {
          const storage = new MemoryStorage();
          storage.setItem('unrelated', 'keep');
          storage.setItem(
            PROGRESS_STORAGE_KEY,
            JSON.stringify({ ...intact, [field]: mutation, extra: { nested: ['unknown', 1] } }),
          );
          let save = new ProgressSave(storage);
          const migrated = save.get();
          if (field !== 'awarded') expect(migrated.awarded).toEqual(intact.awarded);
          if (field !== 'ratings') expect(migrated.ratings.archive).toBe(3);
          // Either intact ratings or intact star tokens still prove these two stars.
          expect(migrated.ratings.survey).toBe(2);
          if (field !== 'upgrades') expect(migrated.upgrades.boost).toBe(1);
          if (field !== 'dailyBestStreak') expect(migrated.dailyBestStreak).toBe(4);
          if (field !== 'legacyPending')
            expect(migrated.legacyPending).toEqual(intact.legacyPending);
          if (field !== 'cosmeticGrants') expect(migrated.cosmeticGrants).toContain('paint:violet');
          if (field !== 'cosmetics' && field !== 'cosmeticGrants')
            expect(migrated.cosmetics.paint).toBe('violet');
          expect(migrated.points).toBeGreaterThanOrEqual(0);
          expect(migrated.lifetime).toBeGreaterThanOrEqual(migrated.points);
          for (let reload = 0; reload < 2; reload++) {
            save.save(save.get());
            save = new ProgressSave(storage);
            expect(save.get()).toEqual(migrated);
          }
          expect(storage.getItem('unrelated')).toBe('keep');
        }
      }
    },
  );

  it.each([undefined, 0, 1])(
    'mutation-fuzzes discovery v%s metadata while preserving Journal keys and repeat counts',
    (version) => {
      const mutations = [undefined, null, false, -1, 1.5, 'damaged', [], { extra: true }];
      for (const field of ['at', 'count', 'stats']) {
        for (const mutation of mutations) {
          const storage = new MemoryStorage();
          const raw = {
            version,
            discovered: {
              'survey/a': { at, count: 3, extra: { keep: true } },
              'survey/life:ray': {
                at,
                count: 1,
                ...(field === 'stats' ? {} : { [field]: mutation }),
              },
            },
            stats: field === 'stats' ? mutation : { scans: 4, extra: true },
            extra: ['unknown'],
          };
          storage.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(raw));
          let discoveries = new DiscoveryStore(storage, now);
          expect(discoveries.keys()).toEqual(['survey/a', 'survey/life:ray']);
          expect(discoveries.get('survey', 'a')).toEqual({ at, count: 3 });
          const animal = discoveries.get('survey', 'life:ray')!;
          expect(animal.at).toBe(at);
          expect(animal.count).toBeGreaterThanOrEqual(1);
          expect(discoveries.stats.scans).toBeGreaterThanOrEqual(3 + animal.count);
          expect(discoveries.record('survey', 'a').firstTime).toBe(false);
          expect(discoveries.get('survey', 'a')).toEqual({ at, count: 4 });
          for (let reload = 0; reload < 2; reload++) {
            const restored = new DiscoveryStore(storage, now);
            expect(restored.snapshot()).toEqual(discoveries.snapshot());
            expect(restored.discoveredFor('survey')).toEqual(['a', 'life:ray']);
            expect(restored.record('survey', 'life:ray').firstTime).toBe(false);
            expect(restored.get('survey', 'life:ray')).toEqual({
              at,
              count: animal.count + reload + 1,
            });
            discoveries = restored;
          }
        }
      }
    },
  );

  it.each(['legacy', 'partial'])(
    'keeps Journal namespaces through a %s migration and reload',
    (shape) => {
      const storage = new MemoryStorage();
      const keys = [
        'titanic/bow',
        'titanic/life:shark',
        'titanic/event:whale',
        'titanic/sample:rust',
        'titanic/secret:cabin',
      ];
      storage.setItem(
        DISCOVERY_STORAGE_KEY,
        JSON.stringify(
          shape === 'legacy'
            ? { version: 0, discoveries: keys }
            : {
                version: 1,
                discovered: Object.fromEntries(keys.map((key) => [key, { at }])),
                stats: null,
              },
        ),
      );
      const store = new DiscoveryStore(storage, now);
      expect(store.keys()).toEqual(keys);
      expect(store.stats).toEqual({ scans: keys.length, firstAt: at });
      store.record('titanic', 'bow');
      const restored = new DiscoveryStore(storage, now);
      expect(restored.snapshot()).toEqual(store.snapshot());
      expect(restored.discoveredFor('titanic')).toEqual(
        keys.map((key) => key.slice('titanic/'.length)),
      );
    },
  );

  it.each([undefined, 0, 1, 2, 3])(
    'round trips settings v%s without losing display choices',
    (version) => {
      const storage = new MemoryStorage();
      const key =
        version === 3
          ? SETTINGS_STORAGE_KEY
          : version === 2
            ? 'subexplorer.settings.v2'
            : legacySettingsKey;
      const original = JSON.stringify({
        version,
        graphicsTier: 'low',
        captions: true,
        reduceMotion: true,
        detailStrength: 0.5,
        sonarPalette: 'highContrast',
        masterVolume: 0.3,
      });
      storage.setItem(key, original);
      const save = new Save({ config: DEFAULT_CONFIG, storage });
      expect(save.get()).toMatchObject({
        version: 3,
        graphicsTier: 'low',
        captions: true,
        reduceMotion: true,
        detailStrength: 0.5,
        sonarPalette: 'highContrast',
        masterVolume: 0.3,
      });
      save.save({ hullWarningStyle: 'gauge' });
      expect(new Save({ config: DEFAULT_CONFIG, storage }).get()).toEqual(save.get());
      if (key !== SETTINGS_STORAGE_KEY) expect(storage.getItem(key)).toBe(original);
    },
  );

  it.each([1, 2, 3])(
    'round trips bindings v%s, custom keys and intentional unbinding',
    (version) => {
      const storage = new MemoryStorage();
      const key = [
        LEGACY_BINDINGS_STORAGE_KEY,
        PREVIOUS_BINDINGS_STORAGE_KEY,
        BINDINGS_STORAGE_KEY,
      ][version - 1];
      const original = JSON.stringify({
        version,
        keys: {
          thrustForward: ['KeyI'],
          toggleRov: ['KeyE'],
          toggleLights: [],
          [version === 1 ? 'toggleGuide' : 'toggleJournal']: ['KeyH'],
        },
      });
      storage.setItem(key, original);
      const input = new Input({ storage });
      expect(input.getAction('thrustForward')?.keys).toEqual(['KeyI']);
      expect(input.getAction('toggleLights')?.keys).toEqual([]);
      expect(input.getAction('toggleJournal')?.keys).toEqual(['KeyH']);
      const migrated = JSON.parse(storage.getItem(BINDINGS_STORAGE_KEY)!);
      expect(migrated.keys).not.toHaveProperty('toggleRov');
      expect(migrated.keys.thrustForward).toEqual(['KeyI']);
      expect(migrated.keys.toggleLights).toEqual([]);
      // The retired action's key now belongs to the ping alone.
      expect(input.actions.filter((a) => a.keys.includes('KeyE')).map((a) => a.id)).toEqual([
        'ping',
      ]);
      input.rebind('toggleLights', ['KeyO']);
      // Retiring an action must leave its old key available for a player's remap.
      input.rebind('capturePhoto', ['KeyE']);
      const restored = new Input({ storage });
      expect(restored.actions).toEqual(input.actions);
      expect(restored.getAction('capturePhoto')?.keys).toEqual(['KeyE']);
      if (version < 3) expect(storage.getItem(key)).toBe(original);
      input.dispose();
      restored.dispose();
    },
  );

  it.each([
    ['bare array', ['titanic/bow', 'titanic/stern']],
    ['discovered array', { discovered: ['titanic/bow', 'titanic/stern'] }],
    ['discoveries array', { discoveries: ['titanic/bow', 'titanic/stern'] }],
    ['bare map', { 'titanic/bow': at, 'titanic/stern': true }],
    ['v0 map', { version: 0, discoveries: { 'titanic/bow': at, 'titanic/stern': true } }],
    [
      'v1',
      {
        version: 1,
        discovered: { 'titanic/bow': { at, count: 3 }, 'titanic/stern': true },
        stats: { scans: 4 },
      },
    ],
  ])('keeps every discovery from %s through a write and reload', (_label, raw) => {
    const storage = new MemoryStorage();
    storage.setItem(DISCOVERY_STORAGE_KEY, JSON.stringify(raw));
    const store = new DiscoveryStore(storage, now);
    expect(store.keys()).toEqual(['titanic/bow', 'titanic/stern']);
    expect(store.get('titanic', 'bow')?.at).toBe(at);
    const before = store.snapshot();
    store.record('titanic', 'new');
    const restored = new DiscoveryStore(storage, now);
    for (const key of store.keys())
      expect(restored.snapshot().discovered[key]).toEqual(store.snapshot().discovered[key]);
    expect(restored.stats.scans).toBe(before.stats.scans + 1);
    expect(restored.get('titanic', 'stern')?.count).toBe(1);
  });

  it.each([undefined, 0, 1])(
    'preserves progress v%s balances, rewards, upgrades, ratings and migration state',
    (version) => {
      const storage = new MemoryStorage();
      storage.setItem(
        PROGRESS_STORAGE_KEY,
        JSON.stringify({
          version,
          rp: 120,
          lifetime: 400,
          awarded: ['poi:titanic/bow'],
          upgrades: { 'light-range': 1 },
          ratings: { titanic: 3 },
          legacyCredited: false,
          legacyPending: ['titanic'],
        }),
      );
      const save = new ProgressSave(storage);
      expect(save.get()).toMatchObject({
        version: 2,
        points: 120,
        lifetime: 400,
        awarded: ['poi:titanic/bow'],
        upgrades: { 'light-range': 1 },
        ratings: { titanic: 3 },
        legacyPending: ['titanic'],
      });
      save.save(save.get());
      expect(new ProgressSave(storage).get()).toEqual(save.get());
    },
  );

  it.each([undefined, 1])('keeps onboarding v%s flags and recognised hints', (version) => {
    const storage = new MemoryStorage();
    storage.setItem(
      ONBOARD_STORAGE_KEY,
      JSON.stringify({
        version,
        tutorialDone: true,
        used: ['ping', 'fly'],
        seenHints: ['rov', 'battery-low', 'unknown'],
      }),
    );
    const save = new TutorialSave(storage);
    expect(save.get()).toEqual({
      version: 1,
      used: ['ping'],
      seenHints: ['battery-low'],
    });
    expect(JSON.parse(storage.getItem(ONBOARD_STORAGE_KEY)!)).toEqual(save.get());
    save.save({});
    expect(new TutorialSave(storage).get()).toEqual(save.get());
  });

  it('round trips the first photo and daily schemas while dropping only damaged photo entries', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      PHOTO_STORAGE_KEY,
      JSON.stringify({ version: 1, photos: [photo, null, { ...photo, depthM: 'bad' }] }),
    );
    storage.setItem(
      DAILY_STORAGE_KEY,
      JSON.stringify({ version: 1, lastCompletedDate: '2026-09-01', streak: 12 }),
    );
    const photos = new PhotoStore(storage);
    expect(photos.photos).toEqual([photo]);
    expect(photos.save({ ...photo, id: 'new-photo' }).saved).toBe(true);
    expect(new PhotoStore(storage).photos).toEqual([{ ...photo, id: 'new-photo' }, photo]);
    new DailySave(storage).complete('2026-09-02');
    expect(new DailySave(storage).get()).toEqual({
      version: 1,
      lastCompletedDate: '2026-09-02',
      streak: 13,
    });
  });
});

describe('damaged localStorage recovery', () => {
  const constructors = [
    [
      SETTINGS_STORAGE_KEY,
      (storage: MemoryStorage) =>
        new Save({ config: DEFAULT_CONFIG, storage }).save({ captions: true }),
    ],
    [
      BINDINGS_STORAGE_KEY,
      (storage: MemoryStorage) => new Input({ storage }).rebind('thrustForward', ['KeyI']),
    ],
    [
      PROGRESS_STORAGE_KEY,
      (storage: MemoryStorage) => {
        const save = new ProgressSave(storage);
        save.save({ ...save.get(), points: 10, lifetime: 10 });
      },
    ],
    [
      DISCOVERY_STORAGE_KEY,
      (storage: MemoryStorage) => new DiscoveryStore(storage, now).record('titanic', 'bow'),
    ],
    [DAILY_STORAGE_KEY, (storage: MemoryStorage) => new DailySave(storage).complete('2026-09-01')],
    [PHOTO_STORAGE_KEY, (storage: MemoryStorage) => new PhotoStore(storage).save(photo)],
    [
      ONBOARD_STORAGE_KEY,
      (storage: MemoryStorage) => new TutorialSave(storage).save({ used: ['ping'] }),
    ],
  ] as const;

  it.each(constructors)('recovering damaged %s never rewrites another collection', (key, write) => {
    for (const text of damaged) {
      const storage = new MemoryStorage();
      for (const [, seed] of constructors) seed(storage);
      const originals = new Map(storage.data);
      if (text === null) storage.removeItem(key);
      else storage.setItem(key, text);
      write(storage);
      for (const [other, original] of originals)
        if (other !== key) expect(storage.getItem(other)).toBe(original);
    }
  });

  it.each(constructors)('session edits preserve a future %s blob byte for byte', (key, write) => {
    const storage = new MemoryStorage();
    const future =
      '{"version":99,"keys":{"toggleRov":["KeyE"]},"seenHints":["rov"],"unknown":{"valuable":"keep this"}}';
    storage.setItem(key, future);
    write(storage);
    if (key === BINDINGS_STORAGE_KEY) new Input({ storage }).resetBindings();
    expect(storage.getItem(key)).toBe(future);
  });

  it.each(constructors)('failed reads cannot erase an intact %s save', (key, write) => {
    const storage = new MemoryStorage();
    const original = '{"version":99,"valuable":"keep this"}';
    storage.setItem(key, original);
    storage.getItem = () => {
      throw new Error('read denied');
    };
    expect(() => write(storage)).not.toThrow();
    expect(storage.data.get(key)).toBe(original);
  });

  it.each(damaged)('boots all stores for %j and persists fresh work across reload', (text) => {
    const storage = new MemoryStorage();
    for (const key of [
      SETTINGS_STORAGE_KEY,
      BINDINGS_STORAGE_KEY,
      PROGRESS_STORAGE_KEY,
      DISCOVERY_STORAGE_KEY,
      DAILY_STORAGE_KEY,
      PHOTO_STORAGE_KEY,
      ONBOARD_STORAGE_KEY,
    ])
      if (text !== null) storage.setItem(key, text);
    storage.setItem('unrelated-save', 'keep me');
    const settings = new Save({ config: DEFAULT_CONFIG, storage });
    expect(settings.get()).toEqual(defaultSettings(DEFAULT_CONFIG));
    settings.save({ captions: true });
    const input = new Input({ storage });
    expect(input.rebind('thrustForward', ['KeyI'])).toBe(true);
    const progress = new ProgressSave(storage);
    expect(progress.get().points).toBe(0);
    progress.save({ ...progress.get(), points: 10, lifetime: 10, awarded: ['poi:titanic/bow'] });
    const discoveries = new DiscoveryStore(storage, now);
    expect(discoveries.keys()).toEqual([]);
    discoveries.record('titanic', 'bow');
    const daily = new DailySave(storage);
    expect(daily.get().streak).toBe(0);
    daily.complete('2026-09-01');
    const photos = new PhotoStore(storage);
    expect(photos.photos).toEqual([]);
    expect(photos.save(photo).saved).toBe(true);
    const onboard = new TutorialSave(storage);
    expect(onboard.get().used).toEqual([]);
    onboard.save({ used: ['ping'] });
    expect(new Save({ config: DEFAULT_CONFIG, storage }).get().captions).toBe(true);
    expect(new Input({ storage }).getAction('thrustForward')?.keys).toEqual(['KeyI']);
    expect(new ProgressSave(storage).get()).toEqual(progress.get());
    expect(new DiscoveryStore(storage, now).snapshot()).toEqual(discoveries.snapshot());
    expect(new DailySave(storage).get()).toEqual(daily.get());
    expect(new PhotoStore(storage).photos).toEqual([photo]);
    expect(new TutorialSave(storage).get()).toEqual(onboard.get());
    expect(storage.getItem('unrelated-save')).toBe('keep me');
    input.dispose();
  });

  it.each(damaged.filter((value) => value !== null))(
    'recovers intact legacy settings and bindings behind damaged current keys: %j',
    (text) => {
      const storage = new MemoryStorage();
      const settings = JSON.stringify({ version: 1, captions: true, graphicsTier: 'low' });
      const bindings = JSON.stringify({
        version: 1,
        keys: { thrustForward: ['KeyI'], toggleLights: [] },
      });
      storage.setItem(legacySettingsKey, settings);
      storage.setItem(LEGACY_BINDINGS_STORAGE_KEY, bindings);
      storage.setItem(SETTINGS_STORAGE_KEY, text!);
      storage.setItem(BINDINGS_STORAGE_KEY, text!);
      storage.setItem(PREVIOUS_BINDINGS_STORAGE_KEY, text!);
      expect(new Save({ config: DEFAULT_CONFIG, storage }).get()).toMatchObject({
        captions: true,
        graphicsTier: 'low',
      });
      const input = new Input({ storage });
      expect(input.getAction('thrustForward')?.keys).toEqual(['KeyI']);
      expect(input.getAction('toggleLights')?.keys).toEqual([]);
      expect(storage.getItem(legacySettingsKey)).toBe(settings);
      expect(storage.getItem(LEGACY_BINDINGS_STORAGE_KEY)).toBe(bindings);
      expect(new Save({ config: DEFAULT_CONFIG, storage }).get().captions).toBe(true);
      expect(new Input({ storage }).actions).toEqual(input.actions);
      input.dispose();
    },
  );

  it('sanitises damaged fields while preserving valid discoveries and research', () => {
    const storage = new MemoryStorage();
    storage.setItem(
      DISCOVERY_STORAGE_KEY,
      `{"version":1,"discovered":{"titanic/bow":{"at":"${at}","count":4},"titanic/stern":{"at":"bad","count":1e999},"bad/key":[]},"stats":{"scans":1e999}}`,
    );
    const store = new DiscoveryStore(storage, now);
    expect(store.snapshot()).toEqual({
      version: 1,
      discovered: {
        'titanic/bow': { at, count: 4 },
        'titanic/stern': { at, count: 1 },
      },
      stats: { scans: 5, firstAt: at },
    });
    store.record('titanic', 'new');
    expect(new DiscoveryStore(storage, now).snapshot()).toEqual(store.snapshot());
    storage.setItem(
      PROGRESS_STORAGE_KEY,
      JSON.stringify({
        version: 1,
        points: 'bad',
        lifetime: 100,
        awarded: ['poi:titanic/bow', null],
        upgrades: { 'light-range': 1 },
        ratings: { titanic: 3, bad: 'bad' },
      }),
    );
    expect(new ProgressSave(storage).get()).toMatchObject({
      points: 65,
      lifetime: 100,
      awarded: ['poi:titanic/bow'],
      upgrades: { 'light-range': 1 },
      ratings: { titanic: 3 },
    });
  });
});

it('migrates every retired gameplay field through repeated edits and reloads while preserving unknown data', () => {
  for (const mode of ['arcade', 'realistic', 'custom'] as const) {
    for (const speedProfile of ['research', 'standard', 'fast']) {
      for (const currents of ['off', 'gentle', 'realistic', 'exaggerated']) {
        const storage = new MemoryStorage();
        const legacy = JSON.stringify({
          version: 2,
          gameplayMode: mode,
          simSpeedDefault: 3,
          future: { nested: ['keep', 7] },
          gameplay: {
            speedProfile,
            descentProfile: 'standard',
            lights: 'enhanced',
            sensors: 'extended',
            sonarMarkers: false,
            simSpeed: 3,
            currents,
            batteryOxygen: false,
            visualHints: false,
            startPosition: 'surface',
            futureControl: { keep: true },
          },
        });
        storage.setItem('subexplorer.settings.v2', legacy);
        storage.setItem('unrelated', 'preserve');
        let save = new Save({ config: DEFAULT_CONFIG, storage });
        expect(save.get().version).toBe(3);
        expect(save.get().gameplayBaseMode).toBe(
          mode === 'custom' ? (speedProfile === 'research' ? 'realistic' : 'arcade') : mode,
        );
        expect(save.get().gameplay.currents).toBe(
          mode === 'custom'
            ? currents === 'off'
              ? 'off'
              : 'realistic'
            : DEFAULT_CONFIG.settings.gameplayPresets[mode].currents,
        );
        const modeSequence = ['arcade', 'realistic', 'custom'] as const;
        for (let i = 0; i < 30; i++) {
          const data = save.get();
          expect(data).toHaveProperty('future', { nested: ['keep', 7] });
          expect(data.gameplay).toHaveProperty('futureControl', { keep: true });
          expect(data).not.toHaveProperty('simSpeedDefault');
          for (const key of [
            'speedProfile',
            'descentProfile',
            'lights',
            'sensors',
            'sonarMarkers',
            'simSpeed',
          ])
            expect(data.gameplay).not.toHaveProperty(key);
          save.setGameplayOption('visualHints', i % 2 === 0);
          save.save({ captions: i % 2 === 1 });
          save.setGameplayMode(modeSequence[i % 3]);
          const before = save.get();
          save = new Save({ config: DEFAULT_CONFIG, storage });
          expect(save.get()).toEqual(before);
        }
        save.reset();
        expect(save.get()).toHaveProperty('future', { nested: ['keep', 7] });
        expect(save.get().gameplay).toHaveProperty('futureControl', { keep: true });
        expect(new Save({ config: DEFAULT_CONFIG, storage }).get()).toEqual(save.get());
        expect(storage.getItem('subexplorer.settings.v2')).toBe(legacy);
        expect(storage.getItem('unrelated')).toBe('preserve');
      }
    }
  }
});

it.each([spentKit, secretSample, heroStars])(
  'round trips saves serialized by legacy runtime $source_commit without losing earned data',
  ({ records }) => {
    const storage = new MemoryStorage();
    for (const [key, record] of Object.entries(records))
      storage.setItem(key, JSON.stringify(record));
    const original = records[PROGRESS_STORAGE_KEY];
    const discoveriesBefore = new DiscoveryStore(storage).snapshot();
    const dailyBefore = new DailySave(storage).get();
    const discoveryBytes = storage.getItem(DISCOVERY_STORAGE_KEY);
    const dailyBytes = storage.getItem(DAILY_STORAGE_KEY);
    let progress = new Progress(new ProgressSave(storage));
    const migrated = progress.snapshot();
    expect(migrated).toMatchObject({
      version: 2,
      points: original.points,
      lifetime: original.lifetime,
      upgrades: original.upgrades,
      ratings: original.ratings,
      awarded: original.awarded,
      dailyBestStreak: original.dailyBestStreak,
      cosmetics: original.cosmetics,
    });
    for (const slot of ['paint', 'trim'] as const) {
      const choice = COSMETIC_CHOICES[slot].find((def) => def.id === original.cosmetics[slot])!;
      expect(progress.ownsCosmetic(choice)).toBe(true);
    }
    for (let round = 0; round < 3; round++) {
      for (const slot of Object.keys(COSMETIC_CHOICES) as CosmeticSlot[])
        for (const choice of COSMETIC_CHOICES[slot])
          if (progress.ownsCosmetic(choice)) {
            expect(progress.selectCosmetic(slot, choice.id)).toBe(true);
            progress = new Progress(new ProgressSave(storage));
            expect(progress.cosmetics[slot]).toBe(choice.id);
          }
      const { cosmetics: _selected, ...retained } = progress.snapshot();
      const { cosmetics: _original, ...expected } = migrated;
      expect(retained).toEqual(expected);
    }
    expect(storage.getItem(DISCOVERY_STORAGE_KEY)).toBe(discoveryBytes);
    expect(storage.getItem(DAILY_STORAGE_KEY)).toBe(dailyBytes);
    expect(new DiscoveryStore(storage).snapshot()).toEqual(discoveriesBefore);
    expect(new DailySave(storage).get()).toEqual(dailyBefore);
    expect(discoveriesBefore.discovered['titanic/secret:find-1'].count).toBe(2);
    expect(discoveriesBefore.discovered).toHaveProperty('titanic/sample:sample-1');
    new DailySave(storage).complete('2026-10-14');
    expect(new DailySave(storage).get().streak).toBe(dailyBefore.streak + 1);
    const reload = new Progress(new ProgressSave(storage));
    expect(reload.snapshot()).toEqual(progress.snapshot());
  },
);

it.each([
  ['spent kit', spentKit],
  ['secret/sample', secretSample],
  ['hero stars', heroStars],
] as const)(
  'loads the %s legacy fixture through production startup and reload',
  async (_, fixture) => {
    const storage = new MemoryStorage();
    for (const [key, record] of Object.entries(fixture.records))
      storage.setItem(key, JSON.stringify(record));
    const original = new Map(storage.data);
    const migrated = new ProgressSave(storage).get();
    const expected = {
      ...migrated,
      awarded: [
        ...new Set([
          ...migrated.awarded,
          'poi:titanic/titanic-bow',
          'secret:titanic/find-1',
          'sample:titanic/sample-1',
          'species:shark',
        ]),
      ],
    };
    vi.stubGlobal('localStorage', storage);
    try {
      const progress = await loadSavedProgress();
      // Recovery may fill missing discovery tokens, but must preserve every
      // migrated balance, rating, upgrade, selection and historical grant.
      expect(progress.snapshot()).toEqual(expected);
      expect(new ProgressSave(storage).get()).toEqual(expected);
      expect(storage.data.size).toBe(original.size);
      for (const key of [DISCOVERY_STORAGE_KEY, DAILY_STORAGE_KEY])
        expect(storage.getItem(key)).toBe(original.get(key));
      expect(progress.selectCosmetic('paint', 'stock')).toBe(true);
      const edited = progress.snapshot();
      expect(JSON.parse(storage.getItem(PROGRESS_STORAGE_KEY)!)).toEqual(edited);
      for (let round = 0; round < 3; round++)
        expect((await loadSavedProgress()).snapshot()).toEqual(edited);
      for (const key of [DISCOVERY_STORAGE_KEY, DAILY_STORAGE_KEY])
        expect(storage.getItem(key)).toBe(original.get(key));
    } finally {
      vi.unstubAllGlobals();
    }
  },
);
