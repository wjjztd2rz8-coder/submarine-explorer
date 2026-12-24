import * as THREE from 'three';
import {
  COSMETIC_CHOICES,
  cosmeticRequirement,
  discoveryCount,
  type CosmeticSlot,
} from '../game/Cosmetics.js';
import { PROGRESS_CONFIG } from '../core/config/progress.js';
import { requiredHull, type Progress } from '../game/Progress.js';
import { LINE_SITES } from '../descent/sites.js';
import type { SubMesh } from '../sub/SubMesh.js';
import { el } from './dom.js';
import { FocusTrap } from './FocusTrap.js';

const SLOTS: ReadonlyArray<readonly [CosmeticSlot, string]> = [
  ['paint', 'Sub paint'],
  ['trim', 'Lamp trim'],
  ['decal', 'Sub decal'],
  ['frame', 'Photo frame'],
];

/** The three boats, shallowest first. Names as painted on them (vehicles/hulls.ts). */
const FLEET = [
  { id: 'A', name: 'Petrel', about: 'A clear sphere for warm, shallow water.' },
  { id: 'B', name: 'Meridian', about: 'The workhorse, with two arms and a basket.' },
  { id: 'C', name: 'Hadal', about: 'Tall and narrow, for the deepest place there is.' },
] as const;

/** How deep a boat may go (m). */
const hullDepth = (id: string): number =>
  PROGRESS_CONFIG.hulls.find((h) => h.id === id)?.depthM ?? 0;

/** The dives each boat makes: the game fits the one the depth asks for. */
export function divesFor(hull: string): string[] {
  return LINE_SITES.filter((site) => requiredHull(site.ratedM[0]).id === hull).map((s) => s.name);
}

/** A choice's colour dot, when it has one. */
function tint(slot: CosmeticSlot, id: string): string | null {
  const def: { id: string; swatch?: string; color?: unknown } | undefined = COSMETIC_CHOICES[
    slot
  ].find((choice) => choice.id === id);
  const color = def?.swatch ?? def?.color;
  return typeof color === 'string' ? color : null;
}

/** "Your subs": the three boats side by side and the dives each one makes, over the paint shop. */
export class SubScreen {
  readonly root: HTMLDivElement;
  private readonly trap: FocusTrap;
  private readonly fleet = el('div', 'ss-fleet');
  private readonly slots: HTMLElement[] = [];
  private readonly options = el('div', 'ss-options');
  private readonly note = el('p', 'ss-note');
  private preview: { meshes: SubMesh[]; stop(): void } | null = null;
  private opening = 0;

  constructor(
    private readonly progress: () => Progress,
    parent: HTMLElement = document.body,
  ) {
    this.root = el('div', 'field-guide sub-screen');
    this.root.hidden = true;
    this.root.setAttribute('role', 'dialog');
    this.root.setAttribute('aria-modal', 'true');
    this.root.setAttribute('aria-label', 'Your subs');
    const panel = el('div', 'ss-panel');
    const header = el('div', 'ss-header');
    const close = el('button', 'ss-close', 'Back');
    close.type = 'button';
    close.addEventListener('click', () => this.close());
    header.append(el('h2', undefined, 'Your subs'), close);
    for (const boat of FLEET) {
      const card = el('section', 'ss-boat');
      const slot = el('div', 'ss-slot');
      this.slots.push(slot);
      const words = el('div', 'ss-words');
      const rated = hullDepth(boat.id);
      const heading = el('h3', undefined, boat.name);
      heading.append(el('span', undefined, `to ${rated.toLocaleString('en-US')} m`));
      const dives = divesFor(boat.id);
      words.append(
        heading,
        el('p', undefined, boat.about),
        el('p', 'ss-dives', `${dives.length === 1 ? 'Dive' : 'Dives'}: ${dives.join(', ')}`),
      );
      card.append(slot, words);
      this.fleet.append(card);
    }
    const main = el('div', 'ss-main');
    main.append(
      this.fleet,
      el('h2', 'ss-shop', 'Paint and trim, for all three'),
      this.options,
      this.note,
    );
    panel.append(header, main);
    this.root.append(panel);
    parent.append(this.root);
    this.trap = new FocusTrap(this.root, { onEscape: () => this.close() });
  }

  get isOpen(): boolean {
    return this.trap.active;
  }

  open(): void {
    if (this.isOpen) return;
    document.exitPointerLock?.();
    this.render();
    this.trap.show();
    const token = ++this.opening;
    void this.startPreview(token);
  }

  close(): void {
    this.opening++;
    this.stopPreview();
    this.trap.hide();
  }

  dispose(): void {
    this.close();
    this.trap.dispose();
    this.root.remove();
  }

  private render(): void {
    const progress = this.progress();
    const readOnly = progress.save.readOnly;
    const chosen = progress.cosmetics;
    this.options.replaceChildren();
    for (const [slot, label] of SLOTS) {
      const group = el('div', 'ss-group');
      group.setAttribute('role', 'group');
      group.setAttribute('aria-label', label);
      group.append(el('h3', undefined, label));
      const row = el('div', 'ss-row');
      for (const def of COSMETIC_CHOICES[slot]) {
        const owned = progress.ownsCosmetic(def);
        const button = el('button', 'ss-opt');
        button.type = 'button';
        button.dataset.cosmetic = slot;
        button.dataset.id = def.id;
        button.disabled = readOnly || !owned;
        button.setAttribute('aria-pressed', String(chosen[slot] === def.id));
        const color = tint(slot, def.id);
        const dot = el('span', 'ss-dot');
        if (color) dot.style.background = color;
        button.append(dot, el('span', 'ss-name', def.name));
        if (!owned) button.append(el('small', undefined, cosmeticRequirement(def)));
        button.addEventListener('click', () => {
          if (!progress.selectCosmetic(slot, def.id)) return;
          for (const other of row.querySelectorAll('button'))
            other.setAttribute('aria-pressed', String(other === button));
          for (const mesh of this.preview?.meshes ?? []) mesh.setCosmetics(progress.cosmetics);
        });
        row.append(button);
      }
      group.append(row);
      this.options.append(group);
    }
    this.note.textContent = `You have ${discoveryCount(progress.snapshot())} discoveries. These only change how the boats look, from your next dive on.`;
  }

  /**
   * One small private renderer for all three, created per opening so it holds no GL context while
   * closed. Its canvas lies over the cards and each boat is drawn into its own card's slot.
   */
  private async startPreview(token: number): Promise<void> {
    const { SubMesh } = await import('../sub/SubMesh.js');
    if (token !== this.opening) return;
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
    } catch {
      return; // No WebGL: the choices still work without a preview.
    }
    renderer.setScissorTest(true);
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight(0xdcf4ff, 0x123042, 1.5));
    const key = new THREE.DirectionalLight(0xfff0dc, 2.6);
    key.position.set(-20, 30, 25);
    scene.add(key);
    const { domElement: canvas } = renderer;
    canvas.setAttribute('aria-hidden', 'true');
    this.fleet.prepend(canvas);
    const meshes: SubMesh[] = [];
    const shown: Array<{ mesh: SubMesh; slot: HTMLElement; centre: THREE.Vector3 }> = [];
    const size = new THREE.Vector3();
    let radius = 1;
    let frame = 0;
    let last = performance.now();
    this.preview = {
      meshes,
      stop: () => {
        cancelAnimationFrame(frame);
        for (const mesh of meshes) mesh.dispose();
        renderer.dispose();
        renderer.forceContextLoss();
        canvas.remove();
      },
    };
    const camera = new THREE.PerspectiveCamera(26, 1, 1, 400);
    let turn = 0.7;
    const calm = document.documentElement.dataset.reduceMotion === 'true';
    const draw = (now: number): void => {
      frame = requestAnimationFrame(draw);
      if (!calm) turn += Math.min(100, now - last) * 0.0003;
      last = now;
      // One boat a frame, so opening the screen never stalls.
      const next = FLEET[meshes.length];
      if (next) {
        const mesh = new SubMesh({
          hullClass: next.id,
          tier: 'medium',
          cosmetics: this.progress().cosmetics,
        });
        mesh.setView('chase');
        mesh.group.visible = false;
        scene.add(mesh.group);
        const box = new THREE.Box3().setFromObject(mesh.vehicle.root);
        box.getSize(size);
        radius = Math.max(radius, Math.hypot(size.x, size.z) / 2);
        meshes.push(mesh);
        const centre = box.getCenter(new THREE.Vector3());
        shown.push({ mesh, slot: this.slots[shown.length]!, centre });
      }
      const w = this.fleet.clientWidth;
      const h = this.fleet.clientHeight;
      if (!w || !h) return;
      const ratio = Math.min(devicePixelRatio, 2);
      if (renderer.getPixelRatio() !== ratio) renderer.setPixelRatio(ratio);
      if (canvas.width !== Math.floor(w * ratio) || canvas.height !== Math.floor(h * ratio))
        renderer.setSize(w, h, false);
      for (const { mesh, slot, centre } of shown) {
        const { offsetLeft: x, offsetTop: y, clientWidth: sw, clientHeight: sh } = slot;
        renderer.setViewport(x, h - y - sh, sw, sh);
        renderer.setScissor(x, h - y - sh, sw, sh);
        camera.aspect = sw / sh;
        // The same distance for all three: their sizes compare.
        const half = Math.tan((camera.fov * Math.PI) / 360);
        const dist = Math.max((radius * 1.02) / (half * camera.aspect), (radius * 0.62) / half);
        camera.position.set(centre.x, centre.y + dist * 0.24, centre.z + dist);
        camera.lookAt(centre);
        camera.updateProjectionMatrix();
        mesh.group.rotation.y = turn;
        mesh.group.visible = true;
        renderer.render(scene, camera);
        mesh.group.visible = false;
      }
    };
    frame = requestAnimationFrame(draw);
  }

  private stopPreview(): void {
    this.preview?.stop();
    this.preview = null;
  }
}
