// Is the chase camera calm? Drives along the bottom and logs, per frame, where the boat is on screen
// and how the camera moves against it. Usage: node tools/playtest/camera-check.mjs <site> ... [--wall] [--base=URL]
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))(
  '@playwright/test',
);
const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'http://127.0.0.1:4951/';
const sites = args.filter((a) => !a.startsWith('--'));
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
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await page.goto(`${base}?mission=${site}&skipBriefing=1`);
    await page.waitForFunction(() => window.__game?.props?.loaded, null, { timeout: 60000 });
    await page.waitForTimeout(1500);
    if (args.includes('--wall')) {
      // The hard case: low, with the steepest ground nearby right behind the camera.
      await page.evaluate(() => {
        const { sub, terrain, rig } = window.__game;
        const h = (x, z) => terrain.sampleHeight(x, z);
        const { x: cx, z: cz } = sub.position;
        let best = { rise: -1 };
        for (let i = -20; i <= 20; i++)
          for (let j = -20; j <= 20; j++)
            for (let a = 0; a < 8; a++) {
              const [x, z] = [cx + i * 15, cz + j * 15];
              const [dx, dz] = [Math.sin((a * Math.PI) / 4), Math.cos((a * Math.PI) / 4)];
              const rise = h(x + dx * 25, z + dz * 25) - h(x, z);
              if (rise > best.rise && h(x + dx * 25, z + dz * 25) < -20)
                best = { rise, x, z, dx, dz };
            }
        sub.reset(best.x, h(best.x, best.z) + 5, best.z, Math.atan2(-best.dx, best.dz));
        rig.snap(sub.position, sub.yaw, sub.pitch);
      });
      await page.waitForTimeout(800);
    }
    await page.evaluate(() => {
      const log = (window.__cam = []);
      const step = (now) => {
        const { rig, sub, terrain } = window.__game;
        const c = rig.camera;
        const v = sub.position.clone().project(c);
        const o = c.position.clone().sub(sub.position);
        log.push({
          t: now / 1000,
          x: v.x,
          y: v.y,
          arm: o.length(),
          up: o.y,
          roll: c.matrixWorld.elements[1],
          over: c.position.y - terrain.sampleHeight(c.position.x, c.position.z),
        });
        requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    for (const [keys, ms] of [
      [[], 3000],
      [['w', 'c'], 7000],
      [['w', 'a'], 4000],
      [['w', 'd'], 4000],
      [['w', 'Space'], 3000],
      [['s'], 3000],
    ]) {
      for (const k of keys) await page.keyboard.down(k);
      await page.waitForTimeout(ms);
      for (const k of keys) await page.keyboard.up(k);
    }
    const log = await page.evaluate(() => window.__cam);
    const span = (k) => {
      const all = log.map((f) => f[k]);
      return [Math.min(...all), Math.max(...all)].map((n) => +n.toFixed(3));
    };
    // Reversals: the arm or height turning round within three frames is what the eye reads as jitter.
    let shakes = 0;
    let jump = 0;
    for (let i = 2; i < log.length; i++) {
      const [a, b] = [log[i - 1].arm - log[i - 2].arm, log[i].arm - log[i - 1].arm];
      if (a * b < 0 && Math.min(Math.abs(a), Math.abs(b)) > 0.03) shakes++;
      jump = Math.max(jump, Math.abs(b) / Math.max(0.008, log[i].t - log[i - 1].t));
    }
    const still = log.filter((f) => f.t - log[0].t < 2.8);
    const drift = Math.max(...still.map((f) => f.y)) - Math.min(...still.map((f) => f.y));
    console.log(site, {
      frames: log.length,
      x: span('x'),
      y: span('y'),
      arm: span('arm'),
      roll: span('roll'),
      over: span('over'),
      shakes,
      armSpeed: +jump.toFixed(1),
      idleDrift: +drift.toFixed(4),
    });
    await page.close();
  }),
);
await browser.close();
