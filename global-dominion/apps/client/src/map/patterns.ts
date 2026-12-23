/** Trame disegnate a runtime, usate sia dalla mappa sia dal worker del dettaglio ravvicinato. */
export type Ctx = CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D;
export type Draw = (g: Ctx, s: number, rnd: () => number) => void;
export const rng = (seed: number) => () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };

/** Disegna in posizione p ripetendo ai bordi, così la trama non mostra giunture. */
const wrapped = (g: Ctx, s: number, x: number, y: number, r: number, fn: () => void) => {
  for (const dx of [-s, 0, s]) for (const dy of [-s, 0, s]) {
    if (x + dx < -r || x + dx > s + r || y + dy < -r || y + dy > s + r) continue;
    g.save(); g.translate(x + dx, y + dy); fn(); g.restore();
  }
};

export const canopy = (dark: string, mid: string, light: string, n: number): Draw => (g, s, rnd) => {
  const t = Array.from({ length: n }, () => ({ x: rnd() * s, y: rnd() * s, r: 1.5 + rnd() * 2.4, a: .35 + rnd() * .5 })).sort((a, b) => a.y - b.y);
  for (const { x, y, r, a } of t) wrapped(g, s, x, y, 6, () => {
    g.globalAlpha = a * .8; g.fillStyle = dark; g.beginPath(); g.ellipse(r * .45, r * .55, r * 1.1, r * .95, 0, 0, 7); g.fill();
    g.globalAlpha = a; g.fillStyle = mid; g.beginPath(); g.arc(0, 0, r, 0, 7); g.fill();
    g.globalAlpha = a * .8; g.fillStyle = light; g.beginPath(); g.arc(-r * .3, -r * .35, r * .5, 0, 7); g.fill();
  });
};
export const fields: Draw = (g, s, rnd) => {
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
export const dunes: Draw = (g, s, rnd) => {
  for (let i = 0; i < 46; i++) {
    const x = rnd() * s, y = rnd() * s, L = 14 + rnd() * 30, h = 2 + rnd() * 3;
    wrapped(g, s, x, y, 46, () => {
      g.rotate(-.35); g.globalAlpha = .13 + rnd() * .12; g.lineWidth = 1.5; g.strokeStyle = '#7d5c34';
      g.beginPath(); g.moveTo(-L / 2, 0); g.quadraticCurveTo(0, -h * 2, L / 2, 0); g.stroke();
      g.strokeStyle = '#fff0c8'; g.lineWidth = 1; g.beginPath(); g.moveTo(-L / 2, -1.6); g.quadraticCurveTo(0, -h * 2 - 1.6, L / 2, -1.6); g.stroke();
    });
  }
};
export const rock: Draw = (g, s, rnd) => {
  for (let i = 0; i < 230; i++) {
    const x = rnd() * s, y = rnd() * s, L = 3 + rnd() * 8, a = .9 + (rnd() - .5) * .9;
    wrapped(g, s, x, y, 12, () => {
      g.rotate(a); g.globalAlpha = .10 + rnd() * .16; g.lineWidth = .9; g.strokeStyle = '#231f1c'; g.beginPath(); g.moveTo(-L / 2, 0); g.lineTo(L / 2, (rnd() - .5) * 2); g.stroke();
      g.strokeStyle = '#f0e6d2'; g.beginPath(); g.moveTo(-L / 2, -1.1); g.lineTo(L / 2, -1.1); g.stroke();
    });
  }
};
/** Tessuto urbano: viali che dividono quartieri con maglie diverse, isolati irregolari con ombra, parchi. */
export const blocks: Draw = (g, s, rnd) => {
  g.fillStyle = '#8a8274'; g.fillRect(0, 0, s, s);
  const roofs = ['#b3a48e', '#a08f7c', '#bdb09a', '#94887a', '#ab8c76', '#8b8a87', '#c4b9a4', '#a57f69'];
  const house = (x: number, y: number, w: number, h: number) => {
    if (w < 1.4 || h < 1.4) return;
    g.fillStyle = 'rgba(28,25,21,.5)'; g.fillRect(x + .9, y + 1, w, h);
    g.fillStyle = roofs[Math.floor(rnd() * roofs.length)]!; g.fillRect(x, y, w, h);
    g.fillStyle = 'rgba(255,248,230,.28)'; g.fillRect(x, y, w, .6);
  };
  const fill = (x: number, y: number, w: number, h: number, d: number) => {
    if (w > 11 || h > 11 || (d > 0 && rnd() < .5 && Math.max(w, h) > 6)) {
      const street = d > 3 ? 2.2 : d > 1 ? 1.3 : .8, c = .32 + rnd() * .36;
      if (w > h) { fill(x, y, w * c - street / 2, h, d - 1); fill(x + w * c + street / 2, y, w * (1 - c) - street / 2, h, d - 1); }
      else { fill(x, y, w, h * c - street / 2, d - 1); fill(x, y + h * c + street / 2, w, h * (1 - c) - street / 2, d - 1); }
      return;
    }
    const k = rnd();
    if (k < .1) { g.fillStyle = 'rgba(92,110,66,.9)'; g.fillRect(x, y, w, h); g.fillStyle = 'rgba(52,72,42,.8)'; for (let i = 0; i < 5; i++) { g.beginPath(); g.arc(x + rnd() * w, y + rnd() * h, .9, 0, 7); g.fill(); } }
    else if (k < .3 && w > 5 && h > 5) { house(x, y, w, h * .32); house(x, y + h * .32, w * .3, h * .68); house(x + w * .7, y + h * .32, w * .3, h * .68); } // corte
    else house(x, y, w, h);
  };
  fill(1, 1, s - 2, s - 2, 7);
};
