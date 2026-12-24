import { touchdown } from './challenger.js';
import { readHerName } from './endurance.js';
import { whale } from './hudson.js';
import { lightsOut } from './blake.js';
import { avalanche } from './monterey.js';
import type { Moment } from './types.js';

/** One signature moment per site. */
export const MOMENTS: Record<string, () => Moment> = {
  'blake-plateau-corals': lightsOut,
  'monterey-canyon': avalanche,
  endurance: readHerName,
  'challenger-deep': touchdown,
  'hudson-canyon': whale,
};
