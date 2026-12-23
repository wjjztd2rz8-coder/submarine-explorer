/**
 * The Line: home. The whole ocean to scale, 0 to 10,935 m, with every dive site hanging at its true
 * depth. This class owns the words and the motion; `descent/OceanView` draws the water behind them.
 */
import { APP_NAME } from '../core/Brand.js';
import { placeCaptions, placeLabels, type Block, type PlacedLabel } from '../descent/lineLayout.js';
import { LineScroll } from '../descent/LineScroll.js';
import { distanceForSpan, SEA_FLOOR_M, type OceanView } from '../descent/OceanView.js';
import { waterColour, zoneAt } from '../descent/daylight.js';
import type { Milestone } from '../descent/milestones.js';
import type { ReliefPlace } from '../descent/Reliefs.js';
import type { LineSite } from '../descent/sites.js';
import { clamp, clamp01, smoothstep } from '../util/math.js';
import { el } from './dom.js';
import { FocusTrap } from './FocusTrap.js';

export interface LineSiteProgress {
  /** Finished: the lamp is on. */
  lit: boolean;
  found: number;
  total: number;
}

export interface LineActions {
  /** Go. `free` is a dive without objectives. */
  dive(siteId: string, free: boolean): void;
  journal(): void;
  subScreen(): void;
  settings(): void;
  controls(): void;
}

const metres = (m: number): string => `${Math.round(m).toLocaleString('en-US')} m`;

/** Metres of water on the screen, and the px sizes that depend on it. */
function measure(w: number, h: number) {
  const portrait = w < 720;
  const span = portrait ? (h / 664) * 540 : clamp(h / 1.5, 330, 760);
  return {
    portrait,
    span,
    pxPerM: h / span,
    labelH: portrait ? 206 : 150,
    captionH: portrait ? 96 : 84,
    /** Where the surface sits on the opening screen. */
    waterline: h < 520 ? 0.46 : 0.4,
  };
}

interface SiteView {
  site: LineSite;
  button: HTMLButtonElement;
  leader: HTMLSpanElement;
  mark: HTMLSpanElement;
  count: HTMLSpanElement;
  place: PlacedLabel;
  progress: LineSiteProgress;
  focus: number;
  shown: boolean;
}

interface CaptionView {
  milestone: Milestone;
  root: HTMLElement;
  placed: boolean;
}

export class Line {
  readonly root = el('div', 'line');
  readonly scroll = new LineScroll(0, SEA_FLOOR_M);
  readonly diveButton: HTMLButtonElement;
  /** True depths, sites and reliefs for the water to draw. */
  readonly places: ReliefPlace[];

  private readonly surface = el('header', 'line-surface');
  private readonly intro = el('p', 'line-intro');
  private readonly primary = el('div', 'line-primary');
  private readonly primaryNote = el('p', 'line-primary-note');
  private readonly down = el('p', 'line-down');
  private readonly menu = el('nav', 'line-menu');
  private readonly menuToggle = el('button', 'line-menu-toggle', 'Menu');
  private readonly daily = el('button', 'line-daily');
  private readonly readout = el('div', 'line-readout');
  private readonly readoutDepth = el('strong');
  private readonly readoutZone = el('span');
  private readonly rail = el('div', 'line-rail');
  private readonly railView = el('i');
  private readonly floor = el('p', 'line-floor');
  private readonly freeNote = el('p', 'line-free');
  private readonly sites: SiteView[];
  private captions: CaptionView[] = [];
  private readonly trap: FocusTrap;
  private readonly disposers: Array<() => void> = [];
  private size = { w: 0, h: 0 };
  private m = measure(1280, 720);
  private next: string | null = null;
  private free = false;
  private drag: { id: number; y: number; at: number; v: number; moved: boolean } | null = null;
  private swallowClick = false;
  private keys = new Set<string>();
  private keyTime = 0;
  private padHeld = false;
  private near: SiteView | null = null;
  private lastText = '';

  constructor(
    private readonly water: OceanView,
    sites: readonly LineSite[],
    private readonly actions: LineActions,
    parent: HTMLElement = document.body,
  ) {
    const { root } = this;
    root.hidden = true;
    root.setAttribute('aria-label', `${APP_NAME}: the ocean to scale`);

    // The name, with the line running through it.
    const title = el('h1', 'line-title');
    title.setAttribute('aria-label', APP_NAME);
    title.append(el('span', undefined, 'Bathy'), el('span', undefined, 'line'));
    this.intro.append(
      el('span', undefined, 'Thirteen real places on the sea floor, hung at their true depths.'),
      el('span', undefined, 'Pick one, and fall to it in a submarine.'),
    );
    this.surface.append(title, this.intro);
    this.diveButton = this.button('', 'line-dive', () => this.next && this.choose(this.next));
    this.primary.append(this.diveButton, this.primaryNote);
    this.down.append(el('span', undefined, `The bottom is ${metres(SEA_FLOOR_M)} down`), el('i'));

    const list = el('ol', 'line-sites');
    const sorted = [...sites].sort((a, b) => a.depthM - b.depthM);
    this.sites = sorted.map((site) => {
      const item = el('li');
      const button = this.button('', 'line-site', () => this.choose(site.id));
      button.dataset.site = site.id;
      const count = el('span', 'line-site-count');
      button.append(
        el('span', 'line-site-depth', metres(site.depthM)),
        el('span', 'line-site-name', site.name),
        el('span', 'line-site-hook', site.hook),
        count,
      );
      button.classList.toggle(
        'is-long',
        site.name.split(' ').some((word) => word.length > 12),
      );
      // Beside the depth, so it never covers the next place down.
      button.firstElementChild!.append(el('span', 'line-site-go', 'Dive'));
      button.addEventListener('focus', () => {
        if (button.matches(':focus-visible')) this.scroll.to(site.depthM);
      });
      const leader = el('span', 'line-leader');
      const mark = el('span', 'line-mark');
      item.append(leader, mark, button);
      list.append(item);
      return {
        site,
        button,
        leader,
        mark,
        count,
        place: { side: 'right', shift: 0 },
        progress: { lit: false, found: 0, total: 0 },
        focus: 0,
        shown: true,
      };
    });
    this.places = sorted.map((s) => ({
      id: s.id,
      x: 0,
      y: 0,
      width: 1,
      show: 0,
      lit: 0,
      focus: 0,
    }));

    this.menuToggle.type = 'button';
    this.menuToggle.setAttribute('aria-expanded', 'false');
    this.menuToggle.addEventListener('click', () =>
      this.setMenu(!root.classList.contains('has-menu')),
    );
    this.menu.setAttribute('aria-label', 'Menu');
    this.daily.type = 'button';
    this.daily.hidden = true;
    this.menu.append(
      this.menuButton('Journal', actions.journal),
      this.menuButton('Free dive', () => this.setFree(!this.free)),
      this.daily,
      this.menuButton('Your sub', actions.subScreen),
      this.menuButton('Settings', actions.settings),
      this.menuButton('Controls', actions.controls),
    );
    this.freeNote.hidden = true;
    this.freeNote.append(
      el('span', undefined, 'Free dive: no objectives. Choose any place on the line. '),
      this.button('Cancel', 'line-free-cancel', () => this.setFree(false)),
    );

    this.readout.setAttribute('aria-hidden', 'true');
    this.readout.append(this.readoutDepth, this.readoutZone);
    this.rail.setAttribute('aria-hidden', 'true');
    for (const s of this.sites) {
      const tick = el('b');
      tick.dataset.site = s.site.id;
      tick.style.top = `${(s.site.depthM / SEA_FLOOR_M) * 100}%`;
      this.rail.append(tick);
    }
    this.rail.append(this.railView);
    this.floor.append(
      el('strong', undefined, 'The bottom'),
      el('span', undefined, `${metres(SEA_FLOOR_M)}. There is nowhere further down to go.`),
    );
    root.append(
      this.surface,
      this.primary,
      list,
      this.floor,
      this.down,
      this.readout,
      this.rail,
      this.freeNote,
      this.menuToggle,
      this.menu,
    );
    parent.append(root);
    this.trap = new FocusTrap(root, {
      onEscape: () => {
        if (root.classList.contains('has-menu')) this.setMenu(false);
        else if (this.free) this.setFree(false);
        else if (!this.scroll.atTop) this.scroll.to(0);
      },
      onKeyDown: (e) => this.onKeyDown(e),
    });
    this.listen();
  }

  // ------------------------------------------------------------ state

  get isOpen(): boolean {
    return this.trap.active;
  }
  get isTop(): boolean {
    return this.trap.isTop;
  }

  /** @param depthM where to open: a site just visited, or the surface. */
  show(depthM = 0): void {
    if (this.isOpen) return;
    this.layout();
    this.scroll.to(depthM, true);
    this.trap.show();
  }

  hide(): void {
    this.trap.hide();
  }

  /** The words go, the water stays: the first moment of a fall. */
  leave(): void {
    this.trap.deactivate();
    this.root.classList.add('is-leaving');
    this.root.inert = true;
  }

  /** The picture as it stands, for the Fall to continue from. */
  view(): { depthM: number; spanM: number } {
    return { depthM: this.scroll.depth, spanM: this.m.span };
  }
  /** The dive on offer. */
  get suggested(): string | null {
    return this.next;
  }

  /** The site in front of the player, else the one on offer. */
  get attended(): string | null {
    return this.near?.site.id ?? this.next;
  }

  setNext(siteId: string | null, first: boolean): void {
    const site = this.sites.find((s) => s.site.id === siteId)?.site;
    this.next = site?.id ?? this.sites[0]?.site.id ?? null;
    const target = this.sites.find((s) => s.site.id === this.next)?.site;
    if (!target) return;
    this.diveButton.textContent = `Dive to ${target.id === 'titanic' ? 'the ' : ''}${target.name}`;
    this.primaryNote.textContent = first
      ? `${metres(target.depthM)}, straight down`
      : siteId
        ? `Next on the line, ${metres(target.depthM)} down`
        : 'Every lamp on the line is lit. Go again.';
  }

  setProgress(progress: (siteId: string) => LineSiteProgress): void {
    for (const s of this.sites) {
      s.progress = progress(s.site.id);
      const { lit, found, total } = s.progress;
      s.button.classList.toggle('is-lit', lit);
      s.mark.classList.toggle('is-lit', lit);
      s.count.textContent = found > 0 ? `${found} of ${total} found` : '';
      this.rail.querySelector(`[data-site="${s.site.id}"]`)?.classList.toggle('is-lit', lit);
    }
  }

  setDaily(label: string | null, launch: () => void = () => {}): void {
    this.daily.hidden = label === null;
    this.daily.textContent = 'Daily dive';
    if (label) this.daily.title = label;
    this.daily.onclick = launch;
  }

  setMilestones(list: readonly Milestone[]): void {
    for (const c of this.captions) c.root.remove();
    this.captions = list.map((milestone) => {
      const root = el('div', 'line-caption');
      root.append(
        el('span', 'line-caption-depth', metres(milestone.depth_m)),
        el('strong', undefined, milestone.title),
        el('span', undefined, milestone.line),
      );
      this.floor.before(root);
      return { milestone, root, placed: false };
    });
    this.layout();
  }

  private setFree(on: boolean): void {
    this.free = on;
    this.freeNote.hidden = !on;
    this.root.classList.toggle('is-free', on);
    this.setMenu(false);
    if (!on) return;
    if (this.scroll.atTop) this.scroll.to(this.sites[0]?.site.depthM ?? 0);
    // Enter should now choose a place, not press "Free dive" again.
    (document.activeElement as HTMLElement | null)?.blur();
  }

  private setMenu(open: boolean): void {
    this.root.classList.toggle('has-menu', open);
    this.menuToggle.setAttribute('aria-expanded', String(open));
    this.menuToggle.textContent = open ? 'Close' : 'Menu';
  }

  private choose(siteId: string): void {
    if (this.root.inert) return;
    this.actions.dive(siteId, this.free);
  }

  private button(label: string, className: string, act: () => void): HTMLButtonElement {
    const b = el('button', className, label);
    b.type = 'button';
    b.addEventListener('click', act);
    return b;
  }

  private menuButton(label: string, act: () => void): HTMLButtonElement {
    return this.button(label, 'line-menu-item', () => {
      this.setMenu(false);
      act();
    });
  }

  // ------------------------------------------------------------ input

  private listen(): void {
    const { root } = this;
    const on = <K extends keyof HTMLElementEventMap>(
      type: K,
      handler: (e: HTMLElementEventMap[K]) => void,
      options?: AddEventListenerOptions,
    ): void => {
      root.addEventListener(type, handler, options);
      this.disposers.push(() => root.removeEventListener(type, handler, options));
    };
    on(
      'wheel',
      (e) => {
        e.preventDefault();
        const px =
          e.deltaMode === 1 ? e.deltaY * 32 : e.deltaMode === 2 ? e.deltaY * 700 : e.deltaY;
        this.scroll.push((px / this.m.pxPerM) * 1.7);
      },
      { passive: false },
    );
    on('pointerdown', (e) => {
      if (e.button !== 0 || this.drag) return;
      if ((e.target as HTMLElement).closest('.line-menu, .line-menu-toggle, .line-free')) return;
      this.swallowClick = false;
      if ((e.target as HTMLElement).closest('.line-rail')) {
        const box = this.rail.getBoundingClientRect();
        this.scroll.to(clamp01((e.clientY - box.top) / box.height) * SEA_FLOOR_M);
        return;
      }
      this.drag = { id: e.pointerId, y: e.clientY, at: e.timeStamp, v: 0, moved: false };
    });
    const move = (e: PointerEvent): void => {
      const x = (e.clientX / this.size.w) * 2 - 1;
      const y = 1 - (e.clientY / this.size.h) * 2;
      this.water.touch(x, y);
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      const dy = e.clientY - d.y;
      if (!d.moved && Math.abs(dy) < 7) return;
      d.moved = true;
      const seconds = Math.max(0.004, (e.timeStamp - d.at) / 1000);
      const metresMoved = -dy / this.m.pxPerM;
      d.v = d.v * 0.6 + (metresMoved / seconds) * 0.4;
      d.y = e.clientY;
      d.at = e.timeStamp;
      this.scroll.drag(metresMoved);
    };
    const up = (e: PointerEvent): void => {
      const d = this.drag;
      if (!d || d.id !== e.pointerId) return;
      this.drag = null;
      if (!d.moved) return;
      // The click that ends a drag must not start a dive.
      this.swallowClick = true;
      if (e.timeStamp - d.at < 90) this.scroll.release(clamp(d.v * 1.35, -5200, 5200));
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', up);
    const keyup = (e: KeyboardEvent): void => void this.keys.delete(e.code);
    const blur = (): void => this.keys.clear();
    window.addEventListener('keyup', keyup);
    window.addEventListener('blur', blur);
    this.disposers.push(() => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', up);
      window.removeEventListener('keyup', keyup);
      window.removeEventListener('blur', blur);
    });
    on(
      'click',
      (e) => {
        if (!this.swallowClick || e.detail === 0) return;
        this.swallowClick = false;
        e.preventDefault();
        e.stopPropagation();
      },
      { capture: true },
    );
  }

  private onKeyDown(e: KeyboardEvent): void {
    const page = this.m.span * 0.8;
    const on = document.activeElement;
    const onButton = on instanceof HTMLButtonElement && this.root.contains(on);
    switch (e.code) {
      case 'ArrowDown':
      case 'ArrowUp':
      case 'KeyS':
      case 'KeyW':
        this.keys.add(e.code);
        break;
      case 'PageDown':
        this.scroll.to(this.scroll.depth + page);
        break;
      case 'PageUp':
        this.scroll.to(this.scroll.depth - page);
        break;
      case 'Home':
        this.scroll.to(0);
        break;
      case 'End':
        this.scroll.to(SEA_FLOOR_M);
        break;
      case 'Space':
        if (onButton) return;
        this.scroll.to(this.scroll.depth + (e.shiftKey ? -page : page));
        break;
      case 'Enter':
      case 'NumpadEnter':
        if (onButton) return;
        this.go();
        break;
      default:
        return;
    }
    e.preventDefault();
    e.stopPropagation();
  }

  /** Enter, or A on a gamepad: the site in front of you, else the suggested one. */
  private go(): void {
    const id = this.scroll.atTop ? this.next : (this.near?.site.id ?? this.next);
    if (id) this.choose(id);
  }

  private readHeld(dt: number): void {
    if (!this.isTop) {
      this.keys.clear();
      return;
    }
    let push = 0;
    if (this.keys.has('ArrowDown') || this.keys.has('KeyS')) push += 1;
    if (this.keys.has('ArrowUp') || this.keys.has('KeyW')) push -= 1;
    const pad = navigator.getGamepads?.().find((p) => p?.connected);
    if (pad) {
      const stick = [pad.axes[1] ?? 0, pad.axes[3] ?? 0].find((a) => Math.abs(a) > 0.2) ?? 0;
      push += stick + (pad.buttons[13]?.pressed ? 1 : 0) - (pad.buttons[12]?.pressed ? 1 : 0);
      const a = pad.buttons[0]?.pressed ?? false;
      if (a && !this.padHeld) this.go();
      this.padHeld = a;
    }
    if (!push) {
      this.keyTime = 0;
      return;
    }
    // Held keys gather speed: the bottom is a long way down.
    this.keyTime += dt;
    this.scroll.push(push * dt * this.m.span * (0.9 + Math.min(4, this.keyTime * 1.6)));
  }

  // ------------------------------------------------------------ frame

  private layout(): void {
    this.size = { w: window.innerWidth, h: window.innerHeight };
    const m = (this.m = measure(this.size.w, this.size.h));
    this.root.classList.toggle('is-portrait', m.portrait);
    this.scroll.setRange(m.span * (0.5 - m.waterline), SEA_FLOOR_M - m.span * 0.06);
    const placed = placeLabels(
      this.sites.map((s) => s.site.depthM),
      m.pxPerM,
      m.labelH,
    );
    const blocks: Block[] = [];
    this.sites.forEach((s, i) => {
      s.place = placed[i]!;
      s.button.classList.toggle('is-left', s.place.side === 'left');
      s.mark.classList.toggle('is-left', s.place.side === 'left');
      const top = s.site.depthM * m.pxPerM + s.place.shift;
      blocks.push({ side: s.place.side, top: top - 16, bottom: top + m.labelH });
      // Leader: from the true depth to where the label had to go.
      const reach = m.portrait ? 18 : 52;
      const rise = s.place.shift;
      s.leader.style.width = `${Math.hypot(reach, rise)}px`;
      const angle = Math.atan2(rise, s.place.side === 'left' ? -reach : reach);
      s.leader.style.setProperty('--turn', `${angle}rad`);
    });
    // The opening screen stays clear: title, one action, nothing else to read.
    const clear = 170 * m.pxPerM;
    const spots = placeCaptions(
      this.captions.map((c) => ({ y: c.milestone.depth_m * m.pxPerM })),
      [
        ...blocks,
        { side: 'left', top: -1e4, bottom: clear },
        { side: 'right', top: -1e4, bottom: clear },
      ],
      m.captionH,
      m.portrait ? 10 : 22,
      // One thing to read between sites, not a column of them.
      this.size.h * 0.3,
    );
    this.captions.forEach((c, i) => {
      const side = spots[i];
      c.placed = !!side;
      c.root.hidden = !side;
      c.root.classList.toggle('is-left', side === 'left');
    });
  }

  /** Move, then tell the water where the camera is. */
  update(dt: number): void {
    if (window.innerWidth !== this.size.w || window.innerHeight !== this.size.h) this.layout();
    this.readHeld(dt);
    this.scroll.update(dt);
    const { h, w } = this.size;
    const { pxPerM, span, portrait } = this.m;
    const depth = this.scroll.depth;
    const y = (d: number): number => (d - depth) * pxPerM + h / 2;
    const at = (e: HTMLElement, top: number): void => {
      e.style.transform = `translate3d(0, ${top.toFixed(1)}px, 0)`;
    };

    const surfaceY = y(0);
    const surfaceShown = surfaceY > -40;
    this.surface.style.visibility = surfaceShown ? '' : 'hidden';
    this.primary.style.visibility = surfaceY > -h * 0.3 ? '' : 'hidden';
    if (surfaceShown) at(this.surface, surfaceY);
    at(this.primary, surfaceY);
    at(this.floor, y(SEA_FLOOR_M));
    // The first screen is the name and one thing to do. Everything else comes with the first scroll.
    const gone = (depth - this.scroll.top) / span;
    const opened = smoothstep(0.015, 0.12, gone);
    const first = this.free ? 0 : 1 - smoothstep(0.03, 0.105, gone);
    this.surface.style.opacity = first.toFixed(3);
    this.primary.style.opacity = first.toFixed(3);
    this.primary.inert = first < 0.1;
    const fade = (e: HTMLElement, top: number, foot: number): void => {
      const a =
        opened * smoothstep(8, 78, top) * (1 - smoothstep(h - foot - 90, h - foot - 14, top));
      e.style.opacity = a.toFixed(3);
    };
    this.floor.style.visibility = y(SEA_FLOOR_M) < h + 200 ? '' : 'hidden';

    let near: SiteView | null = null;
    let nearest = h * 0.4;
    for (const s of this.sites) {
      const distance = Math.abs(y(s.site.depthM) + s.place.shift + 40 - h / 2);
      if (distance < nearest && !this.scroll.atTop) {
        nearest = distance;
        near = s;
      }
    }
    if (near !== this.near) {
      this.near?.button.classList.remove('is-near');
      near?.button.classList.add('is-near');
      this.near = near;
    }
    this.sites.forEach((s, i) => {
      const top = y(s.site.depthM);
      const shown = top > -this.m.labelH - 140 && top < h + 140;
      if (shown !== s.shown) {
        s.shown = shown;
        for (const e of [s.leader, s.mark]) e.style.visibility = shown ? '' : 'hidden';
        // Off-screen buttons stay focusable: Tab walks down the line and brings each into view.
        s.button.classList.toggle('is-away', !shown);
        if (!shown) s.button.style.opacity = '';
      }
      const p = this.places[i]!;
      const attended = s === near || s.button.matches(':hover, :focus-visible');
      s.focus += ((attended ? 1 : 0) - s.focus) * (1 - Math.exp(-dt * 6));
      p.show = shown
        ? opened * clamp01(1.25 - Math.abs(top + s.place.shift - h * 0.5) / (h * 0.62))
        : 0;
      if (!shown) return;
      at(s.mark, top);
      s.leader.style.transform = `translate3d(0, ${top.toFixed(1)}px, 0) rotate(var(--turn))`;
      at(s.button, top + s.place.shift);
      fade(
        s.button,
        top + s.place.shift,
        portrait && s.place.side === 'left' ? 40 + this.m.labelH * 0.7 : 0,
      );
      s.leader.style.opacity = s.button.style.opacity;
      const side = s.place.side === 'left' ? -1 : 1;
      const wide = portrait ? w * 0.4 : clamp(w * 0.24, 250, 380);
      const x = portrait ? w * 0.27 : Math.min(w / 2 - wide * 0.4, 404 + wide * 0.5);
      p.width = wide / pxPerM;
      p.x = (side * x) / pxPerM;
      p.y = -(s.site.depthM + (s.place.shift + (portrait ? 60 : 46)) / pxPerM);
      p.lit = s.progress.lit ? 1 : 0;
      p.focus = s.focus;
      if (portrait) p.show *= 0.42;
    });
    for (const c of this.captions) {
      if (!c.placed) continue;
      const top = y(c.milestone.depth_m);
      const shown = top > -120 && top < h + 120;
      c.root.style.visibility = shown ? '' : 'hidden';
      if (!shown) continue;
      at(c.root, top);
      fade(
        c.root,
        top - 30,
        portrait && c.root.classList.contains('is-left') ? 40 + this.m.captionH * 0.7 : 0,
      );
    }

    // Words read dark on the sky and light in the water.
    const light = waterColour(Math.max(0, depth - span * 0.42));
    this.root.classList.toggle('is-under', surfaceY < 70);
    this.root.classList.toggle('is-dark', light.b < 0.12);
    this.root.classList.toggle('at-top', this.scroll.atTop);
    this.root.classList.toggle('at-floor', y(SEA_FLOOR_M) < h * 0.75);
    const shownDepth = clamp(depth, 0, SEA_FLOOR_M);
    const text = Math.round(shownDepth).toLocaleString('en-US');
    if (text !== this.lastText) {
      this.lastText = text;
      this.readoutDepth.textContent = `${text} m`;
      this.readoutZone.textContent = `${zoneAt(shownDepth)}, ${Math.round(1 + shownDepth / 10).toLocaleString('en-US')} atm`;
      this.railView.style.top = `${(shownDepth / SEA_FLOOR_M) * 100}%`;
      this.railView.style.height = `${(span / SEA_FLOOR_M) * 100}%`;
    }

    const f = this.water.frame;
    f.origin = 0;
    f.fall = 0;
    f.reach = distanceForSpan(span);
    f.speed = 0;
    // Moving through dark water lights it.
    f.stir +=
      (smoothstep(150, 2600, Math.abs(this.scroll.speed)) * 0.9 - f.stir) * (1 - Math.exp(-dt * 5));
    f.line = 0.62;
    this.water.camera.position.set(0, -depth, f.reach);
    this.water.camera.rotation.set(0, 0, 0);
  }

  dispose(): void {
    for (const d of this.disposers.splice(0)) d();
    this.trap.dispose();
    this.root.remove();
  }
}
