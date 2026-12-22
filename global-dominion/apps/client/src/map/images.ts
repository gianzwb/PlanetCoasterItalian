import type { Map as MlMap } from 'maplibre-gl';

/** Trame e icone della mappa, disegnate a runtime: nessun file, nitide su ogni schermo. */
type Draw = (g: CanvasRenderingContext2D, s: number, rnd: () => number) => void;
const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

function make(size: number, ratio: number, draw: Draw, seed = 7): ImageData {
  const c = document.createElement('canvas'); c.width = c.height = size * ratio;
  const g = c.getContext('2d', { willReadFrequently: true })!; g.scale(ratio, ratio);
  draw(g, size, rng(seed));
  return g.getImageData(0, 0, c.width, c.height);
}
/** Disegna in posizione p ripetendo ai bordi, così la trama non mostra giunture. */
const wrapped = (g: CanvasRenderingContext2D, s: number, x: number, y: number, r: number, fn: () => void) => {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    if (x + dx < -r || x + dx > s + r || y + dy < -r || y + dy > s + r) continue;
    g.save(); g.translate(x + dx, y + dy); fn(); g.restore();
  }
};

const canopy = (dark: string, mid: string, light: string, n: number): Draw => (g, s, rnd) => {
  const t = Array.from({ length: n }, () => ({ x: rnd() * s, y: rnd() * s, r: 1.5 + rnd() * 2.4, a: .35 + rnd() * .5 })).sort((a, b) => a.y - b.y);
  for (const { x, y, r, a } of t) wrapped(g, s, x, y, 6, () => {
    g.globalAlpha = a * .8; g.fillStyle = dark; g.beginPath(); g.ellipse(r * .45, r * .55, r * 1.1, r * .95, 0, 0, 7); g.fill();
    g.globalAlpha = a; g.fillStyle = mid; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
    g.globalAlpha = a * .8; g.fillStyle = light; g.beginPath(); g.arc(-r * .3, -r * .35, r * .5, 0, 7); g.fill();
  });
};
const fields: Draw = (g, s, rnd) => {
  // mosaico di appezzamenti: suddivisione ricorsiva
  const tones = ['#c9bb7a', '#8f9a58', '#b3a765', '#7d8c4e', '#d2c58c', '#9ba465', '#a58f5a'];
  const cut = (x: number, y: number, w: number, h: number, d: number) => {
    if (d > 0 && (w > 26 || h > 26 || rnd() > .45) && Math.max(w, h) > 12) {
      if (w > h) { const c = w * (.35 + rnd() * .3); cut(x, y, c, h, d - 1); cut(x + c, y, w - c, h, d - 1); }
      else { const c = h * (.35 + rnd() * .3); cut(x, y, w, c, d - 1); cut(x, y + c, w, h - c, d - 1); }
      return;
    }
    g.globalAlpha = .10 + rnd() * .26; g.fillStyle = tones[Math.floor(rnd() * tones.length)]!; g.fillRect(x, y, w, h);
    if (rnd() > .55) { g.globalAlpha = .10; g.strokeStyle = '#4d4a26'; g.lineWidth = .5; const v = rnd() > .5; g.beginPath(); for (let i = 2; i < (v ? w : h); i += 2.4) { if (v) { g.moveTo(x + i, y); g.lineTo(x + i, y + h); } else { g.moveTo(x, y + i); g.lineTo(x + w, y + i); } } g.stroke(); }
    g.globalAlpha = .26; g.strokeStyle = '#4f5a30'; g.lineWidth = .6; g.strokeRect(x, y, w, h);
  };
  cut(0, 0, s, s, 7);
};
const dunes: Draw = (g, s, rnd) => {
  for (let i = 0; i < 46; i++) {
    const x = rnd() * s, y = rnd() * s, L = 14 + rnd() * 30, h = 2 + rnd() * 3;
    wrapped(g, s, x, y, 46, () => {
      g.rotate(-.35); g.globalAlpha = .13 + rnd() * .12; g.lineWidth = 1.5; g.strokeStyle = '#7d5c34';
      g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -h * 2, L / 2, 0); g.stroke();
      g.strokeStyle = '#fff0c8'; g.lineWidth = 1; g.beginPath(); g.moveTo(-L / 2, -1.6); g.quadraticCurveTo(0, -h * 2 - 1.6, L / 2, -1.6); g.stroke();
    });
  }
};
const rock: Draw = (g, s, rnd) => {
  for (let i = 0; i < 230; i++) {
    const x = rnd() * s, y = rnd() * s, L = 3 + rnd() * 8, a = .9 + (rnd() - .5) * .9;
    wrapped(g, s, x, y, 12, () => {
      g.rotate(a); g.globalAlpha = .10 + rnd() * .16; g.lineWidth = .9; g.strokeStyle = '#231f1c'; g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L / 2, (rnd() - .5) * 2); g.stroke();
      g.strokeStyle = '#f0e6d2'; g.beginPath(); g.moveTo(-L / 2, -1.1); g.lineTo(L / 2, -1.1); g.stroke();
    });
  }
};
const blocks: Draw = (g, s, rnd) => {
  // isolati con ombra e strade tra l'uno e l'altro
  g.fillStyle = '#6f6b62'; g.globalAlpha = .55; g.fillRect(0, 0, s, s); g.globalAlpha = 1;
  const roofs = ['#b9ae9c', '#a3998a', '#c6b9a2', '#968b80', '#b59c86', '#8f8f8d', '#cfc6b5'];
  const n = 8, u = s / n;
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
    if (rnd() < .07) { g.globalAlpha = .75; g.fillStyle = '#6d7f4f'; g.fillRect(i * u + 1.2, j * u + 1.2, u - 2.4, u - 2.4); continue; }
    const v = rnd() > .5, k = rnd() > .4 ? 2 : 1;
    for (let q = 0; q < k; q++) {
      const x = i * u + 1.3 + (v ? (q * (u - 2.2)) / k : 0), y = j * u + 1.3 + (v ? 0 : (q * (u - 2.2)) / k), w = (v ? (u - 2.2) / k : u - 2.2) - .8, h = (v ? u - 2.2 : (u - 2.2) / k) - .8;
      g.globalAlpha = .5; g.fillStyle = '#1b1a18'; g.fillRect(x + 1, y + 1.1, w, h);
      g.globalAlpha = .95; g.fillStyle = roofs[Math.floor(rnd() * roofs.length)]!; g.fillRect(x, y, w, h);
      g.globalAlpha = .3; g.fillStyle = '#fff'; g.fillRect(x, y, w, .7);
    }
  }
};
const hatch: Draw = (g, s) => {
  g.strokeStyle = '#0d1114'; g.lineWidth = 2.2; g.globalAlpha = .75; g.beginPath();
  for (let i = -s; i < s * 2; i += s / 2) { g.moveTo(i, s + 1); g.lineTo(i + s + 2, -1); } g.stroke();
};

/* ── icone ── */
const INK = '#12171b', IVORY = '#f3ecdc', AMBER = '#e9b44c';
const ringed = (g: CanvasRenderingContext2D, s: number, fn: () => void) => { g.translate(s / 2, s / 2); g.lineJoin = 'round'; g.lineCap = 'round'; fn(); };
const star = (g: CanvasRenderingContext2D, r: number, k = .42) => { g.beginPath(); for (let i = 0; i < 10; i++) { const a = -Math.PI / 2 + (i * Math.PI) / 5, q = i % 2 ? r * k : r; g.lineTo(Math.cos(a) * q, Math.sin(a) * q); } g.closePath(); };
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
const plate = (glyph: (g: CanvasRenderingContext2D) => void, bg = '#232c33'): Draw => (g, s) => ringed(g, s, () => {
  g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(-7.4, -6.2, 15.6, 15.2); g.fillStyle = bg; g.strokeStyle = '#d9d2c0'; g.lineWidth = .9; g.beginPath(); g.rect(-7.6, -7.6, 15.2, 15.2); g.fill(); g.stroke();
  g.fillStyle = IVORY; g.strokeStyle = IVORY; g.lineWidth = 1.3; glyph(g);
});
const planePath = (g: CanvasRenderingContext2D, k: number) => { g.beginPath(); for (const [x, y] of [[0, -6], [1, -3], [1.1, -1], [6, 2], [6, 3.4], [1.1, 1.8], [.8, 4.4], [2.4, 5.6], [2.4, 6.4], [0, 5.8]] as const) g.lineTo(x * k, y * k); for (const [x, y] of [[2.4, 6.4], [2.4, 5.6], [.8, 4.4], [1.1, 1.8], [6, 3.4], [6, 2], [1.1, -1], [1, -3]] as const) g.lineTo(-x * k, y * k); g.closePath(); };
const anchor = (g: CanvasRenderingContext2D, k: number) => { g.beginPath(); g.arc(0, -4 * k, 1.4 * k, 0, 7); g.moveTo(0, -2.6 * k); g.lineTo(0, 5 * k); g.moveTo(-2.6 * k, -1 * k); g.lineTo(2.6 * k, -1 * k); g.moveTo(-4.6 * k, 1.4 * k); g.quadraticCurveTo(-4 * k, 5 * k, 0, 5 * k); g.quadraticCurveTo(4 * k, 5 * k, 4.6 * k, 1.4 * k); g.stroke(); };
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
const DOT: Draw = (g, s) => ringed(g, s, () => { g.fillStyle = '#efe8d8'; g.strokeStyle = 'rgba(18,23,27,.9)'; g.lineWidth = 1; g.beginPath(); g.arc(0, 0, 1.7, 0, 7); g.fill(); g.stroke(); });
const PEAK: Draw = (g, s) => ringed(g, s, () => { g.fillStyle = '#2a2622'; g.strokeStyle = 'rgba(243,236,220,.75)'; g.lineWidth = .9; g.beginPath(); g.moveTo(0, -3.4); g.lineTo(3.6, 2.8); g.lineTo(-3.6, 2.8); g.closePath(); g.stroke(); g.fill(); });

export function addImages(map: MlMap): void {
  const hi = Math.min(3, Math.max(2, Math.ceil(devicePixelRatio || 1)));
  const pat = (id: string, size: number, d: Draw, seed?: number) => map.addImage(id, make(size, 2, d, seed), { pixelRatio: 2 });
  const ico = (id: string, size: number, d: Draw) => map.addImage(id, make(size, hi, d), { pixelRatio: hi });
  pat('p-forest', 128, canopy('#1d2f20', '#41583a', '#6b8255', 620));
  pat('p-jungle', 128, canopy('#152a18', '#34552f', '#64844a', 760), 9);
  pat('p-field', 128, fields, 21); pat('p-desert', 128, dunes, 5); pat('p-rock', 128, rock, 13); pat('p-urban', 64, blocks, 3); pat('p-hatch', 12, hatch);
  for (const t of [0, 1, 2, 3]) ico(`city-${t}`, 18, cityIcon(t));
  ico('city-cap', 22, capIcon); ico('town', 8, DOT); ico('peak', 12, PEAK);
  ico('runway-0', 64, runway(false)); ico('runway-1', 64, runway(true)); ico('docks', 40, docks);
  ico('b-air_base', 20, plate((g) => { planePath(g, .92); g.fill(); }));
  ico('b-naval_base', 20, plate((g) => anchor(g, .95)));
  ico('b-army_base', 20, plate((g) => { g.beginPath(); g.moveTo(-5, 4.6); g.lineTo(0, -5); g.lineTo(5, 4.6); g.closePath(); g.moveTo(0, -1); g.lineTo(0, 4.6); g.stroke(); }));
  ico('b-industry', 20, plate((g) => { g.beginPath(); g.moveTo(-5.4, 5); g.lineTo(-5.4, -1); g.lineTo(-2, 1.2); g.lineTo(-2, -1); g.lineTo(1.4, 1.2); g.lineTo(1.4, -5.4); g.lineTo(3.8, -5.4); g.lineTo(3.8, 5); g.closePath(); g.fill(); }));
  ico('b-bunker', 20, plate((g) => { g.beginPath(); g.moveTo(-5.6, 4); g.lineTo(-5.6, 1); g.quadraticCurveTo(0, -7, 5.6, 1); g.lineTo(5.6, 4); g.closePath(); g.fill(); g.fillStyle = '#232c33'; g.fillRect(-3.4, .2, 6.8, 1.5); }));
  ico('b-hospital', 20, plate((g) => { g.fillStyle = '#d8584a'; g.fillRect(-1.6, -5, 3.2, 10); g.fillRect(-5, -1.6, 10, 3.2); }));
  ico('b-research_lab', 20, plate((g) => { g.beginPath(); g.moveTo(-1.6, -5.4); g.lineTo(-1.6, -1); g.lineTo(-5, 5); g.lineTo(5, 5); g.lineTo(1.6, -1); g.lineTo(1.6, -5.4); g.moveTo(-2.8, -5.4); g.lineTo(2.8, -5.4); g.stroke(); }));
  ico('b-recruiting_office', 20, plate((g) => { g.beginPath(); g.arc(0, -2.6, 2.3, 0, 7); g.fill(); g.beginPath(); g.moveTo(-4.6, 5.2); g.quadraticCurveTo(-4.2, .6, 0, .6); g.quadraticCurveTo(4.2, .6, 4.6, 5.2); g.fill(); }));
}
