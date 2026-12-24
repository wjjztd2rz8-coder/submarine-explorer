/**
 * Decides what sounds when. Listens to the game's events, keeps the four parts going (the way down, the
 * place, the boat, the score) and hands over between them:
 *
 *   line   home: the surface and the chord, by scroll depth
 *   fall   from `descent:start` to `descent:arrive`
 *   dive   everything else
 *
 * It knows nothing about unlocking, pausing or volumes (AudioSystem), so the same object also runs inside
 * an offline render for the loudness report.
 */
import type { EventBus } from '../core/EventBus.js';
import { Ambience } from './Ambience.js';
import type { AudioEngine } from './AudioEngine.js';
import { Bank, type SpaceName } from './Bank.js';
import { BoatSound } from './BoatSound.js';
import {
  playContact,
  playEmergency,
  playFind,
  playLamps,
  playMilestone,
  playRepeatFind,
  playServo,
  playShutter,
  playStress,
  playValve,
} from './Cues.js';
import { Descent } from './Descent.js';
import { bearing, Ping, type ReturnKind } from './Ping.js';
import { Score } from './Score.js';
import { siteSound, type SiteSound } from './sites.js';
import type { AudioFrameInput, CaptionBus, TerrainSampler } from './events.js';
import { clamp01 } from '../util/math.js';

type Phase = 'line' | 'fall' | 'dive';

/** Beds are steered this often; the ear cannot tell, and the audio thread gets fewer events. */
const TICK_S = 0.05;
/** How long the silence after arrival lasts before the place is heard. */
const HUSH_S = 3.5;

const ECHO_WORDS: Record<ReturnKind, string> = {
  wreck: 'metal',
  rock: 'rock',
  vent: 'hot water',
  creature: 'something soft',
};

export class SoundWorld {
  readonly bank: Bank;
  private readonly ping: Ping;
  private readonly score: Score;
  private boat: BoatSound | null = null;
  private descent: Descent | null = null;
  private ambience: Ambience | null = null;
  private site: SiteSound = siteSound(null);
  private siteId: string | null = null;
  private phase: Phase | null = null;
  private space: SpaceName | null = null;
  private frame: AudioFrameInput | null = null;
  private terrain: TerrainSampler | null = null;
  private tickedAt = -Infinity;
  private line = { depth: 0, at: 0, speed: 0 };
  private milestones = 0;
  private fallAt = 0;
  private tension = 0;
  private recording: number | null = null;
  private lamps: boolean | null = null;
  private ballast = 0;
  private stressedAt = -Infinity;
  private contactAt = -Infinity;
  private disposed = false;
  private readonly unsubs: Array<() => void> = [];

  constructor(
    private readonly engine: AudioEngine,
    private readonly bus: EventBus,
    private readonly captions: CaptionBus,
    /** False behind a panel or in a hidden tab: events then make no sound. */
    private readonly live: () => boolean = () => true,
  ) {
    this.bank = new Bank(engine.ctx);
    this.ping = new Ping(engine, this.bank);
    this.score = new Score(engine);
    this.listen();
  }

  get state() {
    return {
      phase: this.phase,
      site: this.siteId,
      tension: this.tension,
      voices: this.engine.voices,
    };
  }

  private say(id: string, text: string, durationS: number): void {
    if (!this.disposed) this.captions.emit({ id, text, durationS });
  }

  // ------------------------------------------------------------------ events

  private listen(): void {
    const on: EventBus['on'] = (name, handler) => {
      const off = this.bus.on(name, (payload) => {
        if (!this.disposed && this.live()) handler(payload);
      });
      this.unsubs.push(off);
      return off;
    };
    const { engine, bank } = this;

    on('line:depth', ({ depthM }) => this.setLine(depthM));
    on('descent:start', ({ site, toDepthM }) => {
      this.startFall(site, toDepthM);
      this.say('descent', 'Water closes overhead', 3);
    });
    on('descent:depth', ({ depthM, speed01 }) => {
      if (this.phase !== 'fall') return;
      this.fallAt = engine.now;
      this.descent!.setFall(depthM, speed01);
      this.tick();
    });
    on('descent:milestone', () => {
      if (this.phase === 'fall') playMilestone(engine, this.milestones++);
    });
    on('descent:arrive', ({ site }) => {
      this.setSite(site);
      this.arrive();
      this.say('arrive', 'Still water', 2);
    });

    on('sonar:ping', ({ origin }) => {
      this.ping.send(origin, this.forward, this.terrain);
      this.say('sonar-ping', 'Sonar ping', 1.5);
    });
    on('sonar:return', ({ position, distanceM, kind = 'rock' }) => {
      const from = this.frame?.position ?? { x: 0, y: 0, z: 0 };
      this.ping.answer(
        from,
        this.forward,
        position,
        distanceM,
        kind,
        this.site.spermWhales === true,
      );
      const { pan, behind } = bearing(from, this.forward, position);
      const side = behind ? 'behind' : pan < -0.25 ? 'left' : pan > 0.25 ? 'right' : 'ahead';
      this.say(`echo-${kind}`, `Echo: ${ECHO_WORDS[kind]}, ${side}`, 2.5);
    });

    on('moment:start', () => {
      this.score.rest(20);
      this.tension = Math.max(this.tension, 0.02);
    });
    on('moment:tension', ({ value }) => (this.tension = clamp01(value)));
    on('moment:end', () => {
      this.tension = 0;
      this.score.awe(this.site.quietFinds === true);
    });

    on('scan:started', () => {
      this.recording = 0;
      this.say('recording', 'Recording', 1.5);
    });
    on('scan:progress', ({ progress }) => (this.recording = clamp01(progress)));
    on('scan:aborted', () => (this.recording = null));
    on('scan:complete', ({ firstTime }) => {
      this.recording = null;
      if (firstTime) {
        playFind(engine, bank, this.site.quietFinds === true);
        // The next phrase comes soon after the chord has gone.
        this.score.rest(11);
        this.say('discovery', this.site.quietFinds ? 'A low chord' : 'A chord opens', 3);
      } else {
        playRepeatFind(engine);
        this.say('scan-repeat', 'Already recorded', 1.5);
      }
    });

    on('sub:collided', ({ speed }) => {
      if (engine.now - this.contactAt < 0.4) return;
      this.contactAt = engine.now;
      playContact(engine, bank, speed);
      this.boat?.notice();
      this.say(
        'collision',
        speed > 1.5 ? 'Hull strikes the bottom' : 'Hull touches the bottom',
        1.5,
      );
    });
    // Impacts already have their own sound; this is the sea leaning on the hull.
    on('sub:hullStress', ({ stress, cause }) => {
      if (cause === 'pressure') this.stress(stress, 2.5 - 2 * clamp01(stress));
    });
    on('env:trench', () => this.stress(0.35, 6));
    on('sub:emergencyBlow', ({ lockSeconds }) => {
      playEmergency(engine, bank);
      this.say('emergency-blow', `Emergency blow. Controls locked ${lockSeconds} s`, 2.5);
    });
  }

  private get forward() {
    return this.frame?.forward ?? { x: 0, y: 0, z: -1 };
  }

  private stress(weight: number, gapS: number): void {
    const now = this.engine.now;
    if (now - this.stressedAt < gapS) return;
    this.stressedAt = now;
    playStress(this.engine, this.bank, clamp01(weight));
    if (weight > 0.2) this.say('hull-creak', 'Hull creaking', 1.5);
  }

  // ------------------------------------------------------------------ cues called directly

  shutter(): void {
    playShutter(this.engine, this.bank);
    this.say('shutter', 'Camera shutter', 1);
  }
  manipulator(): void {
    playServo(this.engine);
    this.say('servo', 'Manipulator arm', 1.5);
  }

  // ------------------------------------------------------------------ hand-overs

  setTerrain(terrain: TerrainSampler | null): void {
    this.terrain = terrain;
  }

  private setSpace(space: SpaceName): void {
    if (this.space === space) return;
    this.space = space;
    this.bank.space(space, (buffer) => this.engine.setSpace(buffer));
  }

  private setSite(id: string | null): void {
    if (id === this.siteId && this.ambience) return;
    this.siteId = id;
    this.site = siteSound(id);
    this.setSpace(this.site.space);
    this.ambience?.stop();
    this.ambience = null;
  }

  private enter(phase: Phase): void {
    if (this.phase === phase) return;
    this.phase = phase;
    if (phase === 'line') this.setSpace('abyss');
    if (phase !== 'dive') this.descent ??= new Descent(this.engine, this.bank);
    if (phase !== 'line') this.boat ??= new BoatSound(this.engine, this.bank);
    if (phase !== 'dive') {
      this.ambience?.stop();
      this.ambience = null;
      this.score.rest(1e9);
      this.tension = 0;
      this.recording = null;
      this.engine.setDepth(0);
    } else {
      this.score.rest(12);
      this.stressedAt = this.engine.now;
    }
  }

  /** `late`: sound was unlocked part way down, so the surface is already far above. */
  startFall(site: string, toDepthM: number, late = false): void {
    this.enter('fall');
    this.setSite(site);
    this.milestones = 0;
    this.fallAt = this.engine.now;
    this.descent!.startFall(toDepthM, late);
    this.tick();
  }

  setLine(depthM: number): void {
    if (this.phase === 'fall' && this.engine.now - this.fallAt < 4) return;
    this.enter('line');
    const now = this.engine.now;
    const dt = now - this.line.at;
    if (dt > 0.02) {
      // Felt speed: metres matter more near the top, where the ocean changes fastest.
      const moved = Math.abs(Math.log1p(depthM / 60) - Math.log1p(this.line.depth / 60)) / dt;
      this.line.speed += (Math.min(1, moved * 0.9) - this.line.speed) * Math.min(1, dt * 5);
      this.line.depth = depthM;
      this.line.at = now;
    }
    this.descent!.setLine(depthM, this.line.speed);
    this.tick();
  }

  private arrive(): void {
    this.enter('dive');
    this.descent?.arrive();
    this.ambience?.stop();
    this.ambience = new Ambience(this.engine, this.bank, this.site, this.captions);
    this.ambience.arriveIn(HUSH_S);
    this.score.rest(HUSH_S + 14);
    // The hull has said its piece; let the bottom be quiet.
    this.stressedAt = this.engine.now + 12;
  }

  // ------------------------------------------------------------------ time

  /** Once per frame in a dive. */
  update(frame: AudioFrameInput): void {
    if (this.disposed) return;
    this.frame = frame;
    // Nobody reports the fall any more: treat it as over.
    if (this.phase === 'fall' && this.engine.now - this.fallAt > 4) this.arrive();
    if (this.phase !== 'fall') {
      if (this.phase !== 'dive' || (frame.site ?? null) !== this.siteId) {
        this.descent?.end();
        this.setSite(frame.site ?? null);
        this.enter('dive');
      }
      this.controls(frame);
      const weight = Math.max(frame.hullStress ?? 0, Math.min(0.25, -frame.depth / 24000));
      if (frame.depth < -200 && this.ambience)
        this.stress(weight, 34 - 30 * clamp01(weight) + 14 * Math.random());
    }
    this.tick();
  }

  /** Frozen but audible (photo mode, menus and panels): the place goes on, the controls do not. */
  idle(): void {
    if (this.frame) this.frame = { ...this.frame, throttle: 0, ballast: 0, speed: 0 };
    // A recording that goes on says so with its next progress.
    this.recording = null;
    this.tick();
  }

  private controls(frame: AudioFrameInput): void {
    if (frame.lampsOn !== undefined) {
      if (this.lamps !== null && frame.lampsOn !== this.lamps) {
        playLamps(this.engine, this.bank, frame.lampsOn);
        this.say('lamps', frame.lampsOn ? 'Lamps on' : 'Lamps off', 1);
      }
      this.lamps = frame.lampsOn;
    }
    const ballast = Math.abs(frame.ballast) < 0.05 ? 0 : Math.sign(frame.ballast);
    if (ballast && ballast !== this.ballast) {
      playValve(this.engine, this.bank, ballast > 0);
      this.say('ballast', ballast > 0 ? 'Tanks blowing' : 'Tanks flooding', 1);
    }
    this.ballast = ballast;
  }

  private tick(): void {
    const now = this.engine.now;
    if (this.disposed || !this.phase || now - this.tickedAt < TICK_S) return;
    this.tickedAt = now;
    const f = this.frame;
    if (this.phase === 'line' && now - this.line.at > 0.1) {
      this.line.speed *= 0.7;
      this.descent!.setLine(this.line.depth, this.line.speed);
    }
    if (this.descent && !this.descent.update()) {
      this.descent.stop();
      this.descent = null;
    }
    if (this.phase === 'line') return;
    const diving = this.phase === 'dive';
    const trench = this.site.space === 'trench';
    this.boat?.update({
      throttle: diving ? (f?.throttle ?? 0) : 0,
      ballast: diving ? (f?.ballast ?? 0) : 0,
      speed: diving ? (f?.speed ?? 0) : 0,
      recording: diving ? this.recording : null,
      presence: !diving ? 0.35 : trench ? 0.6 : 1,
    });
    if (!diving || !f) return;
    const depth = Math.max(0, -f.depth);
    this.engine.setDepth(depth);
    this.ambience ??= new Ambience(this.engine, this.bank, this.site, this.captions);
    this.ambience.update({
      position: f.position,
      forward: f.forward,
      depth,
      sources: f.soundSites ?? [],
      whaleHabitat: f.whaleHabitat === true,
      tension: this.tension,
    });
    this.score.update(depth, this.tension, this.site.music ?? 1);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    for (const off of this.unsubs) off();
    this.descent?.stop();
    this.ambience?.stop();
    this.boat?.stop();
    this.score.stop();
    this.bank.dispose();
  }
}
