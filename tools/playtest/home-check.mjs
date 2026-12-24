// The first page as it fills: a frame every 200 ms from load, then after choosing a site that
// needs another boat, and into a dive. Usage: node tools/playtest/home-check.mjs <outDir> [--base=URL] [--touch]
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))(
  '@playwright/test',
);
const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'http://127.0.0.1:4951/';
const out = args.find((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({
  args: [
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
  ],
});
const page = await browser.newPage(
  args.includes('--touch')
    ? { viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true }
    : { viewport: { width: 1280, height: 720 } },
);
page.on('pageerror', (e) => console.log('ERR', String(e).slice(0, 200)));
const film = async (name, seconds) => {
  const start = Date.now();
  for (let n = 0; Date.now() - start < seconds * 1000; n++) {
    await page.screenshot({
      path: `${out}/${name}-${String(n).padStart(2, '0')}.jpg`,
      quality: 80,
    });
    await page.waitForTimeout(Math.max(0, start + (n + 1) * 200 - Date.now()));
  }
};
await page.goto(base, { waitUntil: 'commit' });
await film('load', 8);
if (!args.includes('--touch')) {
  // Down to a place that needs a smaller boat, straight back up to see it swap, then dive there.
  await page.locator('.line-row', { hasText: 'Great Blue Hole' }).click();
  await film('there', 3);
  await page.keyboard.press('Home');
  await film('back', 6);
  await page.locator('.line-row', { hasText: 'Challenger Deep' }).click();
  await page.waitForTimeout(700);
  await page.locator('.line-row', { hasText: 'Challenger Deep' }).click();
  await film('dive', 7);
}
await browser.close();
