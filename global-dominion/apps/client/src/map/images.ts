import type { Map as MlMap } from 'maplibre-gl';

import { blocks, rng, type Ctx, type Draw } from './patterns.ts';

/** Icone della mappa, disegnate a runtime: nessun file, nitide su ogni schermo. */
function make(size: number, ratio: number, draw: Draw, seed = 7): ImageData {
  const c = document.createElement('canvas'); c.width = c.height = size * ratio;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.scale(ratio, ratio);
  draw(g, size, rng(seed));
  return g.getImageData(0, 0, c.width, c.height);
}
const hatch: Draw = (g, s) => {
  g.strokeStyle = '#0d1114'; g.lineWidth = 2.2; g.globalAlpha = .75; g.beginPath();
  for (let i = -s; i < s * 2; i += s / 2) { g.moveTo(i, s + 1); g.lineTo(i + s + 2, -1); } g.stroke();
};

/* ── icone ── */
const INK = '#12171b', IVORY = '#f3ecdc', AMBER = '#e9b44c';
const ringed = (g: Ctx, s: number, fn: () => void) => { g.translate(s / 2, s / 2); g.lineJoin = 'round'; g.lineCap = 'round'; fn(); };
const star = (g: Ctx, r: number, k = .42) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * k : r; g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); };
const cityIcon = (t: number): Draw => (g, s) => ringed(g, s, () => {
  const r = [2.1, 3.2, 4.1, 5.1][t]!;
  g.fillStyle = 'rgba(8,12,15,.45)'; g.beginPath(); g.arc(.4, 1, r + 1.6, 0, 7); g.fill();
  if (t === 3) { g.fillStyle = IVORY; g.strokeStyle = INK; g.lineWidth = 1.4; g.beginPath(); g.rect(-r, -r, r * 2, r * 2); g.fill(); g.stroke(); g.fillStyle = INK; g.fillRect(-r + 2.6, -r + 2.6, r * 2 - 5.2, r * 2 - 5.2); return; }
  g.fillStyle = IVORY; g.strokeStyle = INK; g.lineWidth = 1.3; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill(); g.stroke();
  if (t >= 1) { g.fillStyle = INK; g.beginPath(); g.arc(0, 0, r * (t === 2 ? .5 : .36), 0, 7); g.fill(); }
});
const capIcon: Draw = (g, s) => ringed(g, s, () => {
  g.fillStyle = 'rgba(8,12,15,.5)'; g.beginPath(); g.arc(.4, 1.2, 8.6, 0, 7); g.fill();
  g.fillStyle = INK; g.strokeStyle = IVORY; g.lineWidth = 1.3; g.beginPath(); g.arc(0, 0, 7.4, 0, 7); g.fill(); g.stroke();
  g.fillStyle = AMBER; star(g, 5.6); g.fill();
});
const plate = (glyph: (g: Ctx) => void, bg = '#232c33'): Draw => (g, s) => ringed(g, s, () => {
  g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(-7.4, -6.2, 15.6, 15.2); g.fillStyle = bg; g.strokeStyle = '#d9d2c0'; g.lineWidth = .9; g.beginPath(); g.rect(-7.6, -7.6, 15.2, 15.2); g.fill(); g.stroke();
  g.fillStyle = IVORY; g.strokeStyle = IVORY; g.lineWidth = 1.3; glyph(g);
});
const planePath = (g: Ctx, k: number) => { g.beginPath(); for (const [x, y] of [[0, -6], [1, -3], [1.1, -1], [6, 2], [6, 3.4], [1.1, 1.8], [.8, 4.4], [2.4, 5.6], [2.4, 6.4], [0, 5.8]] as const) g.lineTo(x * k, y * k); for (const [x, y] of [[2.4, 6.4], [2.4, 5.6], [.8, 4.4], [1.1, 1.8], [6, 3.4], [6, 2], [1.1, -1], [1, -3]] as const) g.lineTo(-x * k, y * k); g.closePath(); };
const anchor = (g: Ctx, k: number) => { g.beginPath(); g.arc(0, -4 * k, 1.4 * k, 0, 7); g.moveTo(0, -2.6 * k); g.lineTo(0, 5 * k); g.moveTo(-2.6 * k, -1 * k); g.lineTo(2.6 * k, -1 * k); g.moveTo(-4.6 * k, 1.4 * k); g.quadraticCurveTo(-4 * k, 5 * k, 0, 5 * k); g.quadraticCurveTo(4 * k, 5 * k, 4.6 * k, 1.4 * k); g.stroke(); };
const runway = (mil: boolean): Draw => (g, s) => ringed(g, s, () => {
  // base aerea vista dall'alto: pista, raccordo, piazzale, hangar
  g.fillStyle = mil ? 'rgba(94,98,76,.85)' : 'rgba(120,116,100,.75)'; g.beginPath(); g.ellipse(2, 0, 15, 29, 0, 0, 7); g.fill();
  g.fillStyle = 'rgba(20,22,24,.5)'; g.fillRect(-5.2, -26.4, 7, 54);
  g.fillStyle = '#4a4d50'; g.fillRect(-6, -27, 7, 54); g.fillRect(6.4, -14, 3.4, 30); g.fillRect(-1, -14.5, 9, 3); g.fillRect(-1, 13, 9, 3);
  g.fillStyle = '#75777a'; g.fillRect(9.6, -7, 6, 16);
  g.strokeStyle = '#e8e4d4'; g.lineWidth = .8; g.setLineDash([3.4, 2.8]); g.beginPath(); g.moveTo(-2.5, -23); g.lineTo(-2.5, 23); g.stroke(); g.setLineDash([]);
  g.fillStyle = '#e8e4d4'; for (const y of [-26, 24]) for (let i = 0; i < 3; i++) g.fillRect(-5.2 + i * 2, y, 1, 2.2);
  for (let i = 0; i < 3; i++) { g.fillStyle = '#1b1d1e'; g.fillRect(11.6, -5.6 + i * 5, 4.4, 3.8); g.fillStyle = mil ? '#6f7758' : '#b7b2a4'; g.fillRect(11, -6.2 + i * 5, 4.4, 3.8); }
});
const docks: Draw = (g, s) => ringed(g, s, () => {
  g.fillStyle = 'rgba(12,20,26,.35)'; g.fillRect(-15, -2, 31, 5);
  g.fillStyle = '#8b8577'; g.fillRect(-16, -4, 32, 5);
  for (const x of [-13, -3.5, 6]) { g.fillStyle = 'rgba(12,20,26,.4)'; g.fillRect(x + .8, 1.4, 4, 14); g.fillStyle = '#a49d8d'; g.fillRect(x, .6, 4, 14); }
  g.fillStyle = '#b5533c'; g.fillRect(-14, -7.4, 6, 3.2); g.fillStyle = '#c9a64f'; g.fillRect(-6.6, -7.4, 6, 3.2); g.fillStyle = '#5b7f96'; g.fillRect(.8, -7.4, 6, 3.2); g.fillStyle = '#b9b3a4'; g.fillRect(8.2, -8.2, 7, 4);
  g.fillStyle = '#3c454b'; g.beginPath(); g.moveTo(-7.8, 3); g.lineTo(-5.2, 3); g.lineTo(-5.2, 12); g.lineTo(-6.5, 14.6); g.lineTo(-7.8, 12); g.fill();
});
/** Varchi sui fiumi: ponte in muratura dove passa una strada, traghetto o guado altrove. Disegnati di traverso al fiume. */
const bridge: Draw = (g, s) => ringed(g, s, () => {
  g.fillStyle = 'rgba(8,16,22,.55)'; g.fillRect(-7, -2.6, 14, 6.6);
  g.fillStyle = '#efe3c4'; g.fillRect(-7, -2.8, 14, 5.6); g.fillStyle = '#6d6353'; g.fillRect(-7, -1.3, 14, 2.6);
  g.fillStyle = '#2b2a26'; for (const x of [-7, 5.6]) for (const y of [-3.8, 2.4]) g.fillRect(x, y, 1.4, 1.4);
});
const ford: Draw = (g, s) => ringed(g, s, () => {
  g.lineCap = 'round'; for (const [c, w] of [['rgba(8,16,22,.7)', 3.4], ['#efe3c4', 1.7]] as const) { g.strokeStyle = c; g.lineWidth = w; g.setLineDash([.1, 4]); g.beginPath(); g.moveTo(-6, 0); g.lineTo(6.2, 0); g.stroke(); } g.setLineDash([]);
});
const DOT: Draw = (g, s) => ringed(g, s, () => { g.fillStyle = '#efe8d8'; g.strokeStyle = 'rgba(18,23,27,.9)'; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, 1.7, 0, 7); g.fill(); g.stroke(); });
const PEAK: Draw = (g, s) => ringed(g, s, () => { g.fillStyle = '#2a2622'; g.strokeStyle = 'rgba(243,236,220,.75)'; g.lineWidth = .9; g.beginPath(); g.moveTo(0, -3.4); g.lineTo(3.6, 2.8); g.lineTo(-3.6, 2.8); g.closePath(); g.stroke(); g.fill(); });

export function addImages(map: MlMap): void {
  const hi = Math.min(3, Math.max(2, Math.ceil(devicePixelRatio || 1)));
  const pat = (id: string, size: number, d: Draw, seed?: number) => map.addImage(id, make(size, 2, d, seed), { pixelRatio: 2 });
  const ico = (id: string, size: number, d: Draw) => map.addImage(id, make(size, hi, d), { pixelRatio: hi });
  pat('p-urban', 256, blocks, 3); pat('p-hatch', 12, hatch);
  for (const t of [0, 1, 2, 3]) ico(`city-${t}`, 18, cityIcon(t));
  ico('city-cap', 22, capIcon); ico('town', 8, DOT); ico('peak', 12, PEAK);
  ico('runway-0', 64, runway(false)); ico('runway-1', 64, runway(true)); ico('docks', 40, docks); ico('bridge', 18, bridge); ico('ford', 18, ford);
  ico('b-air_base', 20, plate((g) => { planePath(g, .92); g.fill(); }));
  ico('b-naval_base', 20, plate((g) => anchor(g, .95)));
  ico('b-army_base', 20, plate((g) => { g.beginPath(); g.moveTo(-5, 4.6); g.lineTo(0, -5); g.lineTo(5, 4.6); g.closePath(); g.moveTo(0, -1); g.lineTo(0, 4.6); g.stroke(); }));
  ico('b-industry', 20, plate((g) => { g.beginPath(); g.moveTo(-5.4, 5); g.lineTo(-5.4, -1); g.lineTo(-2, 1.2); g.lineTo(-2, -1); g.lineTo(1.4, 1.2); g.lineTo(1.4, -5.4); g.lineTo(3.8, -5.4); g.lineTo(3.8, 5); g.closePath(); g.fill(); }));
  ico('b-bunker', 20, plate((g) => { g.beginPath(); g.moveTo(-5.6, 4); g.lineTo(-5.6, 1); g.quadraticCurveTo(0, -7, 5.6, 1); g.lineTo(5.6, 4); g.closePath(); g.fill(); g.fillStyle = '#232c33'; g.fillRect(-3.4, .2, 6.8, 1.5); }));
  ico('b-hospital', 20, plate((g) => { g.fillStyle = '#d8584a'; g.fillRect(-1.6, -5, 3.2, 10); g.fillRect(-5, -1.6, 10, 3.2); }));
  ico('b-research_lab', 20, plate((g) => { g.beginPath(); g.moveTo(-1.6, -5.4); g.lineTo(-1.6, -1); g.lineTo(-5, 5); g.lineTo(5, 5); g.lineTo(1.6, -1); g.lineTo(1.6, -5.4); g.moveTo(-2.8, -5.4); g.lineTo(2.8, -5.4); g.stroke(); }));
  ico('b-recruiting_office', 20, plate((g) => { g.beginPath(); g.arc(0, -2.6, 2.3, 0, 7); g.fill(); g.beginPath(); g.moveTo(-4.6, 5.2); g.quadraticCurveTo(-4.2, .6, 0, .6); g.quadraticCurveTo(4.2, .6, 4.6, 5.2); g.fill(); }));
}
