// What a frame costs on the graphics card, uncapped, sitting where the dive starts and then turned round.
// Usage: node tools/playtest/cost.mjs <url> <site> "<query>" ["<query>" ...]   e.g. "tier=high" "tier=medium"
// Env: DPR=2 SIZE=1454x907. About 20 s a query. Run under: flock /tmp/bathyline-gpu.lock
import { chromium } from 'playwright';
const [url, site, ...queries] = process.argv.slice(2);
const [width, height] = (process.env.SIZE ?? '1454x907').split('x').map(Number);
for (const q of queries) {
  const b = await chromium.launch({
    headless: true,
    args: '--mute-audio --ignore-gpu-blocklist --use-angle=vulkan --enable-features=Vulkan --disable-vulkan-surface --disable-gpu-vsync --disable-frame-rate-limit'.split(
      ' ',
    ),
  });
  const p = await b.newPage({
    viewport: { width, height },
    deviceScaleFactor: Number(process.env.DPR ?? 2),
  });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto(`${url}?mission=${site}&skipBriefing=1&skipDescent=1&dynres=0&${q}`);
  await p.waitForFunction(
    () =>
      window.__game?.sub &&
      window.__game?.perf?.triangles > 1000 &&
      !window.__game?.descent?.active,
    null,
    { timeout: 25000 },
  );
  await p.waitForTimeout(4000);
  const r = await p.evaluate(async () => {
    const g = window.__game,
      gl = g.renderer.getContext(),
      px = new Uint8Array(4),
      out = [];
    for (let n = 0; n < 2; n++) {
      const t = [];
      // Waiting for the card after each frame makes the gap between frames its cost.
      await new Promise((done) => {
        const f = () => {
          gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          t.push(performance.now());
          t.length < 200 ? requestAnimationFrame(f) : done();
        };
        requestAnimationFrame(f);
      });
      const d = t
        .slice(1)
        .map((x, i) => x - t[i])
        .sort((a, b) => a - b);
      out.push(d[100].toFixed(2));
    }
    return {
      ms: out,
      tri: g.perf.triangles,
      calls: g.perf.drawCalls,
      ratio: g.perf.pixelRatio,
      gpu: g.quality?.detected?.reason,
    };
  });
  if (process.env.SHOT)
    await p.screenshot({ path: `${process.env.SHOT}-${q.replace(/\W/g, '_')}.png` });
  console.log(q, JSON.stringify(r));
  await b.close();
}
