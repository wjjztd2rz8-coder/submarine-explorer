/** One-off sounds: the find, the boat's machinery, contact, and the camera. */
import type { AudioEngine } from './AudioEngine.js';
import type { Bank, SoundName } from './Bank.js';
import { playTake, playTone } from './voices.js';

/** Notes used throughout. Everything tonal in the game sits in D, so nothing can clash. */
export const NOTE = {
  D1: 36.71,
  D2: 73.42,
  A2: 110,
  D3: 146.83,
  A3: 220,
  D4: 293.66,
  E4: 329.63,
  Fs4: 369.99,
  A4: 440,
  Cs5: 554.37,
  E5: 659.26,
  Fs5: 739.99,
  A5: 880,
  E6: 1318.5,
} as const;

/** Soft-edged harmonics: between a bowed string and a voice. */
const WARM = [
  [1, 1],
  [2, 0.34],
  [3, 0.2],
  [4, 0.08],
  [5, 0.05],
] as const;
/** Low notes that a phone speaker can only suggest: more of their weight sits in the overtones. */
const LOW = [
  [1, 1],
  [2, 0.6],
  [3, 0.55],
  [4, 0.4],
  [5, 0.3],
  [6, 0.16],
] as const;
const PURE = [
  [1, 1],
  [2, 0.08],
] as const;

/**
 * The Find. A breath, then a chord opens from the bottom up, each voice slower to arrive than the last, and
 * is left to ring. No melody and no beat: it should feel like a light coming up, not like a prize.
 */
export function playFind(engine: AudioEngine, bank: Bank, quiet: boolean): void {
  engine.duck('outside', quiet ? 0.6 : 0.35, 3, 5);
  engine.duck('sub', 0.5, 2.5, 4);
  if (quiet) {
    // A grave: low, open, over almost before it is noticed.
    const chord = [
      [NOTE.D2, 0.05],
      [NOTE.A2, 0.042],
      [NOTE.D3, 0.04],
      [NOTE.A3, 0.026],
      [NOTE.D4, 0.014],
    ] as const;
    for (const [hz, gain] of chord)
      playTone(engine, {
        bus: 'ui',
        hz,
        partials: LOW,
        attack: 1.3,
        hold: 0.5,
        decay: 5.5,
        gain,
        send: 0.4,
        lowpass: 1500,
      });
    return;
  }
  playTake(engine, bank.get('white'), {
    bus: 'ui',
    gain: 0.05,
    attack: 0.7,
    seconds: 0.7,
    lowpass: 2400,
    highpass: 500,
    send: 0.7,
  });
  const chord = [
    [NOTE.D2, 0.15, 0],
    [NOTE.D3, 0.12, 0.05],
    [NOTE.A3, 0.1, 0.18],
    [NOTE.E4, 0.09, 0.34],
    [NOTE.Fs4, 0.085, 0.52],
    [NOTE.A4, 0.075, 0.72],
    [NOTE.Cs5, 0.055, 0.98],
    [NOTE.E5, 0.05, 1.25],
  ] as const;
  chord.forEach(([hz, gain, delay], i) => {
    for (const side of [-1, 1] as const)
      playTone(engine, {
        bus: 'ui',
        hz: hz * (1 + side * 0.0016),
        partials: WARM,
        attack: 0.55 + i * 0.06,
        hold: 0.5,
        decay: 5,
        gain: gain * 0.62,
        pan: side * (0.12 + i * 0.09),
        send: 0.5,
        delay,
        lowpass: 2600 + i * 250,
        vibrato: { hz: 4.3 + i * 0.13, cents: 4 },
      });
  });
  // The light itself, high and late.
  for (const [hz, delay, pan] of [
    [NOTE.A5, 1.5, -0.4],
    [NOTE.E6, 1.95, 0.45],
  ] as const)
    playTone(engine, {
      bus: 'ui',
      hz,
      partials: PURE,
      attack: 0.25,
      decay: 4,
      gain: 0.028,
      pan,
      send: 1.2,
      delay,
    });
}

/** Already recorded: the top of the same chord, quietly. */
export function playRepeatFind(engine: AudioEngine): void {
  for (const [hz, delay] of [
    [NOTE.A4, 0],
    [NOTE.E5, 0.14],
  ] as const)
    playTone(engine, {
      bus: 'ui',
      hz,
      partials: PURE,
      attack: 0.03,
      decay: 1.6,
      gain: 0.07,
      send: 0.4,
      delay,
    });
}

/** Something nearby is worth a look: two soft falling notes. */
export function playNotice(engine: AudioEngine): void {
  for (const [hz, delay] of [
    [NOTE.E5, 0],
    [NOTE.A4, 0.22],
  ] as const)
    playTone(engine, {
      bus: 'sonar',
      hz,
      partials: PURE,
      attack: 0.02,
      decay: 1.4,
      gain: 0.07,
      send: 0.6,
      delay,
    });
}

/** Passing a milestone in the fall: one felt-hammer note, lower each time. */
export function playMilestone(engine: AudioEngine, index: number): void {
  const falling = [NOTE.A4, NOTE.Fs4, NOTE.E4, NOTE.D4, 246.94, NOTE.A3, 164.81, NOTE.D3];
  playTone(engine, {
    bus: 'music',
    hz: falling[Math.min(index, falling.length - 1)]!,
    partials: [
      [1, 1],
      [2, 0.3],
      [3, 0.09],
      [4.02, 0.05],
    ],
    attack: 0.012,
    decay: 3.6,
    gain: 0.11,
    send: 0.9,
    lowpass: 1800,
  });
}

/** The hull meets the seabed, or something harder. `speed` in m/s. */
export function playContact(engine: AudioEngine, bank: Bank, speed: number): void {
  const force = Math.min(1, Math.max(0.12, speed / 4));
  if (force > 0.35) engine.duck('music', 0.5, 0.5, 2);
  playTake(engine, bank.get('thunk'), {
    bus: 'sub',
    gain: 0.3 + 0.5 * force,
    rate: 1.1 - 0.35 * force,
    send: 0.2,
  });
  // Silt: a soft rush that hangs about after the blow.
  playTake(engine, bank.get('white'), {
    bus: 'sub',
    gain: 0.05 + 0.1 * force,
    attack: 0.03,
    seconds: 0.25 + 0.4 * force,
    lowpass: 700 + 900 * force,
    highpass: 180,
  });
  if (force > 0.5)
    playTake(engine, bank.get('groan'), {
      bus: 'sub',
      gain: 0.22 * force,
      rate: 1.25,
      delay: 0.12,
      send: 0.3,
    });
}

/** The hull taking load. `weight` 0 is a tick, 1 is the whole frame moving. */
export function playStress(
  engine: AudioEngine,
  bank: Bank,
  weight: number,
  pan = Math.random() * 1.4 - 0.7,
): void {
  const heavy = Math.random() < weight;
  const name: SoundName = heavy ? 'groan' : weight > 0.25 && Math.random() < 0.5 ? 'creak' : 'tick';
  const place = { bus: 'sub' as const, pan, send: 0.22 + 0.3 * weight };
  if (name === 'groan') {
    playTake(engine, bank.get('groan'), {
      ...place,
      gain: 0.16 + 0.3 * weight,
      rate: 1.25 - 0.35 * weight + Math.random() * 0.12,
      lowpass: 3200,
    });
    if (weight > 0.55)
      playTake(engine, bank.get('thunk'), {
        ...place,
        gain: 0.28 * weight,
        rate: 0.75,
        delay: 0.9 + Math.random(),
      });
    return;
  }
  const count = name === 'tick' ? 1 + Math.floor(Math.random() * 3) : 1;
  for (let i = 0, delay = 0; i < count; i++, delay += 0.07 + Math.random() ** 2 * 0.5)
    playTake(engine, bank.get(name), {
      ...place,
      gain: (name === 'tick' ? 0.17 : 0.15) * (1 + weight) * (0.5 + Math.random() * 0.5),
      rate: 1.25 - 0.45 * weight + Math.random() * 0.2,
      delay,
    });
}

/** Lamps: a relay you can feel, then the filaments warming. */
export function playLamps(engine: AudioEngine, bank: Bank, on: boolean): void {
  playTake(engine, bank.get('relay'), {
    bus: 'sub',
    gain: on ? 0.8 : 0.6,
    rate: on ? 1 : 0.78,
    send: 0.12,
  });
  if (!on) return;
  playTake(engine, bank.get('relay'), {
    bus: 'sub',
    gain: 0.45,
    rate: 1.35,
    delay: 0.09,
    send: 0.12,
  });
  playTone(engine, {
    bus: 'sub',
    hz: 120,
    partials: [
      [1, 0.6],
      [2, 0.5],
      [4, 0.3],
      [6, 0.16],
      [10, 0.06],
    ],
    attack: 0.18,
    hold: 0.12,
    decay: 1.1,
    gain: 0.07,
    delay: 0.1,
  });
}

/** Tanks blowing (up) or flooding (down). The rush itself is a layer in BoatSound. */
export function playValve(engine: AudioEngine, bank: Bank, up: boolean): void {
  playTake(engine, bank.get('relay'), { bus: 'sub', gain: 0.2, rate: up ? 0.85 : 0.6, send: 0.1 });
  playTake(engine, bank.get('bubbles'), {
    bus: 'sub',
    gain: up ? 0.16 : 0.12,
    rate: up ? 1.1 : 0.62,
    delay: 0.12,
    send: 0.15,
  });
}

/** Tanks blown in an emergency: air roars, two firm tones repeat three times and stop. */
export function playEmergency(engine: AudioEngine, bank: Bank): void {
  engine.duck('music', 0.2, 3, 4);
  engine.duck('outside', 0.4, 3, 3);
  playTake(engine, bank.get('white'), {
    bus: 'sub',
    gain: 0.3,
    attack: 0.12,
    seconds: 2.2,
    lowpass: 2600,
    highpass: 160,
    send: 0.2,
  });
  playTake(engine, bank.get('plunge'), { bus: 'sub', gain: 0.5, delay: 0.2, send: 0.2 });
  for (let i = 0; i < 3; i++)
    for (const [hz, offset] of [
      [NOTE.A4, 0],
      [NOTE.E4, 0.22],
    ] as const)
      playTone(engine, {
        bus: 'ui',
        hz,
        partials: [
          [1, 1],
          [2, 0.4],
          [3, 0.28],
        ],
        attack: 0.012,
        hold: 0.13,
        decay: 0.3,
        gain: 0.16,
        delay: i * 0.72 + offset,
        lowpass: 2200,
      });
}

/** The manipulator arm: a small geared motor. */
export function playServo(engine: AudioEngine): void {
  playTone(engine, {
    bus: 'sub',
    hz: 310,
    toHz: 415,
    glideS: 0.32,
    partials: [
      [1, 1],
      [2, 0.5],
      [3.02, 0.3],
    ],
    attack: 0.05,
    hold: 0.22,
    decay: 0.25,
    gain: 0.035,
    vibrato: { hz: 31, cents: 25 },
    lowpass: 1600,
  });
}

export function playShutter(engine: AudioEngine, bank: Bank): void {
  for (const [delay, rate] of [
    [0, 1.9],
    [0.055, 1.5],
  ] as const)
    playTake(engine, bank.get('relay'), { bus: 'ui', gain: 0.24, rate, delay });
}
