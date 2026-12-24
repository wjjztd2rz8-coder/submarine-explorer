/** The Journal's page for each moment: what is real, and what was staged for the dive. */

import type { GuideEntry } from '../Guide.js';

const note = (id: string, title: string, text: string, source: [string, string]): GuideEntry => ({
  id: `event:${id}`,
  title,
  paragraphs: [text],
  facts: [],
  reconstruction: true,
  sources: [{ title: source[0], url: source[1] }],
});

export const MOMENT_NOTES: Record<string, GuideEntry> = {
  'blake-plateau-corals': note(
    'lights-out',
    'Lights out',
    'The Blake Plateau holds the largest known deep-sea coral province on Earth, and surveys off California found that about three quarters of the animals in the water column make their own light. The glow that answers when you switch off your lamps is staged.',
    [
      'Martini and Haddock: Quantification of bioluminescence in the deep sea',
      'https://www.nature.com/articles/srep45750',
    ],
  ),
  'monterey-canyon': note(
    'avalanche',
    'Avalanche',
    'Underwater avalanches of sand and mud race down Monterey Canyon several times a year, and the Coordinated Canyon Experiment clocked them at up to 7.2 m/s over more than 50 km. This one arrives on cue, and faster, for the dive.',
    [
      'MBARI: observations inside an underwater landslide',
      'https://www.mbari.org/news/high-tech-smart-boulders-give-the-first-look-from-inside-an-underwater-landslide/',
    ],
  ),
  endurance: note(
    'her-name',
    'Read her name',
    'When Endurance22 found Shackleton’s ship at 3,008 m in March 2022, her name still arched across the stern above a five-pointed star, kept from her first name, Polaris. The hull here is a model, and the way the letters wake under your lamps is staged.',
    ['Endurance22: Endurance is found', 'https://endurance22.org/endurance-is-found'],
  ),
  'challenger-deep': note(
    'touchdown',
    'Touchdown',
    'The Eastern Pool lies more than 10,920 m down, where baited cameras have filmed swarms of Hirondellea gigas amphipods over soft pale mud. The slow landing and the amphipods that gather on cue are staged.',
    [
      'Stewart and Jamieson: The Five Deeps',
      'http://nora.nerc.ac.uk/id/eprint/524544/1/Stewart_and_Jamieson_2019_The%20five%20deeps.pdf',
    ],
  ),
  'hudson-canyon': note(
    'whale',
    'The whale that answered',
    'Sperm whales hunt along Atlantic canyons like this one, finding squid in the dark with some of the loudest clicks any animal makes. A whale that replies to your ping and comes to look is staged.',
    ['NOAA Fisheries: Sperm whale', 'https://www.fisheries.noaa.gov/species/sperm-whale'],
  ),
};
