/**
 * The guidance slot's priority rule. Pure logic: the HUD feeds it whatever each
 * source currently wants to say and shows the single winner.
 *
 * Order, most important first:
 *   urgent     hull, supplies and seabed warnings
 *   scan       a find being recorded
 *   discovery  a result: New Journal entry, a sample, a sighting
 *   hint       the tutorial step or a one-shot contextual hint
 *   objective  the standing "where next" line
 *
 * Hints and tutorial steps are timed or one-shot, so they preempt the standing
 * objective line; otherwise the objective would hide them for the whole dive.
 */

export type GuidanceKind = 'urgent' | 'scan' | 'discovery' | 'hint' | 'objective';

export const GUIDANCE_ORDER: readonly GuidanceKind[] = [
  'urgent',
  'scan',
  'discovery',
  'hint',
  'objective',
];

type GuidanceTone = 'cyan' | 'amber' | 'dim' | 'alert';

export interface GuidanceMessage {
  /** Small label above the text, e.g. "New Journal entry". */
  kicker: string;
  /** The main line: a name or an instruction. */
  text: string;
  /** Optional second line, e.g. "Hold SCAN". */
  detail?: string;
  /** Optional incidental contact, separate from the objective cue. */
  secondary?: string;
  tone: GuidanceTone;
  /** A progress ring with a short label (percent or range). */
  ring?: { progress: number; label: string };
  /** Tutorial step id; the slot shows a Skip button for it. */
  step?: string;
  /** Shows a Skip button that calls this. */
  onSkip?: () => void;
}

export interface GuidanceOffer {
  kind: GuidanceKind;
  message: GuidanceMessage;
  /** When the message last changed. Within one kind the newest wins. */
  since: number;
}

function rank(offer: GuidanceOffer): number {
  return GUIDANCE_ORDER.indexOf(offer.kind);
}

/** The single message to show, or null when nothing is offered. */
export function pickGuidance(
  offers: Iterable<GuidanceOffer>,
): { kind: GuidanceKind; message: GuidanceMessage } | null {
  let best: GuidanceOffer | null = null;
  for (const offer of offers) {
    if (!best) best = offer;
    else {
      const a = rank(offer);
      const b = rank(best);
      if (a < b || (a === b && offer.since >= best.since)) best = offer;
    }
  }
  return best ? { kind: best.kind, message: best.message } : null;
}
