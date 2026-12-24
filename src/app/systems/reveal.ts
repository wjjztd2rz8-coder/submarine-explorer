import {
  REVEAL_AUTO_DISMISS_S,
  REVEAL_MIN_CONTINUE_S,
  REVEAL_STILL_CAPTURE_S,
  RevealQueue,
  revealExcerpt,
  revealFrame,
  revealVisibleRect,
  revealStillSubjectY,
  revealTarget,
  markPoint,
  openPicture,
  subjectPoints,
  subjectProp,
} from '../../game/Reveal.js';
import type { RevealViewRect } from '../../game/Reveal.js';
import { entryIdForPoi } from '../../game/Guide.js';
import { DiscoveryCard } from '../../ui/DiscoveryCard.js';
import { keepBestShot } from '../../ui/shareCard.js';
import { canvasThumbnail } from '../../ui/PhotoMode.js';
import type { GameSystem } from '../System.js';
import { Disposables } from '../Disposables.js';
import { Box3, Vector3 } from 'three';
import type { Object3D } from 'three';
import { REVEAL_DRAG_GRACE_S, RevealGestures } from './revealGestures.js';

/** The look-around hint shows on the first reveal of a page session only. */
let lookHintShown = false;

export function createRevealSystem(): GameSystem {
  const cleanup = new Disposables();
  const queue = new RevealQueue();
  let elapsed = 0;
  /** Auto-close clock: stands still while the player is looking around. */
  let autoElapsed = 0;
  /** Take the journal still this frame (the player is about to move the camera). */
  let captureNow = false;
  let gestures: RevealGestures | null = null;
  let subject: Object3D | null = null;
  const lookAt = new Vector3();
  /** Where the authored picture is taken from: the light is set for this and stays put. */
  const eye = new Vector3();
  let clearRect: RevealViewRect | null = null;
  let frameScale = 1;
  let frameWidth = 0;
  let frameHeight = 0;
  let refit: ((opening?: boolean) => void) | null = null;
  let captured = false;
  /** The player's own framing, taken as they leave it. */
  let own: 'none' | 'wanted' | 'taken' = 'none';
  let finishing = false;
  let returning = false;
  let readMore = false;
  let ready = false;
  let disposed = false;
  let probeConsumed = false;
  let card: DiscoveryCard;
  const stillTarget = new Vector3();
  let interrupted = false;
  /** The boat stands between the camera and the find, or in the foreground. */
  let inTheWay = false;
  /** Seconds since the camera set off for home. */
  let backS = 0;
  const toBoat = new Vector3();
  const boatInTheWay = (boat: Vector3, halfLengthM: number, fovDeg: number): boolean => {
    toBoat.copy(boat).sub(eye);
    const d = toBoat.length();
    const far = eye.distanceTo(lookAt);
    if (d - halfLengthM > far) return false;
    if (d < halfLengthM * 1.5) return true;
    const off = toBoat.angleTo(stillTarget.copy(lookAt).sub(eye));
    return off - Math.asin(halfLengthM / d) < (fovDeg * Math.PI) / 360 + 0.8;
  };
  return {
    name: 'reveal',
    dispose: () => cleanup.dispose(),
    init(ctx) {
      const canInteract = (): boolean =>
        ctx.app.state === 'dive' && !document.hidden && !interrupted;
      const skip = (): void => {
        if (canInteract() && elapsed >= REVEAL_MIN_CONTINUE_S && queue.current && !returning)
          finishing = true;
      };
      const controller = {
        get active() {
          return queue.active;
        },
        /** A find's picture is up and nothing (menu, Journal, hidden tab) covers it. */
        get playing() {
          return queue.active && !interrupted;
        },
        skip,
        /** What the camera looks at, so the lamps can too. */
        get subject() {
          return queue.current ? lookAt : null;
        },
        get eye() {
          return queue.current && !returning ? eye : null;
        },
        /** The find is the lie of the land itself: no set piece stands there. */
        get landscape() {
          return !!queue.current && !subject;
        },
        /**
         * Debug/QA: the reveal subject's on-screen bounds as canvas fractions
         * (y down), or null without a matched prop. Precise; call sparingly.
         */
        /** Debug/QA: the clear area the current reveal was framed for, and its distance scale. */
        get framing() {
          return queue.current ? { clearRect, scale: frameScale } : null;
        },
        subjectRect() {
          if (!queue.current || !subject) return null;
          const box = new Box3().setFromObject(subject, true);
          if (box.isEmpty()) return null;
          const cam = ctx.rig.camera;
          cam.updateMatrixWorld();
          const v = new Vector3();
          let x0 = Infinity;
          let x1 = -Infinity;
          let y0 = Infinity;
          let y1 = -Infinity;
          let behind = false;
          for (let i = 0; i < 8; i++) {
            v.set(
              i & 1 ? box.max.x : box.min.x,
              i & 2 ? box.max.y : box.min.y,
              i & 4 ? box.max.z : box.min.z,
            ).project(cam);
            if (v.z > 1) behind = true;
            x0 = Math.min(x0, (v.x + 1) / 2);
            x1 = Math.max(x1, (v.x + 1) / 2);
            y0 = Math.min(y0, (1 - v.y) / 2);
            y1 = Math.max(y1, (1 - v.y) / 2);
          }
          return { x0, x1, y0, y1, behind, distance: cam.position.distanceTo(box.getCenter(v)) };
        },
      };
      ctx.discovery.reveal = controller;
      ctx.expose({ reveal: controller });
      card = new DiscoveryCard(skip, () => {
        if (canInteract() && elapsed >= REVEAL_MIN_CONTINUE_S) {
          readMore = true;
          skip();
        }
      });
      gestures = new RevealGestures(
        ctx.canvas,
        () => !!queue.current && !returning && !finishing && ctx.app.state === 'dive',
      );
      cleanup.add(() => {
        gestures?.dispose();
        gestures = null;
        card.dispose();
        queue.reset();
        ctx.rig.endReveal();
        delete ctx.discovery.reveal;
      });
      cleanup.add(
        ctx.bus.on('scan:complete', (e) => {
          const poi = ctx.discovery.pois.find(
            (p) => p.id === e.poiId && p.landmarkId === e.landmarkId,
          );
          if (poi) queue.enqueue(poi);
        }),
      );
      const clearReveal = (): void => {
        queue.reset();
        card.hide();
        gestures?.reset();
        ctx.rig.endReveal();
        returning = false;
        refit = null;
      };
      cleanup.add(ctx.bus.on('mission:restart', clearReveal));
      cleanup.add(ctx.bus.on('mission:ended', clearReveal));
      // Capture phase prevents a dismissing key from also pausing or moving the boat.
      const dismiss = (event: Event): void => {
        if (!queue.current || !canInteract() || event.type !== 'keydown') return;
        const key = (event as KeyboardEvent).key;
        if (key !== ' ' && key !== 'Enter') return;
        if ((event.target as Element | null)?.closest?.('.discovery-reveal button')) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        skip();
      };
      cleanup.listen(window, 'keydown', dismiss, { capture: true, passive: false });
      cleanup.add(() => {
        disposed = true;
      });
      void Promise.all([ctx.discovery.ready, ctx.propsReady]).then(() => {
        if (disposed) return;
        ready = true;
        const ground = (x: number, z: number): number => ctx.terrain.sampleHeight(x, z);
        for (const poi of ctx.discovery.pois) {
          const prop = subjectProp(ctx.props.placed, poi);
          if (!prop) continue;
          const mark = markPoint(subjectPoints(prop.full), revealTarget(poi, prop.sphere), ground);
          if (mark) poi.mark = mark;
        }
      });
    },
    frame: {
      'gate.shell': (f, ctx) => {
        interrupted = f.blocked;
        if (ready && ctx.app.state === 'dive' && !ctx.missionRouter?.frozen) {
          const probe = ctx.params.get('reveal');
          if (probe && !probeConsumed) {
            probeConsumed = true;
            const poi = ctx.discovery.pois.find((p) => p.id === probe);
            if (poi) {
              ctx.discovery.store.record(poi.landmarkId, poi.id);
              ctx.journal.refresh();
              queue.enqueue(poi);
            }
          }
          if (!queue.current && !f.blocked && !ctx.photoMode.active) {
            const poi = queue.next();
            if (poi) {
              elapsed = 0;
              autoElapsed = 0;
              captureNow = false;
              gestures?.reset();
              captured = false;
              own = 'none';
              finishing = false;
              returning = false;
              readMore = false;
              const prop = subjectProp(ctx.props.placed, poi);
              const points = prop && subjectPoints(prop.full);
              document.exitPointerLock?.();
              const entry = ctx.discovery.entries.find(
                (e) => e.id === entryIdForPoi(poi, ctx.discovery.entries),
              );
              // A mission's tally is its counted route, the same "N of N" as its debrief. A find off
              // the route has no number: it would repeat the last one, or say "0 of 8".
              const mission = ctx.missionRouter?.mission;
              const step = mission?.objectives.find((o) => o.poiId === poi.id && o.resolved);
              const counts = mission?.counts();
              const tally = ctx.discovery.pois;
              card.show(
                poi.id,
                poi.name,
                entry?.fact ?? revealExcerpt(entry?.paragraphs.join(' ') ?? ''),
                counts
                  ? step
                    ? { found: counts.completed + (step.complete ? 0 : 1), total: counts.total }
                    : null
                  : {
                      found: tally.filter((p) =>
                        ctx.discovery.store.isDiscovered(p.landmarkId, p.id),
                      ).length,
                      total: tally.length,
                    },
              );
              subject = prop?.root ?? null;
              refit = (opening = false): void => {
                const canvas = ctx.canvas;
                // Frame for what the card leaves clear, measured now that it is laid out.
                const width = canvas.clientWidth || window.innerWidth;
                const height = canvas.clientHeight || window.innerHeight;
                const bounds = canvas.getBoundingClientRect?.();
                clearRect =
                  (bounds && card.clearRect?.(bounds)) ?? revealVisibleRect(width, height);
                const frame = revealFrame(
                  poi,
                  ctx.sub.position,
                  ctx.rig.camera.fov,
                  ctx.rig.camera.aspect,
                  prop?.sphere,
                  {
                    width,
                    height,
                    baseFovDeg: ctx.config.camera.fovDeg,
                    rect: clearRect,
                    box: subject ? new Box3().setFromObject(subject) : undefined,
                    points,
                  },
                );
                if (points && ctx.terrain) {
                  const open = openPicture(
                    frame,
                    points,
                    (az, el, d) => ctx.rig.revealPose(frame, az, el, d),
                    (x, z) => ctx.terrain.sampleHeight(x, z),
                  );
                  frame.elevation = open.elevation;
                  frame.distance *= open.scale;
                  frame.minDistance *= open.scale;
                  frame.maxDistance *= open.scale;
                  frame.scale *= open.scale;
                }
                frameScale = frame.scale;
                frameWidth = width;
                frameHeight = height;
                lookAt.copy(frame.target);
                if (opening) {
                  const turn = frame.azimuth + frame.sweep / 2;
                  const flat = Math.cos(frame.elevation) * frame.distance;
                  eye
                    .set(
                      Math.sin(turn) * flat,
                      Math.sin(frame.elevation) * frame.distance,
                      Math.cos(turn) * flat,
                    )
                    .add(frame.target);
                  inTheWay = boatInTheWay(
                    ctx.sub.position,
                    ctx.config.submarine.drawnLengthM / 2,
                    ctx.rig.camera.fov,
                  );
                }
                if (opening) ctx.rig.beginReveal(frame);
                else ctx.rig.reframeReveal(frame);
              };
              refit(true);
              if (!lookHintShown) {
                lookHintShown = true;
                card.showHint();
              }
            }
          }
        }
        if (!queue.active) return;
        if (queue.current) {
          if (
            !returning &&
            ((ctx.canvas.clientWidth || window.innerWidth) !== frameWidth ||
              (ctx.canvas.clientHeight || window.innerHeight) !== frameHeight)
          )
            refit?.();
          if (!f.blocked) {
            elapsed += f.dt;
            gestures?.tick(f.dt);
            // Looking around holds the auto-close until a moment after the last drag.
            const looking =
              !!gestures && (gestures.dragging || gestures.sinceInput < REVEAL_DRAG_GRACE_S);
            if (!looking) autoElapsed += f.dt;
          }
          if (gestures?.used) card.hideHint();
          if (gestures?.pending && !returning && !finishing) {
            // The journal still keeps the authored framing: take it before the first move.
            if (!captured) {
              captureNow = true;
              ctx.rig.revealSettle();
            } else gestures.flush(ctx.rig);
          }
          if (autoElapsed >= REVEAL_AUTO_DISMISS_S) finishing = true;
          if (finishing && captured && own === 'none' && gestures?.used) own = 'wanted';
          else if (finishing && captured && !returning) {
            ctx.rig.endReveal();
            returning = true;
          }
          if (returning && !ctx.rig.revealReturning) {
            const poi = queue.current;
            queue.current = null;
            refit = null;
            gestures?.reset();
            card.hide();
            if (readMore) ctx.journal.open(entryIdForPoi(poi, ctx.discovery.entries));
          }
        }
        f.frozen = true;
        f.blocked = true;
        f.shellFrozen = true;
      },
      'camera.photo': (f, ctx) => {
        if (!queue.current) return;
        backS = returning ? backS + f.dt : 0;
        // The boat may have stopped right where its picture is taken from: leave it out.
        if (inTheWay && (returning ? backS < 0.35 : elapsed > 0.3))
          ctx.subMesh.group.visible = false;
      },
      'render.capture': (_f, ctx) => {
        const poi = queue.current;
        if (poi && own === 'wanted') {
          own = 'taken';
          keepBestShot(ctx.renderer.domElement, 0.5, 2);
          return;
        }
        if (!poi || captured) return;
        if (elapsed < REVEAL_STILL_CAPTURE_S && !finishing && !captureNow) return;
        captured = true;
        captureNow = false;
        if (!poi.def.reveal) return;
        stillTarget.copy(poi.position);
        const subjectY = revealStillSubjectY(ctx.rig.camera, stillTarget);
        // Copy the WebGL drawing buffer once in this task; JPEG encoding, contrast scoring and
        // storage run after the frame presents so a Retina readback never stacks on the render.
        const snap = snapshotCanvas(ctx.renderer.domElement, 1200);
        if (!snap) return;
        const frameStyle = ctx.progress.cosmetics.frame;
        const weight = poi.primary !== false ? 1.5 : 1;
        const siteId = ctx.contentLandmark;
        const siteName = ctx.discovery.siteName;
        const poiId = poi.id;
        const poiName = poi.name;
        const depthM = Math.max(0, -poi.position.y);
        window.setTimeout(() => {
          if (disposed) return;
          const image = canvasThumbnail(snap, 480, undefined, frameStyle, subjectY);
          keepBestShot(snap, subjectY, weight);
          if (!image) return;
          const result = ctx.photos.save({
            id: `reveal-${Date.now().toString(36)}-${poiId}`,
            image,
            framedReveal: true,
            siteId,
            siteName,
            poiId,
            poiName,
            at: new Date().toISOString(),
            depthM,
          });
          if (result.saved) {
            ctx.progress.award('photo', `${siteId}/${poiId}`);
            ctx.journal.refresh();
          }
        }, 0);
      },
    },
  };
}

/** One-shot copy of the WebGL drawing buffer onto a 2D canvas, scaled to at most `maxWidth`. */
function snapshotCanvas(source: HTMLCanvasElement, maxWidth: number): HTMLCanvasElement | null {
  if (source.width < 1 || source.height < 1) return null;
  const w = Math.min(maxWidth, source.width);
  const h = Math.max(1, Math.round((source.height * w) / source.width));
  const out = document.createElement('canvas');
  out.width = w;
  out.height = h;
  try {
    const ctx = out.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(source, 0, 0, source.width, source.height, 0, 0, w, h);
    return out;
  } catch {
    return null;
  }
}
