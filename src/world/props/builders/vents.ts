/**
 * `procedural:chimney`: a hydrothermal chimney or, with a `feature`, a whole vent set piece. Smoke,
 * shimmer and glow come from the vent environment preset (`world/presets/VentPreset.ts`), which
 * finds these props by their model name.
 */

import { buildCarbonateChimney } from '../finds/lostcity.js';
import { buildVent } from '../finds/vents.js';
import { buildGeo } from '../geo/index.js';
import type { ProceduralBuilder } from './shared.js';

/** Registry entries for this family (`builders/index.ts`). */
export const VENT_BUILDERS = {
  chimney: (input) =>
    input.def.feature
      ? buildGeo(input)
      : input.def.materialHint === 'carbonate'
        ? buildCarbonateChimney(input)
        : buildVent(input, true),
} satisfies Record<'chimney', ProceduralBuilder>;
