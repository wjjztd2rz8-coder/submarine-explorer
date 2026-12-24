// One dive as a weak machine would have it: slowed main thread, or software drawing.
// Usage: node tools/playtest/weak-machine.mjs <site> <cpuSlowdown> <url> [query] [width] [height] [drive s]
// Env: TOUR_SKIP_FALL=1; REPORT=1 prints the copied report; SOFTWARE=1 draws on the CPU (SwiftShader); PROFILE=file saves a CPU profile of the drive; SHOT=file.
// CPU throttling slows the page's main thread only: the graphics process and the card stay fast.
import { writeFileSync } from 'node:fs';
import { chromium } from '@playwright/test';
import { rideFall } from './enter-dive.mjs';

const [SITE, SLOW, BASE, QUERY = '', W = '1280', H = '720', DRIVE = '20'] = process.argv.slice(2);
const software = process.env.SOFTWARE === '1';
const browser = await chromium.launch({
  args: [
    '--mute-audio',
    ...(software
      ? ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist']
      : [
          '--ignore-gpu-blocklist',
          '--use-angle=vulkan',
          '--enable-features=Vulkan',
          '--disable-vulkan-surface',
        ]),
  ],
});
const page = await browser.newPage({
  viewport: { width: +W, height: +H },
  deviceScaleFactor: +(process.env.TOUR_DSF ?? 1),
});
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
// COVERED=1: every second refresh is withheld from the page, as macOS does to a covered window.
if (process.env.COVERED === '1')
  await page.addInitScript(() => {
    const real = window.requestAnimationFrame.bind(window);
    const from = performance.now();
    window.requestAnimationFrame = (run) =>
      real(function wait(now) {
        // Even through the fall, then slowed.
        const slowed = now - from > 9000 && window.__gameReady;
        if (slowed && Math.round((now * 60) / 1000) % 2) real(wait);
        else run(now);
      });
  });
await page.addInitScript(() => {
  const seen = (window.__weak = { gaps: [], steps: [], first: 0, control: 0 });
  for (const name of ['drawElements', 'drawArrays']) {
    const real = WebGL2RenderingContext.prototype[name];
    WebGL2RenderingContext.prototype[name] = function (...args) {
      seen.first ||= performance.now();
      seen.drew = true;
      return real.apply(this, args);
    };
  }
  let last = 0;
  let ratio;
  const tick = (now) => {
    requestAnimationFrame(tick);
    // Only refreshes with a new picture count.
    if (!seen.drew) return;
    seen.drew = false;
    const perf = window.__game?.perf;
    if (window.__game?.sub && window.__gameReady && !document.body.dataset.descent) {
      seen.control ||= now;
      seen.gaps.push([now, now - last]);
      if (perf && perf.pixelRatio !== ratio) {
        ratio = perf.pixelRatio;
        seen.steps.push(`${((now - seen.control) / 1000).toFixed(1)}s:${ratio}`);
      }
    }
    last = now;
  };
  requestAnimationFrame(tick);
});
const cdp = await page.context().newCDPSession(page);
if (+SLOW > 1) await cdp.send('Emulation.setCPUThrottlingRate', { rate: +SLOW });
await page.goto(`${BASE}?mission=${SITE}&fps=1${QUERY}`);
await rideFall(page, { skip: process.env.TOUR_SKIP_FALL === '1' });
if (process.env.PROFILE) {
  await page.waitForTimeout(3000);
  await cdp.send('Profiler.enable');
  await cdp.send('Profiler.setSamplingInterval', { interval: 500 });
  await cdp.send('Profiler.start');
}
// Steady diving: ahead, with a slow weave.
await page.keyboard.down('w');
for (let t = 0; t < +DRIVE; t += 4) {
  const key = (t / 4) % 2 ? 'a' : 'd';
  await page.keyboard.down(key);
  await page.waitForTimeout(1000);
  await page.keyboard.up(key);
  await page.waitForTimeout(3000);
}
if (process.env.PROFILE) {
  const { profile } = await cdp.send('Profiler.stop');
  writeFileSync(process.env.PROFILE, JSON.stringify(profile));
}
if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
const { seen, perf, reason } = await page.evaluate(() => ({
  seen: window.__weak,
  perf: {
    ...window.__game.perf,
    tier: window.__game.perf.tier,
    calls: window.__game.perf.drawCalls,
  },
  reason: window.__game.quality?.reason,
}));
let report = null;
if (process.env.REPORT === '1') {
  await page.evaluate(() => {
    navigator.clipboard.writeText = (said) => ((window.__said = said), Promise.resolve());
    document.querySelector('.fps-readout button').click();
  });
  report = await page.evaluate(() => window.__said);
}
const spread = (gaps) => {
  const s = gaps.map((g) => g[1]).sort((a, b) => a - b);
  const at = (q) => +(s[Math.floor(q * (s.length - 1))] ?? 0).toFixed(1);
  const over = (ms) => `${((100 * s.filter((g) => g > ms).length) / s.length).toFixed(1)}%`;
  const longest = s.slice(-3).reverse().map(Math.round);
  // Frames that took another number of 60 Hz refreshes than the one before: 0% is a steady rhythm.
  const beats = gaps.map((g) => Math.round((g[1] * 60) / 1000));
  const uneven = beats.filter((b, i) => i && b !== beats[i - 1]).length / beats.length;
  return {
    uneven: `${Math.round(100 * uneven)}%`,
    n: s.length,
    p50: at(0.5),
    p95: at(0.95),
    over20: over(20),
    over33: over(34),
    longest,
  };
};
const late = seen.gaps.filter(([t]) => t > seen.control + 5000);
console.log(
  JSON.stringify({
    site: SITE,
    slow: +SLOW,
    query: QUERY,
    software,
    tier: perf.tier,
    reason,
    firstS: +(seen.first / 1000).toFixed(1),
    controlS: +(seen.control / 1000).toFixed(1),
    all: spread(seen.gaps),
    after5s: spread(late),
    steps: seen.steps.join(' '),
    calls: perf.calls,
    errors,
  }),
);
if (report) console.log(report);
await browser.close();
