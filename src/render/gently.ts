/**
 * Compiling shaders without stopping the picture. Browsers that link in the background (Chrome,
 * Safari) take everything at once. Firefox links in line with drawing, some 30 ms each, so there the
 * next one waits until the graphics process has finished the last and a frame has been shown.
 */
import * as THREE from 'three';
import { pacer } from '../util/pace.js';

const LONGEST_WAIT_FRAMES = 30;

/** Resolves when the graphics process has done all it was sent, checking once a frame. */
async function caughtUp(gl: WebGL2RenderingContext): Promise<void> {
  const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
  gl.flush();
  for (let i = 0; i < LONGEST_WAIT_FRAMES; i++) {
    await nextFrame();
    if (!fence || gl.isContextLost()) return;
    if (gl.getSyncParameter(fence, gl.SYNC_STATUS) === gl.SIGNALED) break;
  }
  gl.deleteSync(fence);
}

/** A frame, or a moment in a hidden tab, where none come. */
const nextFrame = (): Promise<void> =>
  new Promise((done) => {
    const late = window.setTimeout(done, 200);
    requestAnimationFrame(() => {
      window.clearTimeout(late);
      done();
    });
  });

/** After any work that may have made programs: wait as long as this browser needs. */
export function programWatch(renderer: THREE.WebGLRenderer): () => Promise<void> | undefined {
  const gl = renderer.getContext() as WebGL2RenderingContext;
  const inBackground = gl.getExtension('KHR_parallel_shader_compile') !== null;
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
  for (const part of parts) {
    // Only this part: its children come round by themselves, and the lights come from the scene.
    const alone = {
      traverse: (visit: (o: THREE.Object3D) => void) => visit(part),
      traverseVisible: () => undefined,
    } as unknown as THREE.Object3D;
    aimed(() => renderer.compile(alone, camera, scene));
    const wait = linked() ?? pause();
    if (wait) await wait;
    if (cancelled()) return;
  }
  let ready: Promise<unknown> = Promise.resolve();
  aimed(() => (ready = renderer.compileAsync(root, camera, scene)));
  await ready.catch(() => undefined);
}
