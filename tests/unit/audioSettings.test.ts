import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import { Save, migrate, type SettingsStorage } from '../../src/core/Save.js';

const config = DEFAULT_CONFIG;
describe('audio settings', () => {
  it('honours audio configuration when creating a new save', () => {
    const save = new Save({
      config: { ...config, audio: { ...config.audio, musicVolume: 0.25, masterVolume: 0.4 } },
      storage: null,
    });
    expect(save.get()).toMatchObject({
      musicVolume: 0.25,
      masterVolume: 0.4,
      sfxVolume: config.audio.sfxVolume,
    });
  });
  it('fills old saves and sanitizes volumes independently', () => {
    expect(migrate({ version: 1 }, config).musicVolume).toBe(config.audio.musicVolume);
    const saved = migrate(
      { version: 2, musicVolume: 0, sfxVolume: 9, masterVolume: -1, muted: true },
      config,
    );
    expect(saved).toMatchObject({ musicVolume: 0, sfxVolume: 1, masterVolume: 0, muted: true });
    expect(migrate({ version: 2, musicVolume: NaN, muted: 'yes' }, config)).toMatchObject({
      musicVolume: config.audio.musicVolume,
      muted: false,
    });
  });
  it.each([1, 2, 3])('fills only missing audio values in a v%s save', (version) => {
    expect(migrate({ version }, config)).toMatchObject({
      masterVolume: 0.6,
      sfxVolume: 0.8,
      musicVolume: 0.5,
      muted: false,
    });
    expect(
      migrate({ version, masterVolume: 0, sfxVolume: 0.27, muted: true }, config),
    ).toMatchObject({
      masterVolume: 0,
      sfxVolume: 0.27,
      musicVolume: 0.5,
      muted: true,
    });
  });
  it.each([
    { musicVolume: 0.37, masterVolume: 0.7, sfxVolume: 0.2, muted: true },
    { musicVolume: 0, masterVolume: 0, sfxVolume: 0, muted: false },
  ])('round trips separate volume settings and mute (%j)', (volumes) => {
    const map = new Map<string, string>();
    const storage: SettingsStorage = {
      getItem: (k) => map.get(k) ?? null,
      setItem: (k, v) => {
        map.set(k, v);
      },
      removeItem: (k) => {
        map.delete(k);
      },
    };
    const save = new Save({ config, storage });
    save.save(volumes);
    expect(new Save({ config, storage }).get()).toMatchObject(volumes);
    save.reset();
    expect(save.get().musicVolume).toBe(config.audio.musicVolume);
  });
});
