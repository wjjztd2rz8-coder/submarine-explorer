/**
 * Making shaders without stopping the picture. Two costs hide behind one shader. Linking it: Chrome
 * and Safari do that on other threads, Firefox in line with drawing. Then the first draw with it, when
 * the driver builds a pipeline: on a Mac that stops the whole graphics process, for every browser, 20
 * to 100 ms for a lit surface. Nothing makes that shorter, so never let two of them queue up: draw one
 * new thing, wait until the graphics process has caught up, let some frames pass, draw the next.
 */
import * as THREE from 'three';
import { pacer } from '../util/pace.js';

const LONGEST_WAIT_FRAMES = 60;
/** Longer than this for one step and the player saw it: rest before the next. */
const FELT_MS = 60;
const REST_FRAMES = 3;
/** Shaders in the hands of the browser's compiler threads at once. */
const LINKS_AT_ONCE = 3;

/** Serializes individual shader-link steps across concurrent callers (OceanStage and dive warm-up). */
let compileTail: Promise<void> = Promise.resolve();

/** Run one shader-compiling step without overlapping another caller's step in the same frame. */
export function runShaderStep<T>(step: () => Promise<T>): Promise<T> {
  const result = compileTail.then(step, step);
  compileTail = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

/** Whether this browser compiles and links WebGL shaders off the main thread. */
export function hasParallelCompile(gl: WebGL2RenderingContext): boolean {
  return gl.getExtension('KHR_parallel_shader_compile') !== null;
}

/** Resolves when the graphics process has done all it was sent, checking once a frame. */
export async function caughtUp(gl: WebGL2RenderingContext, rest = true): Promise<void> {
  const start = performance.now();
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  for (let i = 0; i < LONGEST_WAIT_FRAMES; i++) {
    await nextFrame();
    if (!fence || gl.isContextLost()) return;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) break;
  }
  gl.deleteSync(fence);
  if (rest && performance.now() - start > FELT_MS)
    for (let i = 0; i < REST_FRAMES; i++) await nextFrame();
}

/** The number of the program made last. */
export const newestProgram = (renderer: THREE.WebGLRenderer): number =>
  programsOf(renderer).reduce((most, p) => Math.max(most, p.id), 0);

type Program = { id: number; isReady(): boolean };
const programsOf = (renderer: THREE.WebGLRenderer): Program[] =>
  renderer.info.programs as unknown as Program[];

/** Resolves when at most `most` shaders are still being linked. Drawing with one that is stops the page. */
export async function linksDone(
  renderer: THREE.WebGLRenderer,
  most = 0,
  cancelled: () => boolean = () => false,
): Promise<void> {
  const gl = renderer.getContext();
  while (!cancelled() && !gl.isContextLost()) {
    const busy = programsOf(renderer).filter((p) => !p.isReady()).length;
    if (busy <= most) return;
    await nextFrame();
  }
}

/** After the next frame has drawn, or a moment in a hidden tab where none come. */
export const nextFrame = (): Promise<void> =>
  new Promise((done) => {
    let finished = false;
    const finish = (): void => {
      if (finished) return;
      finished = true;
      window.clearTimeout(late);
      done();
    };
    const late = window.setTimeout(finish, 200);
    // Defer via setTimeout(0) so the current frame's OceanView.render() submits before shader links.
    requestAnimationFrame(() => window.setTimeout(finish, 0));
  });

/**
 * After any work that may have made programs: a wait until they can be drawn with, or nothing if there
 * are none. Asked after the first draw, it also waits for the pipeline.
 */
export function programWatch(renderer: THREE.WebGLRenderer): () => Promise<void> | undefined {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  let newest = newestProgram(renderer);
  return () => {
    const now = newestProgram(renderer);
    if (now <= newest) return undefined;
    newest = now;
    return linksDone(renderer).then(() => caughtUp(gl));
  };
}

/**
 * Run `step` once, or once per side for a two-sided transparent material: three draws the back and the
 * front with a shader each, and two lit shaders must never meet in one frame.
 */
export async function eachSide(
  material: THREE.Material | THREE.Material[],
  step: () => Promise<void>,
): Promise<void> {
  if (
    Array.isArray(material) ||
    !material.transparent ||
    material.side !== THREE.DoubleSide ||
    material.forceSinglePass
  )
    return step();
  try {
    for (const side of [THREE.BackSide, THREE.FrontSide]) {
      material.side = side;
      material.needsUpdate = true;
      await step();
    }
  } finally {
    material.side = THREE.DoubleSide;
    material.needsUpdate = true;
  }
}

/** Draw with every part of `root` shown, wherever the camera looks. */
export function drawWhole(root: THREE.Object3D, draw: () => void): void {
  const hidden: THREE.Object3D[] = [];
  const culled: THREE.Object3D[] = [];
  root.traverse((o) => {
    if (!o.visible) hidden.push(o);
    if (o.frustumCulled) culled.push(o);
  });
  for (const o of hidden) o.visible = true;
  for (const o of culled) o.frustumCulled = false;
  draw();
  for (const o of hidden) o.visible = false;
  for (const o of culled) o.frustumCulled = true;
}

/** Compile everything under `root`; `aimed` sets the target it will be drawn to, which shapes the shaders. */
export async function compileGently(
  renderer: THREE.WebGLRenderer,
  root: THREE.Object3D,
  camera: THREE.Camera,
  scene: THREE.Scene,
  aimed: (work: () => void) => void,
  cancelled: () => boolean = () => false,
): Promise<void> {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const parallel = hasParallelCompile(gl);
  const pause = pacer(4);
  const parts: THREE.Object3D[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).material) parts.push(o);
  });
  // Start on a clean frame so the first heavy shader (such as seabed) does not stack on prior work.
  await nextFrame();
  if (cancelled()) return;
  const newest = (): number => newestProgram(renderer);
  const compileOne = async (alone: THREE.Object3D): Promise<void> => {
    await runShaderStep(async () => {
      if (cancelled()) return;
      const before = newest();
      aimed(() => renderer.compile(alone, camera, scene));
      if (newest() === before) await pause();
      else if (parallel) {
        await nextFrame();
        await linksDone(renderer, LINKS_AT_ONCE - 1, cancelled);
      } else await caughtUp(gl);
    });
  };
  for (const part of parts) {
    // Only this part: its children come round by themselves, and the lights come from the scene.
    const alone = {
      traverse: (visit: (o: THREE.Object3D) => void) => visit(part),
      traverseVisible: () => undefined,
    } as unknown as THREE.Object3D;
    await eachSide((part as THREE.Mesh).material, () => compileOne(alone));
    if (cancelled()) return;
  }
  await linksDone(renderer, 0, cancelled);
}
