(() => {
  const real = window.requestAnimationFrame.bind(window);
  window.requestAnimationFrame = (cb) =>
    window.__grab
      ? (window.__grab.push(cb), 1)
      : real((t) => (window.__grab ? window.__grab.push(cb) : cb(t)));
  const P = WebGL2RenderingContext.prototype,
    kinds = new WeakMap();
  let prog = null;
  window.__skip = new Set();
  window.__draws = {};
  const link = P.linkProgram;
  P.linkProgram = function (p) {
    const s = this.getAttachedShaders(p)
        .map((h) => this.getShaderSource(h) ?? '')
        .join(''),
      has = (t) => s.includes(t);
    kinds.set(
      p,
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
    prog = p;
    return use.call(this, p);
  };
  for (const k of ['drawElements', 'drawArrays', 'drawElementsInstanced', 'drawArraysInstanced']) {
    const f = P[k];
    P[k] = function (...a) {
      const n = kinds.get(prog);
      window.__draws[n] = (window.__draws[n] ?? 0) + 1;
      if (!window.__skip.has(n)) f.apply(this, a);
    };
  }
})();
