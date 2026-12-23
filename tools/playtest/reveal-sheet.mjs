// Fast reveal contact captures: one page per site, cycling every find through
// the real reveal flow, landscape and phone portrait in one pass.
// Usage: node tools/playtest/reveal-sheet.mjs <outDir> [site|site/poi ...]
//   --portrait=no  landscape only   --query=tier=medium  extra page parameters
//   --base=http://127.0.0.1:4930/  --jobs=3  --poses=<dir with <site>/pois.json to override>
// Writes <site>__<poi>.jpg and <site>__<poi>__p.jpg plus stats.json (draws, triangles).
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '@playwright/test';

const args = process.argv.slice(2);
const opt = (k, d) => args.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3) ?? d;
const base = opt('base', 'http://127.0.0.1:4930/');
const jobs = +opt('jobs', 3);
const settle = +opt('settle', 900);
// Degrees from the camera's bearing to the boat's: which side the lamps come from.
const query = opt('query', '');
const portrait = opt('portrait', 'yes') !== 'no';
const side = +opt('side', 38);
const pos = args.filter((a) => !a.startsWith('--'));
const out = pos.shift();
fs.mkdirSync(out, { recursive: true });
const root = 'data/landmarks';
const all = fs
  .readdirSync(root)
  .filter((d) => !d.startsWith('_') && fs.existsSync(path.join(root, d, 'pois.json')));
const want = new Map();
for (const s of pos.length ? pos : all) {
  const [site, poi] = s.split('/');
  const ids = JSON.parse(fs.readFileSync(path.join(root, site, 'pois.json'))).pois.map((p) => p.id);
  const list = want.get(site) ?? [];
  want.set(site, poi ? [...list, ...ids.filter((i) => i === poi || i.endsWith(poi))] : ids);
}
const statsPath = path.join(out, 'stats.json');
const stats = fs.existsSync(statsPath) ? JSON.parse(fs.readFileSync(statsPath)) : {};
// Split long sites so the three browsers stay evenly loaded.
const queue = [...want]
  .flatMap(([site, ids]) => {
    const n = Math.ceil(ids.length / 3);
    const size = Math.ceil(ids.length / n);
    return Array.from({ length: n }, (_, i) => [site, ids.slice(i * size, (i + 1) * size)]);
  })
  .sort((a, b) => b[1].length - a[1].length);
async function worker() {
  const browser = await chromium.launch({
    args: [
      '--ignore-gpu-blocklist',
      '--use-angle=vulkan',
      '--enable-features=Vulkan',
      '--disable-vulkan-surface',
    ],
  });
  for (let job; (job = queue.shift());) {
    const [site, ids] = job;
    const page = await browser.newPage({
      viewport: { width: 1280, height: 720 },
      reducedMotion: 'reduce',
    });
    page.on('pageerror', (e) => console.log(site, 'ERR', String(e).slice(0, 300)));
    page.on('console', (m) => {
      if (/\[props\]|shader|THREE/i.test(m.text())) console.log(site, m.text().slice(0, 400));
    });
    try {
      await page.goto(`${base}?mission=${site}&skipBriefing=1${query && '&' + query}`);
      await page.waitForFunction(
        () => window.__game?.props?.loaded && window.__game.discovery?.pois?.length,
        null,
        { timeout: 40000 },
      );
      await page.waitForTimeout(400);
      for (const id of ids) {
        await page.setViewportSize({ width: 1280, height: 720 });
        // Bring the boat to where a player scans from: near, and off to one side of the camera.
        await page.evaluate(
          ([landmarkId, poiId, side]) => {
            const g = window.__game;
            const poi = g.discovery.pois.find((p) => p.id === poiId);
            const r = poi.def.reveal ?? {};
            const d = Math.min(75, Math.max(55, (r.distance_m ?? 25) * 0.9));
            const a = (((r.azimuth_deg ?? 0) + side) * Math.PI) / 180;
            const [ox, , oz] = r.target_offset ?? [0, 0, 0];
            const x = poi.position.x + ox + Math.sin(a) * d;
            const z = poi.position.z + oz + Math.cos(a) * d;
            const y = Math.max(poi.position.y + 9, g.terrain.sampleHeight(x, z) + 9);
            g.sub.reset(x, y, z, Math.atan2(poi.position.x + ox - x, -(poi.position.z + oz - z)));
            g.bus.emit('scan:complete', { landmarkId, poiId });
          },
          [site, id, side],
        );
        await page
          .locator(`.discovery-reveal[data-poi="${id}"]`)
          .waitFor({ state: 'visible', timeout: 30000 });
        await page.waitForTimeout(settle);
        await page.screenshot({ path: `${out}/${site}__${id}.jpg`, quality: 88 });
        stats[`${site}/${id}`] = await page.evaluate(() => {
          const p = window.__game.perf;
          return { draws: p?.drawCalls ?? p?.calls, tris: p?.triangles };
        });
        if (portrait) {
          await page.setViewportSize({ width: 390, height: 844 });
          await page.waitForTimeout(500);
          await page.screenshot({ path: `${out}/${site}__${id}__p.jpg`, quality: 88 });
        }
        await page.waitForTimeout(150);
        await page.keyboard.press('Enter');
        await page
          .locator(`.discovery-reveal[data-poi="${id}"]`)
          .waitFor({ state: 'hidden', timeout: 15000 });
        fs.writeFileSync(statsPath, JSON.stringify(stats, null, 1));
        console.log(site, id, JSON.stringify(stats[`${site}/${id}`]));
      }
    } catch (e) {
      console.log(site, 'FAIL', String(e).slice(0, 300));
    }
    await page.close();
  }
  await browser.close();
}
await Promise.all(Array.from({ length: Math.min(jobs, queue.length) }, worker));
fs.writeFileSync(statsPath, JSON.stringify(stats, null, 1));
