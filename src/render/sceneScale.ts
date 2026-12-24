/**
 * How much of the canvas's resolution the scene is drawn at. Dynamic resolution changes this and never
 * the canvas: resizing a canvas clears it, which shows as a black flash. The last pass scales back up.
 */
import { Vector2, type WebGLRenderer } from 'three';

/** One number for the page: the canvas is one, too. */
export const sceneScale = { value: 1 };

/** Pixels drawn per CSS pixel. */
export const drawnPixelRatio = (renderer: WebGLRenderer): number =>
  renderer.getPixelRatio() * sceneScale.value;

/** Height of the drawn picture in pixels, for anything sized in them (points). */
export const drawnHeight = (renderer: WebGLRenderer): number =>
  renderer.domElement.height * sceneScale.value;

/** Fit the canvas to the window. Setting even the same size clears it, so only a change does. */
export function sizeCanvas(renderer: WebGLRenderer): void {
  const { innerWidth: w, innerHeight: h } = window;
  const { width, height } = renderer.getSize(new Vector2());
  if (w !== width || h !== height) renderer.setSize(w, h, false);
}
