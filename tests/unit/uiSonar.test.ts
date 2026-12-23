/** The sonar follows tile aspect to prevent letterboxing and preserve map coordinates. */

import { afterEach, describe, expect, it, vi } from 'vitest';
import { NO_DESCENT } from '../../src/app/systems/descent.js';
import {
  Sonar,
  canSonarWheelStep,
  easeSonarRange,
  sonarCanvasSize,
  sonarContourInterval,
  sonarFlatProfile,
  sonarLocalContourInterval,
  sonarPoiIcon,
  sonarPoiVisible,
  sonarProject,
  sonarProjectZoomed,
  keepSeparatedBoxes,
  sonarReliefRange,
  LABEL_GAP_PX,
} from '../../src/ui/Sonar.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
import type { Terrain } from '../../src/world/Terrain.js';
import type { PlacedPoi } from '../../src/game/Pois.js';
import type { SubmarineState } from '../../src/sub/Submarine.js';
import type { GameContext } from '../../src/app/context.js';
import { sonarControlsSystem } from '../../src/app/systems/sonar.js';
import { recordSonarCanvas } from './helpers/sonarCanvas.js';

describe('sonar map labels', () => {
  const box = (x: number, y: number, w = 40) => ({ x0: x, y0: y, x1: x + w, y1: y + 12 });

  it('never keeps two labels closer than the minimum pixel gap', () => {
    const boxes = [];
    for (let i = 0; i < 200; i++) {
      boxes.push({ text: `${i} m`, ...box((i * 37) % 300, (i * 53) % 220) });
    }
    const kept = keepSeparatedBoxes(boxes, LABEL_GAP_PX);
    for (const [i, a] of kept.entries()) {
      for (const b of kept.slice(i + 1)) {
        const clear =
          a.x1 + LABEL_GAP_PX <= b.x0 ||
          b.x1 + LABEL_GAP_PX <= a.x0 ||
          a.y1 + LABEL_GAP_PX <= b.y0 ||
          b.y1 + LABEL_GAP_PX <= a.y0;
        expect(clear).toBe(true);
      }
    }
  });

  it('keeps the earlier label when two would collide, and both when they are apart', () => {
    const first = { text: '120 m', ...box(100, 50) };
    const second = { text: '80 m', ...box(120, 54) };
    const apart = { text: '40 m', ...box(100, 50 + 12 + LABEL_GAP_PX) };
    expect(keepSeparatedBoxes([first, second], LABEL_GAP_PX)).toEqual([first]);
    expect(keepSeparatedBoxes([first, apart], LABEL_GAP_PX)).toEqual([first, apart]);
  });
});

describe('sonar canvas sizing', () => {
  it('portrait tile (Titanic, ~25 x 33 km): 220 px tall, narrower wide', () => {
    const s = sonarCanvasSize(25_000, 33_400, 220);
    expect(s.height).toBe(220);
    expect(s.width).toBe(Math.round((220 * 25_000) / 33_400));
  });

  it('landscape tile: 220 px wide', () => {
    expect(sonarCanvasSize(40_000, 39_000 / 1.25, 220)).toEqual({ width: 220, height: 172 });
  });

  it('square and degenerate tiles', () => {
    expect(sonarCanvasSize(10, 10, 220)).toEqual({ width: 220, height: 220 });
    expect(sonarCanvasSize(0, 0, 220)).toEqual({ width: 220, height: 220 });
  });

  it('projection maps the tile corners to the canvas corners (north up)', () => {
    const W = 25_000;
    const D = 33_400;
    const { width, height } = sonarCanvasSize(W, D, 220);
    expect(sonarProject(-W / 2, -D / 2, W, D, width, height)).toEqual({ px: 0, py: 0 }); // NW
    expect(sonarProject(W / 2, D / 2, W, D, width, height)).toEqual({ px: width, py: height }); // SE
    const c = sonarProject(0, 0, W, D, width, height);
    expect(c.px).toBeCloseTo(width / 2, 9);
    expect(c.py).toBeCloseTo(height / 2, 9);
  });
});

describe('D-SONAR sub-centred map', () => {
  it('eases zoom through intermediate ranges in both directions', () => {
    expect(easeSonarRange(1000, 500, 0)).toBe(1000);
    expect(easeSonarRange(1000, 500, 0.5)).toBeCloseTo(Math.sqrt(500_000));
    expect(easeSonarRange(1000, 500, 1)).toBe(500);
    expect(easeSonarRange(500, 1000, 0.5)).toBeCloseTo(Math.sqrt(500_000));
  });

  it('allows one wheel zoom step per 150 ms', () => {
    expect(canSonarWheelStep(1000, -Infinity)).toBe(true);
    expect(canSonarWheelStep(1149, 1000)).toBe(false);
    expect(canSonarWheelStep(1150, 1000)).toBe(true);
  });
  it('starts at a 1 km span and offers every contracted range plus the tile', () => {
    expect(DEFAULT_CONFIG.sonarZoom.initial).toBe(1000);
    expect(DEFAULT_CONFIG.sonarZoom.levels).toEqual([250, 500, 1000, 2000, 'tile']);
  });

  it('centres the sub and keeps north above east at each metric zoom', () => {
    for (const span of [250, 500, 1000, 2000]) {
      expect(sonarProjectZoomed(400, -200, 400, -200, span, 165, 220)).toEqual({
        px: 82.5,
        py: 110,
      });
      const north = sonarProjectZoomed(400, -200 - span / 4, 400, -200, span, 165, 220);
      const east = sonarProjectZoomed(400 + span / 4, -200, 400, -200, span, 165, 220);
      expect(north.py).toBe(55);
      expect(east.px).toBe(137.5);
    }
  });

  it('limits contacts to sensor range and visible map area', () => {
    expect(sonarPoiVisible(499, 500, 100, 100, 220, 220)).toBe(true);
    expect(sonarPoiVisible(501, 500, 100, 100, 220, 220)).toBe(false);
    expect(sonarPoiVisible(100, 500, -1, 100, 220, 220)).toBe(false);
  });

  it('gives scanned state priority over current objective', () => {
    expect(sonarPoiIcon(false, false)).toBe('·');
    expect(sonarPoiIcon(false, true)).toBe('◇');
    expect(sonarPoiIcon(true, true)).toBe('✓');
  });

  it('normalises local metres with a noise floor rather than the tile range', () => {
    expect(sonarReliefRange(-3810, -3790, 20)).toEqual({ low: -3810, span: 20 });
    expect(sonarReliefRange(-3802, -3798, 20)).toEqual({ low: -3810, span: 20 });
    expect(sonarReliefRange(-4300, -3700, 20)).toEqual({ low: -4300, span: 600 });
  });

  it('adapts contour intervals to actual relief without sub-metre noise', () => {
    expect(sonarContourInterval(25, 10, 20)).toBe(2);
    expect(sonarContourInterval(25, 100, 20)).toBe(20);
    expect(sonarContourInterval(100, 2000, 20)).toBe(100);
    expect(sonarContourInterval(5, 1, 20)).toBe(Infinity);
  });
});

describe('flat-site sonar relief', () => {
  it('leaves relief-rich views (Blue Hole, ~0.12 m/m) untouched', () => {
    const p = sonarFlatProfile(122, 1000);
    expect(p).toEqual({ flatness: 0, gainBoost: 1, tint: 0 });
    expect(sonarLocalContourInterval(10, 122, 20, p.flatness)).toBe(
      sonarContourInterval(10, 122, 20),
    );
  });

  it('boosts shading and tint on near-flat plains', () => {
    const titanic = sonarFlatProfile(9, 1000);
    expect(titanic.flatness).toBe(1);
    expect(titanic.gainBoost).toBeGreaterThan(5);
    expect(titanic.gainBoost).toBeLessThanOrEqual(16);
    expect(titanic.tint).toBeGreaterThan(0);
    expect(sonarFlatProfile(0, 1000).gainBoost).toBe(16);
    expect(sonarFlatProfile(6, 1000).gainBoost).toBeCloseTo(0.08 / 0.006);
  });

  it('chooses about six contours across the local relief, never below 1 m', () => {
    expect(sonarLocalContourInterval(25, 9, 20, 1)).toBe(2);
    expect(sonarLocalContourInterval(25, 6, 20, 1)).toBe(1);
    expect(sonarLocalContourInterval(100, 596, 20, 1)).toBe(100);
    expect(sonarLocalContourInterval(5, 1, 20, 1)).toBe(Infinity);
  });

  it('preserves the existing interval as the relief reaches the flatness boundary', () => {
    for (const relief of [60, 122, 300, 596]) {
      const { flatness } = sonarFlatProfile(relief, 1000);
      expect(flatness).toBe(0);
      expect(sonarLocalContourInterval(25, relief, 20, flatness)).toBe(
        sonarContourInterval(25, relief, 20),
      );
    }
    const almostSteep = sonarFlatProfile(59.99, 1000);
    expect(sonarLocalContourInterval(25, 59.99, 20, almostSteep.flatness)).toBe(
      sonarContourInterval(25, 59.99, 20),
    );
  });

  it('honours the line budget and noise floor on flat views at every range', () => {
    for (const view of [250, 500, 1000, 2000, 33000]) {
      const relief = view * 0.01;
      const { flatness } = sonarFlatProfile(relief, view);
      for (const budget of [1, 3, 6, 20]) {
        const interval = sonarLocalContourInterval(25, relief, budget, flatness);
        expect(interval).toBeGreaterThanOrEqual(1);
        expect(Math.ceil(relief / interval)).toBeLessThanOrEqual(budget);
      }
    }
    for (const relief of [0, 0.5, 1.99])
      expect(sonarLocalContourInterval(25, relief, 20, 1)).toBe(Infinity);
    expect(sonarLocalContourInterval(25, 2, 20, 1)).toBe(1);
  });

  it('fades gain and tint with local slope independently of zoom or absolute depth', () => {
    const mid = sonarFlatProfile(40, 1000);
    expect(mid.flatness).toBeCloseTo(0.5);
    expect(mid.tint).toBeCloseTo(0.12);
    expect(mid.gainBoost).toBeCloseTo(1.5);
    expect(sonarFlatProfile(20, 500)).toEqual(mid);
    expect(sonarFlatProfile(60, 1000)).toEqual({ flatness: 0, gainBoost: 1, tint: 0 });
  });
});

/** Only the attached DOM and event paths used by Sonar; no drawing or browser defaults. */
class SonarElement extends EventTarget {
  children: SonarElement[] = [];
  parentElement: SonarElement | null = null;
  className = '';
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  style = { setProperty() {} };
  textContent = '';
  type = '';
  tabIndex = -1;
  private listeners: Array<{
    type: string;
    fn: EventListenerOrEventListenerObject;
    capture: boolean;
  }> = [];
  classList = {
    contains: (name: string) => this.className.split(' ').includes(name),
    toggle: (name: string, on = !this.classList.contains(name)) => {
      const classes = new Set(this.className.split(' ').filter(Boolean));
      if (on) classes.add(name);
      else classes.delete(name);
      this.className = [...classes].join(' ');
      return on;
    },
  };
  constructor(readonly tagName = 'DIV') {
    super();
    if (['BUTTON', 'INPUT', 'SELECT', 'TEXTAREA'].includes(tagName)) this.tabIndex = 0;
  }
  append(...children: SonarElement[]) {
    for (const child of children) {
      child.parentElement = this;
      this.children.push(child);
    }
  }
  appendChild(child: SonarElement) {
    this.append(child);
    return child;
  }
  setAttribute(name: string, value: string) {
    this.attributes[name] = value;
  }
  getAttribute(name: string) {
    return this.attributes[name] ?? null;
  }
  closest(selector: string): SonarElement | null {
    const matches = selector
      .split(',')
      .some((part) =>
        part.trim() === '[contenteditable="true"]'
          ? this.getAttribute('contenteditable') === 'true'
          : part.trim().toUpperCase() === this.tagName,
      );
    return matches ? this : (this.parentElement?.closest(selector) ?? null);
  }
  // The settings-note insertion is irrelevant to keyboard routing.
  querySelector() {
    return null;
  }
  focus() {
    if (this.tabIndex < 0) throw new Error('Fixture target is not focusable');
    (document as unknown as { activeElement: SonarElement }).activeElement = this;
  }
  blur() {
    (document as unknown as { activeElement: SonarElement }).activeElement =
      document.body as unknown as SonarElement;
  }
  click() {
    this.dispatchEvent(new Event('click', { bubbles: true, cancelable: true }));
  }
  override addEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    options?: boolean | AddEventListenerOptions,
  ) {
    if (fn)
      this.listeners.push({
        type,
        fn,
        capture: typeof options === 'boolean' ? options : !!options?.capture,
      });
  }
  override removeEventListener(
    type: string,
    fn: EventListenerOrEventListenerObject | null,
    options?: boolean | EventListenerOptions,
  ) {
    const capture = typeof options === 'boolean' ? options : !!options?.capture;
    this.listeners = this.listeners.filter(
      (l) => l.type !== type || l.fn !== fn || l.capture !== capture,
    );
  }
  override dispatchEvent(event: Event): boolean {
    const path: SonarElement[] = [];
    for (let node: SonarElement | null = this; node; node = node.parentElement) path.push(node);
    Object.defineProperty(event, 'target', { configurable: true, value: this });
    let immediate = false;
    const stopImmediate = event.stopImmediatePropagation.bind(event);
    event.stopImmediatePropagation = () => {
      immediate = true;
      stopImmediate();
    };
    const invoke = (node: SonarElement, capture: boolean) => {
      Object.defineProperty(event, 'currentTarget', { configurable: true, value: node });
      Object.defineProperty(event, 'eventPhase', {
        configurable: true,
        value:
          node === this ? Event.AT_TARGET : capture ? Event.CAPTURING_PHASE : Event.BUBBLING_PHASE,
      });
      for (const listener of [...node.listeners]) {
        if (listener.type !== event.type || listener.capture !== capture) continue;
        if (typeof listener.fn === 'function') listener.fn.call(node, event);
        else listener.fn.handleEvent(event);
        if (immediate) break;
      }
    };
    for (const node of path.slice(1).reverse()) {
      invoke(node, true);
      if (event.cancelBubble) return !event.defaultPrevented;
    }
    invoke(this, true);
    if (!immediate) invoke(this, false);
    if (event.bubbles && !event.cancelBubble) {
      for (const node of path.slice(1)) {
        invoke(node, false);
        if (event.cancelBubble) break;
      }
    }
    return !event.defaultPrevented;
  }
}

function sonarInputFixture(metadataOnly = false) {
  const recorder = recordSonarCanvas();
  const context = recorder.document.createElement('canvas').getContext('2d');
  if (metadataOnly) {
    // Consume calls without recording paths, text, images or pixels.
    for (const name of [
      'beginPath',
      'moveTo',
      'lineTo',
      'stroke',
      'fillText',
      'drawImage',
      'setLineDash',
    ])
      Object.assign(context!, { [name]: () => {} });
    Object.assign(context!, {
      strokeRect: () => {},
      createRadialGradient: () => ({ addColorStop: () => {} }),
    });
  }
  const win = new SonarElement('WINDOW');
  const body = new SonarElement('BODY');
  win.append(body);
  let canvases = 0;
  const createElement = (tag: string) => {
    // The initial backing canvas has no metadata-only context. Relief jobs
    // create fresh canvases and sample the flat survey stub below, without a mesh.
    const backing = tag === 'canvas' && ++canvases === 2;
    return Object.assign(new SonarElement(tag.toUpperCase()), {
      getContext: () => (metadataOnly && backing ? null : context),
    });
  };
  vi.stubGlobal('window', win);
  vi.stubGlobal('Element', SonarElement);
  vi.stubGlobal('HTMLElement', SonarElement);
  vi.stubGlobal('document', {
    body,
    documentElement: new SonarElement('HTML'),
    activeElement: body,
    createElement,
  });
  const sonar = new Sonar(
    {
      widthM: 2000,
      depthM: 3000,
      meta: {
        id: 'input-fixture',
        cols: 2,
        rows: 2,
        cellsize_m_x: 2000,
        cellsize_m_y: 3000,
      },
      sampleDataHeight: () => -100,
    } as unknown as Terrain,
    [],
    { parent: body as unknown as HTMLElement },
  );
  const ctx = {
    descent: NO_DESCENT,
    app: { state: 'dive' },
    sonar,
    settingsScreen: { root: body, isOpen: false },
    controlsCard: { isOpen: false },
    globe: { isOpen: false },
    discovery: { guide: { isOpen: false }, debrief: { isOpen: false } },
    photoMode: { active: false },
    missionRouter: { frozen: false },
  } as unknown as GameContext;
  sonarControlsSystem.init!(ctx);
  const root = sonar.root as unknown as SonarElement;
  const [out, label, into] = root.children[0].children[0].children;
  const zoomBy = vi.spyOn(sonar, 'zoomBy');
  const key = (target: SonarElement, code: string, extra: Partial<KeyboardEvent> = {}) => {
    if (target === body) (document.activeElement as unknown as SonarElement).blur();
    else target.focus();
    expect(document.activeElement).toBe(target);
    const event = Object.assign(new Event('keydown', { bubbles: true, cancelable: true }), {
      code,
      altKey: false,
      ctrlKey: false,
      metaKey: false,
      shiftKey: false,
      ...extra,
    });
    const prevent = vi.spyOn(event, 'preventDefault');
    const stop = vi.spyOn(event, 'stopPropagation');
    target.dispatchEvent(event);
    return { event, prevent, stop };
  };
  return { sonar, root, out, into, label, body, win, key, zoomBy, recorder, createElement };
}

describe('sonar live contact metadata', () => {
  afterEach(() => {
    sonarControlsSystem.dispose?.();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const a = { id: 'a', name: 'First contact', position: { x: 20, z: 0 } } as PlacedPoi;
  const b = { id: 'b', name: 'Next contact', position: { x: 40, z: 0 } } as PlacedPoi;
  const pilot = { position: { x: 0, z: 0 }, headingDeg: 0 } as SubmarineState;

  it('shows unknown question contacts and persistent found names independently of the active objective', () => {
    const { sonar } = sonarInputFixture(true);
    let found = false;
    sonar.setPois([a, b]);
    sonar.setContactState((poi) => ({ primary: poi.id === 'a', found }));
    sonar.setObjective(a.id);
    sonar.update(pilot);
    expect(sonar.markers[0]).toMatchObject({ name: 'First contact', icon: '◇' });
    expect(sonar.markers[1]).toMatchObject({ name: 'Unknown contact', icon: '?' });
    found = true;
    sonar.update(pilot);
    expect(sonar.markers[1]).toMatchObject({ name: 'Next contact', icon: '✓', scanned: true });
  });

  it('replaces objectives and POIs while consuming live and replaced scan callbacks', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { sonar } = sonarInputFixture(true);
    const scanned = new Set<string>();
    sonar.setScanState((poi) => scanned.has(poi.id));
    sonar.setPois([a, b]);
    sonar.setObjective(a.id);
    sonar.update(pilot);
    expect(sonar.markers).toMatchObject([
      { poiId: 'a', name: a.name, current: true, scanned: false, visible: true, icon: '◇' },
      { poiId: 'b', name: b.name, current: false, scanned: false, visible: true, icon: '·' },
    ]);
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, objective; Next contact, contact',
    );

    scanned.add(a.id);
    sonar.update(pilot);
    expect(sonar.markers[0]).toMatchObject({ current: false, scanned: true, icon: '✓' });
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, scanned; Next contact, contact',
    );
    sonar.setObjective(b.id);
    sonar.update(pilot);
    expect(sonar.markers).toMatchObject([
      { poiId: 'a', current: false, scanned: true, visible: true, icon: '✓' },
      { poiId: 'b', current: true, scanned: false, visible: true, icon: '◇' },
    ]);
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, scanned; Next contact, objective',
    );
    sonar.setObjective(null);
    sonar.update(pilot);
    expect(sonar.markers.every((marker) => !marker.current)).toBe(true);
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, scanned; Next contact, contact',
    );

    const renamed = { ...b, name: 'Replacement contact' };
    sonar.setPois([renamed]);
    sonar.update(pilot);
    expect(sonar.markers).toMatchObject([
      { poiId: 'b', name: renamed.name, current: false, scanned: false, visible: true },
    ]);
    expect(sonar.markers).toHaveLength(1);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: Replacement contact, contact');
    sonar.setScanState(() => true);
    sonar.update(pilot);
    expect(sonar.markers[0]).toMatchObject({ scanned: true, current: false, icon: '✓' });
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: Replacement contact, scanned');
    sonar.setPois([]);
    sonar.update(pilot);
    expect(sonar.markers).toEqual([]);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: no contacts in view');
  });

  it('restores current data after marker suppression and a paused hidden-map update', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { sonar, root } = sonarInputFixture(true);
    sonar.setPois([a]);
    sonar.setObjective(a.id);
    sonar.update(pilot);
    sonar.setMarkersVisible(false);
    sonar.update(pilot);
    expect(root.classList.contains('d2-sonar-markers-hidden')).toBe(true);
    expect(sonar.markers).toMatchObject([{ poiId: 'a', current: true, visible: false }]);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: no contacts in view');
    sonar.setPois([b]);
    sonar.setObjective(b.id);
    sonar.update(pilot);
    expect(sonar.markers).toHaveLength(1);
    expect(sonar.markers[0]).toMatchObject({ poiId: 'b', current: true, visible: false });
    sonar.setMarkersVisible(true);
    sonar.update(pilot);
    expect(root.classList.contains('d2-sonar-markers-hidden')).toBe(false);
    expect(sonar.markers[0]).toMatchObject({ poiId: 'b', current: true, visible: true });
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: Next contact, objective');

    sonar.visible = false;
    sonar.setPois([a]);
    sonar.setObjective(null);
    sonar.setScanState((poi) => poi.id === a.id);
    sonar.update(pilot);
    // Hidden maps may retain cached metadata until their next visible update.
    sonar.visible = true;
    sonar.update(pilot);
    expect(sonar.markers).toHaveLength(1);
    expect(sonar.markers[0]).toMatchObject({
      poiId: 'a',
      current: false,
      scanned: true,
      visible: true,
      icon: '✓',
    });
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: First contact, scanned');
  });

  it('describes only admitted ordinary contacts after sensor and public zoom endpoint changes', () => {
    const now = vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { sonar } = sonarInputFixture(true);
    const far = { ...b, position: { x: 200, z: 0 } } as PlacedPoi;
    sonar.setPois([a, far]);
    sonar.setObjective(b.id);
    sonar.setScanState((poi) => poi.id === a.id);
    sonar.setSensorRange(100);
    sonar.update(pilot);
    expect(sonar.markers).toMatchObject([
      { poiId: 'a', visible: true, scanned: true, current: false },
      { poiId: 'b', visible: false, scanned: false, current: true },
    ]);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: First contact, scanned');
    sonar.setSensorRange(500);
    sonar.update(pilot);
    expect(sonar.markers[1].visible).toBe(true);
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, scanned; Next contact, objective',
    );
    sonar.setZoom(250);
    now.mockReturnValue(2000);
    sonar.update(pilot);
    expect(sonar.zoom).toBe(250);
    expect(sonar.markers[1]).toMatchObject({ visible: false, current: true });
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: First contact, scanned');
    sonar.setZoom('tile');
    now.mockReturnValue(3000);
    sonar.update(pilot);
    expect(sonar.zoom).toBe('tile');
    expect(sonar.markers[1]).toMatchObject({ visible: true, current: true });
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: First contact, scanned; Next contact, objective',
    );
    sonar.setSensorRange(100);
    sonar.update(pilot);
    expect(sonar.markers[1].visible).toBe(false);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: First contact, scanned');
  });

  it('keeps faint contacts anonymous and separate from ordinary sensor-filtered markers', () => {
    vi.spyOn(performance, 'now').mockReturnValue(1000);
    const { sonar } = sonarInputFixture(true);
    sonar.setSensorRange(1);
    sonar.setPois([a]);
    sonar.setFaintContacts([{ id: 'secret-identity', position: a.position }]);
    sonar.update(pilot);
    expect(sonar.markers).toHaveLength(1);
    expect(sonar.markers[0]).toMatchObject({ poiId: 'a', visible: false });
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: no contacts in view; faint unidentified contact',
    );
    const attributeWrite = vi.spyOn(sonar.canvas, 'setAttribute');
    sonar.update(pilot);
    sonar.update(pilot);
    expect(attributeWrite).not.toHaveBeenCalled();
    sonar.setMarkersVisible(false);
    sonar.update(pilot);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: no contacts in view');
    sonar.setFaintContacts([{ id: 'replacement-secret', position: b.position }]);
    sonar.setMarkersVisible(true);
    sonar.update(pilot);
    expect(sonar.canvas.getAttribute('aria-label')).toBe(
      'Sonar map: no contacts in view; faint unidentified contact',
    );
    sonar.setFaintContacts([]);
    sonar.update(pilot);
    expect(sonar.canvas.getAttribute('aria-label')).toBe('Sonar map: no contacts in view');
  });
});

describe('sonar keyboard and button routing', () => {
  afterEach(() => {
    sonarControlsSystem.dispose?.();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  const keys = [
    { code: 'Equal', direction: -1, expected: 500 },
    { code: 'NumpadAdd', direction: -1, expected: 500 },
    { code: 'Minus', direction: 1, expected: 2000 },
    { code: 'NumpadSubtract', direction: 1, expected: 2000 },
  ];
  it.each(keys)(
    'consumes one $code step locally, then globally when focus leaves the map',
    ({ code, direction, expected }) => {
      const f = sonarInputFixture();
      const capture = vi.fn((event: Event) => event.eventPhase);
      const owner = vi.fn();
      f.win.addEventListener('keydown', capture, true);
      f.win.addEventListener('keydown', owner);
      const local = f.key(f.root, code);
      expect(capture).toHaveBeenCalledOnce();
      expect(capture.mock.results[0].value).toBe(Event.CAPTURING_PHASE);
      expect(capture.mock.calls[0][0].target).toBe(f.root);
      expect(owner).not.toHaveBeenCalled();
      expect(f.zoomBy).toHaveBeenCalledExactlyOnceWith(direction);
      expect(local.prevent).toHaveBeenCalledOnce();
      expect(local.stop).toHaveBeenCalledOnce();
      expect(local.event.defaultPrevented).toBe(true);
      expect(f.sonar.targetZoom).toBe(expected);
      expect(f.root.dataset.zoom).toBe(String(expected));
      expect(f.label.textContent).toBe(`${expected} m`);
      // Input changes the target immediately; the existing easing guard owns animation.
      expect(f.sonar.zoom).toBe(1000);
      f.sonar.setZoom(1000);
      f.zoomBy.mockClear();
      const global = f.key(f.body, code);
      expect(f.zoomBy).toHaveBeenCalledExactlyOnceWith(direction);
      expect(global.prevent).toHaveBeenCalledOnce();
      expect(global.stop).not.toHaveBeenCalled();
      expect(owner).toHaveBeenCalledOnce();
      expect(f.sonar.targetZoom).toBe(expected);
    },
  );

  it('leaves unrelated keys to their owner and accepts Shift plus', () => {
    const f = sonarInputFixture();
    const owner = vi.fn();
    f.win.addEventListener('keydown', owner);
    const unrelated = f.key(f.root, 'KeyM');
    expect(owner).toHaveBeenCalledOnce();
    expect(unrelated.prevent).not.toHaveBeenCalled();
    expect(unrelated.stop).not.toHaveBeenCalled();
    expect(f.zoomBy).not.toHaveBeenCalled();
    expect(f.sonar.expanded).toBe(false);
    f.key(f.root, 'Equal', { shiftKey: true });
    expect(f.sonar.targetZoom).toBe(500);
    expect(f.zoomBy).toHaveBeenCalledExactlyOnceWith(-1);
  });

  it.each(
    keys.flatMap((key) =>
      ['altKey', 'ctrlKey', 'metaKey'].map((modifier) => ({ ...key, modifier })),
    ),
  )('leaves $modifier + $code available on map, buttons and global paths', ({ code, modifier }) => {
    const f = sonarInputFixture();
    const owner = vi.fn();
    f.win.addEventListener('keydown', owner);
    for (const target of [f.root, f.into, f.out, f.body]) {
      const result = f.key(target, code, { [modifier]: true });
      expect({ prevented: result.event.defaultPrevented, zoom: f.sonar.targetZoom }).toEqual({
        prevented: false,
        zoom: 1000,
      });
      expect(result.prevent).not.toHaveBeenCalled();
      expect(result.stop).not.toHaveBeenCalled();
      expect(f.sonar.targetZoom).toBe(1000);
    }
    expect(f.zoomBy).not.toHaveBeenCalled();
    expect(owner).toHaveBeenCalledTimes(4);
  });

  it.each(keys)('leaves $code on native zoom buttons to the focused control', ({ code }) => {
    const f = sonarInputFixture();
    const owner = vi.fn();
    f.win.addEventListener('keydown', owner);
    for (const button of [f.into, f.out]) {
      const result = f.key(button, code);
      expect({ prevented: result.event.defaultPrevented, zoom: f.sonar.targetZoom }).toEqual({
        prevented: false,
        zoom: 1000,
      });
      expect(result.stop).not.toHaveBeenCalled();
    }
    expect(f.zoomBy).not.toHaveBeenCalled();
    expect(f.sonar.targetZoom).toBe(1000);
    expect(owner).toHaveBeenCalledTimes(2);
  });

  it.each(['input', 'select', 'textarea', 'button', 'contenteditable'])(
    'retains the global editable-target exclusion for %s',
    (tag) => {
      const f = sonarInputFixture();
      const field = f.createElement(tag === 'contenteditable' ? 'div' : tag);
      if (tag === 'contenteditable') {
        field.setAttribute('contenteditable', 'true');
        field.tabIndex = 0;
      }
      f.body.append(field);
      for (const { code } of keys) {
        const result = f.key(field, code);
        expect(result.event.defaultPrevented).toBe(false);
        expect(result.stop).not.toHaveBeenCalled();
      }
      expect(f.zoomBy).not.toHaveBeenCalled();
      expect(f.sonar.targetZoom).toBe(1000);
    },
  );

  it.each([false, true])(
    'routes native button clicks once without expanding the map (touch=%s)',
    (touch) => {
      const f = sonarInputFixture();
      document.documentElement.classList.toggle('is-touch', touch);
      expect(f.root.tabIndex).toBe(0);
      expect(f.root.getAttribute('aria-label')).toContain('Plus and minus change range');
      expect(f.into.tagName).toBe('BUTTON');
      expect(f.into.type).toBe('button');
      expect(f.out.type).toBe('button');
      expect(f.into.tabIndex).toBe(0);
      expect(f.out.tabIndex).toBe(0);
      expect(f.into.getAttribute('aria-label')).toBe('Sonar zoom in');
      expect(f.out.getAttribute('aria-label')).toBe('Sonar zoom out');
      for (const expanded of [false, true]) {
        if (f.sonar.expanded !== expanded) f.sonar.toggle();
        f.sonar.setZoom(1000);
        f.zoomBy.mockClear();
        for (const button of [f.into, f.out]) {
          for (const code of ['Enter', 'Space']) {
            const activation = f.key(button, code);
            expect(activation.event.defaultPrevented).toBe(false);
            expect(activation.stop).not.toHaveBeenCalled();
          }
        }
        expect(f.zoomBy).not.toHaveBeenCalled();
        // Deliver the click a native activation produces; the fixture does not synthesize defaults.
        f.into.focus();
        f.into.click();
        expect(f.zoomBy).toHaveBeenCalledExactlyOnceWith(-1);
        expect(f.sonar.targetZoom).toBe(500);
        expect(f.sonar.expanded).toBe(expanded);
        f.zoomBy.mockClear();
        f.out.focus();
        f.out.click();
        expect(f.zoomBy).toHaveBeenCalledExactlyOnceWith(1);
        expect(f.sonar.targetZoom).toBe(1000);
        expect(f.sonar.expanded).toBe(expanded);
      }
      f.sonar.canvas.dispatchEvent(new Event('click', { bubbles: true }));
      expect(f.sonar.expanded).toBe(!touch);
      expect(f.sonar.backdrop.hidden).toBe(touch);
      expect(f.recorder.rasters).toHaveLength(0);
      expect(f.recorder.draws).toHaveLength(0);
    },
  );

  it('clamps keyboard and native button steps at both public endpoints', () => {
    const f = sonarInputFixture();
    for (const { level, codes, button, label } of [
      { level: 250 as const, codes: ['Equal', 'NumpadAdd'], button: f.into, label: '250 m' },
      {
        level: 'tile' as const,
        codes: ['Minus', 'NumpadSubtract'],
        button: f.out,
        label: 'Whole tile',
      },
    ]) {
      f.sonar.setZoom(level);
      for (const code of codes) {
        const result = f.key(f.root, code);
        expect(result.prevent).toHaveBeenCalledOnce();
        expect(result.stop).toHaveBeenCalledOnce();
        expect(f.sonar.targetZoom).toBe(level);
      }
      button.click();
      expect(f.sonar.targetZoom).toBe(level);
      expect(f.root.dataset.zoom).toBe(String(level));
      expect(f.label.textContent).toBe(label);
    }
  });
});
