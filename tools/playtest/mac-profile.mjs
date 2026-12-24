// Where do a real machine's freezes come from? One dive, in one browser, with every slow frame explained.
// Usage: node tools/playtest/mac-profile.mjs --browser chromium|firefox|webkit --site titanic
//   [--from home|direct]   press Dive on the home page (default), or open ?mission=<site>&fps=1
//   [--url http://127.0.0.1:4971/]  [--play 30]  seconds of play after the fall
//   [--gl]      time every WebGL call and log first draws, links and uploads (costs a little itself)
//   [--trace]   Chromium only: a performance trace with the GPU process, summed per slow frame
//   [--keys]    ping twice and look round during play        [--exe path] an installed browser instead
//   [--cold]    make every shader new to the driver's cache, as on a player's first visit
//   [--price]   what each shader costs to link and to draw first, one at a time (use with --cold)
//   [--size 1470x840]  the window in CSS pixels, always at two device pixels each
//   [--twice]   the same dive a second time, with everything cached: two reports
//   [--exp a,b] sets window.__exp for experiment patches      [--black] sample the canvas every frame
//   [--ring] [--stripes]  pictures: the Hold E ring at a find; a ping at a scaled-down resolution
//   [--look]    ten seconds of slow drag at the site's --poi (bow), at the display's own rate
//   [--entry]   the resolution in the first 25 s after entering by address
//   [--steady]  Chromium: cost of a frame at the site's --poi (bow), uncapped, and what each part of it takes
//   [--headless]  Firefox stops drawing in a covered window; headless it draws, on the same GPU
//   [--sound-check]  only show that the browser is silent   [--shots]   pictures at points of interest                [--out dir] [--label name]
// Run without --gl and --trace first: that is the honest count. Then with, to learn the causes.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as pw from '@playwright/test';
import { DIVE_BUTTON, lineReady } from './enter-dive.mjs';

const args = process.argv.slice(2);
const flag = (k) => args.includes(`--${k}`);
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const BROWSER = opt('browser', 'chromium');
const SITE = opt('site', 'titanic');
const FROM = opt('from', 'home');
const URL_ = opt('url', 'http://127.0.0.1:4971/');
const PLAY_S = +opt('play', '30');
const OUT = opt('out', '.cache/mac-profile');
const EXP = opt('exp', '');
const EXTRA = opt('query', '');
const LABEL = opt(
  'label',
  [BROWSER, SITE, FROM, flag('gl') && 'gl', EXP].filter(Boolean).join('-'),
);
mkdirSync(OUT, { recursive: true });

const INIT = ({ gl, exp, black }) => {
  const w = window;
  w.__exp = new Set(exp ? exp.split(',') : []);
  const M = (w.__mp = {
    frames: [],
    marks: [],
    events: [],
    lum: [],
    ratios: [],
    seen: [],
    info: {},
  });
  const now = () => performance.now();
  w.__mark = (name) => M.marks.push([now(), name]);
  let cur = null;
  const fresh = () => ({ gl: 0, by: {}, raf: 0 });
  cur = fresh();
  const phase = () => {
    const { descent, appState } = document.body?.dataset ?? {};
    if (document.querySelector('.fall.is-still')) return 'still';
    if (descent) {
      const d = w.__game?.descent;
      return d && !d.covers ? 'fall-crossfade' : 'fall';
    }
    return appState === 'home' ? 'home' : w.__gameReady ? 'play' : 'loading';
  };
  const raf = w.requestAnimationFrame.bind(w);
  const canvasOf = () => document.getElementById('viewport');
  const tiny = black && new OffscreenCanvas(16, 9).getContext('2d', { willReadFrequently: true });
  w.requestAnimationFrame = (cb) =>
    raf((ts) => {
      const t0 = now();
      const n0 = cur.draws ?? 0;
      cb(ts);
      cur.raf += now() - t0;
      if (black && (cur.draws ?? 0) > n0 && canvasOf()) {
        tiny.drawImage(canvasOf(), 0, 0, 16, 9);
        const d = tiny.getImageData(0, 0, 16, 9).data;
        let s = 0;
        for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2];
        M.lum.push([Math.round(t0), +(s / (16 * 9 * 3)).toFixed(1), phase()]);
      }
    });
  let last = 0;
  const beat = (ts) => {
    const at = now();
    raf(beat);
    if (last) {
      cur.t = last;
      cur.gap = ts - last;
      cur.phase = phase();
      // What the game says it is busy with, in builds that tell.
      if (cur.gap > 25 && w.__doing) cur.doing = w.__doing.now;
      const ratio = w.__game?.perf?.pixelRatio;
      if (ratio && ratio !== M.ratios.at(-1)?.[1]) M.ratios.push([Math.round(ts), ratio]);
      const seen = `${document.visibilityState}${document.hasFocus() ? ' focused' : ''}`;
      if (seen !== M.seen.at(-1)?.[1]) M.seen.push([Math.round(ts), seen]);
      M.frames.push(cur);
    }
    cur = fresh();
    last = ts;
    // When the frame's work began, against the time the browser says it is.
    cur.late = at - ts;
  };
  raf(beat);
  const P = WebGL2RenderingContext.prototype;
  // Experiment `nowarm`: swallow the one-pixel warm-up draws, so nothing is built before it is seen.
  if (w.__exp.has('nowarm')) {
    let [on, dot] = [false, false];
    const wrap = (k, f) => {
      const g = P[k];
      P[k] = function (...a) {
        if (f(...a) !== false) return g.apply(this, a);
      };
    };
    wrap('enable', (c) => void (c === 3089 && (on = true)));
    wrap('disable', (c) => void (c === 3089 && (on = false)));
    wrap('scissor', (_x, _y, a, b) => void (dot = a === 1 && b === 1));
    for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced'])
      wrap(k, () => !(on && dot));
  }
  if (!gl) {
    if (black)
      for (const k of [
        'drawElements',
        'drawArrays',
        'drawElementsInstanced',
        'drawArraysInstanced',
      ]) {
        const f = P[k];
        P[k] = function (...a) {
          cur.draws = (cur.draws ?? 0) + 1;
          return f.apply(this, a);
        };
      }
    return;
  }
  const add = (k, d) => {
    cur.gl += d;
    const e = (cur.by[k] ??= [0, 0]);
    e[0]++;
    e[1] += d;
  };
  // Enough of the pipeline state to know a draw the driver has not seen before.
  let ids = 0;
  const id = new WeakMap();
  const idOf = (o) => (o ? (id.get(o) ?? (id.set(o, ++ids), ids)) : 0);
  const S = { prog: null, fb: null, rb: null, vao: null, en: new Set(), blend: '', mask: '' };
  const layouts = new Map();
  const lastState = new Map();
  const names = new WeakMap();
  const fbKind = new Map([[0, 'canvas']]);
  const seen = { program: new Set(), state: new Set() };
  const layout = () => layouts.get(idOf(S.vao)) ?? '';
  const size = (v) =>
    v?.byteLength ?? (v?.width ? v.width * v.height * 4 : typeof v === 'number' ? v : 0);
  const event = (kind, what, ms, bytes) =>
    M.events.push([+now().toFixed(1), kind, what, +ms.toFixed(2), bytes ?? 0]);
  const before = {
    useProgram: (_g, a) => (S.prog = a[0]),
    bindFramebuffer: (g, a) => a[0] !== g.READ_FRAMEBUFFER && (S.fb = a[1]),
    bindRenderbuffer: (_g, a) => (S.rb = a[1]),
    bindVertexArray: (_g, a) => (S.vao = a[0]),
    enable: (_g, a) => S.en.add(a[0]),
    disable: (_g, a) => S.en.delete(a[0]),
    blendFuncSeparate: (_g, a) => (S.blend = a.join()),
    blendFunc: (_g, a) => (S.blend = a.join()),
    colorMask: (_g, a) => (S.mask = a.join()),
    vertexAttribPointer: (_g, a) => layouts.set(idOf(S.vao), layout() + a.join() + ';'),
    vertexAttribDivisor: (_g, a) => layouts.set(idOf(S.vao), layout() + 'd' + a.join() + ';'),
    renderbufferStorageMultisample: (_g, a) => fbKind.set(idOf(S.fb), `ms${a[1]}:${a[2]}`),
    framebufferTexture2D: (_g, a) =>
      fbKind.set(idOf(S.fb), (fbKind.get(idOf(S.fb)) ?? '') + 'tex' + a[1]),
  };
  const skip = new Set(['getExtension', 'getContextAttributes', 'isContextLost']);
  for (const k of Object.getOwnPropertyNames(P)) {
    const d = Object.getOwnPropertyDescriptor(P, k);
    if (typeof d.value !== 'function' || k === 'constructor' || skip.has(k)) continue;
    const f = d.value;
    const pre = before[k];
    const isDraw = /^draw(Elements|Arrays|Range)/.test(k);
    const isLink = k === 'linkProgram';
    const isUpload =
      /^(tex(Sub)?Image|compressedTex|texStorage|buffer(Sub)?Data|generateMipmap|renderbufferStorage)/.test(
        k,
      );
    const isSync =
      /^(readPixels|finish|clientWaitSync|getSyncParameter|getProgram|getShader|getError|getActive|getUniformLocation|getBufferSubData|checkFramebuffer)/.test(
        k,
      );
    P[k] = function (...a) {
      pre?.(this, a);
      let first = null;
      let news = [];
      if (isDraw) {
        const p = idOf(S.prog);
        const cap = [3042, 2884, 2929, 2960].map((c) => +S.en.has(c)).join('');
        const st = [
          p,
          fbKind.get(idOf(S.fb)) ?? idOf(S.fb),
          cap,
          S.en.has(3042) ? S.blend : '',
          S.mask,
          layout(),
        ].join('|');
        if (!seen.program.has(p)) (seen.program.add(p), (first = 'firstProgram'));
        else if (!seen.state.has(st)) {
          // What is new against the program's last draw: target | caps | blend | mask | layout.
          const was = lastState.get(p).split('|');
          const now = st.split('|');
          first = 'firstState';
          news = now.map((v, i) => (v === was[i] ? '' : `${was[i]}>${v}`)).filter(Boolean);
        }
        lastState.set(p, st);
        seen.state.add(st);
      }
      const t = now();
      const r = f.apply(this, a);
      const ms = now() - t;
      add(isDraw ? 'draw' : k, ms);
      if (first) event(first, [names.get(S.prog) ?? '?', ...news].join(' '), ms);
      else if (isLink) {
        let nm = '?';
        try {
          const src = this.getShaderSource(this.getAttachedShaders(a[0])[1]) ?? '';
          nm = ((src.match(/#define SHADER_NAME (\w+)/) ?? [])[1] ?? '') + ` L${src.length}`;
        } catch {}
        names.set(a[0], nm);
        event('link', nm, ms);
      } else if (isUpload) {
        const bytes = k.startsWith('buffer') ? size(a[1]) : size(a.at(-1)) || size(a.at(-2));
        if (ms > 1 || bytes > 1e6) event(k, k.startsWith('renderb') ? a.join() : '', ms, bytes);
      } else if ((isSync && ms > 1) || ms > 4) event(k, '', ms);
      return r;
    };
  }
};

/** Somebody is using this machine: no test browser may make a sound. Flags where there are any, and this everywhere. */
const SILENCE = () => {
  const connect = AudioNode.prototype.connect;
  const mutes = new WeakMap();
  const heard = (window.__heard = []);
  AudioNode.prototype.connect = function (to, ...rest) {
    if (!(to instanceof AudioDestinationNode)) return connect.call(this, to, ...rest);
    const { context } = this;
    let mute = mutes.get(context);
    if (!mute) {
      mute = context.createGain();
      mute.gain.value = 0;
      Object.defineProperty(mute, 'gain', { value: { value: 0 } });
      connect.call(mute, context.destination);
      mutes.set(context, mute);
      if (!(context instanceof OfflineAudioContext)) {
        const [before, after] = [context.createAnalyser(), context.createAnalyser()];
        connect.call(mute, after);
        heard.push({ context, before, after });
      }
    }
    const tap = heard.find((h) => h.context === context);
    if (tap) connect.call(this, tap.before);
    connect.call(this, mute, ...rest.slice(0, 1));
    return to;
  };
  const play = HTMLMediaElement.prototype.play;
  HTMLMediaElement.prototype.play = function () {
    this.muted = true;
    this.volume = 0;
    return play.call(this);
  };
  window.__peaks = () =>
    heard.map(({ context, before, after }) => {
      const peak = (node) => {
        const d = new Float32Array(node.fftSize);
        node.getFloatTimeDomainData(d);
        return +d.reduce((m, v) => Math.max(m, Math.abs(v)), 0).toFixed(5);
      };
      return { state: context.state, played: peak(before), reachesSpeaker: peak(after) };
    });
};

const CHROMIUM_ARGS = [
  '--mute-audio',
  // Off the display's clock, frames come as fast as they can be made: their length is their cost.
  ...(flag('steady') ? ['--disable-gpu-vsync', '--disable-frame-rate-limit'] : []),
  ...(opt('angle') ? [`--use-angle=${opt('angle')}`] : []),
];
/** macOS naps an app nobody has touched for 30 s, down to some 10 fps: ask it not to, for this process only. */
const awake = () => {
  const file = resolve(OUT, 'webkit-awake.sh');
  const real = pw.webkit.executablePath();
  writeFileSync(file, `#!/bin/bash\nexec '${real}' "$@" -NSAppSleepDisabled YES\n`, {
    mode: 0o755,
  });
  return file;
};
const launch = {
  ...(BROWSER === 'webkit' && process.platform === 'darwin' ? { executablePath: awake() } : {}),
  headless: flag('headless'),
  ...(opt('exe') ? { executablePath: opt('exe') } : {}),
  // An ordinary Firefox speaks WebDriver BiDi, not Playwright's own protocol.
  ...(opt('exe') && BROWSER === 'firefox' ? { channel: 'moz-firefox' } : {}),
  ...(BROWSER === 'chromium' ? { args: CHROMIUM_ARGS } : {}),
  ...(BROWSER === 'firefox'
    ? {
        firefoxUserPrefs: {
          'media.volume_scale': '0.0',
          // Draw at full rate also when somebody else's window is in front.
          'layout.testing.top-level-always-active': true,
          'layout.throttled_frame_rate': 60,
          // Firefox draws through ANGLE on Metal or through macOS's OpenGL, and one build has been seen
          // doing either: `--angle-metal true|false` pins it. The first line of the report names it.
          ...(opt('angle-metal') ? { 'webgl.disable-angle': opt('angle-metal') !== 'true' } : {}),
        },
      }
    : {}),
};
const browser = await pw[BROWSER].launch(launch);
const context = await browser.newContext({
  viewport: {
    width: +(opt('size') ?? '1440x900').split('x')[0],
    height: +(opt('size') ?? '1440x900').split('x')[1],
  },
  deviceScaleFactor: 2,
});
if (flag('cold'))
  await context.addInitScript(() => {
    // Metal keeps built shaders per application, outside the browser profile. A constant no run has
    // used before, in code the compiler cannot drop, gives each shader a new key; it changes no pixel.
    // Kept for the second visit of --twice, which finds them built.
    const nonce = (localStorage.__nonce ??= (1e6 + Math.random() * 1e6).toFixed(3));
    const P = WebGL2RenderingContext.prototype;
    const source = P.shaderSource;
    const kinds = new WeakMap();
    const create = P.createShader;
    P.createShader = function (t) {
      const s = create.call(this, t);
      kinds.set(s, t);
      return s;
    };
    P.shaderSource = function (s, text) {
      const end = text.lastIndexOf('}');
      const out = text.match(/out (?:highp |mediump )?vec4 (\w+)/)?.[1];
      const extra =
        kinds.get(s) === this.VERTEX_SHADER
          ? `gl_Position.x += gl_Position.w > ${nonce}e9 ? 1.0 : 0.0;`
          : out && `${out}.r += gl_FragCoord.x < -${nonce} ? 1.0 : 0.0;`;
      source.call(this, s, extra ? `${text.slice(0, end)}${extra}\n}` : text);
    };
  });
const page = await context.newPage();
const errors = [];
page.on('pageerror', (e) => errors.push(String(e)));
page.on(
  'console',
  (m) => ['error', 'warning'].includes(m.type()) && errors.push(`${m.type()}: ${m.text()}`),
);
await context.addInitScript(SILENCE);
await page.addInitScript(INIT, { gl: flag('gl'), exp: EXP, black: flag('black') });
await page.addInitScript((id) => {
  localStorage.getItem('subexplorer.lastSite.v1') ??
    localStorage.setItem('subexplorer.lastSite.v1', JSON.stringify({ missionId: id }));
}, SITE);
const shot = (n) => flag('shots') && page.screenshot({ path: `${OUT}/${LABEL}-${n}.png` });
if (flag('price'))
  await page.addInitScript(() => {
    // getError waits for every command sent before it, so two of them round a call time that call alone.
    const P = WebGL2RenderingContext.prototype;
    const { linkProgram, useProgram, getError, getProgramParameter } = P;
    const list = (window.__price = []);
    const of = new WeakMap();
    let program = null;
    // Three tells every object just before it is drawn: that names who asked for a program.
    let asker = '';
    let game;
    Object.defineProperty(window, '__game', {
      configurable: true,
      get: () => game,
      set(g) {
        game = g;
        const base = Object.getPrototypeOf(Object.getPrototypeOf(g.scene));
        const path = (o) => {
          const names = [];
          for (let a = o; a && names.length < 4; a = a.parent) if (a.name) names.push(a.name);
          return `${o.type}${o.isInstancedMesh ? '(instanced)' : ''} ${names.join(' < ')}`;
        };
        base.onBeforeRender = function (_r, _s, _c, geometry, m) {
          if (!m) return; // The scene itself.
          const maps = Object.keys(m).filter((k) => m[k]?.isTexture);
          const flags = ['transparent', 'alphaTest', 'vertexColors', 'flatShading'].filter(
            (k) => m[k],
          );
          asker = `${path(this)} | ${m.type} "${m.name}" side ${m.side} ${flags.join(' ')} maps ${maps.join('+') || '-'} | attrs ${Object.keys(geometry.attributes).join('+')} | key ${String(m.customProgramCacheKey?.()).replace(/\s+/g, ' ').slice(0, 60)}`;
        };
        base.onBeforeShadow = function (_r, _o, _c, _sc, _g, m) {
          asker = `SHADOW ${path(this)} | ${m.type}`;
        };
      },
    });
    P.linkProgram = function (p) {
      const src = this.getShaderSource(this.getAttachedShaders(p)[1]) ?? '';
      const item = {
        name: src.match(/#define SHADER_NAME (\w+)/)?.[1] ?? '?',
        size: src.length,
        lit: /RE_Direct/.test(src),
        firstMs: [],
      };
      getError.call(this);
      const t = performance.now();
      linkProgram.call(this, p);
      getProgramParameter.call(this, p, this.LINK_STATUS);
      item.linkMs = performance.now() - t;
      of.set(p, item);
      list.push(item);
    };
    P.useProgram = function (p) {
      program = of.get(p) ?? null;
      return useProgram.call(this, p);
    };
    for (const k of [
      'drawElements',
      'drawArrays',
      'drawElementsInstanced',
      'drawArraysInstanced',
    ]) {
      const f = P[k];
      P[k] = function (...a) {
        // The first few draws with each: a second pipeline (other target, layout) shows as another high one.
        if (!program || program.firstMs.length >= 6) return f.apply(this, a);
        getError.call(this);
        const t = performance.now();
        f.apply(this, a);
        getError.call(this);
        program.firstMs.push(performance.now() - t);
        program.asker ??= asker;
        program.phase ??= document.body.dataset.descent ? 'fall' : document.body.dataset.appState;
      };
    }
  });
if (BROWSER === 'webkit')
  // Playwright's WebKit reports no movement with its mouse events, and the game looks round by that.
  await page.addInitScript(() => {
    for (const type of ['pointermove', 'mousemove']) {
      let last = null;
      window.addEventListener(
        type,
        (e) => {
          const [dx, dy] = last ? [e.clientX - last[0], e.clientY - last[1]] : [0, 0];
          last = [e.clientX, e.clientY];
          Object.defineProperties(e, { movementX: { value: dx }, movementY: { value: dy } });
        },
        true,
      );
    }
  });
let cdp;
if (flag('look') || flag('ring') || flag('stripes')) {
  await (flag('look') ? look() : flag('ring') ? ring() : stripes());
  await browser.close();
  process.exit(0);
}
if (flag('entry')) {
  await entry();
  await browser.close();
  process.exit(0);
}
if (flag('steady')) {
  await steady();
  await browser.close();
  process.exit(0);
}
let traceEvents = [];
const visits = flag('twice') ? ['', '-again'] : [''];
for (const visit of visits)
  try {
    errors.length = 0;
    if (FROM === 'home') {
      await page.goto(`${URL_}?fps=1${EXTRA}`);
      await lineReady(page);
      await page.waitForTimeout(3000);
    }
    if (flag('trace')) {
      cdp = await browser.newBrowserCDPSession();
      cdp.on('Tracing.dataCollected', (e) => (traceEvents = traceEvents.concat(e.value)));
      await cdp.send('Tracing.start', {
        transferMode: 'ReportEvents',
        traceConfig: {
          recordMode: 'recordAsMuchAsPossible',
          includedCategories: [
            'gpu',
            'disabled-by-default-gpu.service',
            'disabled-by-default-gpu',
            'toplevel',
            'devtools.timeline',
            'blink.user_timing',
            'v8',
            'disabled-by-default-v8.gc',
            'disabled-by-default-v8.cpu_profiler',
            'viz',
            'gpu.angle',
            'disabled-by-default-gpu.angle',
          ],
        },
      });
    }
    if (FROM === 'home') {
      // The dive the Line suggests is the site asked for: see the seeded last site.
      await page.evaluate(() => {
        window.__mp.click = performance.now();
        window.__mark('click');
        performance.mark('click');
      });
      await page.locator(DIVE_BUTTON).evaluate((b) => b.click());
    } else {
      await page.goto(`${URL_}?mission=${SITE}&fps=1${EXTRA}`, { waitUntil: 'commit' });
      await page.evaluate(() => (window.__mp.click = 0));
    }
    await page.waitForFunction(() => document.body.dataset.descent === 'true', null, {
      timeout: 60000,
    });
    if (flag('sound-check')) {
      await page.waitForTimeout(4000);
      const peaks = [];
      for (let i = 0; i < 12; i++) {
        peaks.push(await page.evaluate(() => window.__peaks()));
        await page.waitForTimeout(150);
      }
      const top = (k) => Math.max(0, ...peaks.flat().map((p) => p[k]));
      console.log(
        BROWSER,
        `sound: game plays ${top('played')}, reaches the speaker ${top('reachesSpeaker')}`,
        peaks
          .at(-1)
          .map((p) => p.state)
          .join(),
      );
      throw null;
    }
    if (flag('shots')) {
      const still = () => page.evaluate(() => !!document.querySelector('.fall.is-still'));
      await page.waitForTimeout(350);
      const before = await still();
      await shot('still');
      console.log(`picture of the still: still before ${before}, after ${await still()}`);
    }
    await page.waitForFunction(
      () => window.__gameReady && window.__game?.sub && !document.body.dataset.descent,
      null,
      { timeout: 120000 },
    );
    await page.evaluate(
      () => (
        (window.__mp.control = performance.now()),
        window.__mark('control'),
        performance.mark('control')
      ),
    );
    if (flag('price')) {
      const list = await page.evaluate(() => window.__price);
      writeFileSync(`${OUT}/${LABEL}.json`, JSON.stringify(list));
      const mid = (a) => [...a].sort((x, y) => x - y)[a.length >> 1] ?? 0;
      for (const lit of [true, false]) {
        const l = list.filter((x) => x.lit === lit);
        const first = l.map((x) => x.firstMs[0] ?? 0);
        const link = l.map((x) => x.linkMs);
        console.log(
          `${LABEL} ${lit ? 'lit' : 'other'} shaders ${l.length}: link median ${mid(link).toFixed(0)} worst ${Math.max(...link).toFixed(0)}; first draw median ${mid(first).toFixed(0)} worst ${Math.max(...first).toFixed(0)}; all ${[...link, ...first].reduce((a, b) => a + b, 0).toFixed(0)} ms`,
        );
      }
      const cost = (x) => x.linkMs + (x.firstMs[0] ?? 0);
      for (const x of [...list].sort((a, b) => cost(b) - cost(a)).slice(0, 26))
        console.log(
          `  ${(x.size / 1000).toFixed(0)} kB link ${x.linkMs.toFixed(0)} first ${(x.firstMs[0] ?? 0).toFixed(0)} ${x.name} [${x.phase}] ${x.asker}`,
        );
      throw null;
    }
    await shot('arrival');
    if (flag('keys')) {
      const mark = (n) => page.evaluate((m) => window.__mark(m), n);
      await page.waitForTimeout(6000);
      for (let i = 0; i < 2; i++) {
        await mark('ping');
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(5000);
      }
      await mark('look');
      await drag(Date.now() + 10000);
      await mark('look end');
      await page.waitForTimeout(Math.max(0, PLAY_S - 27) * 1000);
    } else await page.waitForTimeout(PLAY_S * 1000);
    await shot('end');
    const data = await page.evaluate(() => {
      const M = window.__mp;
      const gl = document.getElementById('viewport').getContext('webgl2');
      const x = gl.getExtension('WEBGL_debug_renderer_info');
      M.info.renderer = gl.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : gl.RENDERER);
      M.info.parallel = !!gl.getExtension('KHR_parallel_shader_compile');
      M.info.dpr = devicePixelRatio;
      M.info.isolated = crossOriginIsolated;
      M.info.sound = window.__peaks();
      const p = window.__game.perf;
      M.info.perf = p && {
        tier: p.tier,
        ratio: p.pixelRatio,
        max: p.maxPixelRatio,
        draws: p.drawCalls,
        tris: p.triangles,
        frameMs: p.frameMs,
      };
      M.info.readout = document.querySelector('.fps-readout')?.textContent;
      M.info.site = window.__game.meta?.id ?? location.search;
      M.info.net = performance
        .getEntriesByType('resource')
        .map((r) => [
          Math.round(r.startTime),
          Math.round(r.duration),
          r.transferSize,
          r.name.split('/').slice(-3).join('/'),
        ]);
      return M;
    });
    data.errors = [...errors];
    if (cdp) {
      const done = new Promise((r) => cdp.once('Tracing.tracingComplete', r));
      await cdp.send('Tracing.end');
      await done;
      writeFileSync(`${OUT}/${LABEL}-trace.json`, JSON.stringify(traceEvents));
    }
    writeFileSync(`${OUT}/${LABEL}${visit}.json`, JSON.stringify(data));
    report(data, LABEL + visit);
  } catch (e) {
    if (e) throw e;
  } finally {
    if (visit === visits.at(-1) || !(await page.title().catch(() => ''))) await browser.close();
  }

function report(d, label) {
  const from = d.click ?? 0;
  const fr = d.frames.filter((f) => f.t + f.gap >= from);
  console.log(`== ${label} == ${d.info.renderer} parallel=${d.info.parallel} dpr=${d.info.dpr}`);
  console.log(`${d.info.site} | ${JSON.stringify(d.info.perf)}`);
  console.log(`sound ${JSON.stringify(d.info.sound)}`);
  console.log(`readout: ${d.info.readout}`);
  console.log(
    `click to control ${((d.control - from) / 1000).toFixed(1)} s; errors ${d.errors.length} ${[...new Set(d.errors)].slice(0, 6).join(' | ').slice(0, 1200)}`,
  );
  const still = fr.filter((f) => f.phase === 'still');
  if (still.length)
    console.log(
      `still ${((still.at(-1).t + still.at(-1).gap - still[0].t) / 1000).toFixed(2)} s, from ${((still[0].t - from) / 1000).toFixed(2)} s`,
    );
  console.log(
    `ratio ${d.ratios.map(([t, r]) => `${((t - from) / 1000).toFixed(1)}s:${r}`).join(' ')}`,
  );
  console.log(
    `page ${d.seen.map(([t, v]) => `${((t - from) / 1000).toFixed(1)}s:${v}`).join(' ')}`,
  );
  for (const ph of ['loading', 'still', 'fall', 'fall-crossfade', 'play']) {
    const p = fr.filter((f) => f.phase === ph).map((f) => f.gap);
    if (!p.length) continue;
    const s = [...p].sort((a, b) => a - b);
    const lost = p.reduce((a, g) => a + (g > 25 ? g - 16.7 : 0), 0);
    console.log(
      `${ph.padEnd(15)} n=${p.length} p50=${s[s.length >> 1].toFixed(1)} p95=${s[Math.floor(s.length * 0.95)].toFixed(1)} max=${s.at(-1).toFixed(0)} >25:${p.filter((g) => g > 25).length} >50:${p.filter((g) => g > 50).length} lost=${lost.toFixed(0)}ms`,
    );
  }
  const slow = fr.filter((f) => f.phase !== 'still' && f.gap > (flag('gl') ? 25 : 33));
  for (const f of slow.slice(0, 70)) {
    const a = f.t;
    const b = f.t + f.gap;
    const mark = d.marks.filter((m) => m[0] <= b).at(-1)?.[1] ?? '';
    const by = Object.entries(f.by)
      .filter(([, v]) => v[1] > 1)
      .sort((x, y) => y[1][1] - x[1][1])
      .slice(0, 4)
      .map(([k, v]) => `${k}x${v[0]}=${v[1].toFixed(0)}`)
      .join(' ');
    const ev = d.events
      .filter((e) => e[0] >= a - 2 && e[0] <= b + 2)
      .slice(0, 7)
      .map((e) => `${e[1]}(${e[2]}${e[4] ? ' ' + (e[4] / 1e6).toFixed(1) + 'MB' : ''} ${e[3]}ms)`)
      .join(' ');
    console.log(
      `${((a - from) / 1000).toFixed(2).padStart(6)}s ${f.gap.toFixed(0).padStart(4)}ms ${f.phase} raf=${f.raf.toFixed(0)} gl=${f.gl.toFixed(0)} [${mark}] ${f.doing ?? ''} ${by} ${ev}`,
    );
  }
}

/** Frames off the display's clock: whole, under a ping, looking round, and with one part left out at a time. */
async function steady() {
  await page.addInitScript(() => {
    const P = WebGL2RenderingContext.prototype;
    const kinds = new WeakMap();
    let program = null;
    window.__skip = new Set();
    const link = P.linkProgram;
    P.linkProgram = function (p) {
      const src = this.getAttachedShaders(p)
        .map((s) => this.getShaderSource(s) ?? '')
        .join('');
      const has = (t) => src.includes(t);
      kinds.set(
        p,
        // The last pass first: it also has a uTexel.
        has('uRayStrength')
          ? 'composite'
          : has('uMurk')
            ? 'light'
            : has('uKnee') || has('uTexel') || has('uDir')
              ? 'bloom'
              : has('uRayStrength')
                ? 'composite'
                : has('tCloud')
                  ? 'cloud'
                  : 'scene',
      );
      return link.call(this, p);
    };
    const use = P.useProgram;
    P.useProgram = function (p) {
      program = p;
      return use.call(this, p);
    };
    for (const k of [
      'drawElements',
      'drawArrays',
      'drawElementsInstanced',
      'drawArraysInstanced',
    ]) {
      const f = P[k];
      P[k] = function (...a) {
        if (!window.__skip.has(kinds.get(program))) f.apply(this, a);
      };
    }
  });
  const poi = opt('poi', 'bow');
  await page.goto(`${URL_}?mission=${SITE}&poi=${opt('spawn', 'bow')}&dynres=0${EXTRA}`);
  if (opt('sample')) {
    // macOS `sample`: what the browser's GPU process was doing, for so many seconds from 3 s into the fall.
    await page.waitForTimeout(3000);
    const { execFileSync, spawn } = await import('node:child_process');
    const like = { chromium: 'type=gpu-process', firefox: 'gpu-helper', webkit: 'WebKit.GPU' }[
      BROWSER
    ];
    const root = process.env.PLAYWRIGHT_BROWSERS_PATH ?? '';
    const line = execFileSync('ps', ['axo', 'pid,command'], { encoding: 'utf8', maxBuffer: 1e8 })
      .split('\n')
      .find(
        (l) =>
          l.includes(like) &&
          (l.includes(root) || (opt('exe') && l.includes(opt('exe').split('.app')[0]))),
      );
    if (line)
      spawn(
        'sample',
        [line.trim().split(' ')[0], opt('sample'), '1', '-file', `${OUT}/${LABEL}-stacks.txt`],
        { stdio: 'ignore' },
      );
    else console.log('no GPU process found to sample');
  }
  await page.waitForFunction(() => window.__gameReady && window.__game?.sub, null, {
    timeout: 60000,
  });
  await beside();
  await page.waitForTimeout(9000);
  const cost = async (name, ms = 2500) => {
    const r = await page.evaluate(
      (ms) =>
        new Promise((done) => {
          const t0 = performance.now();
          let last = t0;
          const g = [];
          const f = () => {
            const t = performance.now();
            g.push(t - last);
            last = t;
            if (t - t0 < ms) requestAnimationFrame(f);
            else
              done({
                mean: (t - t0) / g.length,
                p95: g.sort((a, b) => a - b)[Math.floor(g.length * 0.95)],
              });
          };
          requestAnimationFrame(f);
        }),
      ms,
    );
    console.log(`${name.padEnd(28)} ${r.mean.toFixed(2)} ms a frame, p95 ${r.p95.toFixed(1)}`);
    return r.mean;
  };
  const info = await page.evaluate(() => {
    const { perf, renderer } = window.__game;
    return `${perf.tier} ratio ${perf.pixelRatio} canvas ${renderer.domElement.width}x${renderer.domElement.height} draws ${perf.drawCalls} tris ${perf.triangles} attrs ${JSON.stringify(renderer.getContext().getContextAttributes())}`;
  });
  console.log(`== steady ${LABEL} ${SITE}/${poi} == ${info}`);
  await cost('quiet');
  await page.keyboard.press('KeyE');
  await cost('ping', 2500);
  await page.waitForTimeout(6000);
  await page.mouse.move(400, 450);
  await page.mouse.down();
  const turning = cost('looking round', 2500);
  for (let i = 0; i < 60; i++) await page.mouse.move(400 + i * 12, 450 + 30 * Math.sin(i / 9));
  await turning;
  await page.mouse.up();
  await page.waitForTimeout(2500);
  await cost('quiet again');
  const without = async (name, on, off) => {
    await page.evaluate(on);
    await page.waitForTimeout(250);
    await cost(`  without ${name}`, 1500);
    await page.evaluate(off);
  };
  const skip = (k) => [`window.__skip.add('${k}')`, `window.__skip.delete('${k}')`];
  for (const k of ['light', 'bloom', 'composite', 'scene'])
    await without(
      { light: 'light shafts pass', composite: 'last pass', scene: 'the whole scene' }[k] ?? k,
      ...skip(k),
    );
  await without(
    'shadow redraw',
    () => {
      const key = window.__game.scene.getObjectByName('lampKey');
      Object.defineProperty(key.shadow, 'needsUpdate', {
        get: () => false,
        set() {},
        configurable: true,
      });
    },
    () => delete window.__game.scene.getObjectByName('lampKey').shadow.needsUpdate,
  );
  const names = await page.evaluate(() => {
    const top = window.__game.scene.children.filter((o) => {
      let n = 0;
      o.visible && o.traverseVisible((c) => (n += c.isMesh || c.isPoints ? 1 : 0));
      return n;
    });
    window.__top = top;
    return top.map((o, i) => o.name || `${o.type}#${i}`);
  });
  for (let i = 0; i < names.length; i++)
    await without(
      names[i],
      `(window.__m = __top[${i}].layers, __top[${i}].traverse((o) => { o.__l = o.layers.mask; o.layers.mask = 0; }))`,
      `__top[${i}].traverse((o) => { o.layers.mask = o.__l; })`,
    );
  await without(
    'half the pixels',
    '(__r = __game.renderer, __p = __r.getPixelRatio(), __r.setPixelRatio(__p / Math.SQRT2), dispatchEvent(new Event("resize")))',
    '(__r.setPixelRatio(__p), dispatchEvent(new Event("resize")))',
  );
  await cost('quiet at the end');
}

/** Looking round, as a player does: a slow drag, a full ten seconds. */
async function look() {
  await page.goto(`${URL_}?mission=${SITE}&poi=${opt('poi', 'bow')}&fps=1${EXTRA}`);
  await page.waitForFunction(() => window.__gameReady && window.__game?.sub, null, {
    timeout: 60000,
  });
  await beside();
  await page.waitForTimeout(9000);
  await page.evaluate(() => {
    window.__turned = 0;
    let last = null;
    const f = () => {
      const q = window.__game.rig.camera.quaternion;
      if (last) window.__turned += last.angleTo(q);
      last = q.clone();
      requestAnimationFrame(f);
    };
    f();
  });
  const part = async (name, ms, work) => {
    const t = await page.evaluate(() => ((window.__turned = 0), performance.now()));
    await work(Date.now() + ms);
    const r = await page.evaluate((t) => {
      const g = window.__mp.frames
        .filter((f) => f.t >= t)
        .map((f) => f.gap)
        .sort((a, b) => a - b);
      const at = (q) => g[Math.floor((g.length - 1) * q)].toFixed(1);
      const over = (ms) => g.filter((x) => x > ms).length;
      const { perf } = window.__game;
      // What the page did inside the longest gap, if it was a hitch.
      const w = window.__mp.frames.filter((f) => f.t >= t).sort((x, y) => y.gap - x.gap)[0];
      const did = window.__mp.events.filter((e) => e[0] > w.t - 20 && e[0] <= w.t + w.gap);
      const worst =
        w.gap > 40
          ? ` | longest gap starts ${((w.t - t) / 1000).toFixed(2)} s in: ${JSON.stringify(w)} events ${JSON.stringify(did)}`
          : '';
      return `n ${g.length} p50 ${at(0.5)} p95 ${at(0.95)} p99 ${at(0.99)} max ${at(1)} >20:${over(20)} >25:${over(25)} >50:${over(50)} | turned ${((window.__turned * 180) / Math.PI).toFixed(0)} deg | ratio ${perf.pixelRatio} draws ${perf.drawCalls}${worst}`;
    }, t);
    console.log(`${LABEL} ${name}: ${r}`);
  };
  const wait = (end) => page.waitForTimeout(end - Date.now());
  await part('still', 4000, wait);
  if (flag('key-first'))
    await part('first key', 2000, async (end) => {
      await page.keyboard.press('ShiftLeft');
      await wait(end);
    });
  await part('look round', 10000, drag);
  await part('ping', 5000, async (end) => {
    await page.keyboard.press('KeyE');
    await wait(end);
  });
  await shot('look');
}

/** Entering by address: what the resolution does in the first 25 s. */
async function entry() {
  await page.goto(`${URL_}?mission=${SITE}&poi=${opt('poi', 'bow')}${EXTRA}`);
  await page.waitForFunction(() => window.__gameReady && window.__game?.sub, null, {
    timeout: 60000,
  });
  const t0 = await page.evaluate(() => performance.now());
  await beside();
  await page.waitForTimeout(25000);
  const r = await page.evaluate((t0) => {
    const at = (t) => ((t - t0) / 1000).toFixed(1);
    const { frames, ratios } = window.__mp;
    const slow = frames.filter((f) => f.t > t0 && f.gap > 25);
    return `ratio ${ratios.map(([t, x]) => `${at(t)}s:${x}`).join(' ')} | frames over 25 ms: ${slow.map((f) => `${at(f.t)}s ${f.gap.toFixed(0)}`).join(', ')}`;
  }, t0);
  console.log(`${LABEL} seconds after entry: ${r} | ${[...new Set(errors)].join(' | ')}`);
}

async function near() {
  await page.goto(`${URL_}?mission=${SITE}&poi=${opt('poi', 'bow')}${EXTRA}`);
  await page.waitForFunction(() => window.__gameReady && window.__game?.sub, null, {
    timeout: 60000,
  });
  await beside();
  await page.waitForTimeout(8000);
}

/** The ring round a find, at rest and at three moments of holding E. */
async function ring() {
  await near();
  const where = () =>
    page.evaluate(() => {
      const mark = document.querySelector('.find-mark');
      const r = document.querySelector('.find-ring')?.getBoundingClientRect();
      return {
        shown: !!mark && !mark.hidden,
        text: mark?.textContent,
        x: r?.x,
        y: r?.y,
        w: r?.width,
        h: r?.height,
      };
    });
  const snap = async (n) => {
    const w = await where();
    console.log(n, JSON.stringify(w));
    const clip = w.shown && {
      x: Math.max(0, w.x - 60),
      y: Math.max(0, w.y - 60),
      width: w.w + 120,
      height: w.h + 120,
    };
    await page.screenshot({ path: `${OUT}/${LABEL}-${n}.png`, ...(clip ? { clip } : {}) });
  };
  // The find is offered once a ping has shown it.
  await page.keyboard.press('KeyE');
  await page.waitForTimeout(1500);
  await page.keyboard.down('KeyD');
  await page
    .waitForFunction(() => document.querySelector('.find-mark')?.hidden === false, null, {
      timeout: 12000,
    })
    .catch(() => console.log('turned for 12 s and no find was offered'));
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(700);
  await snap('rest');
  await page.keyboard.down('KeyE');
  for (const n of ['hold1', 'hold2', 'hold3']) {
    await page.waitForTimeout(450);
    await snap(n);
  }
  await page.keyboard.up('KeyE');
}

/** Slow frames on purpose bring the resolution down; then a ping, pictured small and at full size. */
async function stripes() {
  await near();
  const ping = async (n) => {
    await page.keyboard.press('KeyE');
    for (const ms of [900, 1200]) {
      await page.waitForTimeout(ms);
      console.log(
        n,
        ms,
        await page.evaluate(
          () =>
            `ratio ${window.__game.perf.pixelRatio} of ${window.__game.perf.maxPixelRatio}, ping age ${window.__game.ping.age?.toFixed(2)}`,
        ),
      );
      await page.screenshot({ path: `${OUT}/${LABEL}-${n}-${ms}.png` });
    }
  };
  await ping('full');
  await page.waitForTimeout(5000);
  await page.evaluate(() => {
    const burn = () => {
      const t = performance.now();
      while (performance.now() - t < 34);
      if (window.__game.perf.resolutionScale > 0.7) requestAnimationFrame(burn);
    };
    burn();
  });
  await page.waitForFunction(() => window.__game.perf.resolutionScale < 0.7, null, {
    timeout: 20000,
  });
  await ping('small');
}

/** A slow drag to and fro until `end`: some 180 pixels a second. */
async function drag(end) {
  let x = 720;
  let way = 1;
  await page.mouse.move(x, 450);
  await page.mouse.down();
  for (let t = Date.now(); t < end; t = Date.now()) {
    x += way * 3;
    if (x > 1300 || x < 140) way = -way;
    await page.mouse.move(x, 450 + 40 * Math.sin(t / 900));
    await page.waitForTimeout(12);
  }
  await page.mouse.up();
}

/** `?poi=` opens at the surface above the place: go down to it, off the find's bow quarter, looking at it. */
async function beside(metres = +opt('near', '70')) {
  const at = await page.evaluate(async (d) => {
    const { __game: g } = window;
    await g.discovery.ready;
    const t = g.scanner.getTargets()[0];
    const [x, z] = [t.position.x + d * 0.45, t.position.z - d * 0.89];
    const y = Math.max(t.position.y + d * 0.2, g.terrain.sampleHeight(x, z) + 14);
    g.sub.reset(x, y, z, Math.atan2(x - t.position.x, z - t.position.z));
    return `${t.id}, ${Math.round(-y)} m deep, ${Math.round(Math.hypot(x - t.position.x, y - t.position.y, z - t.position.z))} m off`;
  }, metres);
  console.log(`beside ${at}`);
}
