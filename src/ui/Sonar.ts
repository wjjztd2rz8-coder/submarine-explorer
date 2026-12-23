import { contactLabel, type ContactState } from '../game/Contacts.js';
/**
 * 2D canvas minimap ("sonar"): the tile's heightmap, downsampled once into an
 * offscreen ImageData for the local viewport, with heading and scan contacts
 * drawn over it. The survey is sampled without procedural terrain detail.
 *
 * The relief cache refreshes when the view changes enough to matter; each
 * frame moves that image with the sub and redraws the few live symbols.
 *
 * Palettes live in `Config.sonarPalettes` (`default` depth relief,
 * `deuteranopia` blue -> yellow, `highContrast` white on black). Every ramp rises in
 * luminance from deep to shallow, so depth ordering never depends on hue.
 */

import {
  DEFAULT_CONFIG,
  type SonarPalette,
  type SonarPaletteName,
  type SonarZoom,
  type SonarZoomConfig,
} from '../core/Config.js';
import { latLonToWorld } from '../util/geo.js';
import { siteManifest } from '../core/SiteManifest.js';
import { BLUE_HOLE_LAT, BLUE_HOLE_LON, blueHoleSonarReef } from '../world/terrainFeatures.js';
import { enduranceRidges, enduranceScourHeight } from '../world/presets/EnduranceRelief.js';
import type { Terrain } from '../world/Terrain.js';
import type { PlacedLandmark } from '../world/Landmarks.js';
import { hudRegions } from './hudRegions.js';
import type { PlacedPoi } from '../game/Pois.js';
import type { SubmarineState } from '../sub/Submarine.js';

interface SonarOptions {
  /** On-screen length of the map's LONG side in CSS pixels. */
  size?: number;
  parent?: HTMLElement;
  /** Initial palette. Default `default`. */
  palette?: SonarPaletteName;
  /** Palette table; default `Config.sonarPalettes`. */
  palettes?: Record<SonarPaletteName, SonarPalette>;
  zoom?: SonarZoomConfig;
}

/** Linear interpolation along a palette's `[at, r, g, b]` stops; `t` is clamped to 0..1. */
export function paletteColor(
  stops: ReadonlyArray<readonly [number, number, number, number]>,
  t: number,
): [number, number, number] {
  const first = stops[0];
  if (!first) return [0, 0, 0];
  const x = Math.min(1, Math.max(0, t));
  if (x <= first[0]) return [first[1], first[2], first[3]];
  for (let i = 1; i < stops.length; i++) {
    const b = stops[i] as readonly [number, number, number, number];
    if (x <= b[0]) {
      const a = stops[i - 1] as readonly [number, number, number, number];
      const f = b[0] > a[0] ? (x - a[0]) / (b[0] - a[0]) : 1;
      return [a[1] + (b[1] - a[1]) * f, a[2] + (b[2] - a[2]) * f, a[3] + (b[3] - a[3]) * f];
    }
  }
  const last = stops[stops.length - 1] as readonly [number, number, number, number];
  return [last[1], last[2], last[3]];
}

/** WCAG relative luminance of an sRGB colour with 0..255 channels. */
export function relativeLuminance(r: number, g: number, b: number): number {
  const lin = (c: number): number => {
    const v = c / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/**
 * Canvas size (CSS px) for a tile: the long side is `maxPx`, the short side
 * follows the tile's aspect, so the map fills the canvas with no letterbox
 * (the 25 x 33 km Titanic tile used to draw as a narrow strip
 * between transparent bars).
 */
export function sonarCanvasSize(
  widthM: number,
  depthM: number,
  maxPx: number,
): { width: number; height: number } {
  const aspect = widthM > 0 && depthM > 0 ? widthM / depthM : 1;
  return aspect >= 1
    ? { width: maxPx, height: Math.max(1, Math.round(maxPx / aspect)) }
    : { width: Math.max(1, Math.round(maxPx * aspect)), height: maxPx };
}

/** World XZ (origin at tile centre, +Z south) -> canvas pixel on a full-bleed map. */
export function sonarProject(
  x: number,
  z: number,
  widthM: number,
  depthM: number,
  canvasW: number,
  canvasH: number,
): { px: number; py: number } {
  return {
    px: ((x + widthM / 2) / widthM) * canvasW,
    py: ((z + depthM / 2) / depthM) * canvasH,
  };
}

/** Project a target onto the sub-centred, north-up view. */
export function sonarProjectZoomed(
  x: number,
  z: number,
  subX: number,
  subZ: number,
  spanM: number,
  canvasW: number,
  canvasH: number,
): { px: number; py: number } {
  const scale = Math.max(canvasW, canvasH) / spanM;
  return { px: canvasW / 2 + (x - subX) * scale, py: canvasH / 2 + (z - subZ) * scale };
}

export function sonarPoiVisible(
  distanceM: number,
  sensorRangeM: number,
  px: number,
  py: number,
  w: number,
  h: number,
): boolean {
  return distanceM <= sensorRangeM && px >= 5 && px <= w - 5 && py >= 5 && py <= h - 5;
}

export function sonarPoiIcon(scannedThisDive: boolean, currentObjective: boolean): string {
  return scannedThisDive ? '✓' : currentObjective ? '◇' : '·';
}

/** Choose a readable contour step without amplifying sub-metre survey noise. */
export function sonarContourInterval(
  baseM: number,
  actualSpanM: number,
  maxContours: number,
): number {
  if (actualSpanM < 2) return Infinity;
  const target = Math.max(1, actualSpanM / maxContours, Math.min(baseM, actualSpanM / 5));
  const magnitude = 10 ** Math.floor(Math.log10(target));
  return ([1, 2, 5, 10].find((n) => n * magnitude >= target) ?? 10) * magnitude;
}

interface SonarFlatProfile {
  /** 0 on sites whose relief already reads, 1 on near-flat seabed. */
  flatness: number;
  /** Multiplier on `hillshadeGain`, so gentle slopes still shade. */
  gainBoost: number;
  /** Strength (0..0.24) of the local-depth luminance tint. */
  tint: number;
}

/**
 * How flat the view is, from its measured relief over its span (m per m).
 * Slopes of 0.06 or more (Blue Hole) get no change; Titanic, Endurance
 * and the other abyssal plains (about 0.01) get the full boost.
 */
export function sonarFlatProfile(actualSpanM: number, viewSpanM: number): SonarFlatProfile {
  const slope = viewSpanM > 0 ? Math.max(0, actualSpanM) / viewSpanM : 0;
  const flatness = Math.min(1, Math.max(0, (0.06 - slope) / 0.04));
  const gainBoost =
    flatness > 0 ? 1 + flatness * (Math.min(16, Math.max(1, 0.08 / Math.max(slope, 1e-4))) - 1) : 1;
  return { flatness, gainBoost, tint: 0.24 * flatness };
}

/**
 * Contour step from local relief. Near-flat views aim for about six lines
 * across the actual span (1 m floor, no sub-metre survey noise); steeper views
 * keep `sonarContourInterval`.
 */
export function sonarLocalContourInterval(
  baseM: number,
  actualSpanM: number,
  maxContours: number,
  flatness: number,
): number {
  if (flatness <= 0 || actualSpanM < 2)
    return sonarContourInterval(baseM, actualSpanM, maxContours);
  const blend = Math.min(1, flatness);
  const localBase = baseM + (Math.min(baseM, actualSpanM / 6) - baseM) * blend;
  return sonarContourInterval(localBase, actualSpanM, Math.max(1, maxContours));
}

/** Authored hull plan, in the same world frame and orientation as the 3D prop. */
interface SonarFootprint {
  x: number;
  z: number;
  lengthM: number;
  widthM: number;
  headingDeg: number;
}

export function sonarReliefRange(
  lo: number,
  hi: number,
  minimumSpanM: number,
): { low: number; span: number } {
  const span = Math.max(hi - lo, minimumSpanM);
  return { low: (lo + hi - span) / 2, span };
}

interface SonarMarker {
  poiId: string;
  name: string;
  px: number;
  py: number;
  distanceM: number;
  icon: string;
  scanned: boolean;
  current: boolean;
  visible: boolean;
}

interface SonarRelief {
  minDepthM: number;
  maxDepthM: number;
  spanM: number;
  contourIntervalM: number;
  flatness?: number;
}

/** Logarithmic range easing keeps equal zoom ratios moving at equal visual speed. */
export function easeSonarRange(from: number, to: number, progress: number): number {
  const t = Math.min(1, Math.max(0, progress));
  const eased = t * t * (3 - 2 * t);
  return from * Math.pow(to / from, eased);
}

/** Minimum clear pixels between two map labels (box to box). */
export const LABEL_GAP_PX = 4;

interface LabelBox {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Keeps labels in order, dropping any whose box comes within `gap` px of a
 * label already kept. Earlier entries win, so callers list the more useful
 * label first.
 */
export function keepSeparatedBoxes<T extends LabelBox>(boxes: readonly T[], gap: number): T[] {
  const kept: T[] = [];
  for (const box of boxes) {
    const clear = kept.every(
      (other) =>
        box.x1 + gap <= other.x0 ||
        other.x1 + gap <= box.x0 ||
        box.y1 + gap <= other.y0 ||
        other.y1 + gap <= box.y0,
    );
    if (clear) kept.push(box);
  }
  return kept;
}

export function canSonarWheelStep(now: number, lastStepAt: number): boolean {
  return now - lastStepAt >= 150;
}

/** Main-thread time one frame may spend rebuilding the relief raster (ms). */
const RELIEF_SLICE_MS = 3;

export class Sonar {
  readonly root: HTMLDivElement;
  readonly canvas: HTMLCanvasElement;
  readonly backdrop: HTMLDivElement;
  visible = true;
  markers: SonarMarker[] = [];
  relief: SonarRelief = { minDepthM: 0, maxDepthM: 0, spanM: 0, contourIntervalM: Infinity };

  private readonly ctx: CanvasRenderingContext2D;
  private base: HTMLCanvasElement;
  private reliefDirty = true;
  /** Set during a fall, while the map is not on screen. */
  hidden = false;
  /** A relief rebuild spread over several frames (see `startReliefJob`). */
  private reliefJob: Generator<void, void, void> | null = null;
  private sliceDeadline = Infinity;
  private flatness = 0;
  private reliefCenter = { x: 0, z: 0 };
  private scanState: (poi: PlacedPoi) => boolean = () => false;
  private readonly palettes: Record<SonarPaletteName, SonarPalette>;
  private readonly zoomConfig: SonarZoomConfig;
  private zoomIndex: number;
  private displayedZoom: number | 'tile';
  private zoomFrom = 0;
  private zoomStartedAt: number | null = null;
  private tileCenterFraction = 0;
  private zoomFromCenterFraction = 0;
  private lastWheelZoomAt = -Infinity;
  private sensorRangeM = 2000;
  private showMarkers = true;
  private ariaLabel = '';
  private pois: readonly PlacedPoi[] = [];
  private footprints: readonly SonarFootprint[] = [];
  private objectivePoiId: string | null = null;
  private lastPosition = { x: 0, z: 0 };
  private readonly rangeLabel: HTMLSpanElement;
  private palette: SonarPalette;
  private paletteName_: SonarPaletteName;
  /** Canvas size in CSS px, matching the tile's aspect. */
  private readonly w: number;
  private readonly h: number;
  private trail: Array<{ x: number; z: number }> = [];

  constructor(
    private readonly terrain: Terrain,
    private readonly landmarks: PlacedLandmark[] = [],
    options: SonarOptions = {},
  ) {
    this.palettes = options.palettes ?? DEFAULT_CONFIG.sonarPalettes;
    this.paletteName_ = options.palette ?? 'default';
    this.palette = this.palettes[this.paletteName_] ?? this.palettes.default;
    this.zoomConfig = options.zoom ?? DEFAULT_CONFIG.sonarZoom;
    this.zoomIndex = Math.max(0, this.zoomConfig.levels.indexOf(this.zoomConfig.initial));
    this.displayedZoom = this.zoomConfig.initial;
    const size = sonarCanvasSize(terrain.widthM, terrain.depthM, options.size ?? 220);
    this.w = size.width;
    this.h = size.height;

    this.backdrop = document.createElement('div');
    this.backdrop.className = 'd-sonar-backdrop';
    this.backdrop.hidden = true;

    this.root = document.createElement('div');
    this.root.className = 'sonar';
    this.root.dataset.scanPalette = this.paletteName_;
    this.root.tabIndex = 0;
    this.root.setAttribute('aria-label', 'Sonar map. Plus and minus change range; M expands map.');
    const header = document.createElement('div');
    header.className = 'd-sonar-header';
    header.innerHTML = '<span>SONAR <span class="d-sonar-north">N ↑</span></span>';
    this.rangeLabel = document.createElement('span');
    this.rangeLabel.className = 'd-sonar-range';
    const controls = document.createElement('span');
    controls.className = 'd2-sonar-controls';
    const zoomIn = document.createElement('button');
    zoomIn.type = 'button';
    zoomIn.textContent = '+';
    zoomIn.setAttribute('aria-label', 'Sonar zoom in');
    zoomIn.addEventListener('click', () => this.zoomBy(-1));
    const zoomOut = document.createElement('button');
    zoomOut.type = 'button';
    zoomOut.textContent = '−';
    zoomOut.setAttribute('aria-label', 'Sonar zoom out');
    zoomOut.addEventListener('click', () => this.zoomBy(1));
    controls.append(zoomOut, this.rangeLabel, zoomIn);
    header.append(controls);
    this.root.title = 'Sonar range: + / − keys or mouse wheel. M expands the map.';
    this.root.append(header);
    this.canvas = document.createElement('canvas');
    const dpr = Math.min(2, globalThis.devicePixelRatio || 1);
    this.canvas.width = Math.round(this.w * dpr);
    this.canvas.height = Math.round(this.h * dpr);
    // CSS sizes the map from this natural width, so the layout can shrink it.
    this.root.style.setProperty('--map-w', `${this.w}px`);
    // A name for assistive tech; the map itself is decorative detail.
    this.canvas.setAttribute('role', 'img');
    this.canvas.setAttribute('aria-label', 'Sonar map: seabed depth, your track and heading');
    this.root.appendChild(this.canvas);
    this.root.addEventListener(
      'wheel',
      (event) => {
        event.preventDefault();
        this.zoomWheel(event.deltaY < 0 ? -1 : 1);
      },
      { passive: false },
    );
    this.root.addEventListener('keydown', (event) => {
      // Match the global range shortcuts while focus is inside the map.
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (
        event.target instanceof HTMLElement &&
        event.target.closest('input, select, textarea, button, [contenteditable="true"]')
      )
        return;
      if (event.code === 'Equal' || event.code === 'NumpadAdd') this.zoomBy(-1);
      else if (event.code === 'Minus' || event.code === 'NumpadSubtract') this.zoomBy(1);
      else return;
      event.preventDefault();
      event.stopPropagation();
    });
    this.root.addEventListener('click', (event) => {
      if (
        !document.documentElement.classList.contains('is-touch') ||
        !(event.target instanceof Element) ||
        event.target.closest('button')
      )
        return;
      this.toggle();
    });
    (options.parent ?? hudRegions()).append(this.backdrop, this.root);

    const ctx = this.canvas.getContext('2d');
    if (!ctx) throw new Error('2D canvas context unavailable');
    this.ctx = ctx;
    this.ctx.scale(dpr, dpr);

    this.base = document.createElement('canvas');
    this.updateRangeLabel();
  }

  get zoom(): number | 'tile' {
    return this.displayedZoom;
  }
  get targetZoom(): SonarZoom {
    return this.zoomConfig.levels[this.zoomIndex] ?? this.zoomConfig.initial;
  }
  get expanded(): boolean {
    return this.root.classList.contains('d-sonar-expanded');
  }

  zoomBy(direction: number): SonarZoom {
    const before = this.zoomIndex;
    this.zoomIndex = Math.max(
      0,
      Math.min(this.zoomConfig.levels.length - 1, this.zoomIndex + direction),
    );
    if (before !== this.zoomIndex) this.beginZoom();
    this.updateRangeLabel();
    return this.targetZoom;
  }

  /** A wheel burst counts as one range step. Buttons and keys remain immediate to use. */
  zoomWheel(direction: number, now = performance.now()): SonarZoom {
    if (!canSonarWheelStep(now, this.lastWheelZoomAt)) return this.targetZoom;
    this.lastWheelZoomAt = now;
    return this.zoomBy(direction);
  }

  setZoom(level: SonarZoom): SonarZoom {
    const index = this.zoomConfig.levels.indexOf(level);
    if (index >= 0 && index !== this.zoomIndex) {
      this.zoomIndex = index;
      this.beginZoom();
    }
    this.updateRangeLabel();
    return this.targetZoom;
  }

  private numericRange(level: number | 'tile'): number {
    return level === 'tile' ? Math.max(this.terrain.widthM, this.terrain.depthM) : level;
  }

  private beginZoom(): void {
    this.zoomFrom = this.numericRange(this.displayedZoom);
    this.zoomFromCenterFraction = this.tileCenterFraction;
    this.zoomStartedAt = performance.now();
  }

  private advanceZoom(now: number): void {
    if (this.zoomStartedAt === null) return;
    const t = Math.min(1, Math.max(0, (now - this.zoomStartedAt) / 250));
    const target = this.targetZoom;
    const eased = t * t * (3 - 2 * t);
    this.displayedZoom =
      t === 1 ? target : easeSonarRange(this.zoomFrom, this.numericRange(target), t);
    this.tileCenterFraction =
      this.zoomFromCenterFraction +
      ((target === 'tile' ? 1 : 0) - this.zoomFromCenterFraction) * eased;
    this.reliefDirty = true;
    if (t === 1) this.zoomStartedAt = null;
  }

  /** Anonymous, nearby curiosity blips, separate from objectives and regular POIs. */
  private faintContacts: readonly { id: string; position: { x: number; z: number } }[] = [];
  setFaintContacts(contacts: readonly { id: string; position: { x: number; z: number } }[]): void {
    this.faintContacts = contacts;
  }

  private contactState: ((poi: PlacedPoi) => ContactState) | null = null;
  setContactState(state: (poi: PlacedPoi) => ContactState): void {
    this.contactState = state;
  }
  setPois(pois: readonly PlacedPoi[]): void {
    this.pois = pois;
    this.reliefDirty = true;
  }
  setFootprints(footprints: readonly SonarFootprint[]): void {
    this.footprints = footprints;
  }
  setScanState(isScanned: (poi: PlacedPoi) => boolean): void {
    this.scanState = isScanned;
  }
  setObjective(poiId: string | null): void {
    this.objectivePoiId = poiId;
  }
  setSensorRange(rangeM: number): void {
    this.sensorRangeM = rangeM;
  }
  setMarkersVisible(visible: boolean): void {
    this.showMarkers = visible;
    this.root.classList.toggle('d2-sonar-markers-hidden', !visible);
  }

  private updateRangeLabel(): void {
    this.rangeLabel.textContent =
      this.targetZoom === 'tile' ? 'Whole tile' : `${this.targetZoom} m`;
    this.root.dataset.zoom = String(this.targetZoom);
  }

  /** The active palette's name. */
  get paletteName(): SonarPaletteName {
    return this.paletteName_;
  }

  /**
   * Switch colour scheme: refreshes relief and symbol colours from
   * `Config.sonarPalettes[name]`. Unknown
   * names are ignored. Returns the active palette name.
   */
  setPalette(name: SonarPaletteName): SonarPaletteName {
    const next = Object.hasOwn(this.palettes, name) ? this.palettes[name] : undefined;
    if (!next || name === this.paletteName_) return this.paletteName_;
    this.paletteName_ = name;
    this.palette = next;
    this.root.dataset.scanPalette = name;
    this.reliefDirty = true;
    return name;
  }

  /** Rebuild the measured-depth relief around the visible map, with cached margins for smooth tracking. */
  private renderBathymetry(centerX: number, centerZ: number): void {
    this.reliefJob = null;
    this.sliceDeadline = Infinity;
    const job = this.bathymetryJob(centerX, centerZ);
    while (!job.next().done);
  }

  /**
   * Rebuild the relief in slices of a few ms per frame instead of one 15-50 ms
   * (4x that on a Retina canvas) block that stalls the frame. The old raster keeps drawing
   * until the new one is swapped in.
   */
  private advanceReliefJob(): void {
    if (!this.reliefJob) return;
    this.sliceDeadline = performance.now() + RELIEF_SLICE_MS;
    if (this.reliefJob.next().done) this.reliefJob = null;
  }

  private *bathymetryJob(centerX: number, centerZ: number): Generator<void, void, void> {
    const zoom = this.zoom;
    // Sample the bilinear terrain field at backing-pixel resolution. A CSS-sized
    // relief raster becomes visibly blocky on Retina screens and expanded maps.
    const resolution = this.canvas.width / this.w;
    const margin = zoom === 'tile' ? 0 : this.zoomConfig.rasterMarginPx * resolution;
    const w = Math.round(this.canvas.width + margin * 2);
    const h = Math.round(this.canvas.height + margin * 2);
    const target = document.createElement('canvas');
    target.width = w;
    target.height = h;
    const ctx = target.getContext('2d');
    if (!ctx) return;
    const scale =
      resolution *
      (zoom === 'tile' ? this.w / this.terrain.widthM : Math.max(this.w, this.h) / zoom);
    const metresPerPixel = 1 / scale;
    // Bilinear heights are continuous, but their per-pixel slopes jump at
    // survey-cell edges. Measure relief across a source cell to soften those
    // boundaries without altering depths or the contour field.
    const slopeRadiusX = Math.max(1, Math.ceil(this.terrain.meta.cellsize_m_x / metresPerPixel));
    const slopeRadiusZ = Math.max(1, Math.ceil(this.terrain.meta.cellsize_m_y / metresPerPixel));
    const heights = new Float32Array(w * h);
    let lo = Infinity;
    let hi = -Infinity;
    for (let py = 0; py < h; py++) {
      if (performance.now() > this.sliceDeadline) yield;
      const z = centerZ + (py - margin - this.canvas.height / 2) * metresPerPixel;
      for (let px = 0; px < w; px++) {
        const x = centerX + (px - margin - this.canvas.width / 2) * metresPerPixel;
        const depth = this.terrain.sampleDataHeight(x, z);
        heights[py * w + px] = depth;
        if (px >= margin && px < w - margin && py >= margin && py < h - margin) {
          lo = Math.min(lo, depth);
          hi = Math.max(hi, depth);
        }
      }
    }
    const actualSpan = hi - lo;
    const reference =
      zoom === 'tile'
        ? 'tile'
        : ((this.zoomConfig.levels.filter((level) => level !== 'tile') as number[]).reduce(
            (nearest, level) =>
              Math.abs(level - zoom) < Math.abs(nearest - zoom) ? level : nearest,
            this.numericRange(this.zoomConfig.initial),
          ) as SonarZoom);
    const { low, span } = sonarReliefRange(lo, hi, this.zoomConfig.minReliefSpanM[reference]);
    const flat = sonarFlatProfile(
      actualSpan,
      zoom === 'tile' ? Math.max(this.terrain.widthM, this.terrain.depthM) : zoom,
    );
    this.flatness = flat.flatness;
    const policy = siteManifest(this.terrain.meta.id)?.sonar;
    // Endurance contours show scour height above the local plain, matching the
    // authored 3D swells. Absolute survey depths still drive the palette/readouts.
    const hull =
      flat.flatness > 0 ? this.pois.find((poi) => poi.id === policy?.scourHullPoi) : null;
    const ridges = hull ? enduranceRidges(hull.position) : null;
    let contourInterval = sonarLocalContourInterval(
      Math.min(
        policy?.maxContourIntervalM ?? Infinity,
        this.zoomConfig.contourIntervalM[reference],
      ),
      actualSpan,
      this.zoomConfig.maxContours,
      flat.flatness,
    );
    this.relief = {
      minDepthM: -hi,
      maxDepthM: -lo,
      spanM: span,
      contourIntervalM: contourInterval,
      flatness: flat.flatness,
    };
    const img = ctx.createImageData(w, h);
    const contourHeights = ridges ? new Float32Array(heights.length) : heights;
    const contourLo = ridges ? 0 : lo;
    let contourHi = ridges ? 0 : hi;
    const blueHoleCentre = policy?.reef
      ? latLonToWorld(this.terrain.meta, BLUE_HOLE_LAT, BLUE_HOLE_LON)
      : null;
    // Only where the hole is on this tile (the shared-ramp test uses a synthetic tile elsewhere).
    const shadeReef =
      blueHoleCentre !== null && this.terrain.contains(blueHoleCentre.x, blueHoleCentre.z);
    for (let py = 0; py < h; py++) {
      if (performance.now() > this.sliceDeadline) yield;
      for (let px = 0; px < w; px++) {
        const index = py * w + px;
        const height = heights[index] as number;
        const [r, g, b] = paletteColor(this.palette.stops, (height - low) / span);
        // Flat sites: tint by position within the view's own depth range.
        const tintMul =
          flat.tint > 0 && actualSpan > 0.5
            ? 1 + flat.tint * ((height - lo) / actualSpan - 0.5)
            : 1;
        // Measured X/Z slopes in m/m, lit from the north-west. A gain makes
        // gentle local walls legible without fabricating depth variation.
        const leftX = Math.max(0, px - slopeRadiusX);
        const rightX = Math.min(w - 1, px + slopeRadiusX);
        const northY = Math.max(0, py - slopeRadiusZ);
        const southY = Math.min(h - 1, py + slopeRadiusZ);
        const left = heights[py * w + leftX] as number;
        const right = heights[py * w + rightX] as number;
        const north = heights[northY * w + px] as number;
        const south = heights[southY * w + px] as number;
        const gx = (right - left) / ((rightX - leftX) * metresPerPixel);
        const gz = (south - north) / ((southY - northY) * metresPerPixel);
        // A smooth shoulder keeps steep survey slopes from clipping into bands.
        let scour = 1;
        if (ridges) {
          const wx = centerX + (px - margin - this.canvas.width / 2) * metresPerPixel;
          const wz = centerZ + (py - margin - this.canvas.height / 2) * metresPerPixel;
          const e = metresPerPixel * 1.5;
          const h0 = enduranceScourHeight(ridges, wx, wz);
          contourHeights[index] = h0;
          if (px >= margin && px < w - margin && py >= margin && py < h - margin) {
            contourHi = Math.max(contourHi, h0);
          }
          // Lit from the north-west, like the hillshade; swell crests also read lighter.
          const dX =
            enduranceScourHeight(ridges, wx + e, wz) - enduranceScourHeight(ridges, wx - e, wz);
          const dZ =
            enduranceScourHeight(ridges, wx, wz + e) - enduranceScourHeight(ridges, wx, wz - e);
          scour = 1 - 0.5 * Math.tanh(((0.7 * dX + 0.5 * dZ) / (2 * e)) * 3) + 0.04 * h0;
        }
        const shade =
          scour *
          tintMul *
          (1 -
            0.28 *
              Math.tanh(this.zoomConfig.hillshadeGain * flat.gainBoost * (0.7 * gx + 0.5 * gz)));
        const out = index * 4;
        let rgb: readonly [number, number, number] = [r * shade, g * shade, b * shade];
        // Blue Hole: the reef flat around the hole is a calm depth gradient, not measured noise.
        if (blueHoleCentre && shadeReef) {
          const wx = centerX + (px - margin - this.canvas.width / 2) * metresPerPixel;
          const wz = centerZ + (py - margin - this.canvas.height / 2) * metresPerPixel;
          const reef = blueHoleSonarReef(wx, wz, blueHoleCentre.x, blueHoleCentre.z);
          if (reef.blend > 0) {
            const calm = paletteColor(this.palette.stops, reef.shallowT);
            rgb = [
              rgb[0] + (calm[0] - rgb[0]) * reef.blend,
              rgb[1] + (calm[1] - rgb[1]) * reef.blend,
              rgb[2] + (calm[2] - rgb[2]) * reef.blend,
            ];
          }
        }
        img.data[out] = Math.round(Math.max(0, Math.min(255, rgb[0])));
        img.data[out + 1] = Math.round(Math.max(0, Math.min(255, rgb[1])));
        img.data[out + 2] = Math.round(Math.max(0, Math.min(255, rgb[2])));
        img.data[out + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    ctx.scale(resolution, resolution);
    if (ridges) {
      contourInterval = sonarLocalContourInterval(
        this.zoomConfig.contourIntervalM[reference],
        contourHi - contourLo,
        this.zoomConfig.maxContours,
        flat.flatness,
      );
      this.relief.contourIntervalM = contourInterval;
    }
    if (Number.isFinite(contourInterval))
      yield* this.drawContours(
        ctx,
        contourHeights,
        w,
        h,
        contourLo,
        contourHi,
        contourInterval,
        margin,
        resolution,
        Boolean(ridges),
      );
    this.base = target;
    this.reliefCenter = { x: centerX, z: centerZ };
    this.reliefDirty = false;
  }

  private *drawContours(
    ctx: CanvasRenderingContext2D,
    heights: Float32Array,
    w: number,
    h: number,
    lo: number,
    hi: number,
    interval: number,
    margin: number,
    resolution: number,
    authoredRelief = false,
  ): Generator<void, void, void> {
    const levels: number[] = [];
    for (let level = Math.ceil(lo / interval) * interval; level <= hi; level += interval)
      levels.push(level);
    const labels: Array<{ x: number; y: number; text: string }> = [];
    const contourAlpha =
      (this.paletteName_ === 'highContrast' ? 0.72 : 0.58) * (1 - 0.65 * this.flatness);
    ctx.strokeStyle = `rgba(225,244,220,${contourAlpha})`;
    if (this.paletteName_ === 'highContrast') ctx.strokeStyle = `rgba(255,255,255,${contourAlpha})`;
    ctx.lineWidth = 0.8;
    for (const [index, level] of levels.entries()) {
      ctx.beginPath();
      let anchor: { x: number; y: number } | null = null;
      for (let y = 0; y < h - 1; y++) {
        if (performance.now() > this.sliceDeadline) yield;
        for (let x = 0; x < w - 1; x++) {
          const a = heights[y * w + x] as number;
          const b = heights[y * w + x + 1] as number;
          const c = heights[(y + 1) * w + x + 1] as number;
          const d = heights[(y + 1) * w + x] as number;
          if (Math.min(a, b, c, d) > level || Math.max(a, b, c, d) < level) continue;
          const hits: Array<{ x: number; y: number }> = [];
          if (a < level !== b < level) hits.push({ x: x + (level - a) / (b - a), y });
          if (b < level !== c < level) hits.push({ x: x + 1, y: y + (level - b) / (c - b) });
          if (c < level !== d < level) hits.push({ x: x + (level - d) / (c - d), y: y + 1 });
          if (d < level !== a < level) hits.push({ x, y: y + (level - a) / (d - a) });
          for (let i = 0; i + 1 < hits.length; i += 2) {
            const p = hits[i] as { x: number; y: number };
            const q = hits[i + 1] as { x: number; y: number };
            p.x /= resolution;
            p.y /= resolution;
            q.x /= resolution;
            q.y /= resolution;
            ctx.moveTo(p.x, p.y);
            ctx.lineTo(q.x, q.y);
            if (
              !anchor &&
              p.x > margin / resolution + 18 &&
              p.x < (w - margin) / resolution - 45 &&
              p.y > margin / resolution + 12 &&
              p.y < (h - margin) / resolution - 12 &&
              labels.every((label) => Math.hypot(label.x - p.x, label.y - p.y) > 32)
            )
              anchor = p;
          }
        }
      }
      ctx.stroke();
      if (anchor && index % Math.max(1, Math.ceil(levels.length / 3)) === 0 && labels.length < 3) {
        labels.push({ x: anchor.x, y: anchor.y, text: `${Math.round(Math.abs(level))} m` });
      }
    }
    ctx.font = 'bold 9px ui-monospace, monospace';
    ctx.textBaseline = 'middle';
    // A phone's compact map shows the 220 px canvas at ~110 px: labels would be ~4 px, so skip them.
    const compact = this.canvas.clientWidth > 0 && this.canvas.clientWidth < 140;
    // Authored swells are a visual reconstruction, so their contours carry no surveyed-depth labels.
    if (compact || authoredRelief) return;
    const boxes = labels.map((label) => {
      const width = ctx.measureText(label.text).width + 6;
      return {
        ...label,
        x0: label.x - 2,
        y0: label.y - 6,
        x1: label.x - 2 + width,
        y1: label.y + 6,
      };
    });
    for (const box of keepSeparatedBoxes(boxes, LABEL_GAP_PX)) {
      ctx.fillStyle = 'rgba(2, 12, 17, .88)';
      ctx.fillRect(box.x0, box.y0, box.x1 - box.x0, box.y1 - box.y0);
      ctx.fillStyle = '#fff';
      ctx.fillText(box.text, box.x + 1, box.y);
    }
  }

  /**
   * Flat sites only: faint range rings, authored hull footprints and small
   * contact halos, so the wreck and objectives
   * show against featureless seabed. Faded out as relief takes over.
   */
  private drawFlatGuides(ctx: CanvasRenderingContext2D, s: SubmarineState): void {
    const flat = this.flatness;
    if (flat <= 0 || !this.showMarkers) return;
    const { w, h } = this;
    ctx.save();
    const hc = this.paletteName_ === 'highContrast';
    if (this.zoom !== 'tile') {
      const origin = this.project(s.position.x, s.position.z);
      const pxPerM = Math.max(w, h) / this.zoom;
      const ringM = this.zoom / 4;
      ctx.strokeStyle = hc ? `rgba(255,255,255,${0.3 * flat})` : `rgba(200,240,235,${0.22 * flat})`;
      ctx.lineWidth = 0.7;
      ctx.setLineDash([2, 3]);
      for (let r = ringM; r * pxPerM < Math.hypot(w, h); r += ringM) {
        ctx.beginPath();
        ctx.arc(origin.px, origin.py, r * pxPerM, 0, Math.PI * 2);
        ctx.stroke();
      }
    }
    const pxPerM =
      this.zoom === 'tile' ? this.w / this.terrain.widthM : Math.max(w, h) / (this.zoom as number);
    ctx.setLineDash([]);
    for (const poi of this.pois) {
      const { px, py } = this.project(poi.position.x, poi.position.z);
      if (
        !sonarPoiVisible(
          Math.hypot(poi.position.x - s.position.x, poi.position.z - s.position.z),
          this.sensorRangeM,
          px,
          py,
          w,
          h,
        )
      )
        continue;
      // A scan radius can be 200 m; don't let overlapping circles bury the hull.
      const rad = Math.min(18, Math.max(11, poi.radius * pxPerM));
      const g = ctx.createRadialGradient(px, py, 0, px, py, rad);
      g.addColorStop(
        0,
        hc ? `rgba(255,255,255,${0.2 * flat})` : `rgba(255,214,120,${0.16 * flat})`,
      );
      g.addColorStop(1, 'rgba(255,214,120,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(px, py, rad, 0, Math.PI * 2);
      ctx.fill();
    }
    for (const footprint of this.footprints) {
      const { px, py } = this.project(footprint.x, footprint.z);
      const measuredLength = footprint.lengthM * pxPerM;
      // A minimum symbol size keeps a small hull readable on the compact phone map.
      const length = Math.max(24, measuredLength);
      const beam = Math.max(4, footprint.widthM * pxPerM);
      if (
        measuredLength < 4 ||
        Math.hypot(footprint.x - s.position.x, footprint.z - s.position.z) > this.sensorRangeM ||
        px + length < 0 ||
        px - length > w ||
        py + length < 0 ||
        py - length > h
      )
        continue;
      ctx.save();
      ctx.translate(px, py);
      ctx.rotate((footprint.headingDeg * Math.PI) / 180);
      ctx.fillStyle = hc ? `rgba(255,255,255,${0.22 * flat})` : `rgba(132,206,208,${0.22 * flat})`;
      ctx.strokeStyle = hc ? `rgba(255,255,255,${0.8 * flat})` : `rgba(178,235,231,${0.8 * flat})`;
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(0, -length / 2);
      ctx.lineTo(beam / 2, -length * 0.3);
      ctx.lineTo(beam / 2, length * 0.4);
      ctx.lineTo(beam * 0.3, length / 2);
      ctx.lineTo(-beam * 0.3, length / 2);
      ctx.lineTo(-beam / 2, length * 0.4);
      ctx.lineTo(-beam / 2, -length * 0.3);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
    ctx.restore();
  }

  /** World XZ -> canvas pixel. */
  private project(x: number, z: number): { px: number; py: number } {
    return this.zoom === 'tile'
      ? sonarProject(x, z, this.terrain.widthM, this.terrain.depthM, this.w, this.h)
      : sonarProjectZoomed(
          x,
          z,
          this.lastPosition.x * (1 - this.tileCenterFraction),
          this.lastPosition.z * (1 - this.tileCenterFraction),
          this.zoom,
          this.w,
          this.h,
        );
  }

  toggle(): boolean {
    this.root.classList.toggle('d-sonar-expanded');
    this.reliefDirty = true; // contour labels depend on the displayed size
    this.backdrop.hidden = !this.expanded;
    return this.expanded;
  }

  /** Redraw. Cheap enough to call every frame. */
  update(s: SubmarineState): void {
    if (!this.visible) return;
    this.advanceZoom(performance.now());
    const { w, h } = this;
    this.lastPosition = { x: s.position.x, z: s.position.z };
    const ctx = this.ctx;
    ctx.clearRect(0, 0, w, h);
    const scale = this.zoom === 'tile' ? 0 : Math.max(w, h) / this.zoom;
    const centerX = s.position.x * (1 - this.tileCenterFraction);
    const centerZ = s.position.z * (1 - this.tileCenterFraction);
    if (this.reliefDirty && this.hidden) {
      // Nobody is looking yet: draw the first relief a slice at a time.
      this.reliefDirty = false;
      this.reliefJob = this.bathymetryJob(centerX, centerZ);
    } else if (this.reliefDirty) this.renderBathymetry(centerX, centerZ);
    else if (
      !this.reliefJob &&
      this.zoom !== 'tile' &&
      Math.max(
        Math.abs((this.reliefCenter.x - centerX) * scale),
        Math.abs((this.reliefCenter.z - centerZ) * scale),
      ) > this.zoomConfig.refreshShiftPx
    )
      this.reliefJob = this.bathymetryJob(centerX, centerZ);
    this.advanceReliefJob();
    if (this.hidden) return;
    // After any swap, so the new raster is placed against its own centre.
    const shiftX = (this.reliefCenter.x - centerX) * scale;
    const shiftY = (this.reliefCenter.z - centerZ) * scale;
    const margin = this.zoom === 'tile' ? 0 : this.zoomConfig.rasterMarginPx;
    ctx.imageSmoothingEnabled = true;
    ctx.drawImage(this.base, -margin + shiftX, -margin + shiftY, w + margin * 2, h + margin * 2);

    this.drawFlatGuides(ctx, s);

    // Breadcrumb trail.
    const last = this.trail[this.trail.length - 1];
    if (!last || Math.hypot(last.x - s.position.x, last.z - s.position.z) > 25) {
      this.trail.push({ x: s.position.x, z: s.position.z });
      if (this.trail.length > 200) this.trail.shift();
    }
    if (this.trail.length > 1) {
      ctx.strokeStyle = this.palette.trail;
      ctx.lineWidth = 1;
      ctx.beginPath();
      this.trail.forEach((p, i) => {
        const { px, py } = this.project(p.x, p.z);
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      });
      ctx.stroke();
    }

    // Landmark blips are for free dive. POI symbols take their place when a
    // content pack has scan targets, avoiding two competing symbol systems.
    const pal = this.palette;
    ctx.fillStyle = pal.blip;
    ctx.strokeStyle = pal.blipOutline ?? pal.blip;
    ctx.lineWidth = 1;
    for (const lm of this.showMarkers ? (this.pois.length ? [] : this.landmarks) : []) {
      const { px, py } = this.project(lm.position.x, lm.position.z);
      if (
        !sonarPoiVisible(
          Math.hypot(lm.position.x - s.position.x, lm.position.z - s.position.z),
          this.sensorRangeM,
          px,
          py,
          w,
          h,
        )
      )
        continue;
      ctx.beginPath();
      ctx.arc(px, py, 3, 0, Math.PI * 2);
      ctx.fill();
      if (pal.blipOutline) ctx.stroke();
    }

    this.markers = this.pois.map((poi) => {
      const { px, py } = this.project(poi.position.x, poi.position.z);
      const distanceM = Math.hypot(poi.position.x - s.position.x, poi.position.z - s.position.z);
      const state = this.contactState?.(poi) ?? {
        primary: poi.primary !== false,
        found: this.scanState(poi),
      };
      const scanned = state.found;
      const current = !scanned && poi.id === this.objectivePoiId;
      return {
        poiId: poi.id,
        name: contactLabel(poi, state),
        px,
        py,
        distanceM,
        scanned,
        current,
        icon: !state.primary && !scanned ? '?' : sonarPoiIcon(scanned, current),
        // Contacts outside the current view are hidden, including those in
        // sensor range; zoom out or move the boat to reveal them.
        visible: this.showMarkers && sonarPoiVisible(distanceM, this.sensorRangeM, px, py, w, h),
      };
    });
    for (const marker of this.markers.filter((m) => m.visible && !m.current))
      this.drawMarker(ctx, marker);
    for (const marker of this.markers.filter((m) => m.visible && m.current))
      this.drawMarker(ctx, marker);
    const ariaLabel = `Sonar map: ${
      this.markers
        .filter((m) => m.visible)
        .map((m) => `${m.name}, ${m.scanned ? 'scanned' : m.current ? 'objective' : 'contact'}`)
        .join('; ') || 'no contacts in view'
    }${this.showMarkers && this.faintContacts.length ? '; faint unidentified contact' : ''}`;
    if (ariaLabel !== this.ariaLabel) {
      this.canvas.setAttribute('aria-label', ariaLabel);
      this.ariaLabel = ariaLabel;
    }

    ctx.save();
    ctx.fillStyle =
      this.paletteName_ === 'highContrast' ? 'rgba(255,255,255,.6)' : 'rgba(167,214,200,.45)';
    for (const contact of this.showMarkers ? this.faintContacts : []) {
      const { px, py } = this.project(contact.position.x, contact.position.z);
      if (px < 0 || py < 0 || px > w || py > h) continue;
      ctx.beginPath();
      ctx.arc(px, py, 2.2, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // The sub: a triangle pointing along its heading. Canvas y grows downward
    // and so does +Z (south), so a heading of 0 (north) must point up: -y.
    const { px, py } = this.project(s.position.x, s.position.z);
    const a = (s.headingDeg * Math.PI) / 180;
    if (this.flatness > 0 && this.showMarkers) {
      // Near-featureless seabed: a dark disc under the sub keeps it findable.
      ctx.fillStyle = 'rgba(2, 12, 17, .6)';
      ctx.beginPath();
      ctx.arc(px, py, 10, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.save();
    ctx.translate(px, py);
    ctx.rotate(a);
    ctx.fillStyle = pal.sub;
    ctx.beginPath();
    ctx.moveTo(0, -7);
    ctx.lineTo(4.5, 6);
    ctx.lineTo(0, 3);
    ctx.lineTo(-4.5, 6);
    ctx.closePath();
    ctx.fill();
    if (pal.subOutline) {
      ctx.strokeStyle = pal.subOutline;
      ctx.lineWidth = 1;
      ctx.stroke();
    }
    ctx.restore();

    // Frame.
    ctx.strokeStyle = pal.frame;
    ctx.lineWidth = 1;
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }

  dispose(): void {
    this.backdrop.remove();
    this.root.remove();
  }

  private drawMarker(ctx: CanvasRenderingContext2D, marker: SonarMarker): void {
    const color =
      this.paletteName_ === 'highContrast'
        ? '#ffffff'
        : marker.current
          ? '#ffdf80'
          : marker.scanned
            ? '#e8f7ed'
            : this.paletteName_ === 'deuteranopia'
              ? '#88d8ff'
              : '#53e2d8';
    ctx.save();
    ctx.beginPath();
    const radius = (marker.current ? 10 : 8) - 3 * this.flatness;
    ctx.arc(marker.px, marker.py, radius, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(2, 12, 17, .88)';
    ctx.fill();
    ctx.strokeStyle = color;
    ctx.lineWidth = marker.current ? 1.5 : 0.8;
    ctx.stroke();
    const fontSize = marker.current ? 20 - 4 * this.flatness : marker.scanned ? 15 : 24;
    ctx.font = `bold ${fontSize}px ui-monospace, monospace`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(marker.icon, marker.px, marker.py - (marker.icon === '·' ? 3 : 1));
    ctx.restore();
  }
}
