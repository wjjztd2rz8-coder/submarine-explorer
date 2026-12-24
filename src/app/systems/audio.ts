/**
 * Audio and captions, for home and for a dive. WebAudio can only start from inside a user gesture, so the
 * engine unlocks on the first keydown or touch rather than at load.
 *
 * Home and the dive share one AudioSystem per EventBus when they live in one page: the fall starts on one
 * side and lands on the other, and its sound must not be cut in between.
 */

import type { SoundSite } from '../../audio/Ambience.js';
import { AudioSystem } from '../../audio/AudioSystem.js';
import { Captions } from '../../ui/Captions.js';
import { observeKeyboard } from '../../ui/FocusTrap.js';
import type { Line } from '../../ui/Line.js';
import type { GameContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';
import { siteManifest } from '../../core/SiteManifest.js';

type AudioContextNeeds = Pick<GameContext, 'config' | 'bus' | 'settings' | 'save' | 'expose'> & {
  line?: Line;
};

const isLeaving = (): boolean => !!document.body.dataset.leaving;

/** The system of the running page, and how many of home and the dive are using it. */
let shared: { audio: AudioSystem; captions: Captions; bus: unknown; users: number } | null = null;

function acquire(
  ctx: AudioContextNeeds,
  cleanup: Disposables,
): { audio: AudioSystem; captions: Captions } {
  const { config, bus, settings } = ctx;
  if (!shared || shared.bus !== bus || shared.audio.isDisposed) {
    const audio = new AudioSystem(config.audio, bus);
    const captions = new Captions(audio.captions, {
      enabled: settings.captions,
      maxLines: config.settings.captionMaxLines,
      minDurationS: config.settings.captionMinDurationS,
    });
    shared = { audio, captions, bus, users: 0 };
  }
  const mine = shared;
  mine.users++;
  const { audio, captions } = mine;
  audio.setSettings(settings);
  cleanup.add(ctx.save.onChange((next) => audio.setSettings(next)));
  const unlock = (): void => audio.unlock();
  // Touch activation can arrive at release; capture also reaches controls that stop propagation.
  cleanup.add(observeKeyboard(unlock));
  for (const event of ['pointerdown', 'pointerup', 'touchend'])
    cleanup.listen(window, event, unlock, { passive: true, capture: true });
  cleanup.add(() => {
    if (--mine.users > 0) return;
    captions.dispose();
    audio.dispose();
    if (shared === mine) shared = null;
  });
  ctx.expose({ audio, captions });
  return mine;
}

/**
 * Sound for home: the surface, and the line by `line:depth`. Keep it installed until the dive's own
 * `audioSystem` has initialised, and a fall that starts at home carries on without a gap.
 */
export function createHomeAudioSystem(): GameSystem<AudioContextNeeds, unknown> & {
  tryNow(): Promise<boolean>;
} {
  const cleanup = new Disposables();
  let audio: AudioSystem;
  let gone = false;
  cleanup.add(() => void (gone = true));
  return {
    /** Start without waiting for a gesture. False when the browser will not have it. */
    async tryNow() {
      const { muted, masterVolume } = audio.diagnostics;
      if (gone || muted || masterVolume <= 0) return true;
      // Firefox says so outright, which saves building the sound only to be refused.
      const policy = (
        navigator as { getAutoplayPolicy?: (type: string) => string }
      ).getAutoplayPolicy?.('audiocontext');
      if (policy && policy !== 'allowed') return false;
      audio.unlock();
      // No sound card at all: nothing to ask for.
      if (audio.diagnostics.state === 'locked') return true;
      for (let i = 0; i < 8; i++) {
        if (gone || audio.diagnostics.state === 'running') return true;
        await new Promise((next) => setTimeout(next, 50));
      }
      return gone || audio.diagnostics.state === 'running';
    },
    name: 'homeAudio',
    init(ctx) {
      audio = acquire(ctx, cleanup).audio;
      ctx.bus.emit('line:depth', { depthM: 0 });
    },
    frame: {
      'play.audio': (_f, { line }) => {
        audio.setLeaving(isLeaving());
        // The Journal, Settings, the boats or the controls lie over the Line.
        audio.setSunk(!!line?.isOpen && !line.isTop && !audio.isFalling);
        audio.idle();
      },
    },
    dispose: () => cleanup.dispose(),
  };
}

const cleanup = new Disposables();
let wasFalling = false;

export const audioSystem: GameSystem = {
  name: 'audio',
  dispose: () => cleanup.dispose(),
  init(ctx) {
    const { audio, captions } = acquire(ctx, cleanup);
    ctx.audio = audio;
    ctx.captions = captions;
    audio.setSunk(false);
    audio.setTerrain(ctx.terrain);
    audio.setPaused(ctx.app.state === 'pause');
    cleanup.add(ctx.bus.on('app:state', ({ state }) => audio.setPaused(state === 'pause')));
  },
  frame: {
    'play.audio': (f, ctx) => {
      // Photo mode freezes physics but keeps its shutter and ambience available.
      const falling = ctx.audio.isFalling;
      // The fall ends part way through a frame that began frozen; that frame must not duck the sound.
      // A find's picture freezes the boat, not the sea: the chord and the score play on over it.
      const picture = !!ctx.discovery.reveal?.playing;
      const covered =
        f.shellFrozen && !((falling || wasFalling || picture) && ctx.app.state !== 'pause');
      wasFalling = falling;
      // On the way up, and at the top behind the closing screen, the surface is heard.
      const up = ctx.ascent.active && ctx.app.state !== 'pause';
      ctx.audio.setLeaving(isLeaving());
      ctx.audio.setPaused(!up && (covered || ctx.discovery.debrief.isOpen));
      if (f.frozen) {
        ctx.audio.idle();
        return;
      }
      const s = f.sub;
      ctx.audio.update({
        site: ctx.contentLandmark,
        lampsOn: ctx.headlights.on,
        hullStress: s.hullStress,
        soundSites: soundSites(ctx),
        whaleHabitat: siteManifest(ctx.tileId)?.audio?.whaleHabitat === true,
        depth: s.depth,
        throttle: f.state.throttle,
        ballast: f.state.ballast,
        speed: s.speed,
        position: f.pilotPosition,
        forward: f.pilotForward,
      });
    },
  },
};

let placedCount = -1;
let placedSites: SoundSite[] = [];
let placedFrom: unknown = null;

/** Props that make a sound. Rebuilt only when props have been added; positions are shared, so stay live. */
function soundSites(ctx: GameContext): SoundSite[] {
  const { placed } = ctx.props;
  if (placed === placedFrom && placed.length === placedCount) return placedSites;
  placedFrom = placed;
  placedCount = placed.length;
  placedSites = [];
  for (const { def, root } of placed) {
    const kind =
      def.feature === 'smoker-cluster' ||
      def.feature === 'carbonate-tower' ||
      def.procedural === 'chimney'
        ? 'vent'
        : def.feature === 'coral-mound'
          ? 'reef'
          : def.procedural === 'hull-block' || def.wreck
            ? 'wreck'
            : null;
    if (kind) placedSites.push({ id: def.id, kind, position: root.position });
  }
  return placedSites;
}
