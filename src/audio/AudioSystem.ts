/**
 * The audio facade the game talks to. Owns the browser side of sound: unlocking inside a gesture, pausing,
 * hidden tabs, iOS interruptions, volumes. What is heard is SoundWorld's business.
 *
 * See docs/audio.md.
 */

import type { EventBus } from '../core/EventBus.js';
import type { AudioConfig } from '../core/Config.js';
import { AudioEngine } from './AudioEngine.js';
import { SoundWorld } from './SoundWorld.js';
import { CaptionBus, type AudioFrameInput, type TerrainSampler } from './events.js';

/** Fade before suspending, so a pause does not click. */
const FADE_S = 0.03;
/** iOS can report a running context whose clock has stopped. Restart it after this long. */
const STALL_MS = 1500;

interface AudioSettings {
  masterVolume: number;
  sfxVolume: number;
  musicVolume: number;
  muted: boolean;
}

export class AudioSystem {
  /** A line of text for every meaningful sound, muted or not. */
  readonly captions = new CaptionBus();

  private engine: AudioEngine | null = null;
  private world: SoundWorld | null = null;
  private terrain: TerrainSampler | null = null;
  private lineDepth: number | null = null;
  private fall: { site: string; toDepthM: number } | null = null;
  private settings: AudioSettings;
  private paused = false;
  private hidden = false;
  private disposed = false;
  private suspendTimer: ReturnType<typeof setTimeout> | null = null;
  private clock = { audio: -1, wall: 0 };
  private readonly unsubs: Array<() => void> = [];

  constructor(
    private readonly config: AudioConfig,
    private readonly bus: EventBus,
  ) {
    this.settings = {
      masterVolume: config.masterVolume,
      sfxVolume: config.sfxVolume,
      musicVolume: config.musicVolume,
      muted: false,
    };
    // Home may be scrolled before the first gesture; the sound must open at the right depth.
    // The same goes for a fall that began before it. These run before SoundWorld's own handlers.
    this.unsubs.push(
      bus.on('line:depth', ({ depthM }) => (this.lineDepth = depthM)),
      bus.on('descent:start', (fall) => {
        this.fall = fall;
        this.setPaused(false);
      }),
      bus.on('descent:arrive', () => (this.fall = null)),
    );
    if (typeof document !== 'undefined') {
      const onVisibility = (): void => {
        this.hidden = document.hidden;
        this.syncPlayback();
      };
      this.hidden = document.hidden;
      document.addEventListener('visibilitychange', onVisibility);
      this.unsubs.push(() => document.removeEventListener('visibilitychange', onVisibility));
    }
  }

  private get blocked(): boolean {
    return this.paused || this.hidden;
  }

  get isReady(): boolean {
    return this.engine !== null;
  }

  /** A fall is under way: menus and loading screens over it must not silence it. */
  get isFalling(): boolean {
    return this.fall !== null;
  }

  get isDisposed(): boolean {
    return this.disposed;
  }

  get diagnostics() {
    const { engine, settings } = this;
    return {
      state: (engine?.ctx.state ?? 'locked') as string,
      contextTime: engine?.ctx.currentTime ?? 0,
      ...settings,
      masterGain: engine?.master.gain.value ?? 0,
      musicGain: engine?.music.gain.value ?? 0,
      sfxGain: engine?.effects.gain.value ?? 0,
      world: this.world?.state ?? null,
    };
  }

  setSettings(settings: Partial<AudioSettings>): void {
    for (const key of ['masterVolume', 'sfxVolume', 'musicVolume'] as const)
      this.settings[key] = settings[key] ?? this.settings[key];
    this.settings.muted = settings.muted ?? this.settings.muted;
    if (!this.engine || this.disposed) return;
    this.engine.setVolumes({ effects: this.settings.sfxVolume, music: this.settings.musicVolume });
    if (!this.blocked) this.fadeMaster(this.settings.muted ? 0 : this.settings.masterVolume);
  }

  private fadeMaster(to: number): void {
    const { gain } = this.engine!.master;
    const now = this.engine!.now;
    const from = gain.value;
    gain.cancelScheduledValues(now);
    gain.setValueAtTime(from, now);
    gain.linearRampToValueAtTime(to, now + FADE_S);
  }

  /** Echoes come off this ground. */
  setTerrain(terrain: TerrainSampler | null): void {
    this.terrain = terrain;
    this.world?.setTerrain(terrain);
  }

  /** Build the graph and start. MUST be called from a user gesture; safe to call on every one. */
  unlock(): void {
    if (this.disposed) return;
    if (this.engine) {
      // A paused game stays asleep, unless iOS took the context away and this gesture can win it back.
      if (
        this.engine.ctx.state === 'running' ||
        (this.blocked && this.engine.ctx.state === 'suspended')
      )
        return;
      void this.engine.unlock().then(() => this.syncPlayback());
      return;
    }
    let engine: AudioEngine;
    try {
      engine = new AudioEngine(this.config);
    } catch {
      // No audio device must not stop play; a later gesture tries again.
      return;
    }
    this.engine = engine;
    engine.master.gain.value = this.blocked || this.settings.muted ? 0 : this.settings.masterVolume;
    engine.setVolumes({ effects: this.settings.sfxVolume, music: this.settings.musicVolume }, true);
    const world = (this.world = new SoundWorld(
      engine,
      this.bus,
      this.captions,
      () => !this.blocked,
    ));
    world.setTerrain(this.terrain);
    world.bank.warm();
    if (this.fall) world.startFall(this.fall.site, this.fall.toDepthM, true);
    else if (this.lineDepth !== null) world.setLine(this.lineDepth);
    // A phone call, Siri or an alarm stops the context; take it back as soon as the system allows.
    engine.ctx.onstatechange = () => {
      if (!this.disposed && !this.blocked && engine.ctx.state === 'suspended') this.syncPlayback();
    };
    void engine.unlock().then(() => this.syncPlayback());
  }

  /** Silence everything while the shell has frozen the game. */
  setPaused(paused: boolean): void {
    if (this.paused === paused) return;
    this.paused = paused;
    this.syncPlayback();
  }

  private syncPlayback(): void {
    const { engine } = this;
    if (!engine || this.disposed) return;
    if (this.suspendTimer !== null) clearTimeout(this.suspendTimer);
    this.suspendTimer = null;
    const blocked = this.blocked;
    // Pausing can reverse while a suspend or resume is pending; settle on the latest wish.
    const settle = (): void => {
      if (!this.disposed && blocked !== this.blocked) this.syncPlayback();
    };
    if (blocked) {
      this.fadeMaster(0);
      this.suspendTimer = setTimeout(
        () => {
          this.suspendTimer = null;
          void engine.ctx.suspend().then(settle, () => {});
        },
        FADE_S * 1000 + 15,
      );
      return;
    }
    this.fadeMaster(this.settings.muted ? 0 : this.settings.masterVolume);
    this.clock.audio = -1;
    if (engine.ctx.state !== 'running') void engine.ctx.resume().then(settle, () => {});
  }

  private watchClock(): void {
    const { ctx } = this.engine!;
    const wall = performance.now();
    if (ctx.state !== 'running' || ctx.currentTime !== this.clock.audio) {
      this.clock = { audio: ctx.currentTime, wall };
      return;
    }
    if (wall - this.clock.wall < STALL_MS) return;
    this.clock.wall = wall;
    void ctx.suspend().then(
      () => this.syncPlayback(),
      () => {},
    );
  }

  private get playable(): SoundWorld | null {
    return this.disposed || this.blocked ? null : this.world;
  }

  /** Once per rendered frame of a dive. */
  update(frame: AudioFrameInput): void {
    if (!this.playable) return;
    this.watchClock();
    this.playable?.update(frame);
  }

  /** Once per rendered frame where nothing is being piloted: home, photo mode. */
  idle(): void {
    if (!this.playable) return;
    this.watchClock();
    this.playable?.idle();
  }

  playShutter(): void {
    this.playable?.shutter();
  }

  /** Something nearby is worth a look. */
  playExploreCue(): void {
    this.playable?.notice();
  }

  playManipulator(): void {
    this.playable?.manipulator();
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    if (this.suspendTimer !== null) clearTimeout(this.suspendTimer);
    for (const off of this.unsubs) off();
    if (this.engine) this.engine.ctx.onstatechange = null;
    this.world?.dispose();
    this.engine?.dispose();
  }
}
