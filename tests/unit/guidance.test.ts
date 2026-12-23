import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  GUIDANCE_ORDER,
  pickGuidance,
  type GuidanceKind,
  type GuidanceMessage,
  type GuidanceOffer,
} from '../../src/game/Guidance.js';
import { ScanOverlay } from '../../src/ui/ScanOverlay.js';
import { Scanner } from '../../src/game/Scanner.js';
import { EventBus } from '../../src/core/EventBus.js';
import { Vector3 } from 'three';
import { GuidanceSlot } from '../../src/ui/GuidanceSlot.js';
import { HULL_GAUGE_SHOW_RATIO, hullGaugeVisible } from '../../src/ui/HullGauge.js';
import { DEFAULT_CONFIG } from '../../src/core/Config.js';
// @ts-expect-error Node types are intentionally absent from the browser tsconfig.
import { readFileSync } from 'node:fs';
import sites from '../../data/landmarks/index.json';

const msg = (text: string): GuidanceMessage => ({ kicker: 'K', text, tone: 'cyan' });
const offer = (kind: GuidanceKind, text: string, since = 0): GuidanceOffer => ({
  kind,
  message: msg(text),
  since,
});

describe('guidance priority', () => {
  it('shows nothing when nothing is offered', () => {
    expect(pickGuidance([])).toBeNull();
  });

  it('ranks urgent, scan, discovery, hint, objective in that order', () => {
    expect(GUIDANCE_ORDER).toEqual(['urgent', 'scan', 'discovery', 'hint', 'objective']);
    const all = GUIDANCE_ORDER.map((kind) => offer(kind, kind));
    // Whatever order the sources offer in, the highest-ranked kind wins.
    for (let drop = 0; drop < all.length; drop += 1) {
      const rest = all.slice(drop);
      expect(pickGuidance([...rest].reverse())?.kind).toBe(GUIDANCE_ORDER[drop]);
      expect(pickGuidance(rest)?.kind).toBe(GUIDANCE_ORDER[drop]);
    }
  });

  it('lets a warning outrank a scan in progress without removing the scan offer', () => {
    const offers = [offer('scan', 'Bow section'), offer('urgent', 'SEABED PROXIMITY')];
    expect(pickGuidance(offers)?.message.text).toBe('SEABED PROXIMITY');
    expect(pickGuidance(offers.slice(0, 1))?.message.text).toBe('Bow section');
  });

  it('lets a tutorial step or one-shot hint preempt the standing objective', () => {
    const offers = [offer('objective', 'Stern section'), offer('hint', 'Hold SCAN')];
    expect(pickGuidance(offers)?.kind).toBe('hint');
  });

  it('within a kind the most recently changed message wins', () => {
    const offers = [offer('discovery', 'NEW ENTRY', 5), offer('discovery', 'Silt cloud', 9)];
    expect(pickGuidance(offers)?.message.text).toBe('Silt cloud');
    expect(pickGuidance([...offers].reverse())?.message.text).toBe('Silt cloud');
  });
});

// The slot needs only a small DOM fixture; layout is covered in Playwright.
class FakeElement extends EventTarget {
  children: FakeElement[] = [];
  className = '';
  hidden = false;
  textContent = '';
  type = '';
  offsetWidth = 0;
  offsetHeight = 0;
  getBoundingClientRect() {
    return { width: this.offsetWidth, height: this.offsetHeight };
  }
  dataset: Record<string, string> = {};
  style = { setProperty() {} };
  classList = { toggle() {} };
  append(...nodes: FakeElement[]) {
    this.children.push(...nodes);
  }
  appendChild(node: FakeElement) {
    this.children.push(node);
    return node;
  }
  setAttribute() {}
  remove() {}
  blur() {}
}

describe('guidance slot', () => {
  beforeEach(() => {
    vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '8px' }));
    vi.stubGlobal('document', {
      body: new FakeElement(),
      documentElement: { classList: { contains: () => false } },
      createElement: () => new FakeElement(),
      createElementNS: () => new FakeElement(),
      querySelectorAll: () => [],
      querySelector: () =>
        (document.body as unknown as FakeElement).children.find(
          (el) => el.className === 'guidance-slot' && el.dataset.scanReady === 'true',
        ) ?? null,
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  const texts = (slot: GuidanceSlot) => {
    const root = slot.root as unknown as FakeElement;
    const text = root.children[1];
    return {
      hidden: root.hidden,
      kicker: text.children[0].textContent,
      name: text.children[1].textContent,
      detail: text.children[2].textContent,
      kind: root.dataset.kind,
    };
  };

  const target = (id: string, name: string, x: number, y: number, z: number, radius = 20) => ({
    id,
    name,
    landmarkId: 'site',
    position: new Vector3(x, y, z),
    radius,
    scanSeconds: 1,
  });

  const find = (touch = false) => {
    document.documentElement.classList.contains = () => touch;
    const scanner = new Scanner(DEFAULT_CONFIG.scan, new EventBus());
    const overlay = new ScanOverlay(DEFAULT_CONFIG.scan, document.body);
    const stern = target('stern', 'Stern', -300, 0, 0);
    scanner.setTargets([stern]);
    scanner.setObjective('stern');
    const keys = { scan: 'G', guide: 'J', rise: 'Space', sink: 'C', lights: 'L' };
    const step = (dt = 0, held = false, lampsOff = false) => {
      scanner.update(dt, new Vector3(), new Vector3(0, 0, -1), held);
      overlay.update(scanner.view, keys, dt, lampsOff);
      return texts(overlay.slot);
    };
    return { scanner, overlay, stern, step };
  };

  it('names the goal and its distance, and gives a direction only once asked to help', () => {
    const f = find();
    expect(f.step()).toMatchObject({ name: 'Stern', kind: 'objective', detail: '300 m' });
    f.overlay.setPointing(true);
    expect(f.step().detail).toBe('300 m, to your left');
    f.stern.position.set(0, -200, -5);
    f.overlay.setPointing(false);
    // Straight below, only depth helps: say so without waiting.
    expect(f.step().detail).toBe('Go down 200 m (hold C)');
    f.overlay.dispose();
    const touch = find(true);
    touch.stern.position.set(0, 200, -5);
    expect(touch.step().detail).toBe('Go up 200 m');
    touch.overlay.dispose();
  });

  it('says what is in the way of recording, and steps aside for the result', () => {
    const f = find();
    f.stern.position.set(0, 0, -15);
    expect(f.step(0, false, true).detail).toBe('Too dark to record. Lamps: L');
    expect(f.step(0.2, true)).toMatchObject({ kind: 'scan', detail: 'Keep it in the light' });
    f.overlay.showComplete('Rattail', true, 'A deep-sea fish');
    f.scanner.cancel();
    expect(f.step()).toMatchObject({ name: 'Rattail', kicker: 'New in the Journal' });
    expect(f.step(DEFAULT_CONFIG.scan.completeBannerSeconds + 0.1).name).toBe('Stern');
    f.overlay.setSuppressed(true);
    expect(f.step().hidden).toBe(true);
    f.overlay.dispose();
  });

  it('shows the winner, withdraws it and falls back to the next offer', () => {
    const slot = new GuidanceSlot();
    slot.offer('objective', 'objective', msg('Stern section'));
    expect(texts(slot)).toMatchObject({ hidden: false, name: 'Stern section', kind: 'objective' });
    slot.offer('warning', 'urgent', msg('SEABED PROXIMITY'));
    expect(texts(slot)).toMatchObject({ name: 'SEABED PROXIMITY', kind: 'urgent' });
    slot.offer('warning', 'urgent', null);
    expect(texts(slot)).toMatchObject({ name: 'Stern section' });
    slot.offer('objective', 'objective', null);
    expect(texts(slot).hidden).toBe(true);
    expect(slot.kind).toBeNull();
  });

  it('runs down a timed message and returns to the standing one', () => {
    const slot = new GuidanceSlot();
    slot.offer('objective', 'objective', msg('Stern section'));
    slot.flash('complete', 'discovery', msg('Bow section'), 4);
    slot.tick(3.9);
    expect(slot.kind).toBe('discovery');
    slot.tick(0.2);
    expect(slot.kind).toBe('objective');
  });

  it('keeps a message in place when only its detail changes', () => {
    const slot = new GuidanceSlot();
    slot.offer('objective', 'objective', { ...msg('Stern section'), detail: 'TURN 40° PORT' });
    slot.offer('hint', 'hint', msg('Hold SCAN'));
    slot.offer('objective', 'objective', { ...msg('Stern section'), detail: 'TURN 20° PORT' });
    expect(slot.kind).toBe('hint');
    slot.offer('hint', 'hint', null);
    expect(texts(slot)).toMatchObject({ name: 'Stern section', detail: 'TURN 20° PORT' });
  });

  it.each(['Journal', 'pause', 'debrief', 'mission switch'])(
    'clears every source when covered by %s, rejects covered offers and accepts fresh guidance',
    () => {
      const slot = new GuidanceSlot();
      for (const [source, kind] of [
        ['scan', 'scan'],
        ['objective', 'objective'],
        ['complete', 'discovery'],
        ['event', 'discovery'],
        ['tutorial', 'hint'],
        ['hint', 'hint'],
        ['warning', 'urgent'],
        ['notice', 'hint'],
      ] as const)
        slot.offer(source, kind, msg(source));
      slot.setSuppressed(true);
      expect(slot.visible).toBe(false);
      slot.offer('warning', 'urgent', msg('covered warning'));
      slot.notice('covered notice');
      slot.setSuppressed(false);
      expect(slot.kind).toBeNull();
      slot.offer('objective', 'objective', msg('New objective'));
      expect(texts(slot).name).toBe('New objective');
    },
  );

  it('offers a Skip button only for tutorial steps and reports the press', () => {
    const slot = new GuidanceSlot();
    const skip = (slot.root as unknown as FakeElement).children[2];
    const pressed = vi.fn();
    slot.setSkipHandler(pressed);
    slot.offer('tutorial', 'hint', { ...msg('Hold SCAN'), step: 'scan' });
    expect(skip.hidden).toBe(false);
    skip.dispatchEvent(new Event('click'));
    expect(pressed).toHaveBeenCalledTimes(1);
    slot.offer('tutorial', 'hint', null);
    slot.offer('hint', 'hint', msg('Animal nearby'));
    expect(skip.hidden).toBe(true);
  });
});

describe('hull gauge threshold', () => {
  it('stays hidden at routine mission depths and shows near the rating', () => {
    expect(hullGaugeVisible(0.5, false)).toBe(false);
    expect(hullGaugeVisible(HULL_GAUGE_SHOW_RATIO, false)).toBe(true);
    // Hysteresis: it stays up until the hull eases clearly below the show mark.
    expect(hullGaugeVisible(0.77, true)).toBe(true);
    expect(hullGaugeVisible(0.77, false)).toBe(false);
    expect(hullGaugeVisible(0.7, true)).toBe(false);
  });

  it('is quiet at every authored mission depth except Challenger Deep', () => {
    const classes = DEFAULT_CONFIG.submarine.hullClasses;
    const quiet: Record<string, number> = {};
    for (const id of sites.landmarks) {
      let mission: { briefing?: { depth_m?: number }; hull_class?: string };
      try {
        mission = JSON.parse(readFileSync(`data/landmarks/${id}/mission.json`, 'utf8'));
      } catch {
        continue;
      }
      const depth = mission.briefing?.depth_m;
      const rated = classes[mission.hull_class ?? '']?.ratedDepth;
      if (depth === undefined || rated === undefined) continue;
      quiet[id] = depth / -rated;
    }
    expect(Object.keys(quiet).length).toBeGreaterThan(8);
    for (const [site, ratio] of Object.entries(quiet)) {
      if (site === 'challenger-deep') expect(ratio).toBeGreaterThanOrEqual(HULL_GAUGE_SHOW_RATIO);
      else expect(ratio, site).toBeLessThan(HULL_GAUGE_SHOW_RATIO);
    }
    // 50% would have shown the gauge for the whole Titanic dive.
    expect(quiet.titanic).toBeGreaterThan(0.5);
  });
});
