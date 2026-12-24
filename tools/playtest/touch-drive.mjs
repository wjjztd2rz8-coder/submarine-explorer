// Phone playtest: a casual visitor plays a whole dive with ONLY real touch input (CDP).
// Usage: node tools/playtest/touch-drive.mjs <outDir> <width> <height> [siteId] [baseUrl] [maxSeconds]
//
// No siteId (or TOUCH_FROM_HOME=1): start on the front page and tap its primary Dive button.
// With a siteId: open `?mission=<site>`, as a shared link would. Either way the fall plays out first
// (TOUCH_SKIP_FALL=1 skips it).
// The player taps PING, steers to what answers with the stick, changes depth with the
// RISE/SINK slider, holds the same button when a find is offered, taps Continue
// on reveals, answers the completion banner (Keep exploring with TOUCH_FULL=1, which runs
// until everything at the site is found; Surface otherwise) and stops on the
// debrief or at the time cap. Prints one final JSON line.
// TOUCH_SHOTS=0 disables screenshots; TOUCH_LOG=1 logs guidance changes.
import { createRequire } from 'node:module';
import { DIVE_BUTTON, lineReady, rideFall } from './enter-dive.mjs';
import { mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { playerEyes, wordTurn } from './eyes.mjs';

const repoRoot = join(dirname(fileURLToPath(import.meta.url)), '../..');
const require = createRequire(join(repoRoot, 'package.json'));
const { chromium } = require('@playwright/test');

const [outDir, wArg, hArg, siteArg, baseArg, maxArg] = process.argv.slice(2);
const W = Number(wArg);
const H = Number(hArg);
const SITE = process.env.TOUCH_FROM_HOME === '1' ? '' : (siteArg ?? '');
const BASE = baseArg ?? 'http://127.0.0.1:4952/';
const MAX_S = Number(maxArg) > 0 ? Number(maxArg) : 300;
const FULL = process.env.TOUCH_FULL === '1';
const SHOTS = process.env.TOUCH_SHOTS !== '0';
const LOG = process.env.TOUCH_LOG === '1';
if (!outDir || !(W > 0) || !(H > 0)) {
  console.error('usage: node touch-drive.mjs <outDir> <width> <height> [siteId] [baseUrl] [sec]');
  process.exit(2);
}
mkdirSync(outDir, { recursive: true });

const browser = await chromium.launch({
  args: [
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
  ],
});
const ctx = await browser.newContext({
  viewport: { width: W, height: H },
  hasTouch: true,
  isMobile: true,
  deviceScaleFactor: 3,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
});
const page = await ctx.newPage();
const errs = [];
page.on('pageerror', (e) => errs.push(String(e).slice(0, 200)));
page.on('console', (m) => m.type() === 'error' && errs.push(m.text().slice(0, 200)));

const tag = SITE || 'home';
let shotN = 0;
const shot = async (name) => {
  if (!SHOTS) return;
  shotN += 1;
  await page
    .screenshot({
      path: join(outDir, `${tag}-${W}x${H}-${String(shotN).padStart(2, '0')}-${name}.png`),
    })
    .catch(() => {});
};

// ---- real touch via CDP -----------------------------------------------------
const cdp = await ctx.newCDPSession(page);
const points = new Map(); // finger id -> {id,x,y}
const sendTouch = (type, pts) =>
  cdp.send('Input.dispatchTouchEvent', {
    type,
    touchPoints: pts.map((p) => ({ id: p.id, x: p.x, y: p.y, radiusX: 4, radiusY: 4, force: 1 })),
  });
const addTouch = async (id, x, y) => {
  points.set(id, { id, x, y });
  await sendTouch('touchStart', [...points.values()]);
};
const moveTouch = async (id, x, y) => {
  const cur = points.get(id);
  if (!cur) return addTouch(id, x, y);
  if (Math.abs(cur.x - x) < 0.5 && Math.abs(cur.y - y) < 0.5) return;
  cur.x = x;
  cur.y = y;
  await sendTouch('touchMove', [...points.values()]);
};
const removeTouch = async (id) => {
  const p = points.get(id);
  if (!p) return;
  points.delete(id);
  await sendTouch('touchEnd', [p]);
};
const releaseAll = async () => {
  if (!points.size) return;
  const all = [...points.values()];
  points.clear();
  await sendTouch('touchEnd', all);
};
/** Tap the centre of a visible element with a real touch; false when it is not on screen. */
const tapEl = async (selector, text) => {
  const box = await page.evaluate(
    ([sel, txt]) => {
      const els = [...document.querySelectorAll(sel)].filter((e) => {
        const r = e.getBoundingClientRect();
        const s = getComputedStyle(e);
        return (
          r.width > 0 &&
          r.height > 0 &&
          s.visibility !== 'hidden' &&
          s.display !== 'none' &&
          !e.closest('[hidden]') &&
          (!txt || e.textContent.trim() === txt)
        );
      });
      const r = els[0]?.getBoundingClientRect();
      return r ? { x: r.x + r.width / 2, y: r.y + r.height / 2 } : null;
    },
    [selector, text ?? null],
  );
  if (!box) return false;
  await page.touchscreen.tap(box.x, box.y);
  return true;
};

// ---- open the game like a visitor -------------------------------------------
const startUrl = SITE
  ? new URL(`?mission=${encodeURIComponent(SITE)}`, BASE).href
  : new URL('./', BASE).href;
await page.goto(startUrl);
if (!SITE) {
  await lineReady(page);
  await page.waitForTimeout(1500);
  await shot('home');
  await tapEl(DIVE_BUTTON);
}
const fallS = await rideFall(page, { shot, skip: process.env.TOUCH_SKIP_FALL === '1' });
console.error(`[touch] fall ${fallS.toFixed(1)} s`);
await page.waitForFunction(() => window.__game?.scanner && window.__game?.mission, null, {
  timeout: 60000,
});
const site =
  SITE ||
  (await page.evaluate(() => new URL(location.href).searchParams.get('mission') || 'unknown'));
let touchShown = true;
try {
  await page.locator('.tc-root').waitFor({ state: 'visible', timeout: 20000 });
} catch {
  touchShown = false; // reported: a phone must get the on-screen controls without flags
}
await page.waitForTimeout(800);

// Control geometry once the touch layout has settled; re-read on demand.
const readGeometry = () =>
  page.evaluate(() => {
    const box = (sel) => {
      const el = document.querySelector(sel);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
    };
    return { stick: box('.tc-stick'), slider: box('.tc-slider'), ping: box('.tc-btn-ping') };
  });
const geometry = await readGeometry();
if (!geometry.stick || !geometry.ping) {
  console.log(
    JSON.stringify({ site, viewport: `${W}x${H}`, error: 'touch controls not laid out', errs }),
  );
  await browser.close();
  process.exit(1);
}
const STICK = {
  cx: geometry.stick.x + geometry.stick.w / 2,
  cy: geometry.stick.y + geometry.stick.h / 2,
  r: Math.max(18, geometry.stick.w * 0.42),
};
const SLIDER = geometry.slider
  ? {
      cx: geometry.slider.x + geometry.slider.w / 2,
      cy: geometry.slider.y + geometry.slider.h / 2,
      half: geometry.slider.h * 0.45,
    }
  : null;
const PING = { x: geometry.ping.x + geometry.ping.w / 2, y: geometry.ping.y + geometry.ping.h / 2 };
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));

// Finger 0: stick. Finger 2: slider. Finger 1: PING. A thumb each side, so stick + PING
// or slider + stick are the only pairs used together (never all three).
const setStick = async (nx, ny) => {
  if (nx === 0 && ny === 0) return removeTouch(0);
  const x = STICK.cx + clamp(nx, -1, 1) * STICK.r;
  const y = STICK.cy + clamp(ny, -1, 1) * STICK.r;
  if (!points.has(0)) await addTouch(0, STICK.cx, STICK.cy);
  await moveTouch(0, x, y);
};
const setSlider = async (n) => {
  // n > 0 rises, n < 0 sinks; null releases (the slider springs back to neutral).
  if (!SLIDER || n === null || Math.abs(n) < 0.15) return removeTouch(2);
  const y = SLIDER.cy - clamp(n, -1, 1) * SLIDER.half;
  if (!points.has(2)) await addTouch(2, SLIDER.cx, SLIDER.cy);
  await moveTouch(2, SLIDER.cx, y);
};
const tapPing = async () => {
  await setSlider(null);
  await addTouch(1, PING.x, PING.y);
  await page.waitForTimeout(60);
  await removeTouch(1);
};

// Key names a touch player must never see.
const KEY_RE =
  /\b(?:hold|press|tap) (?:[A-Z]|Space|Shift|Ctrl|Control|Enter|Esc|Tab|Alt)\b|\b(?:WASD|Spacebar|Ctrl|Shift|Esc)\b|\[[A-Z]\]|\bSpace to\b|\bEnter to\b|\barrow keys\b/;

const read = async () => ({ ...(await page.evaluate(playerEyes)), ...(await readPage()) });
const readPage = () =>
  page.evaluate((keySrc) => {
    const vis = (el) => {
      if (!el || el.hidden || el.closest('[hidden]')) return false;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return (
        r.width > 0 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.05
      );
    };
    const g = window.__game;
    let finds = 0;
    let total = 0;
    let primDone = 0;
    let primTotal = 0;
    try {
      const c = g.mission.counts();
      finds = c.completed;
      total = c.total;
      const p = g.mission.primaryCounts();
      primDone = p.completed;
      primTotal = p.total;
    } catch {}
    const slot = document.querySelector('.guidance-slot');
    const guide = vis(slot) ? slot.innerText.replace(/\s+/g, ' ').trim() : '';
    const pos = g?.sub?.position;
    const v = g?.scanner?.view;
    // Key names in any visible text (overlays, HUD, guidance).
    const keyHits = [];
    const re = new RegExp(keySrc);
    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    for (let n = walker.nextNode(); n; n = walker.nextNode()) {
      const t = n.textContent;
      if (!t || !re.test(t)) continue;
      const host = n.parentElement;
      if (host && vis(host) && !host.closest('script,style,[aria-hidden="true"]'))
        keyHits.push(t.trim().slice(0, 80));
    }
    return {
      w: innerWidth,
      h: innerHeight,
      reveal: vis(document.querySelector('.discovery-reveal')),
      allFound: !!document.querySelector('.obj-banner.is-done:not([hidden])'),
      banner: vis(document.querySelector('.obj-banner')),
      debrief: [...document.querySelectorAll('.debrief')].some(vis),
      skip: [...document.querySelectorAll('button')].some(
        (b) => b.textContent.trim() === 'Skip' && vis(b),
      ),
      guide,
      finds,
      total,
      primDone,
      primTotal,
      phase: v?.phase ?? 'idle',
      inRange: !!v?.objectiveInRange,
      px: pos?.x ?? null,
      py: pos?.y ?? null,
      pz: pos?.z ?? null,
      depth: typeof pos?.y === 'number' ? -pos.y : null,
      touchVisible: vis(document.querySelector('.tc-root')),
      keyHits,
    };
  }, KEY_RE.source);

// Layout audit during play: no two touch controls overlap, every tap target >= 40x40 CSS px.
const measureLayout = () =>
  page.evaluate(() => {
    const vis = (el) => {
      if (!el || el.hidden || el.closest('[hidden]')) return false;
      const r = el.getBoundingClientRect();
      const s = getComputedStyle(el);
      return r.width > 0 && s.display !== 'none' && s.visibility !== 'hidden';
    };
    const named = {
      stick: '.tc-stick',
      slider: '.tc-slider',
      ping: '.tc-btn-ping',
      lights: '.tc-btn-lights',
      sonarBtn: '.tc-btn-sonar',
      photo: '.tc-btn-photo',
      pause: '.tc-btn-pause',
      journal: '.hud-journal',
      finish: '.hud-surface',
      sonar: '.sonar',
    };
    const tappable = new Set(Object.keys(named).filter((k) => k !== 'sonar'));
    const boxes = {};
    for (const [k, sel] of Object.entries(named)) {
      const el = document.querySelector(sel);
      if (!vis(el)) continue;
      const r = el.getBoundingClientRect();
      boxes[k] = { x: r.x, y: r.y, w: r.width, h: r.height, el };
    }
    // The top bar's own readouts (everything in .hud-bar that is not one of its buttons).
    const bar = document.querySelector('.hud-bar');
    if (vis(bar)) {
      for (const [i, child] of [...bar.children].entries()) {
        if (!vis(child) || child.matches('button')) continue;
        const r = child.getBoundingClientRect();
        boxes[`bar${i}`] = { x: r.x, y: r.y, w: r.width, h: r.height, el: child };
      }
    }
    const overlaps = [];
    const keys = Object.keys(boxes);
    for (let i = 0; i < keys.length; i++)
      for (let j = i + 1; j < keys.length; j++) {
        const a = boxes[keys[i]];
        const b = boxes[keys[j]];
        if (a.el.contains(b.el) || b.el.contains(a.el)) continue;
        const ox = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
        const oy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
        if (ox > 0.5 && oy > 0.5)
          overlaps.push(`${keys[i]}~${keys[j]} ${ox.toFixed(0)}x${oy.toFixed(0)}`);
      }
    const small = keys
      .filter((k) => tappable.has(k) && (boxes[k].w < 40 || boxes[k].h < 40))
      .map((k) => `${k} ${boxes[k].w.toFixed(0)}x${boxes[k].h.toFixed(0)}`);
    const offscreen = keys
      .filter(
        (k) =>
          boxes[k].x < -0.5 ||
          boxes[k].y < -0.5 ||
          boxes[k].x + boxes[k].w > innerWidth + 0.5 ||
          boxes[k].y + boxes[k].h > innerHeight + 0.5,
      )
      .map((k) => k);
    return { seen: keys.filter((k) => !k.startsWith('bar')), overlaps, small, offscreen };
  });
const layouts = { start: await measureLayout(), finish: null };

/** What a thumb does for this frame of guidance. */
const decide = (s) => {
  const g = s.guide.toLowerCase();
  let turn = 0;
  let dy = 0;
  if (s.mx !== null) {
    turn = clamp(((s.mx - s.w / 2) / s.w) * 3.2, -1, 1);
    dy = (s.my - s.h / 2) / s.h;
  } else if (s.tick !== null) turn = Math.cos(s.tick) >= 0 ? 0.9 : -0.9;
  else turn = wordTurn(g) * 0.8;
  if (Math.abs(turn) < 0.08) turn = 0;
  // Depth: words first, then the answer's height on screen.
  let vert = null;
  if (/go up|slider up|rise\b/.test(g)) vert = 1;
  else if (/go down/.test(g)) vert = -1;
  else if (Math.abs(dy) > 0.2 && !s.recording) vert = dy < 0 ? 0.8 : -0.8;
  let thrust = s.recording ? 0 : Math.abs(turn) > 0.85 ? 0.45 : 1; // turn tighter when well off
  if (/seabed/.test(g) && vert !== -1) {
    vert = 1;
    thrust = 0.4;
  }
  return {
    turn: s.recording ? turn * 0.5 : turn,
    thrust,
    vert,
    ping: s.pingReady && s.mx === null && s.tick === null && !s.recording,
  };
};

await shot('start');
const t0 = Date.now();
const el = () => (Date.now() - t0) / 1000;
const keyHits = new Set();
let debriefAt = null;
let lastFinds = 0;
let lastFindAt = 0;
let anchor = null;
let anchorT = 0;
let longestStall = 0;
let stallWhere = '';
const offeredShot = new Set();
let lastGuide = '';
let layoutStayedTouch = touchShown;
let bannerAnswers = 0;
let lastKeyScan = -10;
let lastBucket = 0;
let s = await read();

while (el() < MAX_S) {
  s = await read();
  const now = el();
  if (now - lastKeyScan > 1.5) {
    lastKeyScan = now;
    for (const k of s.keyHits) keyHits.add(k);
  }
  if (s.debrief) {
    debriefAt = +now.toFixed(1);
    break;
  }
  if (s.finds > lastFinds) {
    lastFinds = s.finds;
    lastFindAt = now;
    if (LOG) console.error(`[${now.toFixed(0)}s] FIND ${s.finds}/${s.total}`);
    await shot(`find${s.finds}`);
  }
  if (Math.floor(now / 30) > lastBucket) {
    lastBucket = Math.floor(now / 30);
    await shot(`${lastBucket * 30}s`);
  }
  const overlay = s.reveal || s.banner;
  if (!overlay && !s.touchVisible) layoutStayedTouch = false;

  // Stall: the sub has not moved 4 m while nothing (scan, overlay) explains it.
  const busy = overlay || s.phase !== 'idle';
  if (busy || s.px === null) {
    anchor = null;
  } else if (!anchor) {
    anchor = { x: s.px, y: s.py, z: s.pz };
    anchorT = now;
  } else if (Math.hypot(s.px - anchor.x, s.py - anchor.y, s.pz - anchor.z) > 4) {
    anchor = { x: s.px, y: s.py, z: s.pz };
    anchorT = now;
  } else if (now - anchorT > longestStall) {
    longestStall = now - anchorT;
    stallWhere = `${now.toFixed(0)}s depth ${s.depth?.toFixed(0)} "${s.guide.slice(0, 70)}"`;
  }

  if (!layouts.finish && !overlay && (await page.locator('.hud-surface:visible').count()))
    layouts.finish = await measureLayout();
  if (s.reveal) {
    await releaseAll();
    await page.waitForTimeout(1500); // read the card a moment, like a person
    if (!(await tapEl('.discovery-reveal button', 'Continue')))
      await page.touchscreen.tap(W / 2, H * 0.75);
    await page.waitForTimeout(300);
    continue;
  }
  if (s.banner) {
    await releaseAll();
    await page.waitForTimeout(800);
    const label = FULL && !s.allFound ? 'keep' : 'surface';
    if (await tapEl(`.obj-banner .is-${label}`)) bannerAnswers += 1;
    if (LOG) console.error(`[${now.toFixed(0)}s] BANNER ${label}`);
    await page.waitForTimeout(400);
    continue;
  }
  if (s.skip && !points.size) {
    // Onboarding steps offer Skip; a visitor in a hurry taps it.
    await tapEl('button', 'Skip');
    await page.waitForTimeout(200);
  }
  const sig = s.guide.replace(/\d+/g, '#');
  if (LOG && sig !== lastGuide) {
    lastGuide = sig;
    console.error(
      `[${now.toFixed(0)}s] ${s.guide} | depth ${s.depth?.toFixed(0)} | ${s.finds}/${s.total}`,
    );
  }

  if (s.offered) {
    // Ping has become the hold button: keep a thumb on it.
    await removeTouch(0);
    await removeTouch(2);
    const before = await page.evaluate(() => window.__game.scanner.scannedThisDive.size);
    await addTouch(1, PING.x, PING.y);
    await page.waitForTimeout(500);
    if (!offeredShot.has(s.offered)) {
      offeredShot.add(s.offered);
      if (LOG) console.error(`[${now.toFixed(0)}s] OFFERED ${s.offered}`);
      await shot('hold');
    }
    // Until it is recorded or gone; every find takes its own press.
    await page
      .waitForFunction((f) => window.__game.scanner.scannedThisDive.size !== f, before, {
        timeout: 1500,
      })
      .catch(() => {});
    await removeTouch(1);
    continue;
  }

  const d = decide(s);
  if (process.env.TOUCH_DEBUG === '1' && Math.floor(now / 3) !== Math.floor((now - 0.3) / 3)) {
    const dbg = await page.evaluate(() => {
      const g = window.__game;
      const a = g?.input?.touchAxes ?? {};
      const p = g?.sub?.position;
      const v = g?.sub?.velocity;
      const h = g?.terrain?.sampleHeight?.(p.x, p.z);
      const q = p.clone();
      const n = p.clone();
      const hit = g?.props?.collide?.(q, g.effective?.submarine?.hullRadius ?? 3, n);
      const prop = hit ? `prop n ${n.x.toFixed(2)},${n.y.toFixed(2)},${n.z.toFixed(2)} ` : '';
      const rv = document.querySelector('.discovery-reveal');
      const rvs = rv
        ? `rv hidden=${rv.hidden} cls=${rv.className} op=${getComputedStyle(rv).opacity} disp=${getComputedStyle(rv).display} `
        : 'rv none ';
      const rig = `revealActive=${g?.reveal?.active} returning=${g?.rig?.revealReturning} `;
      return `${rvs}${rig}${prop}vel ${v?.x.toFixed(2)},${v?.y.toFixed(2)},${v?.z.toFixed(2)} floor ${h?.toFixed(1)} state ${g?.appState?.state ?? g?.appState} sim ${g?.sub?.simSpeed} axes t${a.throttle?.toFixed(2)} y${a.yaw?.toFixed(2)} b${a.ballast?.toFixed(2)} p${a.pitch?.toFixed(2)} pos ${p?.x.toFixed(0)},${p?.y.toFixed(1)},${p?.z.toFixed(0)}`;
    });
    console.error(`  dbg ${now.toFixed(0)}s ${dbg} decide ${JSON.stringify(d)}`);
  }
  if (d.ping) await tapPing();
  const mag = Math.hypot(d.turn, d.thrust);
  const k = mag > 1 ? 1 / mag : 1;
  // One thumb per side: the stick (left) and the slider (right) together.
  await setStick(d.turn * k, -d.thrust * k);
  await setSlider(d.vert);
  await page.waitForTimeout(250);
}

await releaseAll();
const timedOut = debriefAt === null;
await page.waitForTimeout(600);
await shot(timedOut ? 'end-timeout' : 'debrief');
const end = await read();
for (const k of end.keyHits) keyHits.add(k);
console.log(
  JSON.stringify({
    site,
    viewport: `${W}x${H}`,
    // Counts as they stood when the debrief opened (or at the time cap).
    finds: s.finds,
    total: s.total,
    primaries: `${s.primDone}/${s.primTotal}`,
    debrief: !timedOut,
    debriefAt,
    seconds: +el().toFixed(1),
    lastFindAt: +lastFindAt.toFixed(1),
    longestStall: +longestStall.toFixed(1),
    stallWhere: longestStall > 10 ? stallWhere : '',
    bannerAnswers,
    touchShown,
    layoutStayedTouch,
    lastGuide: timedOut ? s.guide : '',
    errors: errs.slice(0, 5),
    layout: layouts,
    keyNames: [...keyHits].slice(0, 8),
  }),
);
await browser.close();
