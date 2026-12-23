/**
 * What each site sounds like. Shared code reads these fields and never asks which site it is.
 * Everything here is something that is, or could be, heard there; sources are in docs/audio.md.
 */
import type { Space } from './dsp.js';

export interface SiteSound {
  /** How the water around the site rings after a ping. */
  space: keyof typeof SPACES;
  /** Broad movement of water, 0..1. */
  water: number;
  /** Hot vents: weight of the low rumble and of the near hiss, 0..1. */
  vent?: { rumble: number; hiss: number };
  /** Metal or timber working in a wreck nearby. */
  creak?: 'metal' | 'timber';
  /** People died in this wreck, or it is treated as a grave: finds get one low chord. */
  quietFinds?: boolean;
  /** Pack ice far overhead. */
  ice?: boolean;
  /** Snapping shrimp, fading out between these depths (m). */
  shrimp?: { level: number; fadeM: [number, number] };
  /** Sperm whales hunting some way off. */
  spermWhales?: boolean;
  /** The ground itself: distant earth sounds, 0..1. */
  earth?: number;
  /** How the ground behaves when a moment builds. */
  moment?: 'slide' | 'tremor' | 'lava';
  /** Scale on how often the score speaks. */
  music?: number;
}

export const SPACES = {
  /** Open abyssal plain: a slow dark bloom with nothing to answer. */
  abyss: { tail: 6.6, bright: 2800, dark: 900, bloom: 0.09 },
  /** Walls either side, one near, one far. */
  canyon: {
    tail: 5.4,
    bright: 3200,
    dark: 950,
    bloom: 0.04,
    walls: [
      [0.38, 0.9, -0.8],
      [0.83, 0.65, 0.8],
      [1.4, 0.4, -0.5],
      [2.1, 0.22, 0.5],
    ],
  },
  /** Bare young rock close around. */
  volcanic: {
    tail: 4.4,
    bright: 3600,
    dark: 1000,
    bloom: 0.03,
    walls: [
      [0.24, 0.7, 0.6],
      [0.52, 0.5, -0.6],
    ],
  },
  /** A round shaft in limestone. */
  shaft: {
    tail: 3.6,
    bright: 5200,
    dark: 1300,
    bloom: 0.02,
    walls: [
      [0.2, 0.85, 0],
      [0.4, 0.6, 0],
      [0.6, 0.42, 0],
      [0.8, 0.3, 0],
      [1, 0.2, 0],
    ],
  },
  /** A soft muddy bottom under a hard ceiling of ice. */
  ice: { tail: 6, bright: 3800, dark: 1200, bloom: 0.16, walls: [[1.9, 0.35, 0]] },
  /** Eleven kilometres down between two walls: the tail outlasts everything else. */
  trench: {
    tail: 7.4,
    bright: 2400,
    dark: 850,
    bloom: 0.2,
    walls: [
      [1.2, 0.45, -0.9],
      [2.3, 0.3, 0.9],
    ],
  },
} as const satisfies Record<string, Space>;

const DEFAULT_SITE: SiteSound = { space: 'abyss', water: 0.5 };

const SITES: Record<string, SiteSound> = {
  titanic: { space: 'abyss', water: 0.5, creak: 'metal', quietFinds: true, music: 0.8 },
  bismarck: { space: 'abyss', water: 0.4, creak: 'metal', quietFinds: true, music: 0.7 },
  endurance: {
    space: 'ice',
    water: 0.35,
    creak: 'timber',
    quietFinds: true,
    ice: true,
    music: 0.8,
  },
  'lost-city': { space: 'volcanic', water: 0.5, vent: { rumble: 0.35, hiss: 0.55 } },
  'beebe-vent-field': { space: 'volcanic', water: 0.3, vent: { rumble: 1, hiss: 1 }, earth: 0.2 },
  'axial-seamount-ashes': {
    space: 'volcanic',
    water: 0.4,
    vent: { rumble: 0.8, hiss: 0.8 },
    earth: 0.4,
    moment: 'lava',
  },
  kamaehuakanaloa: {
    space: 'volcanic',
    water: 0.45,
    vent: { rumble: 0.6, hiss: 0.5 },
    earth: 0.6,
    moment: 'tremor',
  },
  'hunga-tonga-caldera': {
    space: 'volcanic',
    water: 0.7,
    vent: { rumble: 0.7, hiss: 0.6 },
    earth: 0.5,
    moment: 'tremor',
  },
  'great-blue-hole': { space: 'shaft', water: 0.45, shrimp: { level: 1, fadeM: [15, 95] } },
  'hudson-canyon': { space: 'canyon', water: 0.5, spermWhales: true },
  'monterey-canyon': { space: 'canyon', water: 0.6, moment: 'slide' },
  'blake-plateau-corals': { space: 'abyss', water: 0.8 },
  'challenger-deep': { space: 'trench', water: 0.06, earth: 0.12, music: 0.3 },
};

export const siteSound = (id: string | null | undefined): SiteSound =>
  (id && SITES[id]) || DEFAULT_SITE;
