// node run.mjs <label> <port> <site> [gl] [w] [h] : one cold dive in the Mac's own WebKit; home, fall, 10 s still, 10 s ahead.
import { readFileSync, writeFileSync, existsSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [label, port, site, gl = '', w = '1470', h = '840', extra = ''] = process.argv.slice(2);
const src = readFileSync('tools/playtest/mac-profile.mjs', 'utf8');
const cut = (n) => {
  const i = src.indexOf(`const ${n} = `);
  return src.slice(i, src.indexOf('\n};', i) + 3);
};
const cold = src.slice(
  src.indexOf('// Metal keeps built shaders'),
  src.indexOf('  });\nconst page'),
);
const drive = async (site, extra) => {
  const STILL = __STILL__;
  const M = window.__mp,
    wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const until = async (f) => {
    while (!f()) await wait(50);
  };
  const key = (t, code) =>
    document.body.dispatchEvent(
      new KeyboardEvent(t, { code, key: code.slice(-1).toLowerCase(), bubbles: true }),
    );
  M.errors = [];
  for (const k of ['warn', 'error']) {
    const f = console[k];
    console[k] = (...a) => {
      M.errors.push(k + ': ' + a.join(' ').slice(0, 200));
      f(...a);
    };
  }
  window.addEventListener('error', (e) => M.errors.push('page: ' + e.message));
  await until(() => window.__gameReady && document.body);
  await until(() => !document.querySelector('.line.is-title:not(.is-asking)'));
  document.querySelector('.line.is-asking .line-start')?.click();
  await until(() => document.querySelector('.line-dive:not(.line-start)')?.offsetParent);
  await wait(3000);
  M.click = performance.now();
  window.__mark('click');
  document.querySelector('.line-dive:not(.line-start)').click();
  await until(() => document.body.dataset.descent === 'true');
  await until(() => window.__game?.sub && !document.body.dataset.descent);
  M.control = performance.now();
  window.__mark('control');
  await wait(STILL);
  window.__mark('ahead');
  key('keydown', 'KeyW');
  await wait(4000);
  for (let i = 0; i < 3; i++) {
    window.__mark('E');
    key('keydown', 'KeyE');
    await wait(120);
    key('keyup', 'KeyE');
    await wait(3500);
  }
  key('keydown', 'KeyD');
  window.__mark('turn');
  await wait(4000);
  key('keyup', 'KeyD');
  key('keyup', 'KeyW');
  window.__mark('end');
  const p = window.__game.perf,
    g = document.getElementById('viewport').getContext('webgl2'),
    x = g.getExtension('WEBGL_debug_renderer_info');
  M.info = {
    origin: performance.timeOrigin,
    renderer: g.getParameter(x ? x.UNMASKED_RENDERER_WEBGL : g.RENDERER),
    ua: navigator.userAgent,
    dpr: devicePixelRatio,
    size: [innerWidth, innerHeight],
    isolated: crossOriginIsolated,
    sound: window.__peaks(),
    readout: document.querySelector('.fps-readout')?.textContent,
    perf: {
      tier: p.tier,
      ratio: p.pixelRatio,
      max: p.maxPixelRatio,
      draws: p.drawCalls,
      tris: p.triangles,
    },
  };
  webkit.messageHandlers.out.postMessage(JSON.stringify(M));
};
const out = `${process.cwd()}/.prof/out/${label}.json`,
  js = `${process.cwd()}/.prof/tmp/${label}.js`;
writeFileSync(
  js,
  `(() => { if (window.top !== window) return;
localStorage.setItem('subexplorer.lastSite.v1', JSON.stringify({ missionId: '${site}' }));
${cut('SILENCE')}\nSILENCE();\n${cut('INIT')}\nINIT({ gl: ${gl === 'gl'}, exp: '', black: false });\n(() => {${cold}})();\n(${String(drive).replace('__STILL__', process.env.STILL ?? 10000)})('${site}');
})();`,
);
rmSync(out, { force: true });
execFileSync(
  'open',
  [
    '-n',
    '-W',
    '-a',
    `${process.cwd()}/.prof/sys/Bathy.app`,
    '--args',
    `http://127.0.0.1:${port}/?fps=1${extra}`,
    js,
    out,
    w,
    h,
    process.env.T ?? '75',
  ],
  { stdio: 'inherit' },
);
console.log(label, existsSync(out) ? readFileSync(out, 'utf8').length : 'nothing');
