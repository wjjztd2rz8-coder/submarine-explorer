// node dive.mjs <system|chromium|webkit> <label> <port> <site> <dive|covered|held|heavy|animal> : one scenario, the same in every browser.
// The build may call window.__moved(nowMs, dt, camera, steps, frozen) at the end of its frame; motion.py reads that.
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import * as pw from '@playwright/test';
const [browser, label, port, site, scenario] = process.argv.slice(2);
const HERE = `${process.cwd()}/.prof`;
const src = readFileSync('tools/playtest/mac-profile.mjs', 'utf8');
const cut = (n) => {
  const i = src.indexOf(`const ${n} = `);
  return src.slice(i, src.indexOf('\n};', i) + 3);
};
const cold = src.slice(
  src.indexOf('// Metal keeps built shaders'),
  src.indexOf('  });\nconst page'),
);

const drive = async (scenario) => {
  const M = window.__mp;
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f, ms = 1e9) => {
    const end = performance.now() + ms;
    while (!f() && performance.now() < end) await wait(50);
    return !!f();
  };
  const key = (t, code) =>
    document.body.dispatchEvent(
      new KeyboardEvent(t, { code, key: code.slice(-1).toLowerCase(), bubbles: true }),
    );
  M.errors = [];
  M.moved = [];
  M.state = [];
  M.long = [];
  if (globalThis.PerformanceObserver?.supportedEntryTypes?.includes('long-animation-frame'))
    new PerformanceObserver((l) => {
      for (const e of l.getEntries())
        M.long.push([
          Math.round(e.startTime),
          Math.round(e.duration),
          Math.round(e.blockingDuration),
          e.scripts.map(
            (x) =>
              `${Math.round(x.duration)} ms ${x.invoker} ${x.sourceFunctionName} ${x.sourceURL.split('/').pop()}`,
          ),
        ]);
    }).observe({ type: 'long-animation-frame' });
  window.__moved = (now, dt, camera, steps, frozen) => {
    try {
      const e = camera.matrixWorld.elements;
      const at = [e[8], e[9], e[10], e[12], e[13], e[14]];
      M.moved.push([now, performance.now(), dt, ...at, steps, +frozen]);
    } catch (e) {
      if (M.errors.length < 3) M.errors.push(`script: ${e.stack}`);
    }
  };
  for (const k of ['warn', 'error']) {
    const f = console[k];
    console[k] = (...a) => (M.errors.push(`${k}: ${a.join(' ').slice(0, 200)}`), f(...a));
  }
  window.addEventListener('error', (e) => {
    M.errors.push(`page: ${e.message} ${e.lineno}`);
    // A script that fails every frame spoils the run: stop at once.
    if (M.errors.length === 40) window.__out(JSON.stringify(M));
  });
  setInterval(() => {
    const p = window.__game?.perf;
    if (p)
      M.state.push([
        performance.now(),
        p.pixelRatio,
        p.heldBack ?? null,
        window.__framePace?.every ?? 1,
        window.__screenRate?.intervalMs ?? 0,
        window.__framePace?.held?.verdict ?? '',
        document.visibilityState,
      ]);
  }, 500);
  await until(() => window.__gameReady && document.body);
  if (scenario === 'dive') {
    await until(() => !document.querySelector('.line.is-title:not(.is-asking)'));
    document.querySelector('.line.is-asking .line-start')?.click();
    await until(() => document.querySelector('.line-dive:not(.line-start)')?.offsetParent);
    await wait(3000);
    M.click = performance.now();
    window.__mark('click');
    document.querySelector('.line-dive:not(.line-start)').click();
    await until(() => document.body.dataset.descent === 'true');
  }
  await until(() => window.__game?.sub && !document.body.dataset.descent);
  M.control = performance.now();
  window.__mark('control');
  const g = window.__game;
  if (scenario === 'dive') {
    await wait(4000);
    key('keydown', 'KeyW');
    await wait(3000);
    window.__mark('straight');
    await wait(20000);
    key('keydown', 'KeyD');
    await wait(2500);
    window.__mark('turn');
    await wait(20000);
    key('keyup', 'KeyD');
    key('keyup', 'KeyW');
  } else if (scenario === 'held') {
    // The rhythm macOS gives a covered window, without one: every second refresh, then every third.
    M.gpu = [];
    const probe = setInterval(() => (window.__probe = true), 250);
    await wait(8000);
    for (const [every, ms] of [
      [2, 18000],
      [3, 15000],
      [1, 20000],
    ]) {
      window.__mark(`every${every}`);
      window.__every = every;
      await wait(ms);
    }
    clearInterval(probe);
  } else if (scenario === 'heavy') {
    // A machine that really is slow: every drawn frame costs 24 ms more. Then not any longer.
    const moved = window.__moved;
    await wait(8000);
    window.__mark('every2');
    window.__moved = (...a) => {
      moved(...a);
      for (const end = performance.now() + 24; performance.now() < end;);
    };
    await wait(22000);
    window.__mark('every1');
    window.__moved = moved;
    await wait(15000);
  } else if (scenario === 'covered') {
    await wait(6000);
    window.__mark('cover');
    await window.__cover(true);
    await wait(50000);
    window.__mark('uncover');
    await window.__cover(false);
    await wait(20000);
  } else {
    await wait(6000);
    // Animals wait for the site's first find: say that one is done.
    const done = g.scanner.scannedThisDive;
    done.set ? done.set('test', true) : done.add('test');
    const card = () => document.querySelector('.animal-card:not([hidden]) .animal-card-btn');
    for (let i = 0; i < 6 && !card(); i++) {
      const t = g.scanner.getExtraTargets();
      const here = g.sub.position;
      const near = [...t].sort((a, b) => here.distanceTo(a.position) - here.distanceTo(b.position))[
        i % Math.max(1, t.length)
      ];
      (M.tried ??= []).push([t.length, near?.id]);
      if (!near) {
        await wait(1000);
        continue;
      }
      const { x, y, z } = near.position;
      g.sub.reset(x, y + 1, z + 7, 0);
      await wait(300);
      key('keydown', 'KeyE');
      await until(card, 7000);
      key('keyup', 'KeyE');
      await until(card, 1500);
    }
    M.card = document.querySelector('.animal-card')?.textContent;
    if (card()) {
      await wait(1500);
      for (const n of [1, 2]) {
        window.__mark(`open${n}`);
        if (n === 1) card().click();
        else g.closeUp.open(M.tried.at(-1)[1].slice('life:'.length));
        M[`shown${n}`] = await until(() => g.closeUp.covers, 6000);
        window.__mark(`shown${n}`);
        await wait(4000);
        window.__mark(`close${n}`);
        document.querySelector('.cv-close').click();
        await wait(3000);
        window.__mark(`after${n}`);
      }
    }
  }
  window.__mark('end');
  const p = g.perf;
  M.tooHeavy = localStorage.getItem('bathyline.tooHeavy');
  const gl = document.getElementById('viewport').getContext('webgl2');
  const x = gl.getExtension('WEBGL_debug_renderer_info');
  M.info = {
    renderer: gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER),
    ua: navigator.userAgent,
    dpr: devicePixelRatio,
    size: [innerWidth, innerHeight],
    isolated: crossOriginIsolated,
    sound: window.__peaks(),
    readout: document.querySelector('.fps-readout')?.textContent,
    perf: { tier: p.tier, ratio: p.pixelRatio, max: p.maxPixelRatio, draws: p.drawCalls },
  };
  // The game's own report, as the player would paste it.
  navigator.clipboard.writeText = (t) => ((M.report = t), Promise.resolve());
  document.querySelector('.fps-readout button')?.click();
  await wait(100);
  window.__out(JSON.stringify(M));
};

/** Hands every animation callback on only on each `__every`-th refresh, and times the graphics card now and then. */
const hold = () => {
  const real = window.requestAnimationFrame.bind(window);
  let queue = [];
  let n = 0;
  window.__every = 1;
  window.requestAnimationFrame = (cb) => queue.push(cb);
  const refresh = (ts) => {
    real(refresh);
    if (++n % window.__every || !queue.length) return;
    const now = queue;
    queue = [];
    const began = performance.now();
    for (const cb of now) cb(ts);
    if (!window.__probe) return;
    window.__probe = false;
    const js = performance.now() - began;
    const gl = document.getElementById('viewport').getContext('webgl2');
    const fence = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
    gl.flush();
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      const t = performance.now() - began;
      if (gl.getSyncParameter(fence, gl.SYNC_STATUS) !== gl.SIGNALED && t < 200)
        return setTimeout(() => port2.postMessage(0), 1);
      gl.deleteSync(fence);
      window.__mp.gpu?.push([began, js, t, window.__every]);
    };
    port2.postMessage(0);
  };
  real(refresh);
};

const system = browser === 'system';
const script = `(() => { if (window.top !== window) return;
localStorage.setItem('subexplorer.lastSite.v1', JSON.stringify({ missionId: '${site}' }));
${system ? `window.__out = (s) => webkit.messageHandlers.out.postMessage(s); window.__cover = (on) => window.__out(on ? 'cover' : 'uncover');` : ''}
${scenario === 'held' ? `(${hold})();` : ''}\n${cut('SILENCE')}\nSILENCE();\n${cut('INIT')}\nINIT({ gl: false, exp: '', black: false });
${scenario === 'dive' ? `(() => {${cold}})();` : ''}\n(${drive})('${scenario}');
})();`;
const url = `http://127.0.0.1:${port}/?fps=1${scenario === 'dive' ? '' : `&mission=${site}&poi=x`}`;
const out = `${HERE}/out/${label}.json`;
const app = `${HERE}/sys/Bathy.app`;
rmSync(out, { force: true });
if (system) {
  const js = `${HERE}/tmp/${label}.js`;
  writeFileSync(js, script);
  execFileSync('open', [
    '-n',
    '-W',
    '-a',
    app,
    '--args',
    url,
    js,
    out,
    '1470',
    '840',
    process.env.T ?? '110',
    scenario === 'covered' ? 'plain' : '',
  ]);
} else {
  const b = await pw[browser].launch({
    headless: false,
    // STOCK=1: treat a covered window as a browser of the player's own does.
    ...(process.env.STOCK
      ? {
          ignoreDefaultArgs: [
            '--disable-backgrounding-occluded-windows',
            '--disable-renderer-backgrounding',
            '--disable-background-timer-throttling',
          ],
        }
      : {}),
    args: browser === 'chromium' ? ['--mute-audio'] : [],
  });
  const context = await b.newContext({
    viewport: { width: 1470, height: 840 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  if (browser === 'chromium') {
    const cdp = await context.newCDPSession(page);
    const { windowId } = await cdp.send('Browser.getWindowForTarget');
    const left = +(process.env.LEFT ?? 1410);
    await cdp.send('Browser.setWindowBounds', { windowId, bounds: { left, top: 40 } });
    console.log(JSON.stringify((await cdp.send('Browser.getWindowForTarget')).bounds));
  }
  let cover;
  await context.exposeFunction('__cover', (on) => {
    if (on) cover = spawn(`${app}/Contents/MacOS/Bathy`, ['cover', '90'], { stdio: 'ignore' });
    else cover?.kill();
  });
  const done = new Promise((r) => void context.exposeFunction('__out', r));
  let told = 0;
  page.on('pageerror', (e) => told++ < 3 && console.log(e.stack.slice(0, 300)));
  await page.addInitScript(script);
  await page.goto(url);
  const data = await Promise.race([done, new Promise((r) => setTimeout(r, 130000, null))]);
  cover?.kill();
  if (data) writeFileSync(out, data);
  else
    console.log(
      'timeout',
      await page.evaluate(() => JSON.stringify([__mp.marks, __mp.errors, __mp.tried])),
    );
  await b.close();
}
console.log(label, existsSync(out) ? readFileSync(out, 'utf8').length : 'nothing');
process.exit(0);
