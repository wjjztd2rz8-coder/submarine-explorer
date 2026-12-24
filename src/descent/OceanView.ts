/**
 * The ocean column, drawn in real time. One scene serves both the Line (home: about 600 m of water on
 * screen) and the Fall (about 60 m around the sub), so choosing a site never cuts: the camera simply
 * moves in. World units are metres, +Y is up and y = 0 is at `view.origin` metres of depth.
 */
import * as THREE from 'three';
import type { GraphicsTier } from '../core/Config.js';
import { caughtUp } from '../render/gently.js';
import { StageLights, type LightSorts } from '../render/lights.js';
import { clamp01, smoothstep } from '../util/math.js';
import { daylight } from './daylight.js';
import {
  BLUR_FRAG,
  COMPOSITE_FRAG,
  FULLSCREEN_VERT,
  LINE_FRAG,
  LINE_VERT,
  PLANKTON_FRAG,
  PLANKTON_VERT,
  WATER_FRAG,
} from './oceanShaders.js';

export const SEA_FLOOR_M = 10935;
export const OCEAN_FOV = 50;
const TAN_HALF = Math.tan(THREE.MathUtils.degToRad(OCEAN_FOV / 2));

/** Camera distance at which `spanM` metres of depth fill the height of the screen. */
export const distanceForSpan = (spanM: number): number => spanM / 2 / TAN_HALF;

/** Everything a frame depends on. The Line and the Fall write it; `render` draws it. */
export interface OceanFrame {
  /** Depth (m) of y = 0. The sub sits at the origin. */
  origin: number;
  /** How far ahead the water is looked into: the camera's distance to the line. */
  reach: number;
  /** 0 = the Line's cross-section, 1 = inside the water with the sub. */
  fall: number;
  /** Metres of water that have streamed past, already softened for the eye. */
  flow: number;
  /** Softened speed (m/s): stretches the specks into streaks. */
  speed: number;
  /** 0..1 how far the sub's lamps are up. */
  lamps: number;
  /** 0..1 how much the sub is stirring the plankton into light. */
  stir: number;
  /** Brightness of the hairline. */
  line: number;
  /** Cover the frame with this colour (bubbles, skips). */
  veil: number;
  calm: boolean;
}

const DETAIL: Record<GraphicsTier, { near: number; far: number; samples: number; bloom: boolean }> =
  {
    low: { near: 700, far: 420, samples: 0, bloom: false },
    medium: { near: 1500, far: 850, samples: 2, bloom: true },
    high: { near: 2400, far: 1300, samples: 4, bloom: true },
  };

const WAKE_POINTS = 10;

export class OceanView {
  readonly scene = new THREE.Scene();
  /** Present from the first frame so materials on the stage compile once with fog instead of twice. */
  readonly fog = new THREE.FogExp2(0x000000, 0);
  readonly camera = new THREE.PerspectiveCamera(OCEAN_FOV, 1, 0.5, 4000);
  readonly frame: OceanFrame = {
    origin: 0,
    reach: 640,
    fall: 0,
    flow: 0,
    speed: 0,
    lamps: 0,
    stir: 0,
    line: 0.6,
    veil: 0,
    calm: false,
  };
  readonly veilColor = new THREE.Color(0x000000);
  /** Where the lamps are and which way they point, for the specks they light. */
  readonly lampPosition = new THREE.Vector3();
  readonly lampDirection = new THREE.Vector3(0, -0.4, -1).normalize();
  /** The hairline starts this far below the sub in the Fall. */
  lineTop = 0;
  stats = { calls: 0, triangles: 0 };

  readonly lights: StageLights;
  private readonly detail: (typeof DETAIL)[GraphicsTier];
  private readonly water: THREE.ShaderMaterial;
  private readonly plankton: Array<{
    mesh: THREE.Mesh;
    material: THREE.ShaderMaterial;
    far: boolean;
  }> = [];
  private readonly line: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  private readonly screen: THREE.Mesh<THREE.BufferGeometry, THREE.Material>;
  private readonly screenScene = new THREE.Scene();
  private readonly screenCamera = new THREE.Camera();
  private readonly composite: THREE.ShaderMaterial;
  private readonly blur: THREE.ShaderMaterial;
  readonly target: THREE.WebGLRenderTarget;
  private readonly bloomA: THREE.WebGLRenderTarget;
  private readonly bloomB: THREE.WebGLRenderTarget;
  private readonly wake: THREE.Vector4[] = [];
  private wakeIndex = 0;
  private wakeAt = { x: 9, y: 9 };
  private width = 0;
  private height = 0;
  private time = 0;
  private disposed = false;

  constructor(tier: GraphicsTier, sorts: LightSorts) {
    this.detail = DETAIL[tier];
    this.scene.fog = this.fog;
    this.lights = new StageLights(this.scene, sorts);
    const triangle = new THREE.BufferGeometry();
    triangle.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.water = new THREE.ShaderMaterial({
      name: 'ocean-water',
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: WATER_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        uCamRot: { value: new THREE.Matrix3() },
        uTan: { value: new THREE.Vector2() },
        uCam: { value: new THREE.Vector3() },
        uOrigin: { value: 0 },
        uReach: { value: 640 },
        uFall: { value: 0 },
        uTime: { value: 0 },
        uFloor: { value: SEA_FLOOR_M },
        uFlow: { value: 0 },
        uCalm: { value: 0 },
      },
    });
    const backdrop = new THREE.Mesh(triangle, this.water);
    backdrop.frustumCulled = false;
    backdrop.renderOrder = -100;
    this.scene.add(backdrop);

    for (let i = 0; i < WAKE_POINTS; i++) this.wake.push(new THREE.Vector4(9, 9, 0, 60));
    this.addPlankton(this.detail.far, true);
    this.addPlankton(this.detail.near, false);

    const strip = new THREE.BufferGeometry();
    strip.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, 0, 0, 1, 0, 0, -1, 1, 0, 1, 1, 0]), 3),
    );
    strip.setIndex([0, 1, 2, 2, 1, 3]);
    this.line = new THREE.Mesh(
      strip,
      new THREE.ShaderMaterial({
        name: 'ocean-line',
        vertexShader: LINE_VERT,
        fragmentShader: LINE_FRAG,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        uniforms: {
          uTop: { value: 0 },
          uBottom: { value: 0 },
          uPx: { value: 0.001 },
          uWidth: { value: 0.045 },
          uFlow: { value: 0 },
          uOrigin: { value: 0 },
          uAlpha: { value: 1 },
          uBeads: { value: 0 },
          uLamps: { value: 0 },
          uFall: { value: 0 },
        },
      }),
    );
    this.line.frustumCulled = false;
    this.line.renderOrder = 3;
    this.scene.add(this.line);

    this.composite = new THREE.ShaderMaterial({
      name: 'ocean-composite',
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: COMPOSITE_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      toneMapped: false,
      uniforms: {
        tScene: { value: null },
        tBloom: { value: null },
        uAlpha: { value: 1 },
        uVignette: { value: 1 },
        uTime: { value: 0 },
        uBloom: { value: 0 },
        uVeil: { value: 0 },
        uVeilColor: { value: this.veilColor },
      },
    });
    this.blur = new THREE.ShaderMaterial({
      name: 'ocean-blur',
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: BLUR_FRAG,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      uniforms: {
        tScene: { value: null },
        uStep: { value: new THREE.Vector2() },
        uKnee: { value: 0 },
      },
    });
    this.screen = new THREE.Mesh(triangle, this.composite);
    this.screen.frustumCulled = false;
    this.screenScene.add(this.screen);
    const options = { type: THREE.HalfFloatType, depthBuffer: false } as const;
    this.target = new THREE.WebGLRenderTarget(1, 1, {
      type: THREE.HalfFloatType,
      samples: this.detail.samples,
    });
    this.bloomA = new THREE.WebGLRenderTarget(1, 1, options);
    this.bloomB = new THREE.WebGLRenderTarget(1, 1, options);
  }

  private addPlankton(count: number, far: boolean): void {
    const geometry = new THREE.InstancedBufferGeometry();
    geometry.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 1, -1, 0, -1, 1, 0, 1, 1, 0]), 3),
    );
    geometry.setIndex([0, 1, 2, 2, 1, 3]);
    const seed = new Float32Array(count * 3).map(() => Math.random());
    const rand = new Float32Array(count * 4).map(() => Math.random());
    geometry.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seed, 3));
    geometry.setAttribute('aRand', new THREE.InstancedBufferAttribute(rand, 4));
    geometry.instanceCount = count;
    const material = new THREE.ShaderMaterial({
      name: far ? 'ocean-plankton-far' : 'ocean-plankton-near',
      vertexShader: PLANKTON_VERT,
      fragmentShader: PLANKTON_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
      uniforms: {
        uBox: { value: far ? new THREE.Vector3(1500, 900, 520) : new THREE.Vector3(150, 110, 150) },
        uCentre: { value: new THREE.Vector3() },
        uOffset: { value: 0 },
        uStreak: { value: 0 },
        uTime: { value: 0 },
        uOrigin: { value: 0 },
        uSize: { value: far ? 1.15 : 0.13 },
        uMinPx: { value: 1.1 },
        uPxPerTan: { value: 1 },
        uNight: { value: 0 },
        uStir: { value: 0 },
        uDim: { value: 1 },
        uLampPos: { value: this.lampPosition },
        uLampDir: { value: this.lampDirection },
        uLamps: { value: 0 },
        uLampCos: { value: Math.cos(THREE.MathUtils.degToRad(27)) },
        uSparkRate: { value: 1 },
        uWake: { value: this.wake },
      },
    });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.frustumCulled = false;
    mesh.renderOrder = 5;
    this.scene.add(mesh);
    this.plankton.push({ mesh, material, far });
  }

  /** Moving through dark water makes it glow: leave a wake at a point in normalized coordinates. */
  touch(x: number, y: number, strength = 1): void {
    const moved = Math.hypot(x - this.wakeAt.x, y - this.wakeAt.y);
    if (moved < 0.035) return;
    this.wakeAt = { x, y };
    this.wake[this.wakeIndex]!.set(x, y, Math.min(1, 0.35 + moved * 3) * strength, 90);
    this.wakeIndex = (this.wakeIndex + 1) % WAKE_POINTS;
  }

  resize(width: number, height: number, pixelRatio: number): void {
    const w = Math.max(1, Math.round(width * pixelRatio));
    const h = Math.max(1, Math.round(height * pixelRatio));
    if (w === this.width && h === this.height) return;
    this.width = w;
    this.height = h;
    this.target.setSize(w, h);
    this.bloomA.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    this.bloomB.setSize(Math.ceil(w / 4), Math.ceil(h / 4));
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /** Advance the clock and push the frame into the uniforms. */
  update(dt: number): void {
    const f = this.frame;
    this.time += dt;
    const { camera } = this;
    camera.updateMatrixWorld();
    const tan = Math.tan(THREE.MathUtils.degToRad(camera.fov / 2));
    const u = this.water.uniforms;
    (u.uCamRot!.value as THREE.Matrix3).setFromMatrix4(camera.matrixWorld);
    (u.uTan!.value as THREE.Vector2).set(tan * camera.aspect, tan);
    (u.uCam!.value as THREE.Vector3).copy(camera.position);
    u.uOrigin!.value = f.origin;
    u.uReach!.value = f.reach;
    u.uFall!.value = f.fall;
    u.uTime!.value = this.time;
    u.uFlow!.value = f.flow;
    u.uCalm!.value = f.calm ? 1 : 0;

    const night = 1 - smoothstep(0.06, 0.55, daylight(f.origin - camera.position.y));
    for (const w of this.wake) {
      w.z *= Math.exp(-dt * 1.5);
      w.w = Math.max(14, w.w - dt * 40);
    }
    for (const { mesh, material, far } of this.plankton) {
      const p = material.uniforms;
      const share = far ? 1 - smoothstep(0.35, 1, f.fall) : smoothstep(0.1, 0.7, f.fall);
      mesh.visible = share > 0.01;
      if (!mesh.visible) continue;
      p.uDim!.value = share * (far ? 0.85 : 1);
      p.uOffset!.value = far ? this.time * 0.6 : f.flow;
      p.uStreak!.value = far ? 0 : Math.min(26, Math.abs(f.speed) / 34);
      p.uTime!.value = this.time;
      p.uOrigin!.value = f.origin;
      p.uNight!.value = night;
      p.uStir!.value = f.stir;
      p.uLamps!.value = f.lamps;
      p.uPxPerTan!.value = this.height / tan / 2;
      p.uMinPx!.value = (1.05 * this.height) / Math.max(1, window.innerHeight);
      const centre = p.uCentre!.value as THREE.Vector3;
      if (far) centre.set(camera.position.x, camera.position.y, 0);
      else centre.copy(camera.position).multiplyScalar(0.5);
    }

    const l = this.line.material.uniforms;
    const half = f.reach * 1.2;
    l.uTop!.value = f.fall > 0.5 ? this.lineTop : f.origin - 1.5;
    l.uBottom!.value =
      f.fall > 0.5
        ? -Math.min(420, SEA_FLOOR_M - f.origin)
        : Math.max(camera.position.y - half, f.origin - SEA_FLOOR_M);
    l.uPx!.value =
      ((0.62 * tan * 2) / this.height) * (this.height / Math.max(1, window.innerHeight));
    l.uFlow!.value = -f.flow;
    l.uOrigin!.value = f.origin;
    l.uAlpha!.value = f.line;
    l.uBeads!.value = smoothstep(0.6, 1, f.fall);
    l.uLamps!.value = f.lamps;
    l.uFall!.value = f.fall;

    const c = this.composite.uniforms;
    c.uTime!.value = this.time;
    c.uVeil!.value = clamp01(f.veil);
    c.uBloom!.value = this.detail.bloom ? night * 0.85 : 0;
    c.uVignette!.value = 1;
  }

  /** Do `work` with the renderer set as this view draws, so that shaders compile as they will be used. */
  aimed(renderer: THREE.WebGLRenderer, work: () => void): void {
    const { toneMapping } = renderer;
    const target = renderer.getRenderTarget();
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.target);
    work();
    renderer.setRenderTarget(target);
    renderer.toneMapping = toneMapping;
  }

  /** Compile and first-draw each ocean shader one per frame into a 1x1 pixel before the stage moves. */
  async warm(
    renderer: THREE.WebGLRenderer,
    cancelled: () => boolean,
    hidden: () => boolean,
  ): Promise<void> {
    if (this.disposed) return;
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const wait = (): Promise<void> | undefined => (hidden() ? undefined : caughtUp(gl));
    const restoreTone = renderer.toneMapping;
    const restoreTarget = renderer.getRenderTarget();
    const drawPass = (
      material: THREE.ShaderMaterial,
      target: THREE.WebGLRenderTarget | null,
    ): void => {
      renderer.toneMapping = THREE.NoToneMapping;
      if (target) {
        target.scissor.set(0, 0, 1, 1);
        target.scissorTest = true;
      }
      renderer.setRenderTarget(target);
      if (!target) {
        renderer.setScissor(0, 0, 1, 1);
        renderer.setScissorTest(true);
      }
      this.screen.material = material;
      renderer.render(this.screenScene, this.screenCamera);
      if (target) {
        target.scissor.set(0, 0, target.width, target.height);
        target.scissorTest = false;
      } else renderer.setScissorTest(false);
      renderer.setRenderTarget(restoreTarget);
      renderer.toneMapping = restoreTone;
    };
    // Warm water, plankton (far+near share one shader), line one at a time in the scene target.
    const sceneMeshes: THREE.Mesh[] = [];
    this.scene.traverse((o) => {
      if ((o as THREE.Mesh).isMesh) sceneMeshes.push(o as THREE.Mesh);
    });
    const prevVis = sceneMeshes.map((m) => m.visible);
    for (const m of sceneMeshes) m.visible = false;
    try {
      for (const m of sceneMeshes) {
        if (this.disposed || cancelled()) return;
        this.target.scissor.set(0, 0, 1, 1);
        this.target.scissorTest = true;
        m.visible = true;
        this.aimed(renderer, () => renderer.render(this.scene, this.camera));
        m.visible = false;
        this.target.scissor.set(0, 0, this.target.width, this.target.height);
        this.target.scissorTest = false;
        await wait();
      }
    } finally {
      sceneMeshes.forEach((m, i) => (m.visible = prevVis[i]!));
    }
    if (this.disposed || cancelled()) return;
    if (this.detail.bloom) {
      this.blur.uniforms.tScene!.value = this.target.texture;
      drawPass(this.blur, this.bloomA);
      await wait();
      if (this.disposed || cancelled()) return;
    }
    this.composite.uniforms.tScene!.value = this.target.texture;
    this.composite.uniforms.tBloom!.value = this.bloomB.texture;
    drawPass(this.composite, null);
    await wait();
    // Blended over the site at the end of the fall: another pipeline to the driver.
    if (this.disposed || cancelled()) return;
    this.composite.blending = THREE.NormalBlending;
    drawPass(this.composite, null);
    this.composite.blending = THREE.NoBlending;
    await wait();
  }

  /** Draw to the canvas. Below 1, `alpha` lays the ocean over whatever is already there. */
  render(renderer: THREE.WebGLRenderer, alpha = 1): void {
    if (this.disposed || !this.width) return;
    const previousTarget = renderer.getRenderTarget();
    const autoClear = renderer.autoClear;
    const toneMapping = renderer.toneMapping;
    renderer.autoClear = true;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setRenderTarget(this.target);
    renderer.render(this.scene, this.camera);
    this.stats.calls = renderer.info.render.calls;
    this.stats.triangles = renderer.info.render.triangles;
    const pass = (material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void => {
      this.screen.material = material;
      renderer.setRenderTarget(target);
      renderer.render(this.screenScene, this.screenCamera);
      this.stats.calls += renderer.info.render.calls;
    };
    const c = this.composite.uniforms;
    if ((c.uBloom!.value as number) > 0.01) {
      const b = this.blur.uniforms;
      const step = b.uStep!.value as THREE.Vector2;
      b.tScene!.value = this.target.texture;
      b.uKnee!.value = 0.32;
      step.set(1.6 / this.bloomA.width, 0);
      pass(this.blur, this.bloomA);
      b.tScene!.value = this.bloomA.texture;
      b.uKnee!.value = 0;
      step.set(0, 1.6 / this.bloomA.height);
      pass(this.blur, this.bloomB);
      step.set(3.4 / this.bloomA.width, 0);
      b.tScene!.value = this.bloomB.texture;
      pass(this.blur, this.bloomA);
      step.set(0, 3.4 / this.bloomA.height);
      b.tScene!.value = this.bloomA.texture;
      pass(this.blur, this.bloomB);
    }
    c.tScene!.value = this.target.texture;
    c.tBloom!.value = this.bloomB.texture;
    c.uAlpha!.value = alpha;
    this.composite.blending = alpha < 1 ? THREE.NormalBlending : THREE.NoBlending;
    renderer.autoClear = alpha >= 1;
    pass(this.composite, null);
    renderer.autoClear = autoClear;
    renderer.toneMapping = toneMapping;
    renderer.setRenderTarget(previousTarget);
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.scene.traverse((o) => {
      if (!(o instanceof THREE.Mesh)) return;
      o.geometry.dispose();
      for (const m of [o.material].flat() as THREE.Material[]) m.dispose();
    });
    this.lights.dispose();
    this.screen.geometry.dispose();
    this.composite.dispose();
    this.blur.dispose();
    this.target.dispose();
    this.bloomA.dispose();
    this.bloomB.dispose();
  }
}
