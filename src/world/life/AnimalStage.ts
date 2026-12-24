/**
 * One animal in dark water, drawn with the game's own renderer: large and moving for the close view, or
 * as a small still for the Journal. It uses the species' own mesh and the lights every scene has
 * (`render/lights.ts`), so in a dive no shader has to be built for it.
 */

import * as THREE from 'three';
import { BIO } from '../../render/bio.js';
import { StageLights, type LightSorts } from '../../render/lights.js';
import { OPTICS, setWaterOptics } from '../../render/waterOptics.js';
import { createSpeciesMesh, disposeSpeciesMesh, type SpeciesMesh } from './speciesMesh.js';
import type { SpeciesDef } from './types.js';

/** Where the animal goes, in CSS pixels of the canvas. */
export interface Slot {
  x: number;
  y: number;
  width: number;
  height: number;
}

const FOV = 22;
/** Enough pixels for one animal, whatever the screen. */
const MAX_PIXELS = 2.4e6;
const PICTURE = { width: 440, height: 330 };
/** Nose to the right, turned a little toward the eye. */
const YAW = 1.15;
const TURN_RATE = 0.24;
/** Seconds after the last touch before it turns by itself again. */
const IDLE_S = 2.5;

const VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = position.xy * 0.5 + 0.5;
  gl_Position = vec4(position.xy, 0.0, 1.0);
}`;

/** Dark water, a little lighter round the animal, with motes drifting down through it. */
const WATER_FRAG = /* glsl */ `
varying vec2 vUv;
uniform vec2 uCentre;
uniform float uAspect;
uniform float uTime;
uniform vec3 uGlow;
float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }
float motes(vec2 p, float scale, float size) {
  p = p * scale + vec2(sin(uTime * 0.11) * 0.3, uTime * 0.035 * scale * 0.2);
  vec2 cell = floor(p);
  float h = hash(cell);
  vec2 at = vec2(hash(cell + 3.1), hash(cell + 7.7)) * 0.7 + 0.15;
  return step(0.72, h) * smoothstep(size, 0.0, length(fract(p) - at)) * h;
}
void main() {
  vec2 p = (vUv - uCentre) * vec2(uAspect, 1.0);
  float r = length(p * vec2(0.8, 1.0));
  vec3 c = mix(vec3(0.0006, 0.003, 0.007), vec3(0.0015, 0.0105, 0.021), exp(-r * r * 5.5));
  c += vec3(0.001, 0.009, 0.016) * smoothstep(0.1, 1.1, vUv.y) * exp(-p.x * p.x * 3.0);
  c += uGlow * exp(-r * r * 16.0);
  c += vec3(0.05, 0.12, 0.14) * (motes(p, 9.0, 0.035) + 0.6 * motes(p + 4.0, 17.0, 0.05));
  gl_FragColor = vec4(c, 1.0);
}`;

const SCREEN_FRAG = /* glsl */ `
varying vec2 vUv;
uniform sampler2D tScene;
void main() {
  vec3 c = texture2D(tScene, vUv).rgb * 1.25;
  c = c / (1.0 + max(c - 0.55, 0.0));
  c = mix(c * 12.92, 1.055 * pow(max(c, 0.0031308), vec3(1.0 / 2.4)) - 0.055, step(0.0031308, c));
  float grain = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  gl_FragColor = vec4(c + (grain - 0.5) / 255.0, 1.0);
}`;

const pass = (
  fragmentShader: string,
  uniforms: Record<string, THREE.IUniform>,
): THREE.ShaderMaterial =>
  new THREE.ShaderMaterial({
    vertexShader: VERT,
    fragmentShader,
    uniforms,
    depthTest: false,
    depthWrite: false,
    toneMapped: false,
  });

/** Rooted and crawling animals are seen a little from above, flat ones more. */
const tiltFor = (def: SpeciesDef): number =>
  def.model === 'star' ? 0.75 : def.archetype === 'crawler' || def.model === 'coral' ? 0.38 : 0.1;

export class AnimalStage {
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(FOV, 1, 0.1, 100);
  private readonly lights: StageLights;
  private readonly triangle = new THREE.BufferGeometry();
  private readonly water: THREE.ShaderMaterial;
  private readonly backdrop: THREE.Mesh;
  private readonly screen: THREE.ShaderMaterial;
  private readonly screenScene = new THREE.Scene();
  private target: THREE.WebGLRenderTarget | null = null;
  private small: THREE.WebGLRenderTarget | null = null;
  /** The last still's animal is kept until the next, so that its shader is too. */
  private spare: SpeciesMesh | null = null;
  private shown: SpeciesMesh | null = null;
  private readonly half = new THREE.Vector3();
  private readonly centre = new THREE.Vector3();
  private yaw = YAW;
  private tilt = 0;
  private zoom = 1;
  private spinYaw = 0;
  private spinTilt = 0;
  private idle = IDLE_S;
  private time = 0;
  /** How far the animal reaches on screen from the middle of its slot, CSS px. */
  readonly reach = { x: 0, y: 0 };

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    sorts: LightSorts,
  ) {
    // Present, like everywhere else, because it is part of the shader.
    this.scene.fog = new THREE.FogExp2(0x000000, 0);
    this.lights = new StageLights(this.scene, sorts);
    const { sun, sky, rim } = this.lights;
    sun.color.set(0xfff1de);
    sun.intensity = 2.6;
    sun.position.set(0.55, 0.9, 1);
    sky.color.set(0x9fd9ff);
    sky.groundColor.set(0x0b2a3c);
    sky.intensity = 1.25;
    rim.color.set(0x8edcff);
    rim.intensity = 2.4;
    this.triangle.setAttribute(
      'position',
      new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3),
    );
    this.water = pass(WATER_FRAG, {
      uCentre: { value: new THREE.Vector2(0.5, 0.5) },
      uAspect: { value: 1 },
      uTime: { value: 0 },
      uGlow: { value: new THREE.Color(0) },
    });
    this.backdrop = new THREE.Mesh(this.triangle, this.water);
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -10;
    this.scene.add(this.backdrop);
    this.screen = pass(SCREEN_FRAG, { tScene: { value: null } });
    const screen = new THREE.Mesh(this.triangle, this.screen);
    screen.frustumCulled = false;
    this.screenScene.add(screen);
  }

  /** Put an animal on stage. Resolves once its shader is ready, so the first frame does not wait. */
  async show(def: SpeciesDef): Promise<void> {
    this.hide();
    const animal = (this.shown = this.build(def, 2));
    this.yaw = YAW;
    this.tilt = tiltFor(def);
    this.zoom = 1;
    this.spinYaw = this.spinTilt = 0;
    this.idle = IDLE_S;
    this.target ??= new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, samples: 4 });
    const before = this.renderer.getRenderTarget();
    this.scene.add(animal.mesh);
    this.renderer.setRenderTarget(this.target);
    const ready = this.renderer.compileAsync(this.scene, this.camera);
    this.renderer.setRenderTarget(before);
    await ready.catch(() => undefined);
  }

  /** Take it off, and let go of the large picture. */
  hide(): void {
    if (this.shown) this.keep(this.shown);
    this.shown = null;
    this.target?.dispose();
    this.target = null;
  }

  /** Drag to turn: the animal follows the hand. */
  revealOrbit(dYaw: number, dTilt: number): boolean {
    this.yaw -= dYaw;
    this.tilt = THREE.MathUtils.clamp(this.tilt + dTilt, -1.2, 1.4);
    this.idle = 0;
    this.spinYaw = this.spinTilt = 0;
    return true;
  }

  revealZoom(factor: number): boolean {
    this.zoom = THREE.MathUtils.clamp(this.zoom * factor, 0.45, 1.5);
    return true;
  }

  revealRelease(vYaw = 0, vTilt = 0): void {
    this.spinYaw = THREE.MathUtils.clamp(-vYaw, -5, 5);
    this.spinTilt = THREE.MathUtils.clamp(vTilt, -3, 3);
  }

  /** Draw the animal to the canvas, in the middle of `slot`. */
  draw(dt: number, slot: Slot, calm: boolean, held: boolean): void {
    const animal = this.shown;
    if (!animal || !this.target) return;
    const { renderer, camera } = this;
    const width = Math.max(1, renderer.domElement.clientWidth);
    const height = Math.max(1, renderer.domElement.clientHeight);
    this.time += dt;
    this.idle = held ? 0 : this.idle + dt;
    this.yaw += this.spinYaw * dt;
    this.tilt = THREE.MathUtils.clamp(this.tilt + this.spinTilt * dt, -1.2, 1.4);
    const slow = Math.exp(-dt * 2.6);
    this.spinYaw *= slow;
    this.spinTilt *= slow;
    if (this.idle > IDLE_S) {
      const ease = Math.min(1, (this.idle - IDLE_S) / 1.5);
      if (!calm) this.yaw += TURN_RATE * ease * dt;
      this.tilt += (tiltFor(animal.def) - this.tilt) * Math.min(1, dt * 0.8 * ease);
    }

    const ratio = Math.min(renderer.getPixelRatio(), Math.sqrt(MAX_PIXELS / (width * height)));
    const w = Math.round(width * ratio);
    const h = Math.round(height * ratio);
    if (this.target.width !== w || this.target.height !== h) this.target.setSize(w, h);

    // The sphere it turns in fits the width; its height fits the height.
    const side = Math.hypot(this.half.x, this.half.z);
    const tall = this.half.y * Math.cos(this.tilt) + side * Math.abs(Math.sin(this.tilt));
    const perPx = Math.tan((FOV * Math.PI) / 360) / (height / 2);
    const fit = Math.max(
      side / ((slot.width / 2) * perPx),
      (this.half.y * 0.95 + side * 0.3) / ((slot.height / 2) * perPx),
    );
    const distance = (fit * 1.02 + side * 0.5) * this.zoom;
    this.reach.x = side / (distance * perPx);
    this.reach.y = tall / (distance * perPx);
    camera.aspect = width / height;
    this.aim(distance, side);
    const midX = slot.x + slot.width / 2;
    const midY = slot.y + slot.height / 2;
    camera.setViewOffset(width, height, width / 2 - midX, height / 2 - midY, width, height);

    this.pose(animal, this.yaw, this.tilt, calm ? 0 : dt, calm);
    const u = this.water.uniforms;
    (u.uCentre!.value as THREE.Vector2).set(midX / width, 1 - midY / height);
    u.uAspect!.value = camera.aspect;
    u.uTime!.value = calm ? 0 : this.time;
    (u.uGlow!.value as THREE.Color)
      .set(animal.def.glow === 'none' ? 0 : animal.def.glowColor)
      .multiplyScalar(0.02);
    this.backdrop.visible = true;
    animal.mesh.position.y += calm ? 0 : Math.sin(this.time * 0.7) * this.half.y * 0.06;
    this.render(this.target);
    this.screen.uniforms.tScene!.value = this.target.texture;
    renderer.setRenderTarget(null);
    renderer.render(this.screenScene, this.camera);
  }

  /** A still on nothing. `side`: square on, cut to the animal's outline, for measuring by eye. */
  async picture(def: SpeciesDef, side = false): Promise<HTMLCanvasElement> {
    const { renderer, camera } = this;
    const { width, height } = PICTURE;
    if (!this.small) {
      this.small = new THREE.WebGLRenderTarget(width, height, { samples: 4 });
      this.small.texture.colorSpace = THREE.SRGBColorSpace;
    }
    const held = this.shown;
    const heldHalf = this.half.clone();
    const heldCentre = this.centre.clone();
    if (held) held.mesh.visible = false;
    const animal = this.build(def, 1);
    this.scene.add(animal.mesh);
    const yaw = side ? Math.PI / 2 : YAW;
    const tilt = side && def.model !== 'star' ? 0 : tiltFor(def);
    this.pose(animal, yaw, tilt, 0, true);
    const wide = this.half.z * Math.sin(yaw) + this.half.x * Math.cos(yaw);
    const deep = this.half.x * Math.sin(yaw) + this.half.z * Math.cos(yaw);
    const tall = this.half.y * Math.cos(tilt) + deep * Math.sin(tilt);
    const tan = Math.tan((FOV * Math.PI) / 360);
    camera.aspect = width / height;
    camera.clearViewOffset();
    this.aim(Math.max(wide / (tan * camera.aspect), tall / tan) * 1.12 + deep, wide + deep);
    this.backdrop.visible = false;
    const colour = renderer.getClearColor(new THREE.Color());
    const alpha = renderer.getClearAlpha();
    const before = renderer.getRenderTarget();
    renderer.setClearColor(0x000000, 0);
    this.render(this.small);
    renderer.setRenderTarget(before);
    renderer.setClearColor(colour, alpha);
    this.half.copy(heldHalf);
    this.centre.copy(heldCentre);
    if (held) held.mesh.visible = true;
    this.keep(animal);
    const pixels = new Uint8Array(width * height * 4);
    await renderer.readRenderTargetPixelsAsync(this.small, 0, 0, width, height, pixels);
    return toCanvas(pixels, width, height, side);
  }

  dispose(): void {
    this.hide();
    if (this.spare) disposeSpeciesMesh(this.spare);
    this.spare = null;
    this.small?.dispose();
    this.small = null;
    this.triangle.dispose();
    this.water.dispose();
    this.screen.dispose();
    this.lights.dispose();
  }

  private build(def: SpeciesDef, detail: 1 | 2): SpeciesMesh {
    const animal = createSpeciesMesh(def, detail, 1);
    const { geometry } = animal.mesh;
    geometry.computeBoundingBox();
    const box = geometry.boundingBox!;
    box.getCenter(this.centre).multiplyScalar(def.visScale);
    box.getSize(this.half).multiplyScalar(def.visScale / 2);
    animal.mesh.count = 1;
    animal.mesh.setMatrixAt(
      0,
      new THREE.Matrix4()
        .makeScale(def.visScale, def.visScale, def.visScale)
        .setPosition(-this.centre.x, -this.centre.y, -this.centre.z),
    );
    animal.life.setXYZ(0, 0, 0, 0);
    animal.glowUniform.value = animal.baseGlow * 0.8;
    return animal;
  }

  private keep(animal: SpeciesMesh): void {
    animal.mesh.removeFromParent();
    if (this.spare) disposeSpeciesMesh(this.spare);
    this.spare = animal;
  }

  private pose(animal: SpeciesMesh, yaw: number, tilt: number, dt: number, calm: boolean): void {
    const { mesh, life, def } = animal;
    mesh.rotation.set(tilt, yaw, 0);
    mesh.position.set(0, 0, 0);
    const phase = life.getX(0) + dt * def.freq * (def.anim === 'wave' ? 0.6 : 0.8);
    // Those that flash when touched do so now and then.
    const beat = def.glow === 'flash' && !calm ? Math.max(0, Math.sin(this.time * 1.1)) ** 6 : 0;
    life.setXYZ(0, phase, 0, def.glow === 'flash' ? 0.12 + 0.6 * beat : 0);
    life.needsUpdate = true;
  }

  private aim(distance: number, radius: number): void {
    const { camera } = this;
    camera.position.set(0, 0, distance);
    camera.near = Math.max(0.01, distance - radius * 2.5);
    camera.far = distance + radius * 4;
    camera.updateProjectionMatrix();
    this.lights.rim.position.set(-radius * 3, radius * 3, -radius * 4);
  }

  /** The dive's water, pings and glows are not this one's. */
  private render(target: THREE.WebGLRenderTarget): void {
    const optics = OPTICS.slice();
    const bio = BIO[0]!;
    setWaterOptics(false);
    OPTICS[7] = -1;
    BIO[0] = 0;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this.scene, this.camera);
    OPTICS.set(optics);
    BIO[0] = bio;
  }
}

/** Premultiplied rows from the bottom up, as a canvas; cut to what is there if asked. */
function toCanvas(px: Uint8Array, w: number, h: number, cut: boolean): HTMLCanvasElement {
  const image = new ImageData(w, h);
  let [x0, y0, x1, y1] = [w, h, 0, 0];
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const from = ((h - 1 - y) * w + x) * 4;
      const to = (y * w + x) * 4;
      const a = px[from + 3]!;
      if (!a) continue;
      for (let i = 0; i < 3; i++) image.data[to + i] = (px[from + i]! * 255) / a;
      image.data[to + 3] = a;
      if (a < 60) continue;
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
    }
  const canvas = document.createElement('canvas');
  const all = !cut || x1 < x0;
  canvas.width = all ? w : x1 - x0 + 1;
  canvas.height = all ? h : y1 - y0 + 1;
  canvas.getContext('2d')?.putImageData(image, all ? 0 : -x0, all ? 0 : -y0);
  return canvas;
}
