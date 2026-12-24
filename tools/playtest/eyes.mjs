// What a player can see of the find flow, read inside the page: the objective's
// answer while it glows (or the tick that points to it), whether a subject is
// being recorded, whether one is offered (its name and "Hold" are on screen) and
// whether the next ping is ready.
export const playerEyes = () => {
  const g = window.__game;
  const out = { mx: null, my: null, tick: null, recording: false, offered: null, pingReady: false };
  if (!g?.ping) return out;
  out.recording = g.scanner?.view?.phase === 'scanning';
  const mark = document.querySelector('.find-mark:not([hidden])');
  if (mark && !mark.closest('[hidden]')) out.offered = mark.querySelector('b').textContent || null;
  out.pingReady = g.ping.ready;
  const answer = g.ping.answers.find((a) => a.objective && a.age >= 0);
  if (!answer) return out;
  const p = answer.position.clone().project(g.rig.camera);
  if (p.z < 1 && Math.abs(p.x) < 0.94 && Math.abs(p.y) < 0.92) {
    out.mx = ((p.x + 1) / 2) * innerWidth;
    out.my = ((1 - p.y) / 2) * innerHeight;
    return out;
  }
  const tick = document.querySelector('.find-tick[data-main="true"]:not([hidden])');
  if (tick) out.tick = parseFloat(tick.dataset.angle);
  return out;
};

/** Turn words ("to your left", "behind you, turn right") into -1, 0 or 1. */
export const wordTurn = (text) =>
  /(to the|to your|turn) left/i.test(text) ? -1 : /(to the|to your|turn) right/i.test(text) ? 1 : 0;
