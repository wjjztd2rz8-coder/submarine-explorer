// Does anything appear, vanish or grow inside the picture? Follows every animal, and the boat at home, frame
// by frame, and prints each one that turns up on screen without having come in over the edge or out of the dark.
// Usage: node tools/playtest/entrance-check.mjs <outDir> <run> [run ...] [--base=URL] [--film]
//   runs: home, home-phone, home-calm, or a site id (add :phone for a phone); :moment starts its moment,
//         :rare calls its rare visitor, :fall opens with the fall. `--film` keeps a picture every 250 ms.
import fs from 'node:fs';
import { createRequire } from 'node:module';
const { chromium } = createRequire(new URL('../../package.json', import.meta.url))(
  '@playwright/test',
);
const args = process.argv.slice(2);
const base = args.find((a) => a.startsWith('--base='))?.slice(7) ?? 'http://127.0.0.1:4951/';
const film = args.includes('--film');
const [out, ...runs] = args.filter((a) => !a.startsWith('--'));
fs.mkdirSync(out, { recursive: true });

/** Runs in the page: looks at what the last frame drew. */
const follow = () => {
  const seen = new Map();
  const log = (window.__entrances = { flags: [], first: {}, frames: 0, most: 0 });
  const from = performance.now();
  const at = (m, x, y, z) =>
    [0, 1, 2, 3].map((r) => m[r] * x + m[r + 4] * y + m[r + 8] * z + m[r + 12]);
  const things = () => {
    const g = window.__game;
    const list = [];
    const { ocean, life } = g ?? {};
    const camera = life ? g.rig.camera : ocean?.view.camera;
    if (!camera) return { list };
    if (life) {
      // While the ocean covers it, the site may still be filled.
      const hidden = !!g.descent?.covers || !!g.descent?.rehearse;
      // Without a fall (skipBriefing, never what a player gets) the site fills in the open: start after that.
      if (!life.sim.liveCount && location.search.includes('skipBriefing')) return { list };
      const fog = g.scene?.fog?.density ?? 0.004;
      for (const a of life.sim.pool) {
        if (!a.alive) continue;
        const size = a.def.size * a.def.visScale * a.scale;
        list.push({
          key: `${a.def.id}#${a.id}.${a.group.id}`,
          x: a.x,
          y: a.y,
          z: a.z,
          size,
          fog,
        });
      }
      g.scene?.traverse((o) => {
        if (!o.isInstancedMesh || !o.name.startsWith('moment') || !o.visible) return;
        if (!o.geometry.boundingSphere) o.geometry.computeBoundingSphere();
        const s = o.geometry.boundingSphere;
        // Black skin in black water: not there yet.
        const lit = Math.min(1, (o.material.color?.r ?? 1) * 2);
        for (let i = 0; i < o.count; i++) {
          const m = o.instanceMatrix.array.subarray(i * 16, i * 16 + 16);
          const [x, y, z] = at(m, s.center.x, s.center.y, s.center.z);
          const size = s.radius * 2 * Math.hypot(m[0], m[1], m[2]);
          list.push({ key: `${o.name}#${i}`, x, y, z, size, fog, lit });
        }
      });
      return { list, camera, hidden };
    } else {
      const sub = ocean.sub;
      if (sub?.group.visible) {
        const { x, y, z } = sub.group.position;
        list.push({ key: 'boat', x, y, z, size: 26 * sub.group.scale.x, fog: 0 });
      }
      ocean.view.scene.traverse((o) => {
        if (!o.isInstancedMesh || !o.name.startsWith('life:') || !o.visible) return;
        const s = o.geometry.boundingSphere;
        for (let i = 0; i < o.count; i++) {
          const m = o.instanceMatrix.array.subarray(i * 16, i * 16 + 16);
          const [x, y, z] = at(m, s.center.x, s.center.y, s.center.z);
          const k = Math.hypot(m[0], m[1], m[2]);
          list.push({ key: `${o.name}#${o.id}.${i}`, x, y, z, size: s.radius * 2 * k, fog: 0 });
        }
      });
    }
    return { list, camera };
  };
  let eye = null;
  /** Home is looked at right after it is drawn: between frames, pieces are moved about and warmed up. */
  let hooked = false;
  const step = () => {
    requestAnimationFrame(step);
    const view = !window.__game?.life && window.__game?.ocean?.view;
    if (!view) return look();
    if (hooked) return;
    hooked = true;
    const render = view.render.bind(view);
    view.render = (...all) => {
      render(...all);
      look();
    };
  };
  const look = () => {
    const { list, camera, hidden } = things();
    if (camera) {
      const view = camera.matrixWorldInverse.elements;
      const lens = camera.projectionMatrix.elements;
      const t = +((performance.now() - from) / 1000).toFixed(2);
      const now = new Set();
      const project = (v) => {
        const [x, y, z] = at(view, v.x, v.y, v.z);
        const d = Math.max(0.1, -z);
        return {
          x: (x * lens[0]) / d,
          y: (y * lens[5]) / d,
          r: ((v.size / 2) * lens[5]) / d,
          d,
          far: Math.hypot(x, y, z),
          behind: z > 0,
        };
      };
      const e = camera.matrixWorld.elements;
      const jump = eye ? Math.hypot(e[12] - eye[0], e[13] - eye[1], e[14] - eye[2]) : 0;
      const turn = eye ? Math.acos(Math.min(1, e[8] * eye[3] + e[9] * eye[4] + e[10] * eye[5])) : 0;
      eye = [e[12], e[13], e[14], e[8], e[9], e[10]];
      const say = (what, key, p, before) => {
        if (hidden) return;
        // In front of the lens, with its middle in the picture, by more than this frame's motion.
        const slack = 1 - ((jump * lens[5]) / p.d + turn * lens[5]) * 1.5;
        if (p.behind || Math.abs(p.x) > slack || Math.abs(p.y) > slack) return;
        // A few faint pixels, far off, are not seen to come or go.
        const dark = window.__game.life ? Math.min(1, (60 / p.far) ** 0.75) : 1;
        const px = p.r * window.innerHeight * Math.exp(-((p.fog * p.d) ** 2)) * dark * (p.lit ?? 1);
        if (px < 5) return;
        log.flags.push({
          t,
          what,
          key,
          x: +p.x.toFixed(2),
          y: +p.y.toFixed(2),
          px: Math.round(px),
          d: Math.round(p.d),
          before,
        });
      };
      for (const v of list) {
        now.add(v.key);
        const p = { ...project(v), fog: v.fog, size: v.size, lit: v.lit };
        const was = seen.get(v.key);
        if (log.frames > 0 || v.fog === 0) {
          if (!was) say('appears', v.key, p);
          else if (v.size > was.size * 1.04)
            say('grows', v.key, p, +(was.size / v.size).toFixed(2));
          else if (v.size < was.size * 0.96)
            say('shrinks', v.key, p, +(was.size / v.size).toFixed(2));
          else if (
            Math.hypot(v.x - was.at.x, v.y - was.at.y, v.z - was.at.z) >
            Math.max(6, v.size * 0.6) + jump * 1.5
          )
            say('jumps', v.key, p);
        }
        if (!log.first[v.key] && !p.behind && Math.abs(p.x) < 1 && Math.abs(p.y) < 1)
          log.first[v.key] = {
            t,
            x: +p.x.toFixed(2),
            y: +p.y.toFixed(2),
            px: Math.round(p.r * window.innerHeight),
            d: Math.round(p.d),
          };
        seen.set(v.key, { ...p, at: v });
      }
      for (const [key, was] of seen)
        if (!now.has(key)) {
          say('vanishes', key, { ...project(was.at), fog: was.fog, lit: was.lit });
          seen.delete(key);
        }
      log.frames++;
      log.most = Math.max(log.most, list.length);
    }
  };
  requestAnimationFrame(step);
};

const browser = await chromium.launch({
  args: [
    '--mute-audio',
    '--ignore-gpu-blocklist',
    '--use-angle=vulkan',
    '--enable-features=Vulkan',
    '--disable-vulkan-surface',
  ],
});
let bad = 0;
await Promise.all(
  runs.map(async (run) => {
    const [what, ...how] = run.split(':');
    const home = what.startsWith('home');
    const phone = what === 'home-phone' || how.includes('phone');
    const context = await browser.newContext({
      ...(phone
        ? { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1280, height: 720 } }),
      reducedMotion: what === 'home-calm' ? 'reduce' : 'no-preference',
    });
    const page = await context.newPage();
    page.on('pageerror', (e) => console.log(run, 'ERR', String(e).slice(0, 300)));
    const name = run.replace(/:/g, '-');
    let on = film;
    let shots = 0;
    const strip = (async () => {
      const from = Date.now();
      while (on) {
        const n = String(shots++).padStart(3, '0');
        // A page on its way to another address takes no pictures; the next one will do.
        await page.screenshot({ path: `${out}/${name}-${n}.jpg`, quality: 80 }).catch(() => {});
        await page.waitForTimeout(Math.max(0, from + shots * 250 - Date.now())).catch(() => {});
      }
    })();
    await page.addInitScript(`(${follow})()`);
    if (home) {
      await page.goto(base, { waitUntil: 'commit' });
      await page.waitForTimeout(16000);
      const y = phone ? 330 : 360;
      const wheel = (d) => page.evaluate((v) => window.__game.line.scroll.push(v), d);
      if (!how.includes('open')) {
        await page
          .locator('.line-start')
          .click({ timeout: 1000 })
          .catch(() => {});
        for (let i = 0; i < 8; i++) {
          await wheel(90);
          await page.waitForTimeout(450);
        }
        await page.mouse.move(200, y);
        for (const d of [3800, 0, 700, 10800, 118, 0]) {
          await page.evaluate((v) => window.__game.line.scroll.to(v), d);
          await page.waitForTimeout(d === 0 ? 3000 : 2300);
        }
      }
    } else {
      await page.goto(
        `${base}?mission=${what}${how.includes('fall') ? '' : '&skipBriefing=1'}${how.includes('moment') ? '&moment=1' : ''}`,
        { waitUntil: 'commit' },
      );
      await page.waitForFunction(
        () => window.__game?.life && !document.body.dataset.descent,
        null,
        {
          timeout: 90000,
        },
      );
      if (!how.includes('fall')) shots = 0;
      if (how.includes('rare'))
        await page.evaluate(() => {
          const { life } = window.__game;
          life.sim.spawnRare(life.sim.steer.sub);
        });
      if (how.includes('fall')) await page.waitForTimeout(9000);
      else if (how.includes('moment')) {
        // Answer whatever asks for a ping, and stay put.
        for (let i = 0; i < 10; i++) {
          await page.waitForTimeout(4000);
          await page.keyboard.press('e');
        }
      } else if (how.includes('rare')) await page.waitForTimeout(32000);
      else
        for (const [keys, ms] of [
          [[], 3000],
          [['w'], 9000],
          [['w', 'a'], 3000],
          [['w'], 8000],
          [['d'], 3000],
          [[], 3000],
          [['w', 'Space'], 6000],
        ]) {
          for (const k of keys) await page.keyboard.down(k);
          await page.waitForTimeout(ms);
          for (const k of keys) await page.keyboard.up(k);
        }
    }
    const log = await page.evaluate(() => window.__entrances);
    on = false;
    await strip;
    fs.writeFileSync(`${out}/${name}.json`, JSON.stringify(log));
    bad += log.flags.length;
    const kinds = {};
    for (const f of log.flags) {
      const k = `${f.what} ${f.key.replace(/#.*/, '')}`;
      (kinds[k] ??= []).push(f);
    }
    console.log(
      run,
      `${log.frames} frames, at most ${log.most} followed, ${log.flags.length} flags`,
    );
    for (const [k, all] of Object.entries(kinds))
      console.log(`   ${k}: ${all.length}, first ${JSON.stringify(all[0])}`);
    await context.close();
  }),
);
await browser.close();
process.exitCode = bad ? 1 : 0;
