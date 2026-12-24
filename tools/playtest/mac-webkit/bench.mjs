// node bench.mjs webkit|chromium|system <site> <port> [ratio]
import * as pw from '@playwright/test';
import { readFileSync, writeFileSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
const [b, site, port, ratio = '1.5'] = process.argv.slice(2);
const src = readFileSync('tools/playtest/mac-profile.mjs', 'utf8');
const i0 = src.indexOf('const SILENCE = '),
  silence = src.slice(i0, src.indexOf('\n};', i0) + 3) + '\nSILENCE();';
const pre = readFileSync('tools/playtest/mac-webkit/bench-first.js', 'utf8'),
  bench = readFileSync('tools/playtest/mac-webkit/bench-page.js', 'utf8').trim().replace(/;$/, '');
const url = `http://127.0.0.1:${port}/?mission=${site}&poi=x`;
let r;
if (b === 'system') {
  const out = `${process.cwd()}/.prof/out/bench-sys.json`,
    js = `${process.cwd()}/.prof/tmp/bench-sys.js`;
  rmSync(out, { force: true });
  writeFileSync(
    js,
    `(() => { if (window.top !== window) return;\n${silence}\n${pre}\n(${bench})(${ratio}).then((r) => webkit.messageHandlers.out.postMessage(JSON.stringify(r)), (e) => webkit.messageHandlers.out.postMessage(JSON.stringify({ e: String(e.stack) })));})();`,
  );
  execFileSync('open', [
    '-n',
    '-W',
    '-a',
    `${process.cwd()}/.prof/sys/Bathy.app`,
    '--args',
    url,
    js,
    out,
    '1470',
    '840',
    '55',
  ]);
  r = JSON.parse(readFileSync(out));
} else {
  const br = await pw[b].launch({
    headless: false,
    args: b === 'chromium' ? ['--mute-audio'] : [],
  });
  const p = await (
    await br.newContext({ viewport: { width: 1470, height: 840 }, deviceScaleFactor: 2 })
  ).newPage();
  await p.addInitScript(`(() => {${silence}\n${pre}})()`);
  await p.goto(url);
  r = await p.evaluate(`(${bench})(${ratio})`);
  await br.close();
}
if (!r.out) console.log(b, JSON.stringify(r));
else {
  const m = (a) => a.reduce((s, v) => s + v, 0) / a.length,
    base = m(r.base);
  console.log(
    `${b} ${site} ${r.size.join('x')} depth ${r.depth.toFixed(0)} whole frame ${base.toFixed(2)} ms (${Math.min(...r.base).toFixed(1)}-${Math.max(...r.base).toFixed(1)}), of it js ${r.js.toFixed(2)} draws ${JSON.stringify(r.draws)}`,
  );
  for (const [n, a] of Object.entries(r.out))
    console.log(
      `   without/at ${n.padEnd(11)} ${m(a).toFixed(2)}  saves ${(base - m(a)).toFixed(2)}  (${a.map((x) => x.toFixed(1)).join(', ')})`,
    );
}
