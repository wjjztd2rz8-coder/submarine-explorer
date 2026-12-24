/**
 * The ocean and everything in it that is not the game: water, the hairline, the sub, animals and the
 * reliefs beside the sites. Home and the Fall share one stage, so nothing is rebuilt between them.
 * The water draws on the first frame; the sub, animals and reliefs follow as soon as they load.
 */
import type * as THREE from 'three';
import type { GraphicsTier } from '../core/Config.js';
import {
  caughtUp,
  compileGently,
  drawWhole,
  eachSide,
  linksDone,
  nextFrame,
  programWatch,
  runShaderStep,
} from '../render/gently.js';
import type { LightSorts } from '../render/lights.js';
import { setWaterOptics } from '../render/waterOptics.js';
import { smoothstep } from '../util/math.js';
import { pacer, type Pause } from '../util/pace.js';
import type { CosmeticSelection } from '../game/Cosmetics.js';
import type { Creatures } from './creatures.js';
import { waterColour } from './daylight.js';
import { OceanView } from './OceanView.js';
import type { ReliefPlace, Reliefs } from './Reliefs.js';
import type { SubActor } from './SubActor.js';
import { drawnPixelRatio } from '../render/sceneScale.js';

/** The boat at the surface hangs this far under it (m). */
export const SUB_DRAFT_M = 3.2;
/** Its heading there: three quarters on, so its shape reads. */
export const STAGE_YAW = 0.9;
/** On the Line it is drawn a little large, or it would be a speck. */
export const LINE_SUB_SCALE = 1.5;

export interface StageFrame {
  /** Sites on screen; absent in the Fall. */
  places?: readonly ReliefPlace[];
  /** Depth to streamed water, for the animals passed in the Fall. */
  flowAt?: (depthM: number) => number;
  /** How much of it has streamed past when the site starts to show: no animal may be left in sight by then. */
  flowEnd?: number;
  tilt?: number;
  sway?: number;
}

/** Seconds the opening camera takes to find the boat, and a boat that comes late to drive in. */
const PAN_S = 1.7;
const DRIVE_S = 2.6;
/** Half the length of the boat as drawn on the Line, with some room (m). */
const BOAT_REACH_M = 26;

type StageLife = typeof import('./stageLife.js');

export class OceanStage {
  readonly view: OceanView;
  sub: SubActor | null = null;
  /**
   * Nothing on the stage appears inside the picture. The Line opens with its camera off to the side, on
   * open water, and swings over once the boat is there: 0 off to the side .. 1 home.
   */
  private pan = 0;
  private panning = false;
  /** A boat that is late for that comes in under its own power: 0 beyond the edge .. 1 in its place. */
  private drive = 1;
  /** The boat's place on the Line is in the picture. */
  private placeSeen = false;
  private creatures: Creatures | null = null;
  private reliefs: Reliefs | null = null;
  private life: StageLife | null = null;
  private wantedHull = '';
  private buildingHull = '';
  private loading: Promise<void> | null = null;
  private subDone: Promise<void> | null = null;
  private warmedMaterials = new Set<THREE.Material | THREE.Material[]>();
  private disposed = false;

  constructor(
    readonly renderer: THREE.WebGLRenderer,
    private readonly tier: GraphicsTier,
    sorts: LightSorts,
  ) {
    this.view = new OceanView(tier, sorts);
    this.resize();
  }

  /** Nobody can see the stage: boats change places at once and shaders are built all together. */
  hidden = false;
  private pacer(): Pause {
    return pacer(4, () => this.hidden);
  }

  /** Resolves once the ocean shaders and the boat last asked for are compiled and drawn. */
  async subReady(): Promise<void> {
    await this.subDone;
    while (this.refitting && !this.disposed) await nextFrame();
  }

  /**
   * The sub first, because it is the thing you are about to be. Animals and reliefs after. Safe to call
   * again: only a different boat is rebuilt. A dive names the depth it ends at: who lives deeper is left out.
   */
  load(hullClass: string, cosmetics: CosmeticSelection, diveM?: number): Promise<void> {
    this.wantedHull = hullClass;
    if (this.loading) {
      if (
        this.life &&
        this.sub &&
        this.sub.hullClass !== hullClass &&
        this.buildingHull !== hullClass
      )
        void this.refit(this.life, cosmetics);
      return this.loading;
    }
    this.buildingHull = hullClass;
    let markSubDone = (): void => {};
    this.subDone = new Promise<void>((resolve) => {
      markSubDone = resolve;
    });
    return (this.loading = (async () => {
      try {
        await this.view.warm(
          this.renderer,
          () => this.disposed,
          () => this.hidden,
        );
        if (this.disposed) return;
        this.life = await import('./stageLife.js');
        const { SubActor } = this.life;
        if (this.disposed) return;
        await SubActor.prepare(this.tier, hullClass, cosmetics, this.pacer());
        if (this.disposed) return;
        const sub = new SubActor(this.view, this.tier, hullClass, cosmetics);
        sub.group.visible = false;
        await this.settleIn(
          sub.group,
          () => {
            this.seat(sub);
          },
          sub,
        );
        if (this.disposed) return;
        if (this.wantedHull !== hullClass) await this.refit(this.life, cosmetics);
      } finally {
        markSubDone();
      }
      // Let the opening fall frames land cleanly before starting background creature builds.
      await nextFrame();
      await nextFrame();
      if (this.disposed || !this.life) return;
      const { Creatures, loadReliefs } = this.life;
      const creatures = await Creatures.inSlices(
        this.view,
        this.tier,
        pacer(4),
        () => this.disposed,
        diveM,
      );
      if (this.disposed) {
        creatures.dispose();
        return;
      }
      await this.settleIn(creatures.group, () => (this.creatures = creatures), creatures);
      if (this.disposed || diveM !== undefined) return;
      const made = await loadReliefs(this.view);
      if (this.disposed) made?.dispose();
      else this.reliefs = made;
    })());
  }

  private refitting = false;

  /** Swap boats, one at a time, until the one on stage is the one last asked for. */
  private async refit(life: StageLife, cosmetics: CosmeticSelection): Promise<void> {
    if (this.refitting) return;
    this.refitting = true;
    try {
      while (!this.disposed && this.sub?.hullClass !== this.wantedHull)
        await this.swap(life, cosmetics);
    } finally {
      this.refitting = false;
    }
  }

  private async swap(life: StageLife, cosmetics: CosmeticSelection): Promise<void> {
    const hull = this.wantedHull;
    this.buildingHull = hull;
    await nextFrame();
    if (this.disposed || this.wantedHull !== hull) return;
    const old = this.sub;
    const pose = old
      ? {
          yaw: old.yaw,
          position: old.group.position.clone(),
          scale: old.group.scale.clone(),
        }
      : null;
    if (old) {
      // Boats change places while nobody is looking.
      while (this.placeSeen && !this.hidden && !this.disposed) {
        await nextFrame();
        if (this.wantedHull !== hull) return;
      }
      this.sub = null;
      if (this.disposed) return;
      old.dispose();
      // Give any dive-start audio convolver pieces (0/60/120 ms) room to finish before building the new hull.
      if (!this.hidden) await new Promise((done) => window.setTimeout(done, 200));
    }
    await life.SubActor.prepare(this.tier, hull, cosmetics, this.pacer());
    if (this.disposed || this.wantedHull !== hull) return;
    // Build the replacement hull on its own clean frame, never stacked on a creature shader link.
    const next = await runShaderStep(async () => {
      if (this.disposed) return null;
      const built = new life.SubActor(this.view, this.tier, hull, cosmetics);
      built.group.visible = false;
      await nextFrame();
      return built;
    });
    if (!next) return;
    if (this.disposed) {
      next.dispose();
      return;
    }
    if (pose) {
      next.yaw = pose.yaw;
      next.group.position.copy(pose.position);
      next.group.scale.copy(pose.scale);
    }
    await this.settleIn(
      next.group,
      () => {
        this.seat(next);
      },
      next,
    );
  }

  /** In its place; if that is in the picture the camera, or the boat, still has to come over. */
  private seat(sub: SubActor): void {
    sub.group.visible = true;
    this.sub = sub;
    this.drive = this.placeSeen && this.pan > 0 ? 0 : 1;
    this.panning = true;
  }

  /** The Line: where the camera and the boat are on their way to their places. */
  private takePlaces(dt: number): void {
    const { camera, frame } = this.view;
    const halfH = frame.reach * Math.tan((camera.fov * Math.PI) / 360);
    const beyond = halfH * camera.aspect + BOAT_REACH_M;
    this.placeSeen = Math.abs(camera.position.y + SUB_DRAFT_M) < halfH + BOAT_REACH_M;
    // Opened further down, or without big movements: the camera is home from the start.
    if (!this.panning && this.pan === 0 && (!this.placeSeen || frame.calm)) this.pan = 1;
    // Scrolled off before the boat was ready: come back to the line, there is more on it to see.
    if (!this.placeSeen) this.panning = true;
    if (this.panning) this.pan = Math.min(1, this.pan + dt / PAN_S);
    camera.position.x = beyond * (1 - smoothstep(0, 1, this.pan));
    if (!this.sub) return;
    this.drive = this.placeSeen ? Math.min(1, this.drive + dt / DRIVE_S) : 1;
    // Bow first, slowing as it gets there.
    this.sub.group.position.x -= beyond * (1 - this.drive) ** 2;
  }

  /** Link shaders off the main thread where the browser can, then let the piece be seen. */
  private async settleIn(
    root: THREE.Object3D,
    show: () => void,
    piece: { dispose(): void },
  ): Promise<void> {
    const { view, renderer } = this;
    const aimed = (work: () => void): void => view.aimed(renderer, work);
    if (this.hidden) {
      aimed(() => renderer.compile(root, view.camera, view.scene));
      await linksDone(renderer, 0, () => this.disposed);
      if (this.disposed) return piece.dispose();
      drawWhole(root, () => aimed(() => renderer.render(view.scene, view.camera)));
      root.traverse((o) => this.warmedMaterials.add((o as THREE.Mesh).material));
      return show();
    }
    await compileGently(renderer, root, view.camera, view.scene, aimed, () => this.disposed);
    if (!this.disposed) await this.drawHidden(root);
    if (this.disposed) piece.dispose();
    else show();
  }

  /** Draw what is not in sight yet once, one piece a frame: some drivers finish a shader only then. */
  private async drawHidden(root: THREE.Object3D): Promise<void> {
    const { scene, camera, target } = this.view;
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const linked = programWatch(this.renderer);
    const hidden: THREE.Mesh[] = [];
    root.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) hidden.push(o as THREE.Mesh);
    });
    // Also catch any sibling hidden meshes added to the scene (such as the sub's beam cone).
    scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh && !o.visible && !hidden.includes(o as THREE.Mesh))
        hidden.push(o as THREE.Mesh);
    });
    // Hide the root's own visible children so each mesh uploads and links by itself, never in a burst.
    const savedVis = hidden.map((m) => m.visible);
    for (const m of hidden) m.visible = false;
    try {
      for (const mesh of hidden) {
        if (this.disposed) return;
        const freshMaterial = !this.warmedMaterials.has(mesh.material);
        const draw = async (): Promise<void> => {
          if (this.disposed) return;
          const { frustumCulled } = mesh;
          const shown: THREE.Object3D[] = [];
          for (let o: THREE.Object3D | null = mesh; o; o = o.parent)
            if (!o.visible) {
              o.visible = true;
              shown.push(o);
            }
          mesh.frustumCulled = false;
          target.scissor.set(0, 0, 1, 1);
          target.scissorTest = true;
          this.view.aimed(this.renderer, () => this.renderer.render(scene, camera));
          target.scissor.set(0, 0, target.width, target.height);
          target.scissorTest = false;
          mesh.frustumCulled = frustumCulled;
          for (const o of shown) o.visible = false;
          this.warmedMaterials.add(mesh.material);
          await (linked() ?? (freshMaterial ? caughtUp(gl) : nextFrame()));
        };
        await runShaderStep(() => eachSide(mesh.material, draw));
      }
    } finally {
      hidden.forEach((m, i) => (m.visible = savedVis[i]!));
    }
  }

  resize(): void {
    this.view.resize(window.innerWidth, window.innerHeight, drawnPixelRatio(this.renderer));
  }

  /** Advance everything from `view.frame` and the camera, which the caller has set. */
  update(dt: number, frame: StageFrame): void {
    const { view } = this;
    this.resize();
    if (frame.places) this.takePlaces(dt);
    this.sub?.update(
      dt,
      waterColour(view.frame.origin - (this.sub?.group.position.y ?? 0)),
      frame.tilt ?? 0,
      frame.sway ?? 0,
    );
    this.creatures?.update(
      dt,
      waterColour(view.frame.origin - view.camera.position.y),
      frame.places ? null : frame,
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
