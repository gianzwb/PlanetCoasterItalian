/// <reference lib="webworker" />
/**
 * Dettaglio ravvicinato: ingrandisce la tessera dipinta e vi intreccia trame procedurali (chiome, campi, dune, roccia,
 * increspature) pesate dalla copertura del suolo e dal colore stesso del terreno, così le transizioni restano morbide.
 */
import { canopy, dunes, fields, rng, type Draw } from './patterns.ts';

interface Job { id: number; z: number; x: number; y: number; dense: number; src: 5 | 6; base: string }
const N = 512, M = N - 1;
declare const self: DedicatedWorkerGlobalScope;

/* ── trame come fattori moltiplicativi, periodiche su 512 px ── */
const draw = (d: Draw, seed: number, size = 256): Uint8ClampedArray => {
  const c = new OffscreenCanvas(size, size), g = c.getContext('2d', { willReadFrequently: true })!;
  g.fillStyle = '#808080'; g.fillRect(0, 0, size, size); d(g, size, rng(seed));
  return g.getImageData(0, 0, size, size).data;
};
/** Rumore a gradiente periodico, con distorsione del dominio, illuminato da nord-ovest: micro-rilievo senza griglia visibile. */
function relief(octaves: [number, number][], ridged: boolean, warp: number, seed: number): Float32Array {
  const rnd = rng(seed);
  const layer = (cells: number, dx?: Float32Array, dy?: Float32Array): Float32Array => {
    const o = new Float32Array(N * N), k = cells / N, gx = new Float32Array(cells * cells), gy = new Float32Array(cells * cells);
    for (let i = 0; i < gx.length; i++) { const t = rnd() * 6.2832; gx[i] = Math.cos(t); gy[i] = Math.sin(t); }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const i = y * N + x, fx = (x + (dx ? dx[i]! : 0)) * k, fy = (y + (dy ? dy[i]! : 0)) * k, x0 = Math.floor(fx), y0 = Math.floor(fy), tx = fx - x0, ty = fy - y0;
      const xa = ((x0 % cells) + cells) % cells, xb = (xa + 1) % cells, ya = (((y0 % cells) + cells) % cells) * cells, yb = (ya + cells) % (cells * cells);
      const u = tx * tx * tx * (tx * (tx * 6 - 15) + 10), v = ty * ty * ty * (ty * (ty * 6 - 15) + 10);
      const A = gx[ya + xa]! * tx + gy[ya + xa]! * ty, B = gx[ya + xb]! * (tx - 1) + gy[ya + xb]! * ty, C = gx[yb + xa]! * tx + gy[yb + xa]! * (ty - 1), D = gx[yb + xb]! * (tx - 1) + gy[yb + xb]! * (ty - 1);
      o[i] = (A + (B - A) * u) * (1 - v) + (C + (D - C) * u) * v;
    }
    return o;
  };
  const wx = layer(8), wy = layer(8), h = new Float32Array(N * N);
  for (let i = 0; i < h.length; i++) { wx[i]! *= warp; wy[i]! *= warp; }
  for (const [cells, amp] of octaves) { const l = layer(cells, wx, wy); for (let i = 0; i < h.length; i++) h[i]! += (ridged ? -Math.abs(l[i]!) * 1.6 : l[i]!) * amp; }
  const o = new Float32Array(N * N);
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) o[y * N + x] = Math.max(-1, Math.min(1, h[y * N + x]! - h[((y - 1) & M) * N + ((x - 1) & M)]!));
  return o;
}
let P: { field: Uint8ClampedArray; tree: Uint8ClampedArray; sand: Uint8ClampedArray; rock: Float32Array; wave: Float32Array } | null = null;
const patterns = () => P ??= {
  field: draw(fields, 21), tree: draw(canopy('#3a4638', '#7d8a72', '#c2cba6', 2600), 7), sand: draw(dunes, 5),
  rock: relief([[8, 20], [16, 11], [32, 5.5], [64, 2.4]], true, 26, 11), wave: relief([[16, 6], [48, 3], [128, 1.4]], false, 12, 4),
};

/* ── risorse ── */
const tiles = new Map<string, Promise<ImageBitmap>>();
const image = async (url: string) => { const r = await fetch(url); if (!r.ok) throw new Error(`${url}: ${r.status}`); return createImageBitmap(await r.blob()); };
function tile(url: string): Promise<ImageBitmap> {
  let t = tiles.get(url);
  if (t) tiles.delete(url); else { t = image(url); t.catch(() => tiles.delete(url)); }
  tiles.set(url, t);
  if (tiles.size > 24) { const [k, old] = tiles.entries().next().value!; tiles.delete(k); void old.then((b) => b.close(), () => {}); }
  return t;
}
let cover: Promise<ImageData> | null = null;
const coverMap = (base: string) => cover ??= image(`${base}geo/cover.webp`).then((b) => { const g = new OffscreenCanvas(b.width, b.height).getContext('2d')!; g.drawImage(b, 0, 0); return g.getImageData(0, 0, b.width, b.height); });

const ss = (a: number, b: number, v: number) => { const t = v <= a ? 0 : v >= b ? 1 : (v - a) / (b - a); return t * t * (3 - 2 * t); };
const canvas = new OffscreenCanvas(N, N), ctx = canvas.getContext('2d', { willReadFrequently: true })!;
const G = 17;

async function render(j: Job): Promise<ImageBitmap> {
  const [cov, src] = await Promise.all([coverMap(j.base), tile(`${j.base}tiles/${j.src}/${j.x >> (j.z - j.src)}/${j.y >> (j.z - j.src)}.webp`)]);
  const p = patterns(), n = 2 ** (j.z - j.src), size = N * n;
  ctx.imageSmoothingEnabled = true; ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, -(j.x % n) * N, -(j.y % n) * N, size, size);
  const img = ctx.getImageData(0, 0, N, N), d = img.data;
  // pesi di copertura su una griglia rada, poi interpolati
  const w = new Float32Array(G * G * 3), W = cov.width, H = cov.height, world = 2 ** j.z;
  for (let gy = 0; gy < G; gy++) {
    const lat = (Math.atan(Math.sinh(Math.PI * (1 - (2 * (j.y + gy / (G - 1))) / world))) * 180) / Math.PI, fy = Math.min(H - 1.001, Math.max(0, ((90 - lat) / 180) * H - .5)), y0 = Math.floor(fy), ty = fy - y0;
    for (let gx = 0; gx < G; gx++) {
      const fx = (((j.x + gx / (G - 1)) / world) * W - .5 + W) % W, x0 = Math.floor(fx), tx = fx - x0, x1 = (x0 + 1) % W;
      for (let k = 0; k < 3; k++) {
        const s = (x: number, y: number) => cov.data[(y * W + x) * 4 + k]!;
        w[(gy * G + gx) * 3 + k] = ((s(x0, y0) * (1 - tx) + s(x1, y0) * tx) * (1 - ty) + (s(x0, y0 + 1) * (1 - tx) + s(x1, y0 + 1) * tx) * ty) / 255;
      }
    }
  }
  const level = j.z - j.dense, k = level <= 7 ? .5 : level === 8 ? .85 : 1, step = N / (G - 1);
  const { field, tree, sand, rock, wave } = p;
  for (let y = 0; y < N; y++) {
    const gy = Math.min(G - 2, Math.floor(y / step)), ty = y / step - gy;
    for (let x = 0; x < N; x++) {
      const i = (y * N + x) * 4, r = d[i]!, g = d[i + 1]!, b = d[i + 2]!, lum = r * .3 + g * .55 + b * .15;
      const sea = ss(2, 20, b - r) * (1 - ss(190, 225, lum));
      const n1 = y * N + x;
      if (sea > .98) { const f = 1 + wave[n1]! * .11 * k; d[i] = r * f; d[i + 1] = g * f; d[i + 2] = b * f; continue; }
      const gx = Math.min(G - 2, Math.floor(x / step)), tx = x / step - gx, q = (gy * G + gx) * 3, A = (1 - tx) * (1 - ty), B = tx * (1 - ty), C = (1 - tx) * ty, D = tx * ty;
      let wf = w[q]! * A + w[q + 3]! * B + w[q + G * 3]! * C + w[q + G * 3 + 3]! * D;
      let wt = w[q + 1]! * A + w[q + 4]! * B + w[q + G * 3 + 1]! * C + w[q + G * 3 + 4]! * D;
      let ws = w[q + 2]! * A + w[q + 5]! * B + w[q + G * 3 + 2]! * C + w[q + G * 3 + 5]! * D;
      const snow = ss(188, 222, lum), green = ss(-14, 12, g - r), bare = ss(26, 60, r - b);
      // il colore corregge la copertura: i versanti scuri e verdi si coprono d'alberi, le conche chiare di campi
      const dark = 1 - ss(84, 128, lum);
      const free = (1 - sea) * (1 - snow);
      wt = Math.min(1, wt * (.3 + .7 * green) * (.3 + .7 * dark) + wf * green * dark * .8) * free;
      wf = Math.max(0, Math.min(1, wf + (1 - ws) * green * .5) * (1 - dark) - wt * .6) * free;
      wf *= .05 + .95 * green;
      ws = Math.max(ws, 1 - green) * bare * free;
      const wr = Math.max(0, 1 - wf * 1.1 - ws * .8 - wt * .85) * (1 - sea);
      const o = ((y & 255) * 256 + (x & 255)) * 4, R = 1 + rock[n1]! * .5 * wr * k + wave[n1]! * .11 * sea * k;
      const fT = wt * k, fF = wf * k * 1.5, fS = ws * k * 1.25;
      for (let c = 0; c < 3; c++) d[i + c] = d[i + c]! * R * (1 + (tree[o + c]! / 128 - 1) * fT) * (1 + (field[o + c]! / 128 - 1) * fF) * (1 + (sand[o + c]! / 128 - 1) * fS);
    }
  }
  ctx.putImageData(img, 0, 0);
  return createImageBitmap(canvas);
}

/* ── coda: prima le ultime richieste, cioè la vista attuale ── */
const queue: Job[] = []; let busy = false;
async function pump(): Promise<void> {
  if (busy) return; busy = true;
  for (let j = queue.pop(); j; j = queue.pop()) {
    let out: ImageBitmap | null = null;
    try { out = await render(j); } catch { /* resta visibile la tessera di base */ }
    self.postMessage({ id: j.id, image: out }, out ? [out] : []);
    await new Promise((k) => setTimeout(k)); // lascia passare gli annullamenti
  }
  busy = false;
}
self.onmessage = (e: MessageEvent<Job | { cancel: number }>) => {
  const m = e.data;
  if ('cancel' in m) { const i = queue.findIndex((q) => q.id === m.cancel); if (i >= 0) queue.splice(i, 1); return; }
  queue.push(m); void pump();
};
