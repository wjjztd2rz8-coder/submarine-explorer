/**
 * The picture a player sends to a friend: their own photograph of a find, the place, and the course
 * their dive took over the ground with what they found along it.
 */
import { diveTrace } from '../game/DiveTrace.js';

const W = 1200;
const H = 630;

let best: { canvas: HTMLCanvasElement; score: number } | null = null;

/** The view on leaving, for a dive that photographed nothing. */
export function keepLastView(source: HTMLCanvasElement): void {
  if (!best) keepBestShot(source, 0.5, 0);
}

/**
 * Offer a rendered frame (inside the frame that drew it). The most contrasted one is kept, by
 * `weight`: a main find counts for more, a view the player chose for more still.
 */
export function keepBestShot(source: HTMLCanvasElement, subjectY: number, weight: number): void {
  try {
    const canvas = document.createElement('canvas');
    canvas.width = W;
    canvas.height = H;
    const ctx = canvas.getContext('2d');
    if (!ctx || !source.width || !source.height) return;
    const scale = Math.max(W / source.width, H / source.height);
    const w = W / scale;
    const h = H / scale;
    // The words take the foot of the card, so the subject sits a little above the middle.
    const y = Math.max(0, Math.min(source.height - h, subjectY * source.height - h * 0.42));
    ctx.drawImage(source, (source.width - w) / 2, y, w, h, 0, 0, W, H);
    const small = document.createElement('canvas');
    small.width = 40;
    small.height = 21;
    const s = small.getContext('2d', { willReadFrequently: true });
    if (!s) return;
    s.drawImage(canvas, 0, 0, 40, 21);
    const px = s.getImageData(0, 0, 40, 21).data;
    let sum = 0;
    let squares = 0;
    for (let i = 0; i < px.length; i += 4) {
      const v = px[i]! * 0.3 + px[i + 1]! * 0.6 + px[i + 2]! * 0.1;
      sum += v;
      squares += v * v;
    }
    const n = px.length / 4;
    const score = Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) * weight;
    if (!best || score > best.score) best = { canvas, score };
  } catch {
    // A refused readback only costs the card its picture.
  }
}

/** Where the game lives; the page's own sharing tags say so. */
function homeUrl(): string {
  const image = document.querySelector<HTMLMetaElement>('meta[property="og:image"]')?.content ?? '';
  const at = image.indexOf('share/');
  return at > 0 ? image.slice(0, at) : window.location.origin + window.location.pathname;
}

export interface CardDive {
  siteId: string;
  name: string;
  depthM: number;
  seconds: number;
  /** Null where nobody keeps count: wrecks where people died. */
  found: { found: number; total: number } | null;
  /** What was found, for the marks on the course. */
  names: ReadonlyMap<string, string>;
}

const SANS = "'DM Sans', system-ui, sans-serif";
const SERIF = "'Source Serif 4', Georgia, serif";
const LAMP = '#ffc58a';
const FOAM = '#eaf6f4';
const LEFT = 56;

export function diveTime(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes < 1 ? 'under a minute' : `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
}

/** The boat's course over the ground, surface to surface, with the finds on it. */
function drawCourse(ctx: CanvasRenderingContext2D, dive: CardDive): void {
  const { depthM, groundM, count, stepS, finds } = diveTrace;
  if (count < 2) return;
  const x0 = LEFT + 34;
  const x1 = W - LEFT - 34;
  const top = 472;
  const foot = 592;
  let low = Infinity;
  let high = 0;
  let deepest = 0;
  for (let i = 0; i < count; i++) {
    low = Math.min(low, depthM[i]!);
    high = Math.max(high, depthM[i]!);
    deepest = Math.max(deepest, groundM[i]!);
  }
  // The seabed belongs in the picture unless the boat stayed far above it.
  high = Math.max(high, Math.min(deepest, high + 90));
  // A level dive is drawn level: the scale never stretches less than 30 m over the band.
  const middle = (low + high) / 2;
  const span = Math.max(30, high - low);
  const span01 = (d: number): number => (d - (middle - span / 2)) / span;
  const y = (d: number): number => top + 8 + span01(d) * (foot - top - 34);
  const seconds = (count - 1) * stepS;
  const x = (s: number): number => x0 + Math.min(1, s / seconds) * (x1 - x0);

  // The ground, wherever it came within reach of the picture.
  const ground = ctx.createLinearGradient(0, top, 0, H);
  ground.addColorStop(0, 'rgba(120, 190, 210, 0.42)');
  ground.addColorStop(1, 'rgba(30, 70, 96, 0.5)');
  ctx.beginPath();
  ctx.moveTo(0, H);
  ctx.lineTo(0, Math.min(H, y(groundM[0]!)));
  for (let i = 0; i < count; i++) ctx.lineTo(x(i * stepS), Math.min(H, y(groundM[i]!)));
  ctx.lineTo(W, Math.min(H, y(groundM[count - 1]!)));
  ctx.lineTo(W, H);
  ctx.closePath();
  ctx.fillStyle = ground;
  ctx.fill();

  // Down from the surface, along, and up again.
  const start = y(depthM[0]!);
  const end = y(depthM[count - 1]!);
  const drop = ctx.createLinearGradient(0, top - 78, 0, top + 40);
  drop.addColorStop(0, 'rgba(255, 197, 138, 0)');
  drop.addColorStop(1, LAMP);
  ctx.lineWidth = 3.5;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  ctx.shadowColor = 'rgba(255, 170, 90, 0.75)';
  ctx.shadowBlur = 14;
  const bend = 26;
  ctx.strokeStyle = drop;
  ctx.beginPath();
  ctx.moveTo(x0 - bend, top - 78);
  ctx.lineTo(x0 - bend, start - bend);
  ctx.quadraticCurveTo(x0 - bend, start, x0, start);
  ctx.moveTo(x1, end);
  ctx.quadraticCurveTo(x1 + bend, end, x1 + bend, end - bend);
  ctx.lineTo(x1 + bend, top - 78);
  ctx.stroke();
  ctx.strokeStyle = LAMP;
  ctx.beginPath();
  // Averaged a little: the boat bobs, the line should not.
  const reach = Math.max(1, Math.round(count / 160));
  for (let i = 0; i < count; i++) {
    let sum = 0;
    let n = 0;
    for (let k = Math.max(0, i - reach); k <= Math.min(count - 1, i + reach); k++) {
      sum += depthM[k]!;
      n++;
    }
    const at = i === 0 ? start : i === count - 1 ? end : y(sum / n);
    if (i) ctx.lineTo(x(i * stepS), at);
    else ctx.moveTo(x(0), at);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  // A find where it was made; its name wherever there is room for it.
  ctx.font = `400 19px ${SANS}`;
  ctx.textAlign = 'left';
  const taken: Array<[x0: number, x1: number, row: number]> = [];
  for (const find of finds) {
    const name = dive.names.get(find.poiId);
    if (!name) continue;
    const fx = x(find.atS);
    const fy = y(find.depthM);
    ctx.fillStyle = '#02101d';
    ctx.beginPath();
    ctx.arc(fx, fy, 9, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff2df';
    ctx.beginPath();
    ctx.arc(fx, fy, 6, 0, Math.PI * 2);
    ctx.fill();
    const w = ctx.measureText(name).width;
    const at = Math.max(LEFT, Math.min(W - LEFT - w, fx - w / 2));
    for (const row of [fy - 19, fy + 32]) {
      if (row > H - 14) continue;
      if (taken.some(([a, b, r]) => a < at + w + 16 && b > at - 16 && Math.abs(r - row) < 24))
        continue;
      taken.push([at, at + w, row]);
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(1, 12, 22, 0.8)';
      ctx.strokeText(name, at, row);
      ctx.fillStyle = FOAM;
      ctx.fillText(name, at, row);
      break;
    }
  }
}

export async function drawCard(dive: CardDive): Promise<Blob | null> {
  await Promise.all([
    document.fonts?.load("600 90px 'Source Serif 4'"),
    document.fonts?.load("400 26px 'DM Sans'"),
  ]).catch(() => {});
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext?.('2d');
  if (!ctx) return null;
  const water = ctx.createLinearGradient(0, 0, 0, H);
  water.addColorStop(0, '#0b4a63');
  water.addColorStop(1, '#01060c');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, W, H);
  // The words and the course take the foot, so the picture stands a little higher.
  if (best) ctx.drawImage(best.canvas, 0, -50);
  const shade = ctx.createLinearGradient(0, H * 0.4, 0, H);
  shade.addColorStop(0, 'rgba(1, 9, 18, 0)');
  shade.addColorStop(0.42, 'rgba(1, 9, 18, 0.86)');
  shade.addColorStop(1, 'rgba(1, 9, 18, 0.97)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);
  drawCourse(ctx, dive);

  ctx.shadowColor = 'rgba(0, 10, 20, 0.8)';
  ctx.shadowBlur = 18;
  ctx.textAlign = 'left';
  ctx.fillStyle = FOAM;
  const facts = [
    `${Math.round(dive.depthM).toLocaleString('en-US')} m down`,
    diveTime(dive.seconds),
    ...(dive.found ? [`${dive.found.found} of ${dive.found.total} found`] : []),
  ].join('\u2003');
  ctx.font = `600 27px ${SANS}`;
  const factsWidth = ctx.measureText(facts).width;
  const textLeft = LEFT + 34;
  let size = 84;
  do {
    ctx.font = `600 ${size}px ${SERIF}`;
    size -= 4;
  } while (ctx.measureText(dive.name).width > W - textLeft * 2 - factsWidth - 40 && size > 40);
  ctx.fillText(dive.name, textLeft, 414);
  ctx.font = `600 27px ${SANS}`;
  ctx.fillStyle = LAMP;
  ctx.textAlign = 'right';
  ctx.fillText(facts, W - textLeft, 412);

  ctx.textAlign = 'left';
  ctx.fillStyle = FOAM;
  ctx.font = `600 32px ${SERIF}`;
  ctx.fillText('Bathyline', 40, 56);
  ctx.textAlign = 'right';
  ctx.font = `400 20px ${SANS}`;
  ctx.fillStyle = 'rgba(234, 246, 244, 0.85)';
  ctx.fillText(homeUrl().replace(/^https?:\/\/|\/$/g, ''), W - 40, 54);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Hand the card to the phone's share sheet, or download it where there is none. */
export async function shareDive(dive: CardDive, drawn?: Blob | null): Promise<void> {
  const blob = drawn ?? (await drawCard(dive));
  if (!blob) return;
  const { siteId, name } = dive;
  const file = new File([blob], `bathyline-${siteId}.png`, { type: 'image/png' });
  const data = {
    files: [file],
    title: `Bathyline: ${name}`,
    url: `${homeUrl()}?mission=${encodeURIComponent(siteId)}`,
  };
  try {
    if (navigator.canShare?.(data)) return await navigator.share(data);
  } catch (error) {
    if ((error as Error).name === 'AbortError') return;
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(blob);
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
