/**
 * `?fps=1`: a small frame-rate readout for playtests, top centre (bottom corner on the home screen,
 * clear of its menu). Stays on for the tab, so it survives moving between dives; `?fps=0` turns it
 * off. "Hitches" counts frames over 50 ms; the last one says how long it was, when and where.
 * "Copy report" puts every hitch on the clipboard, with what the game and the graphics card were given
 * to do in that frame and the one before.
 */
import { doing } from '../util/doing.js';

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
  at: number;
  where: string;
  detail: string;
}

/** The report: one header, one line per hitch, short enough to paste in a chat. */
function report(hitches: readonly Hitch[], frameMs: number): string {
  const { perf, renderer } = (window.__game ?? {}) as {
    perf?: Record<string, unknown>;
    renderer?: { getContext(): WebGL2RenderingContext };
  };
  const gl = renderer?.getContext();
  const info = gl?.getExtension('WEBGL_debug_renderer_info');
  const card = gl?.getParameter(info ? info.UNMASKED_RENDERER_WEBGL : gl.RENDERER) as string;
  return [
    `Bathyline ${location.search || '/'} ${navigator.userAgent}`,
    `${card} · ${innerWidth}x${innerHeight} @${devicePixelRatio} · tier ${perf?.tier} · ratio ${perf?.pixelRatio}/${perf?.maxPixelRatio} · screen ${Math.round(1000 / frameMs)} Hz`,
    `${hitches.length} hitches over ${HITCH_MS} ms`,
    ...hitches.map(
      (h) => `${(h.at / 1000).toFixed(1)}s ${Math.round(h.ms)}ms ${h.where}${h.detail}`,
    ),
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
  /** The quickest frames show the screen's own rate. */
  let fastest = 50;
  copy.onclick = () => {
    const said = report(hitches, fastest);
    void navigator.clipboard.writeText(said).then(
      () => (copy.textContent = 'Copied'),
      () => window.prompt('Copy this', said),
    );
    window.setTimeout(() => (copy.textContent = 'Copy report'), 1500);
  };
  const tick = (now: number): void => {
    const ms = now - last;
    last = now;
    const work = takeWork();
    const drawnAt = (window.__game?.perf as { pixelRatio?: number } | undefined)?.pixelRatio;
    // A hidden tab stops drawing; that gap is not a hitch.
    if (away) away = document.hidden;
    else {
      frames++;
      worst = Math.max(worst, ms);
      if (ms > 4) fastest += (Math.min(ms, fastest + 0.1) - fastest) * 0.05;
      if (ms > HITCH_MS && hitches.length < 400) {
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
          at: now,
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
        ? ` · last ${Math.round(latest.ms)} ms, ${Math.round((now - latest.at) / 1000)} s ago (${latest.where})`
        : '';
      const { length } = hitches;
      text.textContent = `${Math.round((frames * 1000) / (now - since))} fps · slowest ${Math.round(worst)} ms · ${length} ${length === 1 ? 'hitch' : 'hitches'}${ago}`;
      since = now;
      frames = worst = 0;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
