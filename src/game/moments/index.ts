import { lightsOut } from './blake.js';
import type { Moment } from './types.js';

/** One signature moment per site. */
export const MOMENTS: Record<string, () => Moment> = {
  'blake-plateau-corals': lightsOut,
};
