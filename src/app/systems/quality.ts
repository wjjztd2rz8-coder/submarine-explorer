/**
 * Quality tiers v2 at run time: `window.__game.perf` counters and
 * dynamic resolution.
 *
 * - `perf` reports the last frame's draw calls and triangles (post pass
 *   included, from `renderer.info` via the render system), the smoothed frame
 *   time, the tier and how it was chosen, and the current pixel ratio and
 *   resolution scale (pixel ratio / the tier's ceiling).
 * - Dynamic resolution (`core/Quality.ts` `DynamicResolution`) steps the pixel
 *   ratio down while frames run over budget and back up with headroom. It runs
 *   for every player, also with a tier chosen by hand: speed comes before
 *   sharpness. Only `?tier=` (measuring) keeps its ratio.
 *   `?dynres=1` forces it on and `?dynres=0` off.
 */

import { DynamicResolution, noteTooHeavy } from '../../core/Quality.js';
import type { GameContext, ShellContext } from '../context.js';
import type { GameSystem } from '../System.js';
import { screenRate } from '../../util/frameClock.js';
import { framePace } from '../../util/framePace.js';
import { drawnPixelRatio, sceneScale } from '../../render/sceneScale.js';

/** The live `window.__game.perf` shape. */
export interface PerfStats {
  readonly tier: GameContext['tier'];
  readonly tierSource: GameContext['quality']['source'];
  readonly drawCalls: number;
  readonly triangles: number;
  /** Smoothed real frame time (ms). */
  readonly frameMs: number;
  readonly pixelRatio: number;
  /** The tier's pixel ratio before any dynamic scaling. */
  readonly maxPixelRatio: number;
  /** `pixelRatio / maxPixelRatio`: 1 at full resolution. */
  readonly resolutionScale: number;
  readonly dynamicResolution: boolean;
  /** Something outside slows the page: a covered window or a battery saver, most likely. */
  readonly heldBack: boolean;
  /** Objects attached to the main scene, including hidden meshes and groups. */
  readonly sceneObjects: number;
  /** Live renderer allocations; useful for restart/reload soak comparisons. */
  readonly geometries: number;
  readonly textures: number;
}

/** This long without keeping up is no passing load. */
const TOO_HEAVY_S = 20;

/** Is dynamic resolution on for this dive? */
export function dynamicResolutionEnabled(
  param: string | null,
  source: GameContext['quality']['source'],
): boolean {
  if (param === '1') return true;
  if (param === '0') return false;
  return source !== 'url';
}

export function createQualitySystem(): GameSystem<
  ShellContext,
  { nowMs: number; frozen: boolean; resumeFrame?: boolean }
> {
  let dynres: DynamicResolution | null = null;
  let lastNowMs: number | null = null;
  let frameMs = 0;
  let strugglingS = 0;
  /** The ratio before frames became slow. */
  let goodRatio = 0;
  /** Decided after one frame, applied before the next is drawn. */
  let pending: number | null = null;
  return {
    name: 'quality',
    init(ctx) {
      const { renderer, config, quality, params } = ctx;
      const maxPixelRatio = renderer.getPixelRatio();
      sceneScale.value = 1;
      if (dynamicResolutionEnabled(params.get('dynres'), quality.source))
        dynres = new DynamicResolution(config.quality.dynamicResolution, maxPixelRatio);
      // The first seconds of a page are loading, not a measure of the picture's cost.
      dynres?.settle();
      const perf: PerfStats = {
        get tier() {
          return ctx.tier;
        },
        get tierSource() {
          return quality.source;
        },
        get drawCalls() {
          return ctx.renderStats.calls;
        },
        get triangles() {
          return ctx.renderStats.triangles;
        },
        get frameMs() {
          return frameMs;
        },
        get pixelRatio() {
          return drawnPixelRatio(renderer);
        },
        maxPixelRatio,
        get resolutionScale() {
          return drawnPixelRatio(renderer) / maxPixelRatio;
        },
        dynamicResolution: dynres !== null,
        get heldBack() {
          return framePace.held.verdict === 'held';
        },
        get sceneObjects() {
          let count = 0;
          ctx.scene.traverse(() => count++);
          return count;
        },
        get geometries() {
          return renderer.info.memory.geometries;
        },
        get textures() {
          return renderer.info.memory.textures;
        },
      };
      ctx.expose({ quality, perf });
    },
    frame: {
      'gate.shell': (_f, ctx) => {
        if (pending === null || !dynres) return;
        // Low draws the dive straight to the canvas; resizing that is safe only here, before a draw.
        if (ctx.atmoTier?.post === false) ctx.renderer.setPixelRatio(pending);
        else sceneScale.value = pending / dynres.maxRatio;
        pending = null;
        ctx.resize();
      },
      'late.perf': (f, ctx) => {
        const config = ctx.config.quality.dynamicResolution;
        const { held } = framePace;
        held.suspect = false;
        const ms = lastNowMs === null ? 0 : Math.min(250, f.nowMs - lastNowMs);
        lastNowMs = f.nowMs;
        // Exclude interrupted intervals; real stalls still count, with bounded influence.
        if (ctx.descent?.active) dynres?.settle();
        if (f.frozen && !f.resumeFrame && !document.hidden) dynres?.observe(ms);
        if (f.frozen || f.resumeFrame || document.hidden || !(ms > 0)) return;
        frameMs = frameMs ? frameMs + (ms - frameMs) * 0.1 : ms;
        // Building a site behind the fall says nothing about what the dive will cost.
        if (ctx.descent?.active) return dynres?.observe(ms);
        const over = dynres ? dynres.over : frameMs > config.budgetMs * config.overBudgetFactor;
        if (dynres && !over) goodRatio = dynres.pixelRatio;
        held.suspect = over;
        if (held.verdict === 'held') {
          // Neither a smaller picture nor fewer of them would help.
          framePace.release();
          strugglingS = 0;
          if (dynres && dynres.pixelRatio < goodRatio) pending = dynres.restore(goodRatio);
          return dynres?.observe(ms);
        }
        // Change nothing on slow frames until it is known whose fault they are.
        const beat = screenRate.intervalMs || 1000 / 60;
        if (over && ms > beat * 1.5 && held.verdict === null) return dynres?.observe(ms);
        pending = dynres?.update(ms) ?? pending;
        // Half rate only once every cheaper picture has been tried.
        framePace.learn(ms, dynres !== null && dynres.pixelRatio <= dynres.minRatio);
        if (ctx.quality.source !== 'auto') return;
        strugglingS = dynres?.struggling ? strugglingS + ms / 1000 : 0;
        // Lasting for days, so only what is certain: proven slow just now, in a window in use.
        if (strugglingS > TOO_HEAVY_S && held.verdict === 'free' && document.hasFocus())
          noteTooHeavy(ctx.tier);
      },
    },
  };
}
