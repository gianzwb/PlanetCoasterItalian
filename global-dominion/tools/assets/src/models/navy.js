// Navi e sottomarini. Prua +X, galleggiamento y = 0.
const BOOT = { mat: 'boot', h: 0.7 };
/** Stazioni di scafo da nave da guerra: L lunghezza, B larghezza, D bordo libero a poppa, Df a prua. */
function lines(L, B, D, Df, { flare = 1, stern = 0.82, rake = 0.07 } = {}) {
  const h = L / 2, b = B / 2;
  return [
    { x: -h, d: b * stern, w: b * stern * 0.86, y: D, x0: -h + 0.8 }, { x: -h * 0.6, d: b * 0.97, w: b * 0.9, y: D }, { x: -h * 0.1, d: b, w: b * 0.95, y: D }, { x: h * 0.25, d: b * 0.97, w: b * 0.84, y: D + (Df - D) * 0.12 },
    { x: h * 0.5, d: b * 0.84, w: b * 0.6, y: D + (Df - D) * 0.34 }, { x: h * 0.72, d: b * 0.6 * flare, w: b * 0.32, y: D + (Df - D) * 0.6 }, { x: h * 0.88, d: b * 0.33 * flare, w: b * 0.12, y: D + (Df - D) * 0.83, x0: h * 0.86 }, { x: h, d: 0.12, w: 0.05, y: Df, x0: h * (1 - rake) },
  ];
}
const deckY = (st, x) => { for (let i = 0; i + 1 < st.length; i++) if (x <= st[i + 1].x) { const t = (x - st[i].x) / (st[i + 1].x - st[i].x); return st[i].y + (st[i + 1].y - st[i].y) * t; } return st[st.length - 1].y; };
/** Blocco di sovrastruttura con fianchi inclinati. */
const block = (k, x0, x1, w, y0, y1, { mat = 'shipUp', f = 1.2, r = 0.6, side = 0.8, cham = 0, glass = null } = {}) => {
  const c = cham, lo = c ? k.sym([[x0, w / 2 - c], [x0 + c, w / 2], [x1 - c * 1.4, w / 2], [x1, w / 2 - c * 1.6]]) : k.sym([[x0, w / 2], [x1, w / 2]]);
  const hi = c ? k.sym([[x0 + r, w / 2 - c - side * 0.5], [x0 + c + r * 0.5, w / 2 - side], [x1 - c * 1.4 - f * 0.5, w / 2 - side], [x1 - f, w / 2 - c * 1.6 - side * 0.5]]) : k.sym([[x0 + r, w / 2 - side], [x1 - f, w / 2 - side]]);
  k.prism(mat, lo, hi, y0, y1);
  if (glass) { // fascia vetrata della plancia, aderente ai fianchi inclinati, con montanti
    const cx = (x0 + x1) / 2, at = (y, e) => lo.map((p, i) => { const t = (y - y0) / (y1 - y0), q = hi[i]; const x = p[0] + (q[0] - p[0]) * t, z = p[1] + (q[1] - p[1]) * t; return [x + Math.sign(x - cx) * e, z + Math.sign(z) * e]; });
    const A = at(glass, 0.07), B = at(glass + 1.1, 0.07); k.prism('glass', A, B, glass, glass + 1.1);
    for (let i = 0; i < A.length; i++) { const j = (i + 1) % A.length, L = Math.hypot(A[j][0] - A[i][0], A[j][1] - A[i][1]), n = Math.max(1, Math.round(L / 1.3)); for (let q = 0; q < n; q++) { const t = q / n, m = (P) => [P[i][0] + (P[j][0] - P[i][0]) * t, P[i][1] + (P[j][1] - P[i][1]) * t], a = m(A), b = m(B); k.tube('shipUp', [a[0], glass, a[1]], [b[0], glass + 1.1, b[1]], 0.12, 0.12, { seg: 4 }); } }
  }
};
const gun127 = (k, x, y, s = 1) => k.at([x, y, 0], () => k.scale(s, s, s, () => { k.cyl('ship', 0, 0.25, 0, 2.0, 1.9, 0.5, 'y', 26); k.prism('shipUp', k.sym([[-2.3, 1.1], [-1.6, 1.5], [1.0, 1.5], [2.0, 0.8]]), k.sym([[-2.0, 0.8], [-1.5, 1.05], [0.3, 1.0], [0.9, 0.55]]), 0.45, 2.6); k.tube('ship', [1.2, 1.5, 0], [3.0, 1.85, 0], 0.3, 0.24); k.tube('ship', [2.6, 1.78, 0], [8.0, 2.75, 0], 0.17, 0.12); k.cyl('gun', 0, 0, 0, 0.01, 0.01, 0.01); }));
const vls = (k, x, y, nx, nz, c = 1.1) => { k.box('ship', x, y + 0.12, 0, nx * c + 0.6, 0.3, nz * c + 0.6, { r: 0.05 }); for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) k.box('deck', x + (i - (nx - 1) / 2) * c, y + 0.3, (j - (nz - 1) / 2) * c, c * 0.84, 0.1, c * 0.84, { r: 0.03 }); };
const ciws = (k, x, y, z, face = 0) => k.at([x, y, z], [0, face, 0], () => { k.box('ship', 0, 0.5, 0, 1.3, 1.0, 1.3); k.cyl('whiteP', 0, 1.9, 0, 0.62, 0.62, 1.7, 'y', 18); k.dome('whiteP', [0, 2.75, 0], 0.62); k.tube('gun', [0.4, 1.35, 0], [2.1, 1.45, 0], 0.17, 0.12); });
const radome = (k, x, y, z, r) => { k.cyl('shipUp', x, y + r * 0.3, z, r * 0.5, r * 0.45, r * 0.8); k.sphere('whiteP', [x, y + r * 1.4, z], r, [1, 1, 1], 20); };
const boat = (k, x, y, z) => k.at([x, y, z], () => { k.loft('orange', [{ x: -2.6, w: 0.8, h: 0.45 }, { x: 0.8, w: 0.85, h: 0.5 }, { x: 2.8, y: 0.25, w: 0.15, h: 0.2 }], { seg: 12 }); k.box('dark', -0.4, 0.35, 0, 3.4, 0.3, 0.9); k.box('gun', -1, -0.55, 0, 0.3, 0.6, 1.6); k.box('gun', 1, -0.55, 0, 0.3, 0.6, 1.6); });
const funnel = (k, x, y, w, l, h, lean = 1.2) => { k.prism('shipUp', k.sym([[x - l / 2, w / 2], [x + l / 2, w / 2]]), k.sym([[x - l / 2 - lean + 0.5, w / 2 - 0.7], [x + l / 2 - lean - 0.7, w / 2 - 0.7]]), y, y + h); k.box('dark', x - lean, y + h + 0.05, 0, l * 0.72, 0.4, w - 1.8, { r: 0.05 }); for (const s of [1, -1]) k.cyl('black', x - lean + (s * l) / 6, y + h + 0.5, 0, 0.75, 0.7, 1.1, 'y', 14); for (let i = 0; i < 4; i++) for (const s of [1, -1]) k.box('dark', x - lean * 0.3, y + h * 0.35 + i * 0.5, s * (w / 2 - 0.3 - i * 0.07), l * 0.5, 0.16, 0.12, { r: 0 }); };
/** Albero a traliccio con antenne. */
const mast = (k, x, y, h, { lat = true, dish = true, s = 1 } = {}) => {
  if (lat) { for (const [dx, dz] of [[1.5, 1.4], [1.5, -1.4], [-2.6, 0]]) k.tube('shipUp', [x + dx * s, y, dz * s], [x - 0.5 * s, y + h * 0.75, dz * 0.15 * s], 0.24 * s, 0.17 * s); for (const t of [0.25, 0.5]) k.tube('shipUp', [x + 1.5 * s * (1 - t), y + h * t, -1.4 * s * (1 - t)], [x + 1.5 * s * (1 - t), y + h * t, 1.4 * s * (1 - t)], 0.13 * s); }
  k.tube('shipUp', [x - 0.5 * s, y + h * 0.6, 0], [x - 0.5 * s, y + h, 0], 0.22 * s, 0.08 * s); k.box('shipUp', x - 0.5 * s, y + h * 0.62, 0, 0.3 * s, 0.24 * s, 7 * s); k.box('shipUp', x - 0.5 * s, y + h * 0.76, 0, 0.24 * s, 0.2 * s, 4.6 * s); for (const z of [-3.3, -1.7, 1.7, 3.3]) k.tube('dark', [x - 0.5 * s, y + h * 0.62, z * s], [x - 0.5 * s, y + h * 0.62 + 1.6 * s, z * s], 0.06, 0.03, { seg: 5 });
  if (dish) k.at([x + 0.9 * s, y + h * 0.5, 0], [0, 25, 6], () => { k.box('dark', 0, 0, 0, 0.24 * s, 1.1 * s, 4.2 * s, { r: 0.08 }); });
  k.sphere('whiteP', [x - 0.5 * s, y + h, 0], 0.32 * s, [1, 1, 1], 10);
};
const helipad = (k, x, y, l, w) => { const c = Math.min(l, w) * 0.33; k.box('flight', x, y + 0.03, 0, l, 0.08, w, { r: 0 }); for (let i = 0; i < 28; i++) { const a = (i / 28) * 6.2832; k.box('mark', x + Math.cos(a) * c, y + 0.09, Math.sin(a) * c, 0.24, 0.02, (6.2832 * c) / 27, { r: 0, rot: [0, (-a * 180) / Math.PI, 0] }); } for (const s of [1, -1]) k.box('mark', x + s * c * 0.42, y + 0.09, 0, 0.3, 0.02, c * 0.95, { r: 0 }); k.box('mark', x, y + 0.09, 0, c * 0.84, 0.02, 0.3, { r: 0 }); for (const s of [1, -1]) k.box('mark', x, y + 0.085, s * (w / 2 - 0.4), l * 0.94, 0.02, 0.18, { r: 0 }); };
const canisters = (k, x, y, n = 2, w = 5) => { for (const s of [1, -1]) k.at([x, y, s * 0.3], [0, s * 90, 0], () => k.at([0, 0.9, 0], [0, 0, 14], () => { for (let i = 0; i < n; i++) for (const h of [0, 0.75]) k.cyl('ship', w * 0.12, h, (i - (n - 1) / 2) * 0.85 + s * 0.0, 0.34, 0.34, w, 'x', 12); k.box('gun', 0.3, -0.4, 0, 1.2, 0.5, n * 0.9); })); };
const rails = (k, st, inset = 0.25, h = 1.1) => { for (const s of [1, -1]) for (let i = 0; i + 1 < st.length; i++) { const a = st[i], b = st[i + 1]; k.tube('shipUp', [a.x, a.y + h, s * Math.max(0.05, a.d - inset)], [b.x, b.y + h, s * Math.max(0.05, b.d - inset)], 0.05, 0.05, { seg: 4 }); const n = Math.max(1, Math.round((b.x - a.x) / 3)); for (let j = 0; j < n; j++) { const t = j / n; const X = a.x + (b.x - a.x) * t, Y = a.y + (b.y - a.y) * t, Z = s * Math.max(0.05, a.d + (b.d - a.d) * t - inset); k.tube('shipUp', [X, Y, Z], [X, Y + h, Z], 0.04, 0.04, { seg: 4 }); } } };
const bowGear = (k, x, y) => { for (const s of [1, -1]) { k.cyl('dark', x, y + 0.3, s * 0.9, 0.4, 0.4, 0.6); k.box('dark', x + 2.4, y + 0.08, s * 0.9, 4, 0.12, 0.18, { r: 0 }); } k.tube('shipUp', [x + 6.5, y, 0], [x + 6.8, y + 3, 0], 0.08, 0.05); };
const SEA = (card, sprite, foamScale = 0.35) => ({ card: { az: 50, el: 13, ...card }, sprite, foamScale });

export function corvette(k) {
  const st = lines(82, 12.5, 4.6, 7.4, { flare: 1.05 }); k.hull('ship', 'deck', st, { boot: BOOT }); k.wake(st, { spread: 2.2 }); rails(k, st);
  gun127(k, 23.5, deckY(st, 23.5), 0.75); bowGear(k, 31, deckY(st, 31));
  block(k, -12, 16, 11, 4.7, 8.4, { f: 2.4, cham: 1.2, side: 1 }); block(k, 0, 13, 8.6, 8.4, 11.6, { f: 1.8, cham: 1, side: 0.7, glass: 9.7 });
  k.prism('shipUp', k.sym([[0.5, 2.2], [6.5, 2.2]]), k.sym([[2.6, 0.8], [5, 0.8]]), 11.6, 19); k.box('dark', 5.4, 14.6, 0, 0.3, 1.4, 1.8, { rot: [0, 0, 16] }); k.sphere('whiteP', [3.8, 19.7, 0], 1.0); k.box('shipUp', 3.8, 16.6, 0, 0.3, 0.3, 6.4); k.tube('dark', [3.8, 20, 0], [3.8, 23.5, 0], 0.09, 0.04, { seg: 5 });
  funnel(k, -7.5, 8.4, 5.4, 5, 3.4); canisters(k, -14.8, 4.7, 3, 4.6); ciws(k, -11, 8.4, 3.6, 180); boat(k, -3.5, 9.6, 4.8); boat(k, -3.5, 9.6, -4.8); helipad(k, -29, 4.7, 21, 11.6); block(k, -18.8, -12, 9.5, 4.7, 8, { side: 0.5 });
  return SEA({ el: 14 }, { scale: [0.92, 1.25, 1.75], zoom: 1.02 });
}
export function frigate(k) {
  const st = lines(125, 15.5, 5.6, 8.8); k.hull('ship', 'deck', st, { boot: BOOT }); k.wake(st, { spread: 2.8 }); rails(k, st);
  gun127(k, 42, deckY(st, 42), 0.85); vls(k, 33, deckY(st, 33), 5, 4); bowGear(k, 50, deckY(st, 50));
  block(k, 6, 28, 14, 6.0, 10.4, { f: 2.2, cham: 1.6, side: 1 }); block(k, 12, 25.5, 11, 10.4, 14, { f: 2, cham: 1.4, side: 0.9, glass: 12.2 }); block(k, 14, 22, 7, 14, 16.4, { cham: 0.8 });
  mast(k, 16.5, 16.2, 13); radome(k, 21, 16.4, 0, 1.0); radome(k, 12.6, 10.6, 4.4, 0.9); radome(k, 12.6, 10.6, -4.4, 0.9);
  canisters(k, 1.6, 6, 4, 5); funnel(k, -8.5, 8.4, 7, 7.5, 6, 1.4); block(k, -16, -2.5, 11.5, 5.8, 8.6); boat(k, -5, 9.8, 5.4); boat(k, -5, 9.8, -5.4);
  block(k, -34, -17, 13.4, 5.8, 11.4, { f: 0.8, side: 0.7 }); k.box('dark', -34.0, 8.2, 0, 0.3, 4.6, 8.4, { rot: [0, 0, -5] }); for (let i = 0; i < 6; i++) k.box('shipUp', -34.1, 6.4 + i * 0.75, 0, 0.3, 0.14, 8.2, { r: 0, rot: [0, 0, -5] }); ciws(k, -23, 11.4, 0, 180); mast(k, -18.5, 11.2, 8, { dish: false, s: 0.75 }); helipad(k, -48, 5.7, 26, 14);
  return SEA({}, { scale: [0.9, 1.3, 2.0], zoom: 1.02 });
}
export function destroyer(k) {
  const st = lines(155, 20, 6.4, 10.4, { flare: 1.08 }); k.hull('ship', 'deck', st, { boot: BOOT }); k.wake(st, { spread: 3.3 }); rails(k, st);
  gun127(k, 54, deckY(st, 54)); vls(k, 43.5, deckY(st, 43.5), 4, 8); bowGear(k, 63, deckY(st, 63));
  // sovrastruttura Aegis: volume poligonale con quattro facce radar
  block(k, 8, 37, 18.4, 6.9, 12.4, { f: 1.8, cham: 3.2, side: 1.3 }); block(k, 11, 35, 15.6, 12.4, 17.4, { f: 2.2, cham: 4.0, side: 1.4 }); block(k, 15, 32, 12.4, 17.4, 20.6, { f: 1.6, cham: 2.4, side: 0.8, glass: 18.7 });
  for (const s of [1, -1]) { k.at([30.4, 14.9, s * 5.0], [0, -s * 51, 0], () => { k.box('radome', 0.1, 0, 0, 0.24, 3.7, 3.7, { r: 0.7, rot: [0, 0, 16] }); }); k.at([14.0, 14.9, s * 5.9], [0, -s * 135, 0], () => k.box('radome', 0.2, 0, 0, 0.24, 3.7, 3.7, { r: 0.7, rot: [0, 0, 14] })); }
  mast(k, 20.5, 20.4, 17, { s: 1.15 }); radome(k, 26, 20.6, 3.4, 0.9); radome(k, 26, 20.6, -3.4, 0.9); radome(k, 13.4, 17.4, 0, 1.2); ciws(k, 38.6, 9.4, 0);
  funnel(k, 3, 11.0, 9, 9.5, 8.4, 1.8); block(k, -5, 9, 15, 6.6, 11); boat(k, 4.4, 9.4, 8.6); boat(k, 4.4, 9.4, -8.6); canisters(k, -9.6, 6.6, 4, 5.6); funnel(k, -20, 11, 9, 9.5, 7.6, 1.8); block(k, -28, -13, 15.4, 6.6, 11.2);
  for (const x of [-9.5, -28.5]) k.at([x, 11.4, 0], [0, 0, -12], () => { k.cyl('shipUp', 0, 0.4, 0, 0.7, 0.6, 1.6); k.lathe('whiteP', 0, 2.1, 0, [[0.4, 0.05], [0.15, 0.9], [-0.2, 1.3]], 'x', 22); });
  block(k, -46, -29, 16.4, 6.6, 12.2, { f: 0.8, side: 0.8 }); vls(k, -35, 12.2, 5, 8); for (const s of [1, -1]) k.box('dark', -46.1, 9.0, s * 3.6, 0.3, 4.8, 5.4, { rot: [0, 0, -5] }); ciws(k, -43.5, 12.2, 0, 180); helipad(k, -61, 6.5, 28, 17);
  return SEA({ el: 13 }, { scale: [0.88, 1.35, 2.1], zoom: 1.02 });
}
export function cruiser(k) {
  const st = lines(182, 21, 7.4, 12, { flare: 1.12, rake: 0.09 }); k.hull('ship', 'deck', st, { boot: BOOT }); k.wake(st, { spread: 3.6 }); rails(k, st);
  gun127(k, 64, deckY(st, 64), 1.1); vls(k, 52, deckY(st, 52), 6, 8); bowGear(k, 75, deckY(st, 75));
  block(k, 12, 45, 19, 7.8, 14, { f: 1.6, cham: 2, side: 0.8 }); block(k, 15, 43, 17, 14, 19.6, { f: 1.4, cham: 1.6, side: 0.6 }); block(k, 20, 41.5, 14, 19.6, 23.4, { f: 1.6, cham: 1.8, side: 0.6, glass: 21.4 });
  k.box('radome', 42.7, 16.9, -3.4, 0.24, 4, 4, { r: 0.8, rot: [0, 0, 9] }); k.box('radome', 30, 16.9, 8.4, 4, 4, 0.24, { r: 0.8 }); k.box('radome', 30, 16.9, -8.4, 4, 4, 0.24, { r: 0.8 });
  mast(k, 25, 23.2, 20, { s: 1.35 }); radome(k, 36, 23.4, 3.8, 1.1); radome(k, 36, 23.4, -3.8, 1.1);
  // lanciatori inclinati lungo i fianchi
  k.mirror(() => { for (const x of [36, 29, 22, 15]) k.at([x, 9.3, 9.6], [0, 0, 13], () => { for (const d of [0, 1.35]) { k.cyl('ship', 0, 0.8, d - 0.4, 0.66, 0.66, 7.4, 'x', 16); k.cyl('dark', 3.72, 0.8, d - 0.4, 0.56, 0.56, 0.05, 'x', 14); } }); });
  funnel(k, 8, 13.6, 10, 9, 9.5, 1.4); block(k, -1, 13, 16, 7.6, 13.8); funnel(k, -10, 13.6, 10, 9, 8.5, 1.4); block(k, -18, -3, 16, 7.6, 13.8); boat(k, 4, 11, 9.4); boat(k, 4, 11, -9.4); boat(k, -12, 11, 9.4); boat(k, -12, 11, -9.4);
  block(k, -44, -20, 17.6, 7.6, 14.4, { f: 1, side: 0.7 }); mast(k, -24, 14.2, 15, { s: 1.05 }); block(k, -34, -26, 12, 14.4, 18); k.box('radome', -34.0, 16.2, 2, 0.24, 3, 3, { r: 0.6 }); ciws(k, -38, 14.4, 4.4, 180); ciws(k, -38, 14.4, -4.4, 180);
  k.box('dark', -44.1, 10.6, 0, 0.3, 5.4, 9); helipad(k, -57, 7.5, 24, 18); vls(k, -72, 7.4, 5, 8); k.at([-83, 7.4, 0], [0, 180, 0], () => gun127(k, 0, 0, 0.9));
  return SEA({ el: 13 }, { scale: [0.86, 1.3, 2.3], zoom: 1.02 });
}
function sub(k, { L, r, sail, sailL, tail = true, hump = 0 }) {
  const h = L / 2, y = -r * 0.42;
  k.loft('subHull', [{ x: -h, y: y - 0.3, w: 0.2, h: 0.2 }, { x: -h * 0.82, y: y - 0.2, w: r * 0.42, h: r * 0.42 }, { x: -h * 0.6, y, w: r * 0.82, h: r * 0.82 }, { x: -h * 0.4, y, w: r, h: r }, { x: h * 0.6, y, w: r, h: r }, { x: h * 0.82, y, w: r * 0.86, h: r * 0.86 }, { x: h * 0.94, y, w: r * 0.55, h: r * 0.55 }, { x: h, y, w: 0.3, h: 0.3 }], { seg: 40, crease: 1 });
  if (hump) k.loft('subHull', [{ x: sail - hump - 12, y: y + r * 0.8, w: r * 0.2, h: 0.2 }, { x: sail - hump - 6, y: y + r * 0.76, w: r * 0.72, h: r * 0.52, n: 3 }, { x: sail - sailL * 0.4, y: y + r * 0.76, w: r * 0.72, h: r * 0.52, n: 3 }, { x: sail + 4, y: y + r * 0.8, w: r * 0.3, h: 0.3 }], { seg: 24 });
  const T = y + r, wl = (x, w) => ({ x, d: w, w, y: 0 }); const w0 = Math.sqrt(r * r - y * y); k.wake([wl(-h * 0.6, 0.8), wl(-h * 0.42, w0 * 0.92), wl(-h * 0.1, w0), wl(h * 0.6, w0), wl(h * 0.82, w0 * 0.72), wl(h * 0.93, 0.6)], { spread: r * 0.6, tail: 0.35 });
  // vela
  k.wing('subHull', [{ p: [sail + sailL / 2, T - 0.8, 0], c: sailL, t: r * 0.62 }, { p: [sail + sailL / 2 - 0.4, T + 4.6, 0], c: sailL * 0.95, t: r * 0.55 }, { p: [sail + sailL / 2 - 0.9, T + 5.2, 0], c: sailL * 0.86, t: r * 0.4 }], { up: [0, 0, 1] }); k.box('hole', sail + sailL * 0.26, T + 5.15, 0, 1.6, 0.12, 0.9, { r: 0 });
  for (const [dx, hh, rr] of [[0.6, 3.6, 0.17], [-0.7, 2.6, 0.24], [-1.9, 4.4, 0.13], [-3.0, 2.0, 0.2]]) k.tube('metal', [sail + dx, T + 5, 0], [sail + dx, T + 5 + hh, 0], rr, rr * 0.8); k.box('dark', sail - 0.7, T + 7.7, 0, 0.3, 0.5, 1.8);
  k.wing('subHull', [{ p: [sail + 1.4, T + 3.2, -r * 0.95], c: 1.5, t: 0.2 }, { p: [sail + 1.8, T + 3.2, 0], c: 2.2, t: 0.34 }, { p: [sail + 1.4, T + 3.2, r * 0.95], c: 1.5, t: 0.2 }]);
  k.wing('subHull', [{ p: [-h * 0.84, y, 0], c: 6, t: 0.8 }, { p: [-h * 0.92, y + r * 1.45, 0], c: 3.4, t: 0.4 }], { up: [0, 0, 1] });
  k.box('deck', h * 0.1, T - 0.02, 0, L * 0.5, 0.1, r * 0.3, { r: 0.02 }); for (const x of [h * 0.5, -h * 0.3, h * 0.66]) k.cyl('dark', x, T, 0, 0.5, 0.5, 0.12, 'y', 14);
  return T;
}
export function attack_submarine(k) {
  const T = sub(k, { L: 108, r: 5.2, sail: 20, sailL: 11 }); for (let i = 0; i < 6; i++) for (const s of [0.75, -0.75]) k.cyl('dark', 34 + i * 1.7, T - 0.03, s, 0.55, 0.55, 0.12, 'y', 14);
  return SEA({ el: 12, exp: 1.25 }, { scale: [0.95, 1.4, 2.0], zoom: 1.04, exp: 1.3 }, 0.4);
}
export function missile_submarine(k) {
  const T = sub(k, { L: 160, r: 6.4, sail: 40, sailL: 13, hump: 62 }); for (let i = 0; i < 8; i++) for (const s of [1.6, -1.6]) { k.cyl('subHull', 26 - i * 6.2, T + 1.86, s, 1.3, 1.3, 0.22, 'y', 22); k.cyl('dark', 26 - i * 6.2, T + 1.9, s, 1.42, 1.42, 0.08, 'y', 22); }
  return SEA({ el: 14, exp: 1.25 }, { scale: [0.92, 1.4, 2.3], zoom: 1.04, exp: 1.3 }, 0.35);
}
/** Caccia stilizzato per il ponte. */
function deckJet(k, x, y, z, face, s = 1) { k.at([x, y, z], [0, face, 0], () => k.scale(s, s, s, () => { k.loft('airGrey', [{ x: 8.5, y: 2, w: 0.1, h: 0.1 }, { x: 5, y: 2.1, w: 0.75, h: 0.8 }, { x: 0, y: 2.1, w: 1.5, h: 0.75, n: 3 }, { x: -7.5, y: 2.1, w: 1.0, h: 0.5 }], { seg: 14 }); k.loft('canopy', [{ x: 5.6, y: 2.7, w: 0.2, h: 0.1 }, { x: 4, y: 2.8, w: 0.5, h: 0.55 }, { x: 1.8, y: 2.8, w: 0.2, h: 0.1 }], { seg: 12 }); k.mirror(() => { k.wing('airGrey', [{ p: [3, 2.2, 1], c: 7, t: 0.3 }, { p: [-1.6, 2.2, 5.4], c: 2.2, t: 0.12 }]); k.wing('airGrey', [{ p: [-5, 2.1, 0.9], c: 3, t: 0.14 }, { p: [-7, 2.1, 3.2], c: 1.4, t: 0.08 }]); k.wing('airGrey', [{ p: [-3.6, 2.4, 1.1], c: 3, t: 0.16 }, { p: [-6, 5.2, 1.9], c: 1.5, t: 0.08 }], { up: [0, 0, 1] }); k.cyl('dark', -1, 0.6, 1.4, 0.4, 0.4, 0.3, 'z'); }); k.tube('metal', [4, 0, 0], [4, 2, 0], 0.14); })); }
export function carrier(k) {
  const h = 166, Y = 19, st = [{ x: -h, d: 17, w: 15, y: 15.5 }, { x: -h * 0.5, d: 20, w: 18, y: 15.5 }, { x: h * 0.3, d: 20, w: 18, y: 15.5 }, { x: h * 0.65, d: 18, w: 10, y: 15.5 }, { x: h * 0.88, d: 14, w: 3.4, y: 15.5, x0: h * 0.86 }, { x: h * 0.97, d: 10, w: 0.4, y: 15.5, x0: h * 0.93 }];
  k.hull('ship', 'deck', st, { boot: { mat: 'boot', h: 1.4 } }); k.wake(st, { spread: 6, tail: 0.35 });
  // ponte di volo con pista angolata: sinistra = -z, isola a dritta = +z
  const deck = [[-h - 2, 22], [-h * 0.62, 31], [-h * 0.05, 38], [h * 0.38, 38], [h * 0.55, 24], [h * 0.98, 20], [h, 16], [h, -14], [h * 0.62, -20], [h * 0.42, -30], [h * 0.3, -39], [-h * 0.25, -39], [-h * 0.55, -28], [-h - 2, -20]], low = deck.map(([x, z]) => [x * 0.985, z * (Math.abs(z) > 24 ? 0.76 : 0.92)]);
  k.prism('ship', low, deck, 13.5, 17.8); k.prism('flight', deck, deck, 17.8, Y);
  const line = (x0, z0, x1, z1, w, m = 'mark', dash = 0) => { const L = Math.hypot(x1 - x0, z1 - z0), a = (-Math.atan2(z1 - z0, x1 - x0) * 180) / Math.PI, n = dash ? Math.floor(L / dash) : 1; for (let i = 0; i < n; i++) { const t = (i + 0.5) / n; k.box(m, x0 + (x1 - x0) * t, Y + 0.08, z0 + (z1 - z0) * t, dash ? dash * 0.55 : L, 0.08, w, { r: 0, rot: [0, a, 0] }); } };
  // pista d'appontaggio inclinata di ~9°, cavi d'arresto, catapulte, ascensori
  const A = [-h + 4, 4], Bz = [h * 0.32, -31.5], off = 13; line(A[0], A[1] + 2, Bz[0], Bz[1] + 2, 0.9, 'mark', 13); line(A[0], A[1] - off + 2, Bz[0] - 6, Bz[1] - 6.4, 0.7); line(A[0], A[1] + off + 2, Bz[0] + 4, Bz[1] + off + 2, 0.7); for (let i = 0; i < 4; i++) { const x = -h * 0.72 + i * 13, cz = 6 + ((x - A[0]) / (Bz[0] - A[0])) * -35.5; k.at([x, Y + 0.2, cz], [0, 9.5, 0], () => k.box('dark', 0, 0, 0, 0.6, 0.12, 25, { r: 0 })); }
  for (const [x0, z0, x1, z1] of [[h * 0.42, 11, h * 0.97, 8], [h * 0.42, -6, h * 0.97, -8], [-h * 0.05, -17, h * 0.3, -33], [-h * 0.12, -24, h * 0.22, -36]]) { line(x0, z0, x1, z1, 1.2, 'dark'); line(x0, z0 + 1.6, x1, z1 + 1.6, 0.35, 'markY'); line(x0, z0 - 1.6, x1, z1 - 1.6, 0.35, 'markY'); k.at([x0 - 5, Y + 0.6, z0], [0, 0, 24], () => k.box('ship', 0, 0, 0, 5, 0.4, 9)); }
  for (const [x, z] of [[h * 0.28, 32], [h * 0.02, 32], [-h * 0.52, 26], [-h * 0.5, -25]]) { for (const s of [1, -1]) { k.box('markY', x + s * 12, Y + 0.09, z, 0.5, 0.08, 14, { r: 0 }); k.box('markY', x, Y + 0.09, z + s * 7, 24, 0.08, 0.5, { r: 0 }); } }
  // isola
  k.at([-h * 0.22, Y, 31], () => { k.prism('shipUp', [[-17, -5.4], [-17, 5.4], [15, 5.4], [19, 2.4], [19, -3.4], [15, -5.4]], [[-16, -5], [-16, 5], [13, 5], [16.5, 2], [16.5, -3], [13, -5]], 0, 13); k.prism('shipUp', [[-10, -5.8], [-10, 5.8], [14, 5.8], [18, 2], [18, -3.4], [14, -5.8]], [[-9, -5.2], [-9, 5.2], [12.5, 5.2], [16, 1.8], [16, -3], [12.5, -5.2]], 13, 21); for (const y of [15.2, 18.6]) { k.box('glass', 16.9 - (y - 15) * 0.25, y, -0.8, 0.3, 1.3, 4.8, { r: 0 }); k.box('glass', 3, y, 5.55, 19, 1.3, 0.3, { r: 0 }); k.box('glass', 3, y, -5.55, 19, 1.3, 0.3, { r: 0 }); } k.mirror(() => k.box('radome', 4, 7.6, 5.3, 6, 6, 0.3, { r: 1 })); mast(k, 1, 21, 26, { s: 2.0 }); radome(k, 10, 21, 2, 1.7); radome(k, -6, 21, -2, 1.7); k.box('mark', 0, 10.5, -5.45, 5, 4.2, 0.1, { r: 0 }); k.at([-13, 13, 0], () => { k.tube('shipUp', [0, 0, 0], [0, 7, 0], 0.7, 0.5); k.at([0, 8, 0], [0, 40, 10], () => k.box('dark', 0, 0, 0, 0.7, 3.2, 9, { r: 0.2 })); }); });
  let i = 0; for (const [x, z, a] of [[h * 0.5, 17, 150], [h * 0.36, 31, 200], [h * 0.22, 31, 200], [h * 0.08, 31, 200], [h * -0.42, 24, 160], [-h * 0.53, 24, 160], [-h * 0.66, 22, 160], [-h * 0.8, 19, 165], [h * 0.66, 13, 0], [h * 0.7, -10, 0], [h * 0.2, 6, 6], [h * 0.06, -28, 24]]) deckJet(k, x, Y, z, a, i++ > 7 ? 1.12 : 1.05);
  for (const [x, z] of [[-h * 0.9, 24], [h * 0.8, -20]]) ciws(k, x, Y - 3, z);
  return SEA({ el: 19, az: 48 }, { scale: [0.9, 1.2, 1.45], zoom: 1.04 }, 0.16);
}
export function transport_ship(k) {
  // nave ro-ro/anfibia con gru, container e veicoli in coperta
  const st = [{ x: -92, d: 14, w: 12, y: 11 }, { x: -60, d: 15, w: 14, y: 11 }, { x: 40, d: 15, w: 14, y: 11 }, { x: 66, d: 13.4, w: 9, y: 12 }, { x: 80, d: 9.4, w: 4, y: 14 }, { x: 88, d: 5, w: 1.4, y: 15 }, { x: 94, d: 0.3, w: 0.2, y: 15.6, x0: 87 }]; k.hull('cargoShip', 'deck', st, { boot: { mat: 'red', h: 1.6 } }); k.wake(st, { spread: 4.2 }); rails(k, st, 0.3, 1.2);
  block(k, -86, -60, 27, 11, 17, { mat: 'whiteP', side: 0.3, r: 0.3, f: 0.3 }); block(k, -84, -62, 25, 17, 26, { mat: 'whiteP', side: 0.3, r: 0.3, f: 0.4 }); block(k, -80, -63, 27, 26, 29.6, { mat: 'whiteP', side: 0.3, r: 0.3, f: 0.8 }); k.box('glass', -63.4, 28, 0, 0.5, 1.5, 25, { r: 0 }); for (const y of [19, 22, 25]) { for (const s of [1, -1]) for (let i = 0; i < 7; i++) k.box('dark', -81 + i * 2.8, y - 0.4, s * 12.45, 1.1, 1.1, 0.2, { r: 0 }); for (let i = 0; i < 8; i++) k.box('dark', -62.2, y - 0.4, -9.8 + i * 2.8, 0.2, 1.1, 1.1, { r: 0 }); }
  k.box('cargoShip', -77, 32, 0, 7, 6, 8, { r: 0.6 }); k.box('orange', -77, 33.6, 0, 7.1, 1.4, 8.1, { r: 0.3 }); mast(k, -68, 29.6, 13, { s: 1.3 }); boat(k, -73, 19, 14.6); boat(k, -73, 19, -14.6);
  // container
  const cols = ['cB', 'cR', 'cG', 'cO', 'cW', 'olive']; let n = 0; for (const x of [-46, -32.5, 28, 41.5]) for (let j = 0; j < 9; j++) { const hh = 2 + ((j * 7 + Math.round(x)) % 3 + 3) % 3; for (let q = 0; q < hh; q++) { const m = cols[(n++ * 5 + j * 3 + q) % 6]; k.box(m, x, 11.3 + 1.35 + q * 2.65, -11.4 + j * 2.85, 12.4, 2.55, 2.6, { r: 0.05 }); for (const s of [1, -1]) k.box('dark', x + s * 6.21, 11.3 + 1.35 + q * 2.65, -11.4 + j * 2.85, 0.05, 2.3, 0.08, { r: 0 }); } }
  // veicoli militari in coperta
  for (const x of [-18, -8, 2, 12]) for (const z of [-9.5, -3.2, 3.2, 9.5]) { k.box('army', x, 12.4, z, 7, 1.7, 3.2, { r: 0.3 }); k.box('army', x - 0.5, 13.9, z, 3.8, 1.2, 2.5, { r: 0.3 }); k.tube('gun', [x + 1, 14, z], [x + 6, 14.2, z], 0.17, 0.14); k.box('track', x, 11.7, z, 7.4, 1.1, 3.5, { r: 0.4 }); }
  for (const x of [-24.5, 19.5]) { k.cyl('markY', x, 18, 0, 1.4, 1.2, 14); k.box('markY', x, 25.4, 0, 3.4, 2.6, 3, { r: 0.3 }); k.tube('markY', [x, 26, 0], [x + 20, 31, 5], 0.7, 0.4); k.tube('dark', [x + 19.5, 31, 5], [x + 19.5, 21, 5], 0.12); k.tube('dark', [x, 29, 0], [x + 19, 31, 5], 0.1); } k.tube('whiteP', [78, 13.5, 0], [78, 26, 0], 0.5, 0.25);
  return SEA({ el: 15, az: 48 }, { scale: [0.92, 1.0, 1.5], zoom: 1.03 }, 0.25);
}
