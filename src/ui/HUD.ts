import type { CurrentMode } from '../core/config/modes.js';
/**
 * DOM overlay HUD: the depth line, the depth, supplies when they matter and the
 * urgent-warning text. Warnings are shown by the guidance slot. Plain DOM on purpose -- no framework, and it never touches
 * the WebGL canvas, so it costs nothing per frame beyond a few textContent
 * writes (which we skip when the value has not changed).
 */

import type { SubmarineState } from '../sub/Submarine.js';
import type { PowerState } from '../game/Power.js';
import type { CurrentStatus } from '../world/Currents.js';
import type { HullWarningStyle } from '../core/Save.js';
import { HullGauge } from './HullGauge.js';
import { el } from './dom.js';
import { hudRegions } from './hudRegions.js';

/** Numeric scale factors; CSS clamps individual text sizes for legibility. */
export function uiScaleFactors(width: number, percent: number): { auto: number; user: number } {
  return {
    auto: Math.max(0.8, Math.min(1.25, width / 1920)),
    user: Math.max(80, Math.min(150, Math.round(percent))) / 100,
  };
}

/** Warning thresholds (Config.submarine); see {@link seabedWarning}. */
export interface HudWarnConfig {
  hullRadius: number;
  seabedWarnAltitudeM: number;
  seabedWarnTimeToContactS: number;
  seabedApproachAltitudeM: number;
  /** Once shown, the seabed warning clears only above this altitude... */
  seabedClearAltitudeM: number;
  /** ...and after this many seconds without a trigger. */
  seabedHoldS: number;
  /** Altitude of first contact (hullRadius + seabedClearance). */
  contactAltitudeM: number;
}

const DEFAULT_WARN: HudWarnConfig = {
  hullRadius: 4,
  seabedWarnAltitudeM: 7.5,
  seabedWarnTimeToContactS: 4,
  seabedApproachAltitudeM: 45,
  seabedClearAltitudeM: 13,
  seabedHoldS: 3,
  contactAltitudeM: 5.5,
};

/** Per-frame context the physics snapshot does not carry. */
interface HudContext {
  /** A scan target is in range or a scan is under way: its card outranks the static proximity warning. */
  nearScanTarget?: boolean;
  /** Something else has the pilot close to the seabed on purpose. */
  landing?: boolean;
  /** Frame seconds, for the warning's minimum hold. */
  dt?: number;
  /** What the pilot does to rise, in the current input device's words (e.g. "Slide up to rise"). */
  riseCue?: string;
  simSpeed?: number;
}

/** The depth in the fall's words: "3,768 m". Engine depth is negative below sea level. */
export function formatDepth(depthY: number): string {
  return `${Math.round(Math.max(0, -depthY)).toLocaleString('en-US')} m`;
}

/**
 * SEABED PROXIMITY. Two triggers:
 *  - static: altitude below `seabedWarnAltitudeM` (3 m above contact by
 *    default). Suppressed while a scan target is in range, because wreck
 *    inspection happens at 12-25 m altitude on purpose;
 *  - approach: below `seabedApproachAltitudeM` and closing on the seabed
 *    fast enough to touch within `seabedWarnTimeToContactS`. Never suppressed.
 */
export function seabedWarning(
  altitude: number,
  verticalSpeed: number,
  warn: HudWarnConfig,
  nearScanTarget = false,
): boolean {
  if (altitude < warn.seabedWarnAltitudeM && !nearScanTarget) return true;
  if (altitude < warn.seabedApproachAltitudeM && verticalSpeed < 0) {
    const gap = Math.max(0, altitude - warn.contactAltitudeM);
    if (gap / -verticalSpeed < warn.seabedWarnTimeToContactS) return true;
  }
  return false;
}

/**
 * {@link seabedWarning} with hysteresis: once on, it stays until the trigger has
 * been absent for `seabedHoldS` and the altitude is above `seabedClearAltitudeM`,
 * so hovering at the threshold does not flicker the guidance slot.
 */
export class SeabedWarningLatch {
  private on = false;
  private quietS = 0;

  constructor(private readonly warn: HudWarnConfig) {}

  /** True when the warning should take the slot; a ready scan keeps it unless contact is imminent. */
  update(altitude: number, verticalSpeed: number, nearScanTarget: boolean, dt: number): boolean {
    if (seabedWarning(altitude, verticalSpeed, this.warn, nearScanTarget)) {
      this.on = true;
      this.quietS = 0;
    } else if (this.on) {
      this.quietS += dt;
      if (this.quietS >= this.warn.seabedHoldS && altitude >= this.warn.seabedClearAltitudeM)
        this.on = false;
    }
    return this.on && (!nearScanTarget || seabedWarning(altitude, verticalSpeed, this.warn, true));
  }
}

export class HUD {
  readonly root: HTMLDivElement;
  private readonly depthEl: HTMLElement;
  private readonly tick: HTMLElement;
  private depthText = '';
  private tickAt = '';
  /** Depth of the foot of the line (m). */
  private floorM = 1;
  private readonly hullGauge: HullGauge;
  private readonly speedEl: HTMLDivElement;
  private readonly powerEl: HTMLDivElement;
  private readonly currentEl: HTMLDivElement;
  private currentMode: CurrentMode = 'off';
  private currentStatus: CurrentStatus = 'loading';
  private current = { dirDeg: 0, speedMps: 0 };
  private powerState: PowerState | undefined;
  /** The urgent message for the guidance slot (hull, supplies, seabed), or null. */
  warning: string | null = null;
  private readonly seabed: SeabedWarningLatch;

  constructor(
    parent: HTMLElement = hudRegions(),
    warn: HudWarnConfig = DEFAULT_WARN,
    private readonly currentMinMps = 0.01,
  ) {
    this.seabed = new SeabedWarningLatch(warn);
    this.root = document.createElement('div');
    this.root.className = 'hud';
    this.root.innerHTML = `
      <div class="hud-line" aria-hidden="true"><i class="hud-tick"></i></div>
      <div class="hud-notes">
        <div class="hud-power" hidden aria-label="Dive supplies">
          <div class="hud-power-line" data-supply="battery"><span>Battery</span><meter aria-label="Battery remaining" min="0" max="1" value="1"></meter><strong>100%</strong></div>
          <div class="hud-power-line" data-supply="oxygen"><span>Oxygen</span><meter aria-label="Oxygen remaining" min="0" max="1" value="1"></meter><strong>100%</strong></div>
        </div>
        <div class="hud-current" hidden aria-label="Current direction and speed"><span class="hud-current-arrow">↑</span><span class="hud-current-text"></span></div>
        <div class="hud-sim-speed" hidden></div>
      </div>
    `;
    this.depthEl = el('p', 'hud-depth');
    this.root.append(this.depthEl);
    this.tick = this.root.querySelector('.hud-tick') as HTMLElement;
    this.hullGauge = new HullGauge(this.root);
    this.speedEl = this.root.querySelector('.hud-sim-speed') as HTMLDivElement;
    this.powerEl = this.root.querySelector('.hud-power') as HTMLDivElement;
    this.currentEl = this.root.querySelector('.hud-current') as HTMLDivElement;
    parent.append(this.root);
  }

  private showContext(el: HTMLDivElement, text: string | null | undefined): void {
    const value = text ?? '';
    if (el.textContent !== value) el.textContent = value;
    el.hidden = value.length === 0;
  }

  setHullWarningStyle(style: HullWarningStyle): void {
    this.hullGauge.setStyle(style);
  }

  setPowerState(state: PowerState): void {
    this.powerState = state;
  }

  /** `env:current` is the single source of the indicator's direction/speed. */
  setCurrent(current: { dirDeg: number; speedMps: number }): void {
    this.current = current;
    this.updateCurrent();
  }

  setCurrentMode(mode: CurrentMode): void {
    this.currentMode = mode;
    this.updateCurrent();
  }

  setCurrentStatus(status: CurrentStatus): void {
    if (this.currentStatus === status) return;
    this.currentStatus = status;
    this.updateCurrent();
  }

  private updateCurrent(): void {
    const missing = this.currentMode !== 'off' && this.currentStatus === 'missing';
    const speed = this.current.speedMps;
    const show =
      missing ||
      (this.currentMode !== 'off' &&
        this.currentStatus === 'ready' &&
        Number.isFinite(speed) &&
        speed >= this.currentMinMps);
    this.currentEl.hidden = !show;
    if (!show) return;
    const arrow = this.currentEl.querySelector<HTMLElement>('.hud-current-arrow')!;
    const label = this.currentEl.querySelector<HTMLElement>('.hud-current-text')!;
    arrow.hidden = missing;
    if (missing) {
      label.textContent = 'Current data unavailable';
    } else {
      arrow.style.transform = `rotate(${Number.isFinite(this.current.dirDeg) ? this.current.dirDeg : 0}deg)`;
      label.textContent = `Current ${(speed * 1.94384).toFixed(1)} kn`;
    }
  }

  /** Update from a physics snapshot. Safe to call every rendered frame. */
  update(s: SubmarineState, ctx: HudContext = {}): void {
    const depth = formatDepth(s.depth);
    if (depth !== this.depthText) this.depthEl.textContent = this.depthText = depth;
    // The line is the water column here: the surface at its top, the ground at its foot. The foot
    // follows the ground down at once and up slowly, so a ledge does not jolt the tick.
    const ground = Math.max(1, s.altitude - s.depth);
    this.floorM = Math.max(
      ground,
      this.floorM + (ground - this.floorM) * Math.min(1, (ctx.dt ?? 0) * 0.3),
    );
    const share = Math.max(0, Math.min(1, -s.depth / this.floorM));
    const at = `${(share * 100).toFixed(1)}%`;
    if (at !== this.tickAt) this.tick.style.top = this.tickAt = at;
    this.root.classList.toggle('is-dark', s.depth < -200);
    this.hullGauge.update(s);
    this.updatePower(this.powerState);
    this.showContext(
      this.speedEl,
      ctx.simSpeed && ctx.simSpeed !== 1 ? `${ctx.simSpeed}× speed` : null,
    );

    if (s.hullBreached) {
      this.showWarning('Hull breach. Crush depth exceeded.');
    } else if (s.crushWarning) {
      this.showWarning(`Below the hull rating. Go up.`);
    } else if (this.powerState?.enabled && s.emergencyCause === 'power' && s.emergencyBlow) {
      this.showWarning('Supplies exhausted. Emergency ascent.');
    } else if (this.powerState?.enabled && this.powerState.critical.length) {
      this.showWarning(`${sentence(this.powerState.critical)} critical. Go up.`);
    } else if (this.powerState?.enabled && this.powerState.low.length) {
      this.showWarning(`${sentence(this.powerState.low)} low. Plan your ascent.`);
    } else if (
      !ctx.landing &&
      this.seabed.update(s.altitude, s.velocity.y, ctx.nearScanTarget ?? false, ctx.dt ?? 0)
    ) {
      this.showWarning(`Seabed close. ${ctx.riseCue ?? 'Go up'}.`);
    } else {
      this.hideWarning();
    }
  }

  private updatePower(power: PowerState | undefined): void {
    this.powerEl.hidden = !power?.enabled;
    if (!power?.enabled) return;
    for (const key of ['battery', 'oxygen'] as const) {
      const line = this.powerEl.querySelector<HTMLElement>(`[data-supply="${key}"]`);
      if (!line) continue;
      const value = power[key];
      const label = `${Math.round(value * 100)}%`;
      const strong = line.querySelector('strong');
      if (strong && strong.textContent !== label) strong.textContent = label;
      const meter = line.querySelector('meter');
      if (meter) meter.value = value;
      line.classList.toggle('is-low', power.low.includes(key));
      line.classList.toggle('is-critical', power.critical.includes(key));
    }
  }

  private showWarning(text: string): void {
    this.warning = text;
  }

  private hideWarning(): void {
    this.warning = null;
  }

  dispose(): void {
    this.root.remove();
  }
}

function sentence(names: readonly string[]): string {
  const text = names.join(' and ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}
