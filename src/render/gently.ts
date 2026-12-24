/**
 * Compiling shaders without stopping the picture. Browsers that link in the background (Chrome,
 * Safari) take everything at once. Firefox links in line with drawing, some 30 ms each, so there the
 * next one waits until the graphics process has finished the last and a frame has been shown.
 */
import * as THREE from 'three';
import { pacer } from '../util/pace.js';

const LONGEST_WAIT_FRAMES = 30;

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
export async function caughtUp(gl: WebGL2RenderingContext): Promise<void> {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  for (let i = 0; i < LONGEST_WAIT_FRAMES; i++) {
    await nextFrame();
    if (!fence || gl.isContextLost()) return;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) break;
  }
  gl.deleteSync(fence);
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

/** After any work that may have made programs: wait as long as this browser needs. */
export function programWatch(renderer: THREE.WebGLRenderer): () => Promise<void> | undefined {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const inBackground = hasParallelCompile(gl);
  let newest = Math.max(0, ...renderer.info.programs!.map((p) => p.id));
  return () => {
    const last = Math.max(0, ...renderer.info.programs!.map((p) => p.id));
    if (last <= newest) return undefined;
    newest = last;
    return inBackground ? undefined : caughtUp(gl);
  };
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
  const linked = programWatch(renderer);
  const pause = pacer(4);
  const parts: THREE.Object3D[] = [];
  root.traverse((o) => {
    if ((o as THREE.Mesh).material) parts.push(o);
  });
  // Start on a clean frame so the first heavy shader (such as seabed) does not stack on prior work.
  await nextFrame();
  if (cancelled()) return;
  const compileOne = async (alone: THREE.Object3D): Promise<void> => {
    const wait = await runShaderStep(async () => {
      if (cancelled()) return undefined;
      aimed(() => renderer.compile(alone, camera, scene));
      const linkedWait = linked();
      if (linkedWait) {
        await linkedWait;
        return null;
      }
      return pause();
    });
    if (wait) await wait;
  };
  for (const part of parts) {
    // Only this part: its children come round by themselves, and the lights come from the scene.
    const alone = {
      traverse: (visit: (o: THREE.Object3D) => void) => visit(part),
      traverseVisible: () => undefined,
    } as unknown as THREE.Object3D;
    const mat = (part as THREE.Mesh).material;
    // Two-pass transparent DoubleSide materials compile BackSide + FrontSide together in Three.js;
    // split them across two frames so two heavy PBR shaders never link in the same frame.
    if (
      !Array.isArray(mat) &&
      mat.transparent &&
      mat.side === THREE.DoubleSide &&
      !mat.forceSinglePass
    ) {
      try {
        for (const side of [THREE.BackSide, THREE.FrontSide] as const) {
          mat.side = side;
          mat.needsUpdate = true;
          await compileOne(alone);
          if (cancelled()) return;
        }
      } finally {
        mat.side = THREE.DoubleSide;
      }
    } else {
      await compileOne(alone);
      if (cancelled()) return;
    }
  }
  await runShaderStep(async () => {
    if (cancelled()) return;
    let ready: Promise<unknown> = Promise.resolve();
    aimed(() => (ready = renderer.compileAsync(root, camera, scene)));
    await ready.catch(() => undefined);
  });
}
