/**
 * The ocean and everything in it that is not the game: water, the hairline, the sub, animals and the
 * reliefs beside the sites. Home and the Fall share one stage, so nothing is rebuilt between them.
 * The water draws on the first frame; the sub, animals and reliefs follow as soon as they load.
 */
import type * as THREE from 'three';
import type { GraphicsTier } from '../core/Config.js';
import { compileGently } from '../render/gently.js';
import { setWaterOptics } from '../render/waterOptics.js';
import type { CosmeticSelection } from '../game/Cosmetics.js';
import type { Creatures } from './creatures.js';
import { waterColour } from './daylight.js';
import { OceanView } from './OceanView.js';
import type { ReliefPlace, Reliefs } from './Reliefs.js';
import type { SubActor } from './SubActor.js';

/** The boat at the surface hangs this far under it (m). */
export const SUB_DRAFT_M = 3.2;
/** Its heading there: three quarters on, so its shape reads. */
export const STAGE_YAW = 0.9;
/** On the Line it is drawn a little large, or it would be a speck. The Fall brings it to size. */
export const LINE_SUB_SCALE = 1.5;

export interface StageFrame {
  /** Sites on screen; absent in the Fall. */
  places?: readonly ReliefPlace[];
  /** Depth to streamed water, for the animals passed in the Fall. */
  flowAt?: (depthM: number) => number;
  tilt?: number;
  sway?: number;
}

type StageLife = typeof import('./stageLife.js');

export class OceanStage {
  readonly view: OceanView;
  sub: SubActor | null = null;
  private creatures: Creatures | null = null;
  private reliefs: Reliefs | null = null;
  private life: StageLife | null = null;
  private wantedHull = '';
  private loading: Promise<void> | null = null;
  private disposed = false;

  constructor(
    readonly renderer: THREE.WebGLRenderer,
    private readonly tier: GraphicsTier,
  ) {
    this.view = new OceanView(tier);
    this.resize();
  }

  /**
   * The sub first, because it is the thing you are about to be. Animals and reliefs after. Safe to call
   * again: only a different boat is rebuilt.
   */
  load(hullClass: string, cosmetics: CosmeticSelection, reliefs: boolean): Promise<void> {
    this.wantedHull = hullClass;
    if (this.loading) {
      if (this.life && this.sub && this.sub.hullClass !== hullClass)
        this.refit(this.life, cosmetics);
      return this.loading;
    }
    return (this.loading = (async () => {
      this.life = await import('./stageLife.js');
      const { SubActor, Creatures, loadReliefs } = this.life;
      if (this.disposed) return;
      const sub = new SubActor(this.view, this.tier, hullClass, cosmetics);
      await this.settleIn(() => (this.sub = sub), sub);
      if (this.disposed) return;
      if (this.wantedHull !== hullClass) this.refit(this.life, cosmetics);
      const creatures = new Creatures(this.view, this.tier);
      await this.settleIn(() => (this.creatures = creatures), creatures);
      if (this.disposed || !reliefs) return;
      const made = await loadReliefs(this.view);
      if (this.disposed) made?.dispose();
      else this.reliefs = made;
    })());
  }

  private refit(life: StageLife, cosmetics: CosmeticSelection): void {
    const old = this.sub;
    this.sub = new life.SubActor(this.view, this.tier, this.wantedHull, cosmetics);
    if (old) {
      this.sub.yaw = old.yaw;
      this.sub.group.position.copy(old.group.position);
      this.sub.group.scale.copy(old.group.scale);
      old.dispose();
    }
  }

  /** Link shaders off the main thread where the browser can, then let the piece be seen. */
  private async settleIn(show: () => void, piece: { dispose(): void }): Promise<void> {
    const { view, renderer } = this;
    const aimed = (work: () => void): void => view.aimed(renderer, work);
    await compileGently(renderer, view.scene, view.camera, view.scene, aimed, () => this.disposed);
    await this.drawHidden();
    if (this.disposed) piece.dispose();
    else show();
  }

  /** Draw what is not in sight yet once, one piece a frame: some drivers finish a shader only then. */
  private async drawHidden(): Promise<void> {
    const { scene, camera, target } = this.view;
    const hidden: THREE.Mesh[] = [];
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !o.visible) hidden.push(o as THREE.Mesh);
    });
    for (const mesh of hidden) {
      if (this.disposed) return;
      target.scissor.set(0, 0, 1, 1);
      target.scissorTest = true;
      mesh.visible = true;
      this.view.aimed(this.renderer, () => this.renderer.render(scene, camera));
      mesh.visible = false;
      target.scissorTest = false;
      await new Promise(requestAnimationFrame);
    }
  }

  resize(): void {
    this.view.resize(window.innerWidth, window.innerHeight, this.renderer.getPixelRatio());
  }

  /** Advance everything from `view.frame` and the camera, which the caller has set. */
  update(dt: number, frame: StageFrame): void {
    const { view } = this;
    this.resize();
    this.sub?.update(
      dt,
      waterColour(view.frame.origin - (this.sub?.group.position.y ?? 0)),
      frame.tilt ?? 0,
      frame.sway ?? 0,
    );
    this.creatures?.update(
      dt,
      waterColour(view.frame.origin - view.camera.position.y),
      frame.flowAt ?? null,
    );
    if (frame.places) this.reliefs?.update(dt, frame.places);
    else this.reliefs?.hide();
    view.update(dt);
  }

  render(alpha = 1): void {
    setWaterOptics(false);
    this.view.render(this.renderer, alpha);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.creatures?.dispose();
    this.reliefs?.dispose();
    this.sub?.dispose();
    this.view.dispose();
  }
}
