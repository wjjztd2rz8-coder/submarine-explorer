// The way down and the hand-over, with a player who will not keep their hands still.
// Usage: node tools/playtest/fall-check.mjs <outDir> <site> [site ...] [--base=URL] [--touch] [--quiet] [--moment]
// Writes a frame every 1.2 s on the way down and every 0.3 s around the hand-over, plus <site>.json with
// depth, camera and boat per frame. `--quiet` leaves the controls alone, to compare.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))(
  '@playwright/test',
);
const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'http://127.0.0.1:4951/';
const touch = args.includes('--touch');
const quiet = args.includes('--quiet');
const [out, ...sites] = args.filter((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: [
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
  ],
});
await Promise.all(
  sites.map(async (site) => {
    const context = await browser.newContext(
      touch
        ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 720 } },
    );
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log(site, 'ERR', String(e).slice(0, 200)));
    await page.goto(`${base}?mission=${site}${args.includes('--moment') ? '&moment=1' : ''}`);
    await page.waitForFunction(() => document.body.dataset.descent === 'true', null, {
      timeout: 60000,
    });
    await page.evaluate(() => {
      const log = (window.__fall = []);
      const from = performance.now();
      const step = () => {
        const g = window.__game;
        const falling = document.body.dataset.descent === 'true';
        const cam = g?.rig?.camera;
        const sub = g?.sub?.position;
        let at = null;
        if (cam && sub) {
          const v = sub.clone().project(cam);
          at = [v.x, v.y, cam.position.x, cam.position.y, cam.position.z].map((n) => +n.toFixed(3));
        }
        log.push({
          t: +((performance.now() - from) / 1000).toFixed(3),
          falling,
          depth: document.querySelector('.fall-depth strong')?.textContent ?? null,
          y: sub ? +sub.y.toFixed(2) : null,
          at,
          hud: falling ? null : getComputedStyle(document.querySelector('.hud-depth')).opacity,
          sonar: g?.ping?.age ?? null,
        });
        window.__fallTimer = requestAnimationFrame(step);
      };
      step();
    });
    let n = 0;
    const shot = () =>
      page.screenshot({ path: `${out}/${site}-${String(n++).padStart(2, '0')}.jpg`, quality: 80 });
    const start = Date.now();
    let landed = 0;
    let k = 0;
    while (
      Date.now() - start < 75000 &&
      !(landed && Date.now() - landed > (args.includes('--moment') ? 9000 : 2400))
    ) {
      const falling = await page.evaluate(() => document.body.dataset.descent === 'true');
      if (!falling && !landed) landed = Date.now();
      if (falling && !quiet) {
        const key = ['w', 'a', 'Space', 'ArrowLeft', 's', 'c'][k++ % 6];
        await page.keyboard.down(key);
        const w = page.viewportSize();
        await page.mouse.move(w.width / 2, w.height / 2);
        await page.mouse.down();
        await page.mouse.move(w.width / 2 + 200 * (k % 2 ? 1 : -1), w.height / 2 + 90);
        await page.mouse.wheel(0, 400);
        await page.mouse.up();
        await page.keyboard.up(key);
      }
      await shot();
      const sub = await page.evaluate(() => window.__fall.at(-1).y);
      await page.waitForTimeout(landed || sub !== null ? 250 : 1000);
    }
    const log = await page.evaluate(
      () => (cancelAnimationFrame(window.__fallTimer), window.__fall),
    );
    fs.writeFileSync(`${out}/${site}.json`, JSON.stringify(log));
    const end = log.findIndex((f) => !f.falling);
    const over = log.slice(end - 1);
    console.log(site, `fall ${log[end]?.t} s`, `shots ${n}`, JSON.stringify(over[1]));
    await context.close();
  }),
);
await browser.close();
