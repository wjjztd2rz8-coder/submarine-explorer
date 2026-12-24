import {
  Box3,
  Camera,
  Matrix4,
  MathUtils,
  Sphere,
  Vector3,
  type InstancedMesh,
  type Mesh,
  type Object3D,
  type PerspectiveCamera,
} from 'three';
import type { PlacedPoi } from './Pois.js';

/** Two complete sentences, within the card's reading budget. */
export function revealExcerpt(text: string, max = 220, sentences = 2): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  const parts = clean.match(/.+?[.!?]+(?:[”"’']+)?(?=\s|$)/g) ?? [];
  let result = '';
  for (const part of parts.slice(0, sentences)) {
    const next = `${result} ${part.trim()}`.trim();
    if (next.length > max) break;
    result = next;
  }
  if (result) return result;
  if (clean.length <= max) return clean;
  return clean.slice(0, max - 1).replace(/\s+\S*$/, '') + '…';
}

/** Share of the screen height a bottom-docked card covers; the subject sits in the rest. */
const REVEAL_CARD_SHARE = 0.34;

/** Seconds after the card appears before the reveal auto-continues. */
export const REVEAL_AUTO_DISMISS_S = 13;
/** Earliest moment the player may continue (camera has started the sweep). */
export const REVEAL_MIN_CONTINUE_S = 1;
/** Seconds into the reveal before a journal still is captured. */
export const REVEAL_STILL_CAPTURE_S = 3;

/** Normalized canvas Y (0 top, 1 bottom) for a reveal still when projection is unavailable. */
export function revealStillSubjectYFallback(): number {
  return 0.5 - REVEAL_CARD_SHARE * 0.35;
}

/** Where the framed subject sits in the canvas for a 4:3 thumbnail crop. */
export function revealStillSubjectY(camera: Camera, target: Vector3): number {
  camera.updateMatrixWorld();
  const v = target.clone().project(camera);
  if (v.z >= 1) return revealStillSubjectYFallback();
  return (1 - v.y) / 2;
}

/** Part of the screen the reveal card leaves clear, as fractions (0..1, y down). */
export interface RevealViewRect {
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * The visible area beside the discovery card, mirroring `discovery-reveal.css`:
 * short landscape screens (phones) dock the card as a 30% rail on the right;
 * everything else has it along the bottom, covering about a third.
 */
export function revealVisibleRect(width: number, height: number): RevealViewRect {
  if (height <= 500 && width >= height) return { x0: 0, x1: 0.7, y0: 0, y1: 1 };
  return { x0: 0, x1: 1, y0: 0, y1: 1 - REVEAL_CARD_SHARE };
}

/** The camera's vertical half-angle tangent at an aspect, as `CameraRig.setAspect` sets it. */
function tanHalfV(baseFovDeg: number, aspect: number): number {
  return Math.tan(MathUtils.degToRad(baseFovDeg / 2)) / Math.min(1, aspect);
}

/** Viewports the authored `reveal` framing was tuned at; there the distance is unchanged. */
export const REVEAL_REFERENCE_VIEWPORTS = {
  landscape: [1280, 720],
  portrait: [390, 844],
} as const;

/** The subject may fill up to this share of the clear area before the camera backs off. */
const REVEAL_FILL_LIMIT = 0.9;

/**
 * How the reveal adapts to this viewport. `screen` puts the subject in the
 * middle of the clear area (normalized device coordinates). `scale` multiplies
 * the authored distance so the subject fills no more of the clear area than it
 * did at the reference viewport of the same orientation (or 90% of it,
 * whichever is more). `subject` is the subject's half extent at the authored
 * distance in tangent units (metres / distance); without it the clear area's
 * shrink is applied in full.
 */
export function revealViewFit(
  width: number,
  height: number,
  baseFovDeg: number,
  rect: RevealViewRect = revealVisibleRect(width, height),
  subject?: { w: number; h: number },
): { scale: number; screen: { x: number; y: number } } {
  const screen = { x: rect.x0 + rect.x1 - 1, y: 1 - (rect.y0 + rect.y1) };
  if (!(width > 0 && height > 0)) return { scale: 1, screen };
  const [rw, rh] = REVEAL_REFERENCE_VIEWPORTS[height > width ? 'portrait' : 'landscape'];
  const ref = halfExtents(rw, rh, baseFovDeg, revealVisibleRect(rw, rh));
  const cur = halfExtents(width, height, baseFovDeg, rect);
  const axis = (refA: number, curA: number, s: number | undefined): number => {
    if (!(curA > 0)) return 1;
    if (s === undefined) return refA / curA;
    return s / (curA * Math.max(s / refA, REVEAL_FILL_LIMIT));
  };
  const scale = Math.max(1, axis(ref.w, cur.w, subject?.w), axis(ref.h, cur.h, subject?.h));
  return { scale: Math.min(scale, 2.5), screen };
}

/** Half extents (tangent units) of a clear area at a viewport. */
function halfExtents(width: number, height: number, baseFovDeg: number, r: RevealViewRect) {
  const aspect = width / height;
  const tv = tanHalfV(baseFovDeg, aspect);
  return { w: Math.max(0, r.x1 - r.x0) * tv * aspect, h: Math.max(0, r.y1 - r.y0) * tv };
}

/**
 * The subject's half width and half height (metres) as seen around `target`
 * from `azimuth` to `azimuth + sweep` at `elevation`, from its bounding box.
 */
export function revealSubjectExtent(
  box: Box3,
  target: Vector3,
  azimuth: number,
  sweep: number,
  elevation: number,
): { w: number; h: number } {
  let w = 0;
  let h = 0;
  const ce = Math.cos(elevation);
  const se = Math.sin(elevation);
  for (const a of [azimuth, azimuth + sweep / 2, azimuth + sweep]) {
    const ca = Math.cos(a);
    const sa = Math.sin(a);
    for (let i = 0; i < 8; i++) {
      const x = (i & 1 ? box.max.x : box.min.x) - target.x;
      const y = (i & 2 ? box.max.y : box.min.y) - target.y;
      const z = (i & 4 ? box.max.z : box.min.z) - target.z;
      // Right is (cos a, 0, -sin a); toward the camera is (sin a, 0, cos a).
      w = Math.max(w, Math.abs(x * ca - z * sa));
      h = Math.max(h, Math.abs(y * ce - (x * sa + z * ca) * se));
    }
  }
  return { w, h };
}

/** The set piece a find is about: the nearest one standing at it. */
export function subjectProp<T extends { root: Object3D; sphere: Sphere }>(
  placed: readonly T[],
  poi: PlacedPoi,
): T | undefined {
  const { x, z } = poi.position;
  const off = (p: T): number => p.root.position.distanceToSquared(poi.position);
  return placed
    .filter(
      ({ root, sphere }) =>
        Math.hypot(root.position.x - x, root.position.z - z) <=
        Math.max(25, Math.min(80, sphere.radius)),
    )
    .sort((a, b) => off(a) - off(b))[0];
}

/** A few thousand points on the solid surfaces of a set piece, in world space. */
export function subjectPoints(root: Object3D, budget = 6000): Vector3[] {
  const meshes: Array<{ mesh: Mesh; copies: number; vertices: number }> = [];
  root.updateWorldMatrix(true, true);
  root.traverse((o) => {
    const mesh = o as Mesh;
    // Smoke and glow are not the subject, nor is a strip of ground laid around it.
    if (!mesh.isMesh || mesh.userData.seabed) return;
    if ([mesh.material].flat().some((m) => m.transparent)) return;
    const vertices = mesh.geometry.getAttribute('position')?.count ?? 0;
    const many = mesh as InstancedMesh;
    if (vertices) meshes.push({ mesh, copies: many.isInstancedMesh ? many.count : 1, vertices });
  });
  const all = meshes.reduce((n, m) => n + m.copies * m.vertices, 0);
  const stride = Math.max(1, Math.floor(all / budget));
  const out: Vector3[] = [];
  const at = new Matrix4();
  for (const { mesh, copies, vertices } of meshes) {
    const positions = mesh.geometry.getAttribute('position');
    for (let n = 0; n < copies * vertices; n += stride) {
      const p = new Vector3().fromBufferAttribute(positions, n % vertices);
      if ((mesh as InstancedMesh).isInstancedMesh) {
        (mesh as InstancedMesh).getMatrixAt(Math.floor(n / vertices), at);
        p.applyMatrix4(at);
      }
      out.push(p.applyMatrix4(mesh.matrixWorld));
    }
  }
  return out;
}

/** What a find's picture is centred on. */
export function revealTarget(poi: PlacedPoi, sphere?: Sphere): Vector3 {
  const target = sphere?.center.clone() ?? poi.position.clone().add(new Vector3(0, 5, 0));
  const offset = poi.def.reveal?.target_offset;
  return offset ? target.add(new Vector3(...offset)) : target;
}

/** The point of the subject nearest the middle of its picture, clear of the ground. */
export function markPoint(
  points: readonly Vector3[],
  middle: Vector3,
  ground: (x: number, z: number) => number,
): Vector3 | null {
  let best: Vector3 | null = null;
  let near = Infinity;
  for (const p of points) {
    const d = p.distanceToSquared(middle);
    if (d < near && p.y > ground(p.x, p.z) + 0.2) [best, near] = [p, d];
  }
  return best && best.clone();
}

/** Air kept between the top of the subject and the top of the picture (normalized coordinates). */
const REVEAL_TOP = 0.86;

/**
 * How much farther off the camera must stand for the top of the subject to fit. Only what rises
 * over the middle of the picture counts: loose pieces around a subject may run out of the frame.
 */
export function revealHeadroom(
  points: readonly Vector3[],
  target: Vector3,
  s: { distance: number; azimuth: number; elevation: number; screenY: number; tanHalfV: number },
): number {
  const out = new Vector3(
    Math.sin(s.azimuth) * Math.cos(s.elevation),
    Math.sin(s.elevation),
    Math.cos(s.azimuth) * Math.cos(s.elevation),
  );
  // Tangents above the line to the target: the picture is tilted so the target sits at `screenY`.
  const tilt = Math.atan(s.screenY * s.tanHalfV);
  const limit = Math.tan(Math.atan(REVEAL_TOP * s.tanHalfV) - tilt);
  const reach = s.distance * 0.3;
  const v = new Vector3();
  let need = s.distance;
  for (const p of points) {
    v.copy(p).sub(target);
    const side = v.x * Math.cos(s.azimuth) - v.z * Math.sin(s.azimuth);
    if (Math.abs(side) > reach || v.y <= 0) continue;
    const toward = v.dot(out);
    // Height across the line of sight.
    const up =
      v.y * Math.cos(s.elevation) - (toward - v.y * Math.sin(s.elevation)) * Math.tan(s.elevation);
    need = Math.max(need, up / limit + toward);
  }
  return Math.min(1.7, need / s.distance);
}

export function revealFrame(
  poi: PlacedPoi,
  pilot: Vector3,
  fov: number,
  aspect: number,
  sphere?: Sphere,
  view?: {
    width: number;
    height: number;
    baseFovDeg: number;
    /** Measured clear area beside the card (defaults to the CSS model). */
    rect?: RevealViewRect;
    /** The matched prop's bounds, for the subject's real extent. */
    box?: Box3;
    /** Points on the matched prop, so its top is kept in the picture. */
    points?: readonly Vector3[];
  },
) {
  const settings = poi.def.reveal;
  const target = revealTarget(poi, sphere);
  const halfFov = MathUtils.degToRad(fov / 2);
  // Fill most of the frame: wide subjects set the distance in landscape, and
  // portrait accepts cropped ends because the sweep pans across them.
  const fill = Math.tan(halfFov) * MathUtils.clamp(aspect * 0.75, 0.8, 1.15);
  const wreck = poi.kind === 'wreck';
  const fit = sphere ? MathUtils.clamp(sphere.radius / fill, 12, wreck ? 150 : 80) : 0;
  const fallback = wreck ? 70 : /vent|tower|chimney/.test(poi.kind) ? 45 : 25;
  const authored = settings?.distance_m ?? (sphere ? fit : fallback);
  const elevation = MathUtils.degToRad(settings?.elevation_deg ?? 10);
  const azimuth =
    settings?.azimuth_deg !== undefined
      ? MathUtils.degToRad(settings.azimuth_deg)
      : Math.atan2(pilot.x - target.x, pilot.z - target.z);
  const sweep = MathUtils.degToRad(settings?.sweep_deg ?? 40);
  let subject: { w: number; h: number } | undefined;
  if (view?.box && !view.box.isEmpty()) {
    const e = revealSubjectExtent(view.box, target, azimuth, sweep, elevation);
    subject = { w: e.w / authored, h: e.h / authored };
  }
  const fitView = view
    ? revealViewFit(view.width, view.height, view.baseFovDeg, view.rect, subject)
    : { scale: 1, screen: { x: 0, y: REVEAL_CARD_SHARE } };
  let distance = authored * fitView.scale;
  if (view?.points)
    distance *= revealHeadroom(view.points, target, {
      distance,
      azimuth: azimuth + sweep / 2,
      elevation,
      screenY: fitView.screen.y,
      tanHalfV: Math.tan(halfFov),
    });
  // Orbiting must stay clear of the subject: the camera keeps outside most of
  // its bounding sphere (never farther than the authored framing requires).
  const subjectGuard = sphere ? sphere.radius * 0.35 + sphere.center.distanceTo(target) : 0;
  return {
    target,
    // The card covers part of the view, so the subject sits in the middle of what is left.
    screen: fitView.screen,
    distance,
    minDistance: Math.min(distance, Math.max(distance * REVEAL_ZOOM_MIN, subjectGuard)),
    maxDistance: distance * REVEAL_ZOOM_MAX,
    elevation,
    azimuth,
    sweep,
    /** How much the viewport rule moved the authored distance (QA). */
    scale: distance / authored,
  };
}

/**
 * Check the picture as the camera will really stand: the ground may lift the eye, which tips the top
 * of the subject out, or a ridge may cover its foot. Steepen until it shows, then back off until its
 * top has air. A close-up of part of a large thing can do neither and keeps its distance.
 */
export function openPicture(
  frame: { azimuth: number; sweep: number; elevation: number; distance: number },
  points: readonly Vector3[],
  pose: (azimuth: number, elevation: number, distance: number) => PerspectiveCamera,
  ground: (x: number, z: number) => number,
): { elevation: number; scale: number } {
  const azimuth = frame.azimuth + frame.sweep / 2;
  const v = new Vector3();
  const standing = points.filter((p) => p.y > ground(p.x, p.z) + 0.2);
  const every = Math.max(1, Math.floor(standing.length / 160));
  const some = standing.filter((_, i) => i % every === 0);
  if (!some.length) return { elevation: frame.elevation, scale: 1 };
  const shown = (elevation: number): number => {
    const eye = pose(azimuth, elevation, frame.distance).position;
    let clear = 0;
    for (const p of some) {
      let seen = true;
      for (let i = 4; i < 20 && seen; i++) {
        v.lerpVectors(eye, p, i / 20);
        seen = ground(v.x, v.z) < v.y;
      }
      if (seen) clear++;
    }
    return clear / some.length;
  };
  let elevation = frame.elevation;
  let best = shown(elevation);
  for (let i = 1; i <= 6 && best < 0.9; i++) {
    const steeper = frame.elevation + MathUtils.degToRad(6 * i);
    const share = shown(steeper);
    if (share > best + 0.02) [best, elevation] = [share, steeper];
  }
  for (let scale = 1; scale < 1.38; scale *= 1.06) {
    const camera = pose(azimuth, elevation, frame.distance * scale);
    const fits = standing.every((p) => {
      v.copy(p).project(camera);
      return v.z > 1 || Math.abs(v.x) > 0.5 || v.y < REVEAL_TOP;
    });
    if (fits) return { elevation, scale };
  }
  return { elevation, scale: 1 };
}

/** Pinch / wheel limits as multiples of the framed reveal distance. */
export const REVEAL_ZOOM_MIN = 0.6;
export const REVEAL_ZOOM_MAX = 2.5;

/** FIFO with dive-local deduplication, independent of persistent Journal unlocks. */
export class RevealQueue {
  private seen = new Set<string>();
  private pending: PlacedPoi[] = [];
  current: PlacedPoi | null = null;
  enqueue(poi: PlacedPoi): boolean {
    if (this.seen.has(poi.id)) return false;
    this.seen.add(poi.id);
    this.pending.push(poi);
    return true;
  }
  get active(): boolean {
    return this.current !== null || this.pending.length > 0;
  }
  next(): PlacedPoi | null {
    return (this.current = this.pending.shift() ?? null);
  }
  reset(): void {
    this.seen.clear();
    this.pending = [];
    this.current = null;
  }
}

export interface RevealController {
  readonly active: boolean;
  /** What the reveal looks at, for the lamps; null between reveals. */
  readonly subject?: Vector3 | null;
  /** The find is the ground itself, with no set piece on it. */
  readonly landscape?: boolean;
  /** Where the authored picture is taken from; null once the camera is on its way back. */
  readonly eye?: Vector3 | null;
  /** The picture is up and nothing covers it. */
  readonly playing?: boolean;
  skip(): void;
}
