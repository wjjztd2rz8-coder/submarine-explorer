async (ratio) => {
  const w = window,
    wait = (ms) => new Promise((r) => setTimeout(r, ms));
  while (!(w.__gameReady && w.__game?.sub)) await wait(50);
  const g = w.__game;
  await g.discovery.ready;
  const t = g.scanner.getTargets()[0],
    d = 60,
    [x, z] = [t.position.x + d * 0.45, t.position.z - d * 0.89];
  const y = Math.min(-6, Math.max(t.position.y + d * 0.2, g.terrain.sampleHeight(x, z) + 14));
  g.sub.reset(x, y, z, Math.atan2(x - t.position.x, z - t.position.z));
  await wait(7000);
  const gl = document.getElementById('viewport').getContext('webgl2'),
    px = new Uint8Array(4),
    r = g.renderer;
  const set = (p) => {
    r.setPixelRatio(p);
    dispatchEvent(new Event('resize'));
  };
  let ts = performance.now();
  w.__grab = [];
  await wait(100);
  const tick = () =>
    new Promise((ok) => {
      const c = new MessageChannel();
      c.port1.onmessage = ok;
      c.port2.postMessage(0);
    });
  const run = async (n) => {
    const all = [],
      js = [];
    w.__draws = {};
    for (let k = 0; k < n / 10; k++) {
      const a = performance.now();
      let busy = 0;
      for (let i = 0; i < 10; i++) {
        const q = w.__grab;
        w.__grab = [];
        ts += 1000 / 60;
        const b = performance.now();
        for (const cb of q) cb(ts);
        busy += performance.now() - b;
      }
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      r.state.bindFramebuffer(gl.FRAMEBUFFER, null);
      r.setRenderTarget(null);
      js.push(busy / 10);
      all.push((performance.now() - a) / 10);
      await tick();
    }
    const mid = (a) => a.reduce((s, v) => s + v, 0) / a.length;
    const srt = [...all].sort((p, q) => p - q);
    return {
      ms: srt[srt.length >> 1],
      js: mid(js),
      draws: Object.fromEntries(
        Object.entries(w.__draws).map(([k, v]) => [k, +(v / n).toFixed(1)]),
      ),
    };
  };
  set(ratio);
  await run(60);
  const by = (n) => g.scene.children.find((o) => o.name.startsWith(n));
  const hide = (o) => [
    () =>
      o?.traverse((c) => {
        c.__l = c.layers.mask;
        c.layers.mask = 0;
      }),
    () =>
      o?.traverse((c) => {
        c.layers.mask = c.__l;
      }),
  ];
  const skip = (k) => [() => w.__skip.add(k), () => w.__skip.delete(k)];
  const cases = {
    light: skip('light'),
    bloom: skip('bloom'),
    composite: skip('composite'),
    scene: skip('scene'),
    terrain: hide(by('terrain')),
    'ratio 1.25': [() => set(1.25), () => set(ratio)],
    'ratio 1': [() => set(1), () => set(ratio)],
  };
  const base = [],
    out = {};
  let draws;
  for (let k = 0; k < 2; k++)
    for (const [n, [on, off]] of Object.entries(cases)) {
      const b = await run(50);
      base.push(b.ms);
      draws ??= b;
      on();
      await run(10);
      (out[n] ??= []).push((await run(50)).ms);
      off();
      await run(10);
    }
  return {
    size: [gl.drawingBufferWidth, gl.drawingBufferHeight],
    depth: y,
    base,
    js: draws.js,
    draws: draws.draws,
    out,
  };
};
