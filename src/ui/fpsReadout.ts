/**
 * `?fps=1`: a small frame-rate readout for playtests, top centre. Stays on for the tab, so it
 * survives moving between dives; `?fps=0` turns it off. "Hitches" counts frames over 50 ms.
 */
const KEY = 'bathyline.fps';

export function startFpsReadout(params: URLSearchParams): void {
  try {
    const asked = params.get('fps');
    if (asked !== null) sessionStorage.setItem(KEY, asked);
    if (sessionStorage.getItem(KEY) !== '1') return;
  } catch {
    if (params.get('fps') !== '1') return;
  }
  const box = document.createElement('div');
  box.setAttribute('aria-hidden', 'true');
  box.style.cssText =
    'position:fixed;top:max(6px,env(safe-area-inset-top));left:50%;transform:translateX(-50%);' +
    'z-index:9999;pointer-events:none;padding:2px 10px;border-radius:9px;background:#000a;' +
    'color:#fff;font:600 13px/1.5 system-ui,sans-serif;font-variant-numeric:tabular-nums;white-space:nowrap';
  document.body.append(box);
  let last = performance.now();
  let since = last;
  let frames = 0;
  let worst = 0;
  let hitches = 0;
  const tick = (now: number): void => {
    const ms = now - last;
    last = now;
    // A hidden tab stops drawing; that gap is not a hitch.
    if (ms < 2000) {
      frames++;
      worst = Math.max(worst, ms);
      if (ms > 50) hitches++;
    }
    if (now - since >= 1000) {
      box.textContent = `${Math.round((frames * 1000) / (now - since))} fps · slowest ${Math.round(worst)} ms · ${hitches} hitches`;
      since = now;
      frames = worst = 0;
    }
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}
