// First-visit UX audit: buttons and words on the first screen, HUD hidden in the fall, Finish dive placement.
// Usage: node tools/playtest/first-visit-audit.mjs <out.json> [baseUrl]
import { createRequire } from 'node:module';
import { DIVE_BUTTON, lineReady, rideFall } from './enter-dive.mjs';
import { writeFileSync } from 'node:fs';

const require = createRequire(new URL('../../package.json', import.meta.url));
const { chromium } = require('@playwright/test');

const [outFile, BASE_RAW = 'http://127.0.0.1:4941/'] = process.argv.slice(2);
const BASE = BASE_RAW.replace(/\/?$/, '/');
const viewports = [
  { w: 390, h: 844, touch: true, label: '390x844' },
  { w: 844, h: 390, touch: true, label: '844x390' },
  { w: 1280, h: 720, touch: false, label: '1280x720' },
];

const overlap = (a, b) =>
  a &&
  b &&
  a.width > 0 &&
  b.width > 0 &&
  a.x < b.x + b.width &&
  b.x < a.x + a.width &&
  a.y < b.y + b.height &&
  b.y < a.y + a.height;

const wordCount = (text) => text.trim().split(/\s+/).filter(Boolean).length;

async function measureViewport(browser, { w, h, touch, label }) {
  const ctx = await browser.newContext({
    viewport: { width: w, height: h },
    hasTouch: touch,
    isMobile: touch,
  });
  const page = await ctx.newPage();
  await page.goto(BASE, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.evaluate(() => {
    localStorage.clear();
    sessionStorage.clear();
  });
  await page.reload({ waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gameReady === true, null, { timeout: 120000 });
  await lineReady(page);

  // Only what can be read without scrolling: the menu is quiet, the dive button is not.
  const onScreen = await page.evaluate(() => {
    const seen = (el) => {
      const r = el.getBoundingClientRect();
      return (
        r.width > 0 &&
        r.bottom > 0 &&
        r.top < innerHeight &&
        el.checkVisibility({ opacityProperty: true, visibilityProperty: true })
      );
    };
    return {
      dive: [...document.querySelectorAll('.line-dive')].filter(seen).length,
      text: [...document.querySelectorAll('.line h1, .line p, .line-dive')]
        .filter(seen)
        .map((el) => el.innerText)
        .join(' '),
    };
  });
  const diveButtons = onScreen.dive;
  const homeWords = wordCount(onScreen.text);
  const taps = 1;
  await page.locator(DIVE_BUTTON).click();
  await page.waitForFunction(() => document.body.dataset.descent === 'true');
  await page.waitForTimeout(1500);
  const hudInFall = await page.evaluate(() =>
    ['.sonar', '.hud-bar', '.hud', '.objectives-panel', '.tc-root'].some((sel) =>
      document.querySelector(sel)?.checkVisibility({ visibilityProperty: true }),
    ),
  );
  await rideFall(page, { skip: true });

  // Finish dive overlaps (same session after the direct path dive)
  await page.waitForFunction(() => !!window.__game?.missionRouter?.finishButton, null, {
    timeout: 30000,
  });
  await page.evaluate(() => {
    const router = window.__game.missionRouter;
    const btn = router.finishButton;
    btn.hidden = false;
    const bar = document.querySelector('.hud-bar');
    if (bar && !bar.contains(btn)) bar.append(btn);
  });
  const finishOverlap = await page.evaluate(() => {
    const finish = document.querySelector('.hud-surface')?.getBoundingClientRect();
    if (!finish) return { ok: false, hits: ['missing'] };
    const peers = [
      ...document.querySelectorAll(
        '.hud-bar button, .tc-btn-ping, .tc-stick, .tc-root button, .sonar',
      ),
    ];
    const hits = [];
    for (const el of peers) {
      if (el.classList.contains('hud-surface')) continue;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      if (s.display === 'none' || s.visibility === 'hidden' || r.width < 1) continue;
      if (
        finish.x < r.x + r.width &&
        r.x < finish.x + finish.width &&
        finish.y < r.y + r.height &&
        r.y < finish.y + finish.height
      )
        hits.push(el.className || el.tagName);
    }
    return { ok: hits.length === 0, hits };
  });

  await ctx.close();
  return {
    viewport: label,
    diveButtons,
    homeWords,
    tapsDirectPath: taps,
    hudInFall,
    finishOverlap,
  };
}

const browser = await chromium.launch();
const results = [];
for (const vp of viewports) results.push(await measureViewport(browser, vp));
await browser.close();
const report = { base: BASE, results };
if (outFile) writeFileSync(outFile, JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
process.exit(
  results.every(
    (r) => r.diveButtons === 1 && r.homeWords <= 60 && !r.hudInFall && r.finishOverlap.ok,
  )
    ? 0
    : 1,
);
