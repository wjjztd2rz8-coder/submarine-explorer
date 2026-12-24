/**
 * Turns a wreck builder's parts into the {@link BuiltProp} the prop system
 * places: a near/mid LOD pair inside `full` (switched by distance from the
 * camera to the wreck's bounding box, not its origin, so a 250 m hull does not
 * drop detail while the sub hovers over one end), the builder's far silhouette
 * as the impostor (Props shows it beyond `lod_distance_m`), compound collision
 * boxes and named anchor nodes such as `interior-entry`.
 */

import * as THREE from 'three';
import { growingTwin } from '../../../render/growIn.js';
import type { WreckDetail } from './detail.js';
import type { BuiltProp } from './shared.js';

/** What a hull or scatter builder produces. */
export interface WreckParts {
  /** Drawn at every near-or-mid distance (the hull body). Cloned into both levels. */
  core: THREE.Mesh[];
  /** Near-only detail, all instanced: rusticles, railings, openings, small fittings, life. */
  near: THREE.InstancedMesh[];
  /** Drawn at every range, in one piece (the mud a hull stands in). */
  always?: THREE.Object3D[];
  /** Far silhouette (the prop impostor). */
  far: THREE.Object3D;
  /** Collision boxes in the local, unscaled frame. Empty = none (scatter kits). */
  colliders: THREE.Box3[];
  /** Named empty nodes (e.g. `interior-entry`) for later packages to hook onto. */
  anchors: THREE.Object3D[];
}

/** A wreck prop: the standard built prop plus compound colliders and hook anchors. */
export interface WreckBuilt extends BuiltProp {
  colliders: THREE.Box3[];
  /** Named empty nodes (also children of `full`), e.g. `interior-entry`. */
  anchors: THREE.Object3D[];
}

/** Near pieces start to grow in at `nearLodM` times the second and have their size at the first. */
const FULL_AT = 1.2;
const GONE_AT = 1.8;

const _cam = new THREE.Vector3();

/**
 * LOD that measures distance to a local-space box instead of to its origin.
 * Level 0 shows inside `levels[1].distance`, level 1 beyond it.
 */
class BoxLod extends THREE.LOD {
  level = 0;

  constructor(readonly box: THREE.Box3) {
    super();
  }

  override update(camera: THREE.Camera): void {
    const levels = this.levels;
    if (levels.length < 2) return;
    _cam.setFromMatrixPosition(camera.matrixWorld);
    this.worldToLocal(_cam);
    const d = this.box.distanceToPoint(_cam);
    let i = 1;
    for (; i < levels.length; i++) {
      if (d < levels[i]!.distance) break;
    }
    this.level = i - 1;
    levels.forEach((l, k) => (l.object.visible = k === this.level));
  }
}

/** Assemble near/mid/far into a placed-prop shape. */
export function assembleWreck(name: string, parts: WreckParts, detail: WreckDetail): WreckBuilt {
  const bounds = new THREE.Box3();
  const near = new THREE.Group();
  near.name = `${name}-near`;
  const mid = new THREE.Group();
  mid.name = `${name}-mid`;
  for (const m of parts.core) {
    const inst = (m as THREE.InstancedMesh).isInstancedMesh === true;
    if (inst) {
      bounds.union(new THREE.Box3().setFromObject(m));
    } else {
      m.geometry.computeBoundingBox();
      bounds.union(m.geometry.boundingBox!);
    }
    near.add(m);
    // Shares geometry and material; an instanced twin copies its (small) matrix buffer.
    const twin = inst ? m.clone() : new THREE.Mesh(m.geometry, m.material);
    twin.name = `${m.name}-mid`;
    mid.add(twin);
  }
  const goneM = detail.nearLodM * GONE_AT;
  for (const o of parts.near) {
    o.material = growingTwin(o.material as THREE.Material, detail.nearLodM * FULL_AT, goneM);
    near.add(o);
    const box = new THREE.Box3().setFromObject(o);
    if (!box.isEmpty()) bounds.union(box);
  }

  const lod = new BoxLod(bounds.clone());
  lod.name = `${name}-lod`;
  lod.addLevel(near, 0);
  lod.addLevel(mid, goneM);
  mid.visible = false;

  const full = new THREE.Group();
  full.name = name;
  full.add(lod);
  for (const a of [...parts.anchors, ...(parts.always ?? [])]) full.add(a);

  // A silhouette is one colour, its material's; the paint its parts were merged with is not shown.
  parts.far.traverse((o) => (o as THREE.Mesh).geometry?.deleteAttribute('color'));
  parts.far.name = `${name}-far`;
  return { full, impostor: parts.far, bounds, colliders: parts.colliders, anchors: parts.anchors };
}

/** Wrap a merged geometry as a named mesh. */
export function meshOf(
  geom: THREE.BufferGeometry | null,
  material: THREE.Material,
  name: string,
): THREE.Mesh | null {
  if (!geom) return null;
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  const m = new THREE.Mesh(geom, material);
  m.name = name;
  return m;
}
