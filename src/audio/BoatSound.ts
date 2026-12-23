/** Everything the boat itself does continuously: hum, thrusters, tanks, water over the hull, the recorder. */
import type { AudioEngine } from './AudioEngine.js';
import type { Bank } from './Bank.js';
import { Drone } from './Drone.js';
import { NOTE } from './Cues.js';
import { Layer } from './voices.js';
import { clamp01, lerp } from '../util/math.js';

export interface BoatState {
  throttle: number;
  ballast: number;
  speed: number;
  /** 0..1 while the lamps are recording something, else null. */
  recording: number | null;
  /** 0..1 share of the boat's own sound to let through; the fall and the trench hush it. */
  presence: number;
}

/** The ear stops reporting a steady sound; the mix does the same, down to this share over half a minute. */
const HUM_SETTLES_TO = 0.3;
const HUM_SETTLE_S = 14;

export class BoatSound {
  private readonly hum: Drone;
  private readonly fan: Layer;
  private readonly motor: Drone;
  private readonly wash: Layer;
  private readonly rush: Layer;
  private readonly tanks: Layer;
  private readonly recorder: Drone;
  private spun = 0;
  private tanksSince = -Infinity;
  private noticedAt: number;

  constructor(
    private readonly engine: AudioEngine,
    bank: Bank,
  ) {
    this.noticedAt = engine.now;
    // Pumps and scrubbers, tuned to the score so they sit under it.
    this.hum = new Drone(
      engine,
      [
        { hz: NOTE.D2, spread: 9 },
        { hz: NOTE.A2, spread: 5, pan: -0.3 },
        { hz: NOTE.D3 * 2.003, spread: 6, pan: 0.4, colour: [1, 0.2] },
      ],
      { bus: 'sub', lowpass: 700 },
    );
    [1, 0.5, 0.16].forEach((v, i) => this.hum.voices[i]!.to(v, 0.1));
    this.fan = new Layer(engine, bank.get('white'), {
      bus: 'sub',
      type: 'bandpass',
      hz: 820,
      q: 0.7,
    });
    this.motor = new Drone(
      engine,
      [
        { hz: 52, spread: 14, colour: [1, 0.7, 0.55, 0.3, 0.24, 0.12, 0.1, 0.05] },
        // Magnetic whine: the note electric thrusters are known by.
        { hz: 310, spread: 5, pan: 0.2, colour: [1, 0.12, 0.2] },
      ],
      { bus: 'sub', lowpass: 1500, send: 0.06 },
    );
    this.wash = new Layer(engine, bank.get('brown'), {
      bus: 'sub',
      type: 'bandpass',
      hz: 240,
      q: 0.5,
    });
    this.rush = new Layer(engine, bank.get('white'), {
      bus: 'sub',
      type: 'bandpass',
      hz: 380,
      q: 0.6,
    });
    this.tanks = new Layer(engine, bank.get('white'), {
      bus: 'sub',
      type: 'bandpass',
      hz: 1500,
      q: 0.6,
    });
    this.recorder = new Drone(
      engine,
      [
        { hz: NOTE.D3, spread: 5 },
        { hz: NOTE.A3, spread: 7, pan: -0.4 },
        { hz: NOTE.E4, spread: 8, pan: 0.4 },
        { hz: NOTE.A4, spread: 9 },
      ],
      { bus: 'ui', lowpass: 600, send: 0.5 },
    );
  }

  /** Something changed in the cabin: the hum is noticed again for a moment. */
  notice(): void {
    this.noticedAt = this.engine.now;
  }

  update(s: BoatState): void {
    const now = this.engine.now;
    const thrust = clamp01(Math.abs(s.throttle));
    if (Math.abs(thrust - this.spun) > 0.35) {
      this.spun = thrust;
      this.notice();
    }
    const heard =
      HUM_SETTLES_TO + (1 - HUM_SETTLES_TO) * Math.exp(-(now - this.noticedAt) / HUM_SETTLE_S);
    this.hum.level.to(0.009 * heard * s.presence, 0.8);
    this.fan.gain.to(0.005 * heard * s.presence, 0.8);

    // Propellers are heavy: they wind up in a second and take longer to let go.
    const wind = thrust > 0.02 ? 0.35 : 0.9;
    this.motor.level.to((thrust > 0.02 ? 0.03 + 0.045 * thrust : 0) * s.presence, wind);
    this.motor.voices[0]!.to(1, 0.1);
    this.motor.voices[1]!.to(0.1 + 0.16 * thrust, wind);
    for (const p of this.motor.pitch[0]!) p.to(lerp(38, 74, thrust), wind);
    for (const p of this.motor.pitch[1]!) p.to(lerp(210, 392, thrust), wind * 1.3);
    this.motor.hz.to(lerp(500, 1700, thrust), wind);
    this.wash.gain.to(0.34 * thrust ** 1.4 * s.presence, wind);
    this.wash.hz.to(lerp(200, 480, thrust), wind);
    const flow = clamp01(s.speed / 14);
    this.rush.gain.to(0.055 * flow ** 1.5 * s.presence, 0.5);
    this.rush.hz.to(lerp(240, 720, flow), 0.5);

    const tanks = clamp01(Math.abs(s.ballast));
    if (tanks < 0.05) this.tanksSince = -Infinity;
    else if (this.tanksSince === -Infinity) this.tanksSince = now;
    // A full-throated rush that settles quickly: players hold this for a long time.
    const rush = tanks < 0.05 ? 0 : tanks * (0.2 + 0.8 * Math.exp(-(now - this.tanksSince) / 0.7));
    this.tanks.gain.to(rush * (s.ballast > 0 ? 0.12 : 0.085) * s.presence, rush ? 0.09 : 0.25);
    this.tanks.hz.to(s.ballast > 0 ? 1700 : 520, 0.15);

    // Recording: the chord of the find, gathering but not yet open.
    const r = s.recording;
    this.recorder.level.to(r === null ? 0 : 0.05 + 0.05 * r, r === null ? 0.35 : 0.25);
    this.recorder.hz.to(500 + 1700 * (r ?? 0) ** 2, 0.2);
    this.recorder.voices.forEach((v, i) =>
      v.to(clamp01((r ?? 0) * 4 - i + 1) * (1 - i * 0.18), 0.3),
    );
  }

  stop(): void {
    for (const part of [
      this.hum,
      this.fan,
      this.motor,
      this.wash,
      this.rush,
      this.tanks,
      this.recorder,
    ])
      part.stop();
  }
}
