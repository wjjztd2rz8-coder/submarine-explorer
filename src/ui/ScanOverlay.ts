/**
 * What the find flow says in words: one line in the guidance slot.
 *
 * The world does the pointing (the ping's answers, the ring on the subject),
 * so this only names the goal and its distance, says the one thing in the way
 * (too deep, lamps off, blocked), and gives a direction once the player has
 * been getting nowhere for a while. Results of incidental finds land here too.
 */

import type { ScanConfig } from '../core/Config.js';
import { contactLabel, type ContactState } from '../game/Contacts.js';
import type { GuidanceMessage } from '../game/Guidance.js';
import type { ScanView } from '../game/Scanner.js';
import { GuidanceSlot } from './GuidanceSlot.js';
import { hudRegions } from './hudRegions.js';

export interface ScanOverlayKeys {
  scan: string;
  guide: string;
  rise?: string;
  sink?: string;
  lights?: string;
}

const isTouch = (): boolean =>
  typeof document !== 'undefined' && document.documentElement.classList.contains('is-touch');

const metres = (m: number): string => `${Math.max(0, Math.round(m / 5) * 5)} m`;

/** A depth instruction when the target is well above or below, else null. */
export const depthCue = (
  distance: number,
  vertDeg: number,
  keys?: Pick<ScanOverlayKeys, 'rise' | 'sink'>,
): string | null => {
  const dy = distance * Math.sin((vertDeg * Math.PI) / 180);
  if (Math.abs(dy) < 40 || Math.abs(vertDeg) < 12) return null;
  // Touch players have the labelled Rise/Sink slider; keys are named only off touch.
  const key = isTouch() ? undefined : dy > 0 ? keys?.rise : keys?.sink;
  return `${dy > 0 ? 'Go up' : 'Go down'} ${metres(Math.abs(dy))}${key ? ` (hold ${key})` : ''}`;
};

/** Where it lies, the way a co-pilot would say it. Positive turns are to starboard. */
export const bearingWords = (turnDeg: number): string => {
  const a = Math.abs(turnDeg);
  const side = turnDeg >= 0 ? 'right' : 'left';
  if (a < 12) return 'dead ahead';
  if (a < 45) return `ahead, to the ${side}`;
  if (a < 135) return `to your ${side}`;
  return `behind you, turn ${side}`;
};

export class ScanOverlay {
  readonly root: HTMLDivElement;
  /** The one guidance card; every text source offers its message here. */
  readonly slot: GuidanceSlot;
  private suppressed = false;
  private complete: { title: string; fact?: string; firstTime: boolean; left: number } | null =
    null;
  /** One-line cue when a prop blocks the straight approach (from the HUD). */
  private approachObstacle: string | null = null;
  /** Direction in words: the player has been getting nowhere (`game/Ping.ts` Helper). */
  private pointing = false;
  private contactState: ((id: string) => ContactState | null) | null = null;

  constructor(
    private readonly config: Pick<
      ScanConfig,
      'ringSizePx' | 'ringStrokePx' | 'completeBannerSeconds'
    >,
    parent?: HTMLElement,
  ) {
    this.root = document.createElement('div');
    this.root.className = 'scan-overlay';
    this.slot = new GuidanceSlot(config.ringSizePx, config.ringStrokePx);
    (parent ?? document.body).appendChild(this.root);
    // The card lives in the HUD's guidance region.
    (parent ?? hudRegions()).appendChild(this.slot.root);
  }

  /** Discard all guidance while play is covered (e.g. by the Journal). */
  setSuppressed(suppressed: boolean): void {
    this.suppressed = suppressed;
    this.slot.setSuppressed(suppressed);
    if (suppressed) this.clear();
  }

  /** Discard the previous dive's guidance and result priority. */
  clear(): void {
    this.complete = null;
    this.approachObstacle = null;
    this.slot.clear();
  }

  setApproachObstacle(detail: string | null): void {
    this.approachObstacle = detail;
  }

  setPointing(on: boolean): void {
    this.pointing = on;
  }

  setContactState(state: (id: string) => ContactState | null): void {
    this.contactState = state;
  }

  /** The result of an incidental find (an animal, a curiosity), for `completeBannerSeconds`. */
  showComplete(title: string, firstTime: boolean, fact?: string): void {
    if (this.suppressed) return;
    this.complete = { title, fact, firstTime, left: this.config.completeBannerSeconds };
    this.offerComplete();
  }

  private offerComplete(): void {
    const c = this.complete;
    this.slot.offer(
      'complete',
      'discovery',
      c && {
        kicker: c.firstTime ? 'New in the Journal' : 'Seen again',
        text: c.title,
        detail: c.fact,
        tone: c.firstTime ? 'cyan' : 'dim',
      },
    );
  }

  /** @param lampsOff the subject cannot be recorded because the boat is dark */
  update(view: ScanView, keys: ScanOverlayKeys, dt: number, lampsOff = false): void {
    this.slot.tick(dt);
    if (this.suppressed) return;
    if (this.complete) {
      this.complete.left -= dt;
      if (this.complete.left <= 0) this.complete = null;
    }
    this.offerComplete();
    const { scan, objective } = this.messages(view, keys, lampsOff);
    this.slot.offer('scan', 'scan', scan);
    this.slot.offer('objective', 'objective', objective);
  }

  /** Scanner names are the authored ones; an unidentified contact keeps its secret. */
  private label(id: string | null, name: string): string {
    const state = id ? this.contactState?.(id) : null;
    return state ? contactLabel({ name }, state) : name;
  }

  private messages(
    view: ScanView,
    keys: ScanOverlayKeys,
    lampsOff: boolean,
  ): { scan: GuidanceMessage | null; objective: GuidanceMessage | null } {
    if (view.phase === 'scanning')
      return {
        scan: {
          kicker: '',
          text: this.label(view.activeId, view.activeName),
          detail: 'Keep it in the light',
          tone: 'cyan',
        },
        objective: null,
      };
    if (view.objectiveId === null || !view.objectiveName) return { scan: null, objective: null };
    const turn = view.objectiveTurnDeg;
    const distance = metres(view.objectiveDistance);
    const lost = view.phase === 'interrupted' && view.activeId === view.objectiveId;
    const facing = Math.abs(turn) < 30;
    const overhead =
      view.objectiveDistance * Math.cos((view.objectiveVertDeg * Math.PI) / 180) <
      view.objectiveRadius;
    // Straight above or below it no amount of driving helps: only depth does.
    const depth =
      !view.objectiveInRange && (overhead || this.pointing)
        ? depthCue(view.objectiveDistance, view.objectiveVertDeg, keys)
        : null;
    const detail =
      this.approachObstacle ??
      depth ??
      (view.objectiveInRange && lampsOff
        ? `Too dark to record. ${isTouch() ? 'Turn the lights on' : `Lamps: ${keys.lights ?? 'L'}`}`
        : lost && !facing
          ? `You lost it, ${bearingWords(turn)}`
          : this.pointing
            ? `${distance}, ${bearingWords(turn)}`
            : distance);
    return {
      scan: null,
      objective: {
        kicker: '',
        text: this.label(view.objectiveId, view.objectiveName),
        detail,
        tone: 'dim',
      },
    };
  }

  dispose(): void {
    this.slot.dispose();
    this.root.remove();
  }
}
