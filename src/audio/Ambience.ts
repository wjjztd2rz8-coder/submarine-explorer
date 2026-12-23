/** The place: water, vents, wrecks, ice, reef, whales and the ground, each from where it really is. */
import type { AudioEngine } from './AudioEngine.js';
import type { Bank } from './Bank.js';
import { bearing, type Vec3 } from './Ping.js';
import type { SiteSound } from './sites.js';
import { Layer, playTake } from './voices.js';
import type { CaptionBus } from './events.js';
import { clamp01, lerp, smoothstep } from '../util/math.js';
import { publicUrl } from '../util/publicUrl.js';

export interface SoundSite {
  id: string;
  kind: 'vent' | 'wreck' | 'reef';
  position: Vec3;
}

export interface Surroundings {
  position: Vec3;
  forward: Vec3;
  /** Positive metres. */
  depth: number;
  sources: readonly SoundSite[];
  whaleHabitat: boolean;
  /** 0..1: how violent the site's moment is right now. */
  tension: number;
}

const VENT_RANGE_M = 240;
const WRECK_RANGE_M = 170;
const REEF_RANGE_M = 90;
const WHALE_GAP_S = 90;

const wait = (from: number, to: number): number => from + (to - from) * Math.random();

export class Ambience {
  private readonly bed: Layer;
  private readonly bedAir: Layer;
  private readonly vent: { rumble: Layer; growl: Layer; hiss: Layer } | null;
  private readonly reef: { near: Layer; far: Layer };
  private readonly ground: { low: Layer; mid: Layer } | null;
  /** 0 while the player has only just arrived; the place then fades in out of silence. */
  private open = 0;
  private openAt = 0;
  private readonly next = { creak: 0, ice: 0, clicks: 0, earth: 0, rock: 0, whale: 0, bubble: 0 };
  private turbulence = 0.5;
  private humpback: AudioBuffer | null | 'loading' = null;
  private stopHumpback: (() => void) | null = null;
  private disposed = false;

  constructor(
    private readonly engine: AudioEngine,
    private readonly bank: Bank,
    private readonly site: SiteSound,
    private readonly captions: CaptionBus,
  ) {
    const brown = bank.get('brown');
    const white = bank.get('white');
    this.bed = new Layer(engine, brown, { bus: 'outside', type: 'bandpass', hz: 190, q: 0.4 });
    this.bedAir = new Layer(engine, white, { bus: 'outside', type: 'bandpass', hz: 480, q: 0.4 });
    this.vent = site.vent
      ? {
          rumble: new Layer(engine, brown, { bus: 'outside', type: 'lowpass', hz: 130, rate: 0.8 }),
          growl: new Layer(engine, brown, {
            bus: 'outside',
            type: 'bandpass',
            hz: 430,
            q: 0.8,
            send: 0.2,
          }),
          hiss: new Layer(engine, white, {
            bus: 'outside',
            type: 'bandpass',
            hz: 1500,
            q: 0.45,
            send: 0.1,
          }),
        }
      : null;
    this.reef = {
      near: new Layer(engine, bank.get('shrimpNear'), {
        bus: 'outside',
        type: 'highpass',
        hz: 900,
        send: 0.12,
      }),
      far: new Layer(engine, bank.get('shrimpFar'), {
        bus: 'outside',
        type: 'highpass',
        hz: 700,
        send: 0.3,
      }),
    };
    this.ground = site.moment
      ? {
          low: new Layer(engine, brown, { bus: 'outside', type: 'lowpass', hz: 90, rate: 0.7 }),
          mid: new Layer(engine, brown, {
            bus: 'outside',
            type: 'bandpass',
            hz: 500,
            q: 0.4,
            rate: 1.3,
            send: 0.25,
          }),
        }
      : null;
    this.arriveIn(0);
  }

  /** Stay silent for a while, then fade in. */
  arriveIn(seconds: number): void {
    const now = this.engine.now;
    this.openAt = now + seconds;
    this.open = 0;
    const from = this.openAt;
    this.next.creak = from + wait(3, 9);
    this.next.ice = from + wait(1, 5);
    this.next.clicks = from + wait(3, 8);
    this.next.earth = from + wait(10, 30);
    this.next.bubble = from + wait(2, 6);
    this.next.whale = from + 12;
  }

  update(s: Surroundings): void {
    const { engine, site } = this;
    const now = engine.now;
    this.open = smoothstep(0, 6, now - this.openAt);
    const deep = clamp01(s.depth / 6000);
    this.turbulence += (Math.random() - this.turbulence) * 0.25;
    const drift = 0.8 + 0.2 * Math.sin(now * 0.21) * Math.sin(now * 0.083 + 1);
    const water = site.water * this.open * drift * (1 - 0.5 * deep);
    this.bed.gain.to(0.16 * water, 0.8);
    this.bedAir.gain.to(0.02 * water, 0.8);
    this.bedAir.pan.to(0.5 * Math.sin(now * 0.05), 1);

    const vent = this.nearest(s, 'vent', VENT_RANGE_M);
    if (this.vent && site.vent) {
      const near = vent ? (1 - vent.distance / VENT_RANGE_M) ** 2 : 0;
      const close = vent ? 1 / (1 + (vent.distance / 14) ** 2) : 0;
      const pan = vent
        ? bearing(s.position, s.forward, vent.site.position).pan * clamp01(vent.distance / 8)
        : 0;
      const churn = 0.7 + 0.6 * this.turbulence;
      this.vent.rumble.gain.to(0.5 * site.vent.rumble * near * churn * this.open, 0.12);
      this.vent.growl.gain.to(0.62 * site.vent.rumble * near ** 1.4 * churn * this.open, 0.1);
      this.vent.hiss.gain.to(
        site.vent.hiss * (0.26 * close + 0.022 * near) * (0.85 + 0.3 * this.turbulence) * this.open,
        0.12,
      );
      this.vent.hiss.hz.to(lerp(750, 2700, close), 0.3);
      for (const layer of [this.vent.rumble, this.vent.growl, this.vent.hiss])
        layer.pan.to(pan, 0.15);
      if (vent && vent.distance < 80) this.say('vent', 'Vent rumbling', 3, 30);
      if (vent && vent.distance < 45 && now >= this.next.bubble) {
        this.next.bubble = now + wait(3, 9);
        playTake(engine, this.bank.get('bubbles'), {
          bus: 'outside',
          gain: 0.09 * near,
          pan,
          rate: wait(0.7, 1.1),
          send: 0.2,
        });
      }
    }

    const reef = this.nearest(s, 'reef', REEF_RANGE_M);
    const crackle = Math.max(
      site.shrimp ? site.shrimp.level * (1 - smoothstep(...site.shrimp.fadeM, s.depth)) : 0,
      reef ? 0.3 * (1 - reef.distance / REEF_RANGE_M) ** 2 : 0,
    );
    this.reef.near.gain.to(0.16 * crackle ** 1.5 * this.open, 0.6);
    this.reef.far.gain.to(0.2 * crackle * this.open, 0.6);
    if (crackle > 0.25) this.say('shrimp', 'Shrimp crackling', 3, 45);

    this.moment(s, now);
    // Ornament stands aside when the mix is busy, and until the place has opened.
    if (now < this.openAt || engine.voices > 60) return;
    if (site.creak) this.wreck(s, now);
    if (site.ice && now >= this.next.ice) this.ice(now);
    if (site.spermWhales && now >= this.next.clicks) this.whaleTrain(now);
    if (site.earth && now >= this.next.earth) {
      this.next.earth = now + wait(35, 100);
      playTake(engine, this.bank.get('brown'), {
        bus: 'outside',
        gain: 0.75 * site.earth,
        attack: 3,
        release: 1.6,
        seconds: wait(4, 7),
        lowpass: 150,
        pan: wait(-0.6, 0.6),
        rate: 0.6,
      });
      if (site.earth > 0.3) this.say('earth', 'Distant rumble', 4, 60);
    }
    this.humpbacks(s, now);
  }

  private nearest(
    s: Surroundings,
    kind: SoundSite['kind'],
    range: number,
  ): { site: SoundSite; distance: number } | null {
    let best: { site: SoundSite; distance: number } | null = null;
    for (const site of s.sources) {
      if (site.kind !== kind) continue;
      const p = site.position;
      const distance = Math.hypot(p.x - s.position.x, p.y - s.position.y, p.z - s.position.z);
      if (distance < (best?.distance ?? range)) best = { site, distance };
    }
    return best;
  }

  private wreck(s: Surroundings, now: number): void {
    if (now < this.next.creak) return;
    const wreck = this.nearest(s, 'wreck', WRECK_RANGE_M);
    this.next.creak = now + wait(9, 26);
    if (!wreck) return;
    const near = 1 - wreck.distance / WRECK_RANGE_M;
    const { pan } = bearing(s.position, s.forward, wreck.site.position);
    const timber = this.site.creak === 'timber';
    const long = Math.random() < 0.55;
    playTake(this.engine, this.bank.get(timber ? 'timber' : long ? 'groan' : 'creak'), {
      bus: 'outside',
      gain: (timber ? 0.15 : long ? 0.24 : 0.14) * (0.25 + 0.75 * near),
      rate: timber ? wait(0.7, 1) : wait(0.62, 0.95),
      pan,
      send: 0.85 - 0.3 * near,
      lowpass: lerp(1100, 3200, near),
    });
    if (!timber && long && Math.random() < 0.4)
      playTake(this.engine, this.bank.get('thunk'), {
        bus: 'outside',
        gain: 0.16 * near,
        rate: 0.8,
        pan,
        delay: wait(1.5, 3),
        send: 0.9,
      });
    this.say('wreck', timber ? 'Timber creaking' : 'Metal groaning', 3, 25);
  }

  private ice(now: number): void {
    this.next.ice = now + wait(9, 24);
    const pan = wait(-0.7, 0.7);
    playTake(this.engine, this.bank.get('ice'), {
      bus: 'outside',
      gain: wait(0.07, 0.14),
      rate: wait(0.6, 0.95),
      pan,
      send: 1.1,
      lowpass: 1300,
    });
    if (Math.random() < 0.45)
      for (let i = 0, n = 1 + Math.floor(Math.random() * 3); i < n; i++)
        playTake(this.engine, this.bank.get('iceChirp'), {
          bus: 'outside',
          gain: wait(0.03, 0.07),
          rate: wait(0.7, 1.1),
          pan: -pan * 0.7,
          delay: 1.5 + i * wait(0.3, 1.2),
          send: 1.2,
          lowpass: 2600,
        });
    this.say('ice', 'Ice groaning far above', 4, 40);
  }

  private whaleTrain(now: number): void {
    const clicks = 7 + Math.floor(Math.random() * 14);
    const gap = wait(0.45, 0.85);
    const pan = wait(-0.8, 0.8);
    const gain = wait(0.05, 0.11);
    let delay = 0;
    for (let i = 0; i < clicks; i++) {
      playTake(this.engine, this.bank.get('whaleClick'), {
        bus: 'outside',
        gain: gain * wait(0.8, 1.1),
        pan,
        delay,
        send: 0.9,
        lowpass: 4200,
      });
      delay += gap * wait(0.95, 1.05);
    }
    this.next.clicks = now + delay + wait(9, 28);
    this.say('clicks', 'Sperm whale clicking, far off', 4, 40);
  }

  /** The ground moving: a slide coming down the canyon, a tremor, lava breaking out. */
  private moment(s: Surroundings, now: number): void {
    if (!this.ground) return;
    const kind = this.site.moment;
    const t = clamp01(s.tension);
    const shake = kind === 'tremor' ? 0.45 + 0.9 * this.turbulence : 0.85 + 0.25 * this.turbulence;
    const slew = kind === 'tremor' ? 0.07 : 0.3;
    this.ground.low.gain.to(1.1 * t * shake, slew);
    this.ground.low.hz.to(70 + 130 * t, 0.4);
    this.ground.mid.gain.to((kind === 'slide' ? 1.9 : 1) * t ** 1.8 * shake, slew);
    this.ground.mid.hz.to(lerp(260, kind === 'slide' ? 1100 : 560, t), 0.4);
    if (t < 0.12 || now < this.next.rock || this.engine.voices > 60) return;
    this.next.rock = now + wait(0.1, 1.3) / (0.3 + t * (kind === 'lava' ? 2.4 : 1.6));
    const near = Math.random() ** 2;
    playTake(
      this.engine,
      this.bank.get(kind === 'lava' && Math.random() < 0.3 ? 'bubbles' : 'rock'),
      {
        bus: 'outside',
        gain: (0.12 + 0.4 * near) * (0.4 + 0.6 * t),
        rate: wait(0.55, 1.2),
        pan: wait(-0.9, 0.9),
        send: 0.6,
        lowpass: lerp(700, 3000, near),
      },
    );
    this.say(
      'ground',
      kind === 'slide'
        ? 'Roar of moving sediment'
        : kind === 'lava'
          ? 'Lava cracking'
          : 'The ground shaking',
      3,
      12,
    );
  }

  /** The one recording: NOAA's humpback, fetched only where humpbacks go. */
  private humpbacks(s: Surroundings, now: number): void {
    const inRange = s.whaleHabitat && s.depth > 5 && s.depth < 1000;
    if (!inRange) {
      this.stopHumpback?.();
      this.stopHumpback = null;
      return;
    }
    if (this.humpback === null) {
      this.humpback = 'loading';
      void fetch(publicUrl('audio/noaa-humpback.ogg'))
        .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error('Audio unavailable'))))
        .then((b) => this.engine.ctx.decodeAudioData(b))
        .then((b) => {
          if (!this.disposed) this.humpback = b;
        })
        // Optional: a dive is complete without it.
        .catch(() => {});
      return;
    }
    if (this.humpback === 'loading' || now < this.next.whale || this.stopHumpback) return;
    this.next.whale = now + WHALE_GAP_S;
    this.stopHumpback = playTake(this.engine, this.humpback, {
      bus: 'outside',
      gain: 0.22,
      // PMEL publishes this recording at ten times speed. This restores it.
      rate: 0.1,
      send: 0.5,
      pan: wait(-0.6, 0.6),
      onEnded: () => (this.stopHumpback = null),
    });
    this.say('whale', 'Humpback calling, far off', 4, 30);
  }

  private readonly said = new Map<string, number>();
  private say(id: string, text: string, durationS: number, gapS: number): void {
    const now = this.engine.now;
    if (this.disposed || this.open < 0.3 || now - (this.said.get(id) ?? -Infinity) < gapS) return;
    this.said.set(id, now);
    this.captions.emit({ id, text, durationS });
  }

  stop(): void {
    this.disposed = true;
    this.stopHumpback?.();
    for (const group of [this.vent, this.reef, this.ground])
      for (const layer of Object.values(group ?? {})) (layer as Layer).stop();
    this.bed.stop();
    this.bedAir.stop();
  }
}
