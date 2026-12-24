// Through one find: the music bus level (a steady test tone on the bus, so any step is ours) and where
// the key lamp stands while the camera is dragged round the picture.
// Usage: node tools/playtest/find-audio-light.mjs <outPrefix> <baseUrl> [record key] [site] [poi]
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const [OUT, BASE, KEY = 'e', SITE = 'titanic', POI = 'titanic-bow'] = process.argv.slice(2);
const browser = await chromium.launch({
  args: [
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
    '--autoplay-policy=no-user-gesture-required',
  ],
});
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
await page.goto(`${BASE}?mission=${SITE}&poi=${POI}`);
// Placed at the subject, so there is no fall to ride.
await page.waitForFunction(() => window.__gameReady === true && window.__game?.sub, null, {
  timeout: 40000,
});
await page.keyboard.press('q');
await page.keyboard.press('q');
await page.waitForTimeout(6000); // past the arrival ping's own dip
await page.evaluate(() => {
  const g = window.__game;
  const { engine } = g.audio;
  const { ctx } = engine;
  const tone = ctx.createOscillator();
  tone.frequency.value = 440;
  const level = ctx.createGain();
  level.gain.value = 0.2;
  tone.connect(level).connect(engine.bus('music'));
  tone.start();
  const tap = ctx.createAnalyser();
  tap.fftSize = 2048;
  engine.music.connect(tap);
  const buf = new Float32Array(2048);
  const log = (window.__log = []);
  const t0 = performance.now();
  setInterval(() => {
    tap.getFloatTimeDomainData(buf);
    log.push({
      t: +((performance.now() - t0) / 1000).toFixed(3),
      clock: +ctx.currentTime.toFixed(3),
      state: ctx.state,
      db: +(10 * Math.log10(buf.reduce((a, v) => a + v * v, 1e-12) / buf.length)).toFixed(2),
      find: !!g.discovery.reveal?.active,
      lamp: g.headlights.key.position.toArray().map((v) => +v.toFixed(3)),
    });
  }, 50);
});
await page.waitForTimeout(1500);
await page.keyboard.down(KEY);
await page.waitForFunction(() => window.__game.discovery.reveal?.active, null, { timeout: 12000 });
await page.keyboard.up(KEY);
await page.waitForTimeout(1800);
const mark = (name) => page.evaluate((n) => window.__log.push({ mark: n }), name);
await page.screenshot({ path: `${OUT}-light-a.png` });
await mark('drag');
await page.mouse.move(640, 260);
await page.mouse.down();
await page.mouse.move(980, 260, { steps: 14 });
await page.mouse.up();
await page.waitForTimeout(700);
await page.screenshot({ path: `${OUT}-light-b.png` });
await mark('dragged');
await page.waitForTimeout(2500);
await page.locator('.discovery-reveal button', { hasText: 'Continue' }).click();
await page.waitForTimeout(6500);
const log = await page.evaluate(() => window.__log);
await browser.close();
writeFileSync(`${OUT}-audio.json`, JSON.stringify(log));
const s = log.filter((x) => 't' in x);
const at = log.findIndex((x) => x.mark === 'drag');
const to = log.findIndex((x) => x.mark === 'dragged');
const lamps = log.slice(at, to).filter((x) => x.lamp);
let step = 0;
for (let i = 2; i < s.length; i++) step = Math.max(step, Math.abs(s[i].db - s[i - 2].db));
console.log(
  JSON.stringify({
    before: s[10].db,
    lowest: Math.min(...s.map((x) => x.db)),
    end: s.at(-1).db,
    largestChangeIn100ms: +step.toFixed(2),
    suspendedSamples: s.filter((x) => x.state !== 'running').length,
    clockStoodStillS: +(s.at(-1).t - s[0].t - (s.at(-1).clock - s[0].clock)).toFixed(2),
    lampMovedDuringDragM: +Math.max(
      ...lamps.map((x) => Math.hypot(...x.lamp.map((v, i) => v - lamps[0].lamp[i]))),
    ).toFixed(3),
  }),
);
