/**
 * `?fps=1`: a small frame-rate readout for playtests, top centre (bottom corner on the home screen,
 * clear of its menu). Stays on for the tab, so it survives moving between dives; `?fps=0` turns it
 * off. "Hitches" counts frames over 50 ms; the last one says how long it was, when and where.
 */
const KEY = 'bathyline.fps';
const HITCH_MS = 50;

/** What the player was doing, in a word. */
function place(): string {
  const { descent, appState } = document.body.dataset;
  if (!window.__gameReady && !descent) return 'loading';
  return descent ? 'falling' : (appState ?? 'dive');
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
  document.body.append(box);
  let last = performance.now();
  let since = last;
  let frames = 0;
  let worst = 0;
  let hitches = 0;
  let latest: { ms: number; at: number; where: string } | null = null;
  const tick = (now: number): void => {
    const ms = now - last;
    last = now;
    // A hidden tab stops drawing; that gap is not a hitch.
    if (ms < 2000) {
      frames++;
      worst = Math.max(worst, ms);
      if (ms > HITCH_MS) {
        hitches++;
        latest = { ms, at: now, where: place() };
      }
    }
    if (now - since >= 1000) {
      const ago = latest
        ? ` · last ${Math.round(latest.ms)} ms, ${Math.round((now - latest.at) / 1000)} s ago (${latest.where})`
        : '';
      box.textContent = `${Math.round((frames * 1000) / (now - since))} fps · slowest ${Math.round(worst)} ms · ${hitches} ${hitches === 1 ? 'hitch' : 'hitches'}${ago}`;
      since = now;
      frames = worst = 0;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
