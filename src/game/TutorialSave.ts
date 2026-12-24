/**
 * Onboarding save: which controls the player has used and
 * which hints were shown. Own key, so it never disturbs settings or discovery
 * migrations; a missing, old or malformed record means "new player".
 */

import type { SettingsStorage } from '../core/Save.js';
import { CUE_IDS, type CueId } from './ControlCues.js';
import { HINT_ORDER, type HintId } from './Hints.js';

export const ONBOARD_STORAGE_KEY = 'subexplorer.onboard.v1';
const ONBOARD_VERSION = 1;

interface OnboardRecord {
  version: 1;
  /** Controls used at least once; the others are still named on screen. */
  used: CueId[];
  seenHints: HintId[];
}

export function migrateOnboard(raw: unknown): OnboardRecord {
  const out: OnboardRecord = { version: 1, used: [], seenHints: [] };
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return out;
  const o = raw as Record<string, unknown>;
  if (o.version !== undefined && o.version !== 1) return out;
  if (Array.isArray(o.used)) out.used = CUE_IDS.filter((id) => (o.used as unknown[]).includes(id));
  if (Array.isArray(o.seenHints))
    out.seenHints = HINT_ORDER.filter((id) => (o.seenHints as unknown[]).includes(id));
  return out;
}

function safeStorage(): SettingsStorage | null {
  try {
    return (globalThis as { localStorage?: SettingsStorage }).localStorage ?? null;
  } catch {
    return null;
  }
}

export class TutorialSave {
  private data: OnboardRecord;
  private readonly readOnly: boolean;

  constructor(private readonly storage: SettingsStorage | null = safeStorage()) {
    let raw: unknown = null;
    let text: string | null = null;
    let readFailed = false;
    try {
      text = storage?.getItem(ONBOARD_STORAGE_KEY) ?? null;
    } catch {
      readFailed = true;
    }
    try {
      raw = JSON.parse(text ?? 'null');
    } catch {
      /* Session only. */
    }
    const version = (raw as { version?: unknown } | null)?.version;
    this.readOnly = readFailed || (typeof version === 'number' && version > ONBOARD_VERSION);
    this.data = migrateOnboard(raw);
    // Persist the filtered hint list for known saves; never overwrite future data.
    const seen = (raw as { seenHints?: unknown } | null)?.seenHints;
    if (
      !this.readOnly &&
      (version === undefined || version === ONBOARD_VERSION) &&
      Array.isArray(seen) &&
      seen.some((id) => !HINT_ORDER.includes(id as HintId))
    )
      this.save({});
  }

  get(): OnboardRecord {
    return { ...this.data, used: [...this.data.used], seenHints: [...this.data.seenHints] };
  }

  save(patch: Partial<Omit<OnboardRecord, 'version'>>): void {
    this.data = migrateOnboard({ ...this.data, ...patch });
    if (this.readOnly) return;
    try {
      this.storage?.setItem(ONBOARD_STORAGE_KEY, JSON.stringify(this.data));
    } catch {
      /* Session only. */
    }
  }
}
