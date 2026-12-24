/**
 * `?fps=1`: a small frame-rate readout for playtests, top centre (bottom corner on the home screen,
 * clear of its menu). Stays on for the tab, so it survives moving between dives; `?fps=0` turns it
 * off. "Hitches" counts frames over 50 ms; the last one says how long it was, when and where.
 * "Copy report" puts on the clipboard the machine, the spread of frame times in the dive, how the
 * resolution moved, and every hitch with what the game and the graphics card were given to do in that
 * frame and the one before. Nothing in it says who is playing.
 */
import { doing } from '../util/doing.js';
import { screenRate } from '../util/frameClock.js';
import { framePace } from '../util/framePace.js';
import { FrameSpread } from '../util/frameSpread.js';

const KEY = 'bathyline.fps';
const HITCH_MS = 50;

/** What the player was doing, in a word. */
function place(): string {
  const { descent, appState } = document.body.dataset;
  if (!window.__gameReady && !descent) return 'loading';
  return descent ? 'falling' : (appState ?? 'dive');
}

/** Work handed to WebGL since the last frame. Counting costs one addition a call. */
interface Work {
  links: number;
  /** First draw with a program: where a Mac builds its pipeline. */
  firsts: number;
  uploadKb: number;
}

function countWork(): () => Work {
  const work: Work = { links: 0, firsts: 0, uploadKb: 0 };
  const gl = WebGL2RenderingContext.prototype;
  const drawn = new WeakSet<WebGLProgram>();
  let fresh = false;
  const before = (name: string, note: (args: unknown[]) => void): void => {
    const all = gl as unknown as Record<string, (...args: unknown[]) => unknown>;
    const real = all[name]!;
    all[name] = function (this: unknown, ...args: unknown[]): unknown {
      note(args);
      return real.apply(this, args);
    };
  };
  const size = (args: unknown[]): void => {
    for (const a of args) {
      const view = a as Partial<ArrayBufferView & HTMLImageElement> | null;
      if (view?.byteLength) work.uploadKb += view.byteLength / 1024;
      else if (view?.width && view.height) work.uploadKb += (view.width * view.height) / 256;
    }
  };
  before('linkProgram', () => work.links++);
  before('useProgram', ([program]) => {
    fresh = !!program && !drawn.has(program);
    if (fresh) drawn.add(program as WebGLProgram);
  });
  for (const name of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
    before(name, () => {
      if (fresh) work.firsts++;
      fresh = false;
    });
  for (const name of ['bufferData', 'bufferSubData', 'texImage2D', 'texSubImage2D'])
    before(name, size);
  return () => {
    const done = { ...work };
    work.links = work.firsts = work.uploadKb = 0;
    return done;
  };
}

interface Hitch {
  ms: number;
  /** Since the click on Dive; before that, since the page opened. */
  at: number;
  where: string;
  detail: string;
}

const MANY = 30;

/** One line per hitch; where there are many, one per run of them, and the long ones on their own. */
export function tell(hitches: readonly Hitch[]): string[] {
  const at = (h: Hitch): string => (h.at / 1000).toFixed(1);
  const one = (h: Hitch): string => `${at(h)}s ${Math.round(h.ms)}ms ${h.where}${h.detail}`;
  if (hitches.length <= MANY) return hitches.map(one);
  const runs: Hitch[][] = [];
  for (const h of hitches) {
    const run = runs.at(-1);
    const before = run?.at(-1);
    const joins = before && before.where === h.where && h.at - before.at < 1500;
    if (joins && h.ms < 250 && before.ms < 250) run!.push(h);
    else runs.push([h]);
  }
  const lines = runs.map((run) => {
    if (run.length === 1) return one(run[0]!);
    const longest = Math.round(Math.max(...run.map((h) => h.ms)));
    return `${at(run[0]!)}-${at(run.at(-1)!)}s ${run.length} up to ${longest}ms ${run[0]!.where}`;
  });
  return lines.length > MANY ? [...lines.slice(0, MANY), `and ${lines.length - MANY} more`] : lines;
}

/** The report: a few lines on the machine and the dive, then the hitches, short enough to paste in a chat. */
function report(
  hitches: readonly Hitch[],
  spread: FrameSpread,
  scales: readonly string[],
  unseen: number,
): string {
  const { perf, quality, renderer } = (window.__game ?? {}) as {
    perf?: Record<string, unknown>;
    quality?: { source: string; reason: string };
    renderer?: { getContext(): WebGL2RenderingContext };
  };
  const gl = renderer?.getContext();
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const card = gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string;
  const beat = screenRate.intervalMs;
  const { hardwareConcurrency: cores } = navigator;
  return [
    `Bathyline ${location.search || '/'} ${navigator.userAgent}`,
    `Machine: ${card || 'graphics card hidden'} · ${cores ? `${cores} cores` : 'cores hidden'} · ${innerWidth}x${innerHeight} @${devicePixelRatio} · screen ${beat ? `${Math.round(1000 / beat)} Hz` : 'rate unclear'}`,
    `Quality: ${perf?.tier} (${quality?.source === 'auto' ? `automatic: ${quality.reason}` : 'chosen'}) · resolution ${scales.join(', ') || perf?.pixelRatio} of ${perf?.maxPixelRatio}`,
    `Frames: ${spread.line(beat)}${perf?.heldBack ? ' · slowed from outside: is the window covered?' : ''}`,
    `${hitches.length} hitches over ${HITCH_MS} ms, timed from the click on Dive${unseen ? ` (left out: ${unseen} behind the still picture, where nothing moves)` : ''}`,
    ...tell(hitches),
  ].join('\n');
}

export function startFpsReadout(params: URLSearchParams): void {
  try {
    const asked = params.get('fps');
    if (asked !== null) sessionStorage.setItem(KEY, asked);
    if (sessionStorage.getItem(KEY) !== '1') return;
  } catch {
    if (params.get('fps') !== '1') return;
  }
  const box = document.createElement('div');
  box.className = 'fps-readout';
  box.setAttribute('aria-hidden', 'true');
  const text = document.createElement('span');
  const copy = document.createElement('button');
  copy.textContent = 'Copy report';
  copy.tabIndex = -1;
  box.append(text, copy);
  document.body.append(box);
  let last = performance.now();
  let since = last;
  let frames = 0;
  let worst = 0;
  const hitches: Hitch[] = [];
  const takeWork = countWork();
  let previous = takeWork();
  let ratio: unknown;
  let away = document.hidden;
  document.addEventListener('visibilitychange', () => (away = true));
  const spread = new FrameSpread();
  /** The resolution over the dive: "1.5, 1.25 from 12 s". */
  const scales: string[] = [];
  let scale: number | undefined;
  let controlAt = 0;
  let diveAt = 0;
  let lastHitchAt = 0;
  /** Long frames before the first picture or behind the still one: loading takes them on purpose. */
  let unseen = 0;
  let wasStill = true;
  copy.onclick = () => {
    const said = report(hitches, spread, scales, unseen);
    void navigator.clipboard.writeText(said).then(
      () => (copy.textContent = 'Copied'),
      () => window.prompt('Copy this', said),
    );
    window.setTimeout(() => (copy.textContent = 'Copy report'), 1500);
  };
  const tick = (refresh: number): void => {
    requestAnimationFrame(tick);
    screenRate.at(refresh);
    // At half rate only the refreshes that were drawn count.
    const now = framePace.every > 1 ? framePace.drawnAt : refresh;
    if (now <= last) return;
    const ms = now - last;
    last = now;
    const work = takeWork();
    const drawnAt = (window.__game?.perf as { pixelRatio?: number } | undefined)?.pixelRatio;
    // A hidden tab stops drawing; that gap is not a hitch.
    if (away) away = document.hidden;
    else {
      if (document.body.dataset.descent) diveAt ||= now;
      const still = place() === 'loading' || !!document.querySelector('.fall.is-still');
      const seen = !still && !wasStill;
      wasStill = still;
      frames++;
      worst = Math.max(worst, ms);
      if (place() === 'dive') {
        controlAt ||= now;
        spread.add(ms);
        if (drawnAt && drawnAt !== scale && scales.length < 20) {
          const from = Math.round((now - controlAt) / 1000);
          scales.push(`${+drawnAt.toFixed(2)}${scale ? ` from ${from} s` : ''}`);
          scale = drawnAt;
        }
      }
      if (ms > HITCH_MS && !seen) unseen++;
      else if (ms > HITCH_MS && hitches.length < 400) {
        lastHitchAt = now;
        const links = work.links + previous.links;
        const firsts = work.firsts + previous.firsts;
        const kb = Math.round(work.uploadKb + previous.uploadKb);
        const detail = [
          doing.now,
          firsts && `${firsts} first draws`,
          links && `${links} links`,
          kb > 100 && `${kb} KB up`,
          ratio !== drawnAt && `ratio ${ratio}>${drawnAt}`,
        ].filter(Boolean);
        hitches.push({
          ms,
          at: now - diveAt,
          where: place(),
          detail: detail.map((d) => ` · ${d}`).join(''),
        });
      }
    }
    previous = work;
    ratio = drawnAt;
    if (now - since >= 1000) {
      const latest = hitches.at(-1);
      const ago = latest
        ? ` · last ${Math.round(latest.ms)} ms, ${Math.round((now - lastHitchAt) / 1000)} s ago (${latest.where})`
        : '';
      const { length } = hitches;
      text.textContent = `${Math.round((frames * 1000) / (now - since))} fps · slowest ${Math.round(worst)} ms · ${length} ${length === 1 ? 'hitch' : 'hitches'}${ago}`;
      since = now;
      frames = worst = 0;
    }
  };
  requestAnimationFrame(tick);
}
