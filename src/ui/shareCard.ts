/** The picture a player sends to a friend: the best frame of the dive, the place, how deep. */

const W = 1200;
const H = 630;

let best: { canvas: HTMLCanvasElement; score: number } | null = null;

/** Offer a rendered frame (inside the frame that drew it). The most contrasted one is kept. */
export function keepBestShot(source: HTMLCanvasElement, subjectY: number, primary: boolean): void {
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
    const score = Math.sqrt(Math.max(0, squares / n - (sum / n) ** 2)) * (primary ? 1.5 : 1);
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

async function drawCard(name: string, depthM: number): Promise<Blob | null> {
  await Promise.all([
    document.fonts?.load("600 90px 'Source Serif 4'"),
    document.fonts?.load("400 26px 'DM Sans'"),
  ]).catch(() => {});
  const canvas = document.createElement('canvas');
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const water = ctx.createLinearGradient(0, 0, 0, H);
  water.addColorStop(0, '#0b4a63');
  water.addColorStop(1, '#01060c');
  ctx.fillStyle = water;
  ctx.fillRect(0, 0, W, H);
  if (best) ctx.drawImage(best.canvas, 0, 0);
  const shade = ctx.createLinearGradient(0, H * 0.35, 0, H);
  shade.addColorStop(0, 'rgba(1, 7, 14, 0)');
  shade.addColorStop(1, 'rgba(1, 7, 14, 0.92)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, W, H);

  const left = 64;
  ctx.shadowColor = 'rgba(0, 10, 20, 0.7)';
  ctx.shadowBlur = 18;
  ctx.fillStyle = '#eaf6f4';
  let size = 96;
  do {
    ctx.font = `600 ${size}px 'Source Serif 4', Georgia, serif`;
    size -= 4;
  } while (ctx.measureText(name).width > W - left * 2 && size > 40);
  ctx.fillText(name, left, H - 118);
  ctx.font = "600 34px 'Source Serif 4', Georgia, serif";
  ctx.fillStyle = '#ffc58a';
  ctx.fillText(`${Math.round(depthM).toLocaleString('en-US')} m down`, left, H - 62);
  ctx.textAlign = 'right';
  ctx.fillStyle = '#eaf6f4';
  ctx.fillText('Bathyline', W - left, H - 84);
  ctx.font = "400 20px 'DM Sans', system-ui, sans-serif";
  ctx.fillStyle = 'rgba(234, 246, 244, 0.8)';
  ctx.fillText(homeUrl().replace(/^https?:\/\/|\/$/g, ''), W - left, H - 54);
  // The depth line, as on the dive.
  ctx.shadowBlur = 0;
  ctx.fillStyle = 'rgba(234, 246, 244, 0.4)';
  ctx.fillRect(32, 32, 1, H - 64);
  ctx.fillStyle = '#ffc58a';
  ctx.fillRect(32, H - 75, 16, 2);
  return new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
}

/** Hand the card to the phone's share sheet, or download it where there is none. */
export async function shareDive(siteId: string, name: string, depthM: number): Promise<void> {
  const blob = await drawCard(name, depthM);
  if (!blob) return;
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
