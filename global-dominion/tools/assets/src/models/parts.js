// Componenti ricorrenti: cingoli, ruote, luci, antenne, armi, carichi.
const TAU = Math.PI * 2;
function hull2d(pts) {
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]), cr = (o, a, b) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const half = (arr) => { const s = []; for (const q of arr) { while (s.length > 1 && cr(s[s.length - 2], s[s.length - 1], q) <= 0) s.pop(); s.push(q); } s.pop(); return s; };
  return [...half(p), ...half(p.slice().reverse())];
}
/** Treno di rotolamento completo su un lato (centrato in z). circles: [x,y,r] in ordine: primo = rinvio, ultimo = ruota motrice. */
export function track(k, z, width, circles, { wheelR = 0.33, th = 0.07, pitch = 0.17, hub = 'hub', returns = [] } = {}) {
  const pts = circles.flatMap(([x, y, r]) => Array.from({ length: 20 }, (_, i) => [x + Math.cos((i / 20) * TAU) * r, y + Math.sin((i / 20) * TAU) * r]));
  const loop = hull2d(pts), n = loop.length; let acc = 0;
  for (let i = 0; i < n; i++) {
    const a = loop[i], b = loop[(i + 1) % n], L = Math.hypot(b[0] - a[0], b[1] - a[1]), ang = (Math.atan2(b[1] - a[1], b[0] - a[0]) * 180) / Math.PI;
    k.box('track', (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, z, L + 0.02, th, width, { r: 0, rot: [0, 0, ang] });
    for (let d = pitch - acc; d < L; d += pitch) { const t = d / L; const nx = Math.sin((ang * Math.PI) / 180), ny = -Math.cos((ang * Math.PI) / 180); k.box('track', a[0] + (b[0] - a[0]) * t + nx * th * 0.6, a[1] + (b[1] - a[1]) * t + ny * th * 0.6, z, pitch * 0.42, th * 0.8, width * 0.96, { r: 0, rot: [0, 0, ang] }); }
    acc = (acc + L) % pitch;
  }
  const s = Math.sign(z) || 1;
  circles.forEach(([x, y, r], i) => {
    const end = i === 0 || i === circles.length - 1, rr = r - th * 0.7;
    for (const o of [-1, 1]) { const zz = z + o * width * 0.24; k.cyl(end ? 'hub' : 'rubber', x, y, zz, rr, rr, width * 0.3, 'z', 22); }
    k.cyl(hub, x, y, z + s * width * 0.4, rr * 0.74, rr * 0.7, width * 0.06, 'z', 22); k.cyl('dark', x, y, z + s * width * 0.44, rr * 0.45, rr * 0.4, width * 0.03, 'z', 16); k.cyl(hub, x, y, z + s * width * 0.47, rr * 0.24, rr * 0.2, width * 0.1, 'z', 10);
    if (end && i) for (let j = 0; j < 11; j++) { const a = (j / 11) * TAU; k.box('metal', x + Math.cos(a) * rr * 0.98, y + Math.sin(a) * rr * 0.98, z + s * width * 0.3, 0.09, 0.05, 0.06, { r: 0, rot: [0, 0, (a * 180) / Math.PI] }); }
  });
  for (const [x, y] of returns) k.cyl('hub', x, y, z, 0.09, 0.09, width * 0.7, 'z', 12);
}
export function wheel(k, x, z, r, w, { y = r, hub = 'hub' } = {}) {
  const s = Math.sign(z) || 1;
  k.lathe('rubber', x, y, z, [[-w / 2, r * 0.6], [-w / 2, r * 0.86], [-w * 0.36, r], [w * 0.36, r], [w / 2, r * 0.86], [w / 2, r * 0.6]], 'z', 28);
  for (let i = 0; i < 20; i++) { const a = (i / 20) * TAU; for (const o of [-1, 1]) k.box('rubber', x + Math.cos(a) * r * 1.0, y + Math.sin(a) * r * 1.0, z + o * w * 0.26, 0.05, r * 0.11, w * 0.42, { r: 0, rot: [0, o * 12, (a * 180) / Math.PI] }); }
  k.cyl(hub, x, y, z + s * w * 0.3, r * 0.62, r * 0.56, w * 0.2, 'z', 22); k.cyl('dark', x, y, z + s * w * 0.405, r * 0.44, r * 0.36, w * 0.03, 'z', 18); k.cyl(hub, x, y, z + s * w * 0.45, r * 0.22, r * 0.17, w * 0.16, 'z', 12);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU; k.cyl('metal', x + Math.cos(a) * r * 0.5, y + Math.sin(a) * r * 0.5, z + s * w * 0.42, 0.02, 0.02, 0.03, 'z', 6); }
}
export const light = (k, x, y, z, r = 0.08) => { k.cyl('dark', x, y, z, r * 1.25, r * 1.3, r * 1.2, 'x', 14); k.cyl('mark', x + r * 0.55, y, z, r, r, r * 0.4, 'x', 14); };
export const antenna = (k, x, y, z, h = 2.2, lean = -0.22) => { h *= 0.55; k.cyl('dark', x, y + 0.08, z, 0.05, 0.035, 0.2); k.tube('dark', [x, y + 0.1, z], [x + lean * h, y + h, z], 0.018, 0.008, { seg: 5 }); };
/** Lanciafumogeni: 2 file da n tubi. */
export function smoke(k, x, y, z, s, n = 3) { k.at([x, y, z], [0, -s * 40, 0], () => { k.box('dark', 0, 0, 0, 0.12, 0.26, 0.12 * n + 0.06); for (let r = 0; r < 2; r++) for (let i = 0; i < n; i++) k.tube('army', [0, -0.06 + r * 0.13, (i - (n - 1) / 2) * 0.13], [0.22, 0.04 + r * 0.13, (i - (n - 1) / 2) * 0.14], 0.05, 0.05, { seg: 8 }); }); }
/** Mitragliatrice con scudo opzionale; sviluppata lungo +X dall'origine. */
export function hmg(k, x, y, z, { len = 1.2, shield = false, elev = 4 } = {}) {
  k.at([x, y, z], [0, 0, elev], () => { k.box('gun', 0, 0, 0, 0.55, 0.13, 0.11); k.tube('gun', [0.25, 0.01, 0], [len, 0.01, 0], 0.026, 0.02, { seg: 8 }); k.cyl('gun', len, 0.01, 0, 0.032, 0.032, 0.12, 'x', 8); k.box('olive', -0.02, 0, 0.16, 0.26, 0.2, 0.18); k.box('gun', -0.32, 0, 0, 0.12, 0.08, 0.2); k.cyl('gun', 0, -0.16, 0, 0.05, 0.03, 0.24); });
  if (shield) for (const s of [1, -1]) k.box('army2', x + 0.18, y + 0.02, z + s * 0.26, 0.035, 0.46, 0.34, { rot: [0, s * 22, 0] });
}
/** Boccaporto tondo con periscopi. */
export function hatch(k, mat, x, y, z, r = 0.32) { k.cyl(mat, x, y + 0.05, z, r * 1.12, r * 1.05, 0.12); k.dome(mat, [x, y + 0.1, z], r * 0.92, [1, 0.28, 1]); k.box('metal', x - r * 0.4, y + 0.2, z, 0.05, 0.04, 0.2); for (let i = 0; i < 5; i++) { const a = -1.2 + i * 0.6; k.box('glass', x + Math.cos(a) * r * 1.05, y + 0.13, z + Math.sin(a) * r * 1.05, 0.09, 0.1, 0.16, { rot: [0, (-a * 180) / Math.PI, 0], r: 0.01 }); } }
export const roll = (k, x, y, z, len, r = 0.14, axis = 'z', mat = 'canvas') => { k.cyl(mat, x, y, z, r, r, len, axis, 14); for (const o of [-0.3, 0.3]) axis === 'z' ? k.cyl('dark', x, y, z + len * o, r * 1.05, r * 1.05, 0.04, axis, 14) : k.cyl('dark', x + len * o, y, z, r * 1.05, r * 1.05, 0.04, axis, 14); };
/** Griglia motore. */
export function grille(k, x, y, z, sx, sz, n = 7) { k.box('dark', x, y, z, sx, 0.05, sz, { r: 0 }); for (let i = 0; i < n; i++) k.box('army', x - sx / 2 + ((i + 0.5) * sx) / n, y + 0.03, z, (sx / n) * 0.45, 0.05, sz * 0.96, { r: 0, rot: [0, 0, 30] }); }
/** Cesta portaoggetti in tondino. */
export function basket(k, x, y, z, sx, sy, sz) { const P = []; for (const h of [0, 0.5, 1]) { const Y = y + h * sy; P.push([[x, Y, z - sz / 2], [x - sx, Y, z - sz / 2]], [[x - sx, Y, z - sz / 2], [x - sx, Y, z + sz / 2]], [[x - sx, Y, z + sz / 2], [x, Y, z + sz / 2]]); } const n = Math.round(sz / 0.35); for (let i = 0; i <= n; i++) P.push([[x - sx, y, z - sz / 2 + (i / n) * sz], [x - sx, y + sy, z - sz / 2 + (i / n) * sz]]); for (const [a, b] of P) k.tube('olive', a, b, 0.022, 0.022, { seg: 5 }); }
/** Cabina di camion militare 8x8/6x6; muso in x=0, si estende verso -X. */
export function cab(k, { x = 0, w = 2.5, y = 1.05, h = 1.75, len = 2.1, mat = 'army', armored = false } = {}) {
  k.at([x, y, 0], () => {
    k.prof(mat, [[-len, 0], [-0.05, 0], [0, 0.12], [0, 0.72], [-0.38, h - 0.08], [-0.55, h], [-len, h]], w, { bevel: 0.07 });
    // parabrezza e finestrini
    k.at([-0.2, 1.2, 0], [0, 0, 27.5], () => { for (const s of [1, -1]) k.box('glass', 0.02, 0.0, s * w * 0.235, 0.03, h * 0.36, w * 0.42, { r: 0.012 }); k.box(mat, 0.03, 0, 0, 0.03, h * 0.42, 0.06, { r: 0 }); });
    for (const s of [1, -1]) { k.prof('glass', [[-0.42, 0.86], [-1.2, 0.86], [-1.2, h - 0.2], [-0.62, h - 0.2]], 0.03, { z: s * (w / 2 + 0.005), bevel: 0.005 }); k.box('dark', -1.28, 0.75, s * (w / 2 + 0.015), 0.02, 1.35, 0.02, { r: 0 }); k.box('dark', -0.36, 0.5, s * (w / 2 + 0.015), 0.02, 0.8, 0.02, { r: 0 }); k.box('dark', -1.15, 0.66, s * (w / 2 + 0.03), 0.16, 0.04, 0.04); k.tube('dark', [-0.2, 1.1, s * w * 0.5], [-0.02, 1.25, s * (w * 0.5 + 0.22)], 0.02, 0.02, { seg: 5 }); k.box('dark', 0, 1.18, s * (w * 0.5 + 0.24), 0.07, 0.42, 0.22); }
    for (let i = 0; i < 5; i++) k.box('dark', 0.01, 0.28 + i * 0.075, 0, 0.03, 0.035, w * 0.5, { r: 0 });
    k.box('dark', 0.06, -0.12, 0, 0.24, 0.32, w * 0.98); for (const s of [1, -1]) light(k, 0.14, -0.1, s * w * 0.38, 0.09);
    if (armored) k.cyl(mat, -1.1, h + 0.05, 0.45, 0.36, 0.34, 0.1); else k.cyl(mat, -1.1, h + 0.03, 0.5, 0.3, 0.3, 0.06);
  });
}
/** Telaio 8x8 / 6x6 con ruote. axles: posizioni x. */
export function chassis(k, x0, x1, axles, { r = 0.6, w = 0.42, half = 1.02, y = null } = {}) {
  const Y = y ?? r + 0.18; for (const s of [1, -1]) k.box('dark', (x0 + x1) / 2, Y, s * 0.42, x1 - x0, 0.26, 0.12);
  for (const a of axles) { k.tube('dark', [a, r, -half], [a, r, half], 0.09); k.sphere('dark', [a, r, 0], 0.22); for (const s of [1, -1]) wheel(k, a, s * half, r, w); }
}
/** Rivestimento reticolato (reti mimetiche arrotolate, casse) su un fianco. */
export function crates(k, x, y, z, list) { for (const [dx, sx, sy, sz, m] of list) { k.box(m ?? 'olive', x + dx, y + sy / 2, z, sx, sy, sz); k.box('dark', x + dx, y + sy * 0.72, z + Math.sign(z) * sz * 0.5, sx * 0.9, 0.025, 0.02, { r: 0 }); } }
/** Pezzo d'artiglieria: dalla culatta lungo +X. */
export function barrel(k, x, y, z, len, r, elev, { brake = true, evac = 0.45, mat = 'army', sleeve = 0.35 } = {}) {
  k.at([x, y, z], [0, 0, elev], () => {
    k.cyl(mat, len * sleeve * 0.5, 0, 0, r * 1.75, r * 1.5, len * sleeve, 'x', 20); k.cyl(mat, len * 0.5, 0, 0, r * 1.15, r, len, 'x', 20);
    if (evac) { k.cyl(mat, len * evac, 0, 0, r * 1.9, r * 1.9, len * 0.11, 'x', 20); k.cyl(mat, len * (evac + 0.075), 0, 0, r * 1.9, r * 1.1, len * 0.04, 'x', 20); k.cyl(mat, len * (evac - 0.075), 0, 0, r * 1.1, r * 1.9, len * 0.04, 'x', 20); }
    if (brake) { k.box('gun', len + r * 1.4, 0, 0, r * 5, r * 2.7, r * 3.8, { r: r * 0.6 }); for (const s of [0.2, 0.65]) k.box('hole', len + r * (s * 4 - 0.6), 0, 0, r * 0.9, r * 1.7, r * 3.95, { r: 0 }); } else k.cyl('gun', len, 0, 0, r * 1.2, r * 1.2, r * 2, 'x', 20);
    k.cyl('hole', len + (brake ? r * 3.9 : r * 1.02), 0, 0, r * 0.7, r * 0.7, 0.02, 'x', 16);
  });
}
