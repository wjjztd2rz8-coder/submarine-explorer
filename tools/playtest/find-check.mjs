// Every find as the player meets it: the "Hold E" mark on the subject, then the find picture.
// Usage: node tools/playtest/find-check.mjs <outDir> [site|site/poi ...] [--base=URL] [--no-phone] [--no-mark]
// Writes <site>__<poi>__mark.jpg, <site>__<poi>.jpg, <site>__<poi>__p.jpg (phone) and stats.json, then
// `python3 tools/playtest/find-sheet.py <outDir> <out.jpg> <site> ...` puts them on a contact sheet.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))(
  '@playwright/test',
);

const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'http://127.0.0.1:4951/';
const phone = !args.includes('--no-phone');
const mark = !args.includes('--no-mark');
const [out, ...asked] = args.filter((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });
const root = 'data/landmarks';
const sites = new Map();
for (const s of asked.length ? asked : fs.readdirSync(root).filter((d) => !/^_|json$/.test(d))) {
  const [site, poi] = s.split('/');
  const ids = JSON.parse(fs.readFileSync(path.join(root, site, 'pois.json'))).pois.map((p) => p.id);
  sites.set(site, [
    ...(sites.get(site) ?? []),
    ...(poi ? ids.filter((i) => i.endsWith(poi)) : ids),
  ]);
}
const statsPath = path.join(out, 'stats.json');
const stats = fs.existsSync(statsPath) ? JSON.parse(fs.readFileSync(statsPath)) : {};
const browser = await chromium.launch({
  args: [
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
  ],
});
// Three pages at once: most of the time is waiting, and a run stays near a minute.
const queue = [...sites];
const visit = async ([site, ids]) => {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  page.on('pageerror', (e) => console.log(site, 'ERR', String(e).slice(0, 300)));
  try {
    await page.goto(`${base}?mission=${site}&skipBriefing=1`);
    await page.waitForFunction(
      () => window.__game?.props?.loaded && window.__game.discovery?.pois?.length,
      null,
      { timeout: 60000 },
    );
    // A site's signature moment holds the finds back; this is about the finds.
    await page.evaluate(() => {
      const stage = window.__game.moment?.stage;
      if (!stage) return;
      Object.defineProperty(stage, 'skipped', { get: () => true, set() {} });
      Object.defineProperty(stage, 'holdFinds', { get: () => false, set() {} });
    });
    await page.waitForTimeout(900);
    for (const id of ids) {
      const s = (stats[`${site}/${id}`] = {});
      const name = `${out}/${site}__${id}`;
      await page.setViewportSize({ width: 1280, height: 720 });
      // Where a player records from: on the side the find is seen from, level with it, facing it.
      await page.evaluate((poiId) => {
        const g = window.__game;
        const poi = g.discovery.pois.find((p) => p.id === poiId);
        const at = poi.mark ?? poi.position;
        const a = ((poi.def.reveal?.azimuth_deg ?? 0) * Math.PI) / 180;
        const d = Math.min(38, poi.radius * 0.8);
        const [x, z] = [at.x + Math.sin(a) * d, at.z + Math.cos(a) * d];
        const y = Math.max(at.y + 3, g.terrain.sampleHeight(x, z) + 8);
        g.sub.reset(x, y, z, Math.atan2(at.x - x, -(at.z - z)));
        g.rig.resetView();
      }, id);
      await page.waitForTimeout(mark ? 900 : 300);
      if (mark) {
        await page.screenshot({ path: `${name}__mark.jpg`, quality: 85 });
        s.offered = await page.evaluate(() => window.__game.scanner.view.candidateId);
      }
      await page.evaluate(
        ([landmarkId, poiId]) =>
          window.__game.bus.emit('scan:complete', { landmarkId, poiId, firstTime: true }),
        [site, id],
      );
      const card = page.locator(`.discovery-reveal[data-poi="${id}"]`);
      await card.waitFor({ state: 'visible', timeout: 15000 });
      await page.waitForTimeout(1500);
      await page.screenshot({ path: `${name}.jpg`, quality: 85 });
      Object.assign(
        s,
        await page.evaluate(() => ({
          rect: window.__game.reveal.subjectRect(),
          framing: window.__game.reveal.framing,
        })),
      );
      if (phone) {
        await page.setViewportSize({ width: 390, height: 844 });
        await page.waitForTimeout(500);
        await page.screenshot({ path: `${name}__p.jpg`, quality: 85 });
      }
      await page.keyboard.press('Enter');
      await card.waitFor({ state: 'hidden', timeout: 15000 });
      fs.writeFileSync(statsPath, JSON.stringify(stats, null, 1));
    }
    console.log(site, 'ok');
  } catch (e) {
    console.log(site, 'FAIL', String(e).slice(0, 300));
  }
  await page.close();
};
const worker = async () => {
  for (let job; (job = queue.shift());) await visit(job);
};
await Promise.all([worker(), worker(), worker()]);
await browser.close();
