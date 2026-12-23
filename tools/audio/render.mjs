#!/usr/bin/env node
/**
 * Render the game's sound to WAV and measure it.
 *
 *   node tools/audio/render.mjs [--out dir] [--only fall] [--jobs 5] [--port 4940] [--no-pictures]
 *
 * Writes <scene>.wav, <scene>.png (spectrogram, 30 Hz to 16 kHz) and report.md. Loudness follows
 * ITU-R BS.1770-4. Work is shared between `jobs` processes on consecutive ports; use --jobs 1 for CPU
 * figures, since scenes rendered side by side slow each other down. "phone" is the loudness left after a phone speaker has dropped everything under 350 Hz.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { readFile, rm } from 'node:fs/promises';
import { deflateSync, crc32 } from 'node:zlib';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const arg = (name, fallback) => {
  const i = process.argv.indexOf(`--${name}`);
  return i < 0 ? fallback : process.argv[i + 1];
};
const out = path.resolve(arg('out', path.join(root, '.cache/audio')));
const only = arg('only', '');
const jobs = Number(arg('jobs', 5));
/** Set in child processes: take every `jobs`-th scene. */
const shard = arg('shard', null);
const port = Number(arg('port', 4940));
const pictures = !process.argv.includes('--no-pictures');
const RATE = 48000;
const db = (x) => (x > 0 ? 20 * Math.log10(x) : -Infinity);

function biquad(x, [b0, b1, b2, a1, a2]) {
  const y = new Float64Array(x.length);
  let x1 = 0,
    x2 = 0,
    y1 = 0,
    y2 = 0;
  for (let i = 0; i < x.length; i++) {
    const v = b0 * x[i] + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1;
    x1 = x[i];
    y2 = y1;
    y1 = v;
    y[i] = v;
  }
  return y;
}
function pass(kind, hz, q) {
  const w = (2 * Math.PI * hz) / RATE;
  const c = Math.cos(w),
    alpha = Math.sin(w) / (2 * q),
    a0 = 1 + alpha;
  const s = kind === 'high' ? 1 + c : 1 - c;
  return [s / 2 / a0, (kind === 'high' ? -s : s) / a0, s / 2 / a0, (-2 * c) / a0, (1 - alpha) / a0];
}
const kWeight = (x) =>
  biquad(
    biquad(
      x,
      [1.53512485958697, -2.69169618940638, 1.19839281085285, -1.69065929318241, 0.73248077421585],
    ),
    [1, -2, 1, -1.99004745483398, 0.99007225036621],
  );
const phone = (x) => biquad(biquad(x, pass('high', 350, 0.54)), pass('high', 350, 1.31));

/** Integrated (gated) and highest momentary (400 ms) loudness. */
function loudness(channels) {
  const weighted = channels.map(kWeight);
  const size = Math.round(RATE * 0.4),
    hop = size / 4;
  const blocks = [];
  for (let start = 0; start + size <= weighted[0].length; start += hop) {
    let power = 0;
    for (const c of weighted) {
      let sum = 0;
      for (let i = start; i < start + size; i++) sum += c[i] * c[i];
      power += sum / size;
    }
    blocks.push(power);
  }
  const lufs = (p) => -0.691 + 10 * Math.log10(p || 1e-12);
  const mean = (list) => list.reduce((a, b) => a + b, 0) / (list.length || 1);
  const loud = blocks.filter((p) => lufs(p) > -70);
  const gate = lufs(mean(loud)) - 10;
  return {
    integrated: lufs(mean(loud.filter((p) => lufs(p) > gate))),
    momentary: lufs(Math.max(...blocks)),
    blocks: blocks.map(lufs),
  };
}

/** Peak between samples, by 4x windowed-sinc interpolation where it could matter. */
function truePeak(channels) {
  const taps = [0.25, 0.5, 0.75].map((frac) =>
    Array.from({ length: 16 }, (_, k) => {
      const t = k - 7 - frac;
      return (Math.sin(Math.PI * t) / (Math.PI * t)) * (0.5 + 0.5 * Math.cos((Math.PI * t) / 8.5));
    }),
  );
  let peak = 0;
  for (const x of channels) {
    for (const v of x) peak = Math.max(peak, Math.abs(v));
    for (let i = 8; i < x.length - 8; i++) {
      if (Math.abs(x[i]) < peak * 0.7) continue;
      for (const h of taps) {
        let sum = 0;
        for (let k = 0; k < 16; k++) sum += h[k] * x[i + k - 7];
        peak = Math.max(peak, Math.abs(sum));
      }
    }
  }
  return peak;
}

/** Steps in the waveform far outside what surrounds them: the signature of a click. */
function clicks(channels) {
  const found = [];
  for (const x of channels) {
    const block = 480;
    let before = 0;
    for (let start = 2; start + block < x.length; start += block) {
      let sum = 0,
        max = 0,
        at = 0;
      for (let i = start; i < start + block; i++) {
        const d = Math.abs(x[i] - 2 * x[i - 1] + x[i - 2]);
        sum += d * d;
        if (d > max) {
          max = d;
          at = i;
        }
      }
      const rms = Math.sqrt(sum / block);
      if (max > 0.02 && max > 14 * rms && max > 14 * before) found.push(at / RATE);
      before = rms;
    }
  }
  return found;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const a = (-2 * Math.PI) / len;
    for (let k = 0; k < len / 2; k++) {
      const wr = Math.cos(a * k),
        wi = Math.sin(a * k);
      for (let i = k; i < n; i += len) {
        const j = i + len / 2;
        const tr = re[j] * wr - im[j] * wi,
          ti = re[j] * wi + im[j] * wr;
        re[j] = re[i] - tr;
        im[j] = im[i] - ti;
        re[i] += tr;
        im[i] += ti;
      }
    }
  }
}

/** Power in each band, and (optionally) a log-frequency spectrogram. */
function spectrum(mono, width) {
  const n = 4096;
  const window = Float64Array.from(
    { length: n },
    (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / n),
  );
  const bands = { '<80': 0, '80-300': 0, '300-1k': 0, '1k-4k': 0, '>4k': 0 };
  const height = 300;
  const image = new Float32Array(width * height);
  const re = new Float64Array(n),
    im = new Float64Array(n);
  let peak = 1e-12;
  for (let col = 0; col < width; col++) {
    const start = Math.floor(((mono.length - n) * col) / (width - 1));
    for (let i = 0; i < n; i++) {
      re[i] = mono[start + i] * window[i];
      im[i] = 0;
    }
    fft(re, im);
    const power = new Float64Array(n / 2);
    for (let k = 1; k < n / 2; k++) {
      power[k] = re[k] ** 2 + im[k] ** 2;
      const hz = (k * RATE) / n;
      bands[
        hz < 80 ? '<80' : hz < 300 ? '80-300' : hz < 1000 ? '300-1k' : hz < 4000 ? '1k-4k' : '>4k'
      ] += power[k];
    }
    for (let row = 0; row < height; row++) {
      const lo = (30 * (16000 / 30) ** (1 - (row + 1) / height) * n) / RATE;
      const hi = (30 * (16000 / 30) ** (1 - row / height) * n) / RATE;
      let max = 0;
      for (let k = Math.floor(lo); k <= Math.max(Math.floor(lo), Math.floor(hi)); k++)
        max = Math.max(max, power[k] ?? 0);
      image[row * width + col] = max;
      peak = Math.max(peak, max);
    }
  }
  const total = Object.values(bands).reduce((a, b) => a + b, 0) || 1;
  for (const key of Object.keys(bands)) bands[key] /= total;
  return { bands, image, width, height, peak };
}

function png({ image, width, height, peak }, seconds) {
  const stops = [
    [0, 0, 4],
    [40, 11, 84],
    [101, 21, 110],
    [159, 42, 99],
    [212, 72, 66],
    [245, 125, 21],
    [250, 193, 39],
    [252, 255, 164],
  ];
  const raw = Buffer.alloc((width * 3 + 1) * height);
  const lines = [100, 300, 1000, 4000].map((hz) =>
    Math.round(height * (1 - Math.log(hz / 30) / Math.log(16000 / 30))),
  );
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const level = Math.min(
        1,
        Math.max(0, 1 + (10 * Math.log10((image[y * width + x] || 1e-20) / peak)) / 85),
      );
      const p = level * (stops.length - 1),
        i = Math.min(stops.length - 2, Math.floor(p));
      const tenth =
        Math.floor((x * seconds) / width / 5) !== Math.floor(((x - 1) * seconds) / width / 5) &&
        y > height - 8;
      for (let c = 0; c < 3; c++) {
        let v = stops[i][c] + (stops[i + 1][c] - stops[i][c]) * (p - i);
        if (lines.includes(y) && x % 6 < 2) v = v * 0.6 + 80;
        if (tenth) v = 255;
        raw[y * (width * 3 + 1) + 1 + x * 3 + c] = v;
      }
    }
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data]);
    const head = Buffer.alloc(4),
      tail = Buffer.alloc(4);
    head.writeUInt32BE(data.length);
    tail.writeUInt32BE(crc32(body) >>> 0);
    return Buffer.concat([head, body, tail]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function wav(samples) {
  const data = Buffer.alloc(samples.length * 2);
  for (let i = 0; i < samples.length; i++)
    data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, samples[i])) * 32767), i * 2);
  const head = Buffer.alloc(44);
  head.write('RIFF', 0);
  head.writeUInt32LE(36 + data.length, 4);
  head.write('WAVEfmt ', 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(2, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 4, 28);
  head.writeUInt16LE(4, 32);
  head.writeUInt16LE(16, 34);
  head.write('data', 36);
  head.writeUInt32LE(data.length, 40);
  return Buffer.concat([head, data]);
}

await mkdir(out, { recursive: true });
let rows = [];
if (shard === null && jobs > 1) {
  await Promise.all(
    Array.from(
      { length: jobs },
      (_, i) =>
        new Promise((done, fail) => {
          const args = [
            ...process.argv.slice(1),
            '--jobs',
            String(jobs),
            '--shard',
            String(i),
            '--port',
            String(port + i),
          ];
          // The last mention of an option must win, so the overrides go first.
          const [script, ...rest] = args;
          const own = rest.splice(rest.length - 6);
          spawn(process.execPath, [script, ...own, ...rest], { stdio: 'inherit' }).on(
            'exit',
            (code) => (code ? fail(new Error(`render process ${i} failed`)) : done()),
          );
        }),
    ),
  );
  for (let i = 0; i < jobs; i++) {
    const file = path.join(out, `part-${i}.json`);
    rows.push(...JSON.parse(await readFile(file, 'utf8')));
    await rm(file);
  }
} else rows = await renderShard();

async function renderShard() {
  const server = await createServer({
    root,
    configFile: false,
    cacheDir: path.join(out, `.vite-${port}`),
    logLevel: 'error',
    publicDir: false,
    server: { port, strictPort: true, hmr: false },
    optimizeDeps: { noDiscovery: true },
  });
  await server.listen();
  const browser = await chromium.launch();
  const rows = [];
  try {
    const open = async () => {
      const page = await browser.newPage();
      page.on('pageerror', (e) => console.error('page:', e.message));
      page.on('console', (m) => m.type() === 'error' && console.error('console:', m.text()));
      await page.goto(`http://localhost:${port}/tools/audio/render.html`);
      await page.waitForFunction(() => window.audioScenes);
      return page;
    };
    const page = await open();
    const names = (await page.evaluate(() => window.audioScenes)).filter((n) =>
      only.split(',').some((o) => n.includes(o)),
    );
    const queue = names.filter((_, i) => shard === null || i % jobs === Number(shard));
    for (let name = queue.shift(); name; name = queue.shift()) {
      const r = await page.evaluate(([n, seed]) => window.renderAudio(n, seed), [name, 1234]);
      const bytes = Buffer.from(r.samples, 'base64');
      const samples = new Float32Array(bytes.buffer, bytes.byteOffset, bytes.length / 4);
      const channels = [0, 1].map((c) =>
        Float64Array.from({ length: samples.length / 2 }, (_, i) => samples[i * 2 + c]),
      );
      const mono = channels[0].map((v, i) => (v + channels[1][i]) / 2);
      const loud = loudness(channels);
      const heard = loudness(channels.map(phone));
      const seconds = mono.length / RATE;
      const spec = spectrum(mono, 900);
      let max = 0,
        full = 0,
        bad = 0;
      for (const v of samples) {
        if (!Number.isFinite(v)) bad++;
        max = Math.max(max, Math.abs(v));
        if (Math.abs(v) >= 0.569) full++;
      }
      const edge = (from) => Math.max(...mono.slice(from, from + 96).map(Math.abs));
      await writeFile(path.join(out, `${name}.wav`), wav(samples));
      if (pictures) await writeFile(path.join(out, `${name}.png`), png(spec, seconds));
      rows.push({
        name,
        seconds,
        bad,
        full,
        peak: db(max),
        truePeak: db(truePeak(channels)),
        ...loud,
        phone: heard.momentary,
        phoneI: heard.integrated,
        bands: spec.bands,
        clicks: clicks(channels),
        start: db(edge(0)),
        end: db(edge(mono.length - 96)),
        cpu: r.cpu,
        captions: r.captions,
      });
    }
  } finally {
    await browser.close();
    await server.close();
    await rm(path.join(out, `.vite-${port}`), { recursive: true, force: true });
  }
  return rows;
}
if (shard !== null) {
  await writeFile(path.join(out, `part-${shard}.json`), JSON.stringify(rows));
  process.exit(0);
}
rows.sort((a, b) => a.name.localeCompare(b.name));
const f = (x, d = 1) => (Number.isFinite(x) && x !== null ? x.toFixed(d) : '-');
const lines = [
  '# Sound report',
  '',
  'At the default volume settings (master 0.6, so nothing can pass -4.9 dBFS). LUFS per BS.1770-4.',
  '',
  '| Scene | s | LUFS int | max mom | true peak dB | phone mom | >300 Hz | <80 | 80-300 | 300-1k | 1k-4k | >4k | clicks | at ceiling | audio thread | voices |',
  '| --- | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: | --: |',
  ...rows.map((r) => {
    const b = Object.values(r.bands).map((v) => `${f(v * 100, 0)}%`);
    const high = r.bands['300-1k'] + r.bands['1k-4k'] + r.bands['>4k'];
    return `| ${r.name} | ${f(r.seconds, 0)} | ${f(r.integrated)} | ${f(r.momentary)} | ${f(r.truePeak)} | ${f(r.phone)} | ${f(high * 100, 0)}% | ${b.join(' | ')} | ${r.clicks.length}${r.bad ? ' NaN!' : ''} | ${r.full} | ${f(r.cpu.audioShare * 100)}% | ${r.cpu.maxVoices} |`;
  }),
];
await writeFile(path.join(out, 'report.md'), `${lines.join('\n')}\n`);
await writeFile(
  path.join(out, 'report.json'),
  JSON.stringify(
    rows.map(({ blocks, ...r }) => ({ ...r, blocks: blocks.map((v) => Math.round(v * 10) / 10) })),
  ),
);
console.log(lines.slice(4).join('\n'));
const mean = (k) => rows.reduce((a, r) => a + r.cpu[k], 0) / rows.length;
console.log(
  `main thread: ${f(mean('stepMs'), 3)} ms a step, worst ${f(Math.max(...rows.map((r) => r.cpu.maxStepMs)), 1)} ms; library built in ${f(mean('bankMs'), 0)} ms`,
);
