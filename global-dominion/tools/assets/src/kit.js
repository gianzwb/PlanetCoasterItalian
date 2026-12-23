// Costruttore di modelli procedurali. Convenzioni: metri, muso verso +X, alto = +Y, destra/sinistra = Z.
// Tutte le parti vengono fuse per materiale in coordinate-modello, così la mimetica è continua tra i pezzi.
// I materiali sono a doppia faccia: il verso dei triangoli non è critico.
import * as THREE from 'three';
import { mergeGeometries, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';

const V = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const fromTris = (v) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3)); return g; };

export class Kit {
  constructor() { this.parts = new Map(); this.m = new THREE.Matrix4(); }

  /** Esegue fn in un sistema di riferimento traslato/ruotato (gradi). */
  at([x, y, z], rot, fn) {
    if (typeof rot === 'function') { fn = rot; rot = [0, 0, 0]; }
    const prev = this.m;
    const e = new THREE.Euler(...rot.map((d) => (d * Math.PI) / 180), 'YZX');
    this.m = prev.clone().multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(e), new THREE.Vector3(1, 1, 1)));
    fn(); this.m = prev;
  }
  scale(sx, sy, sz, fn) { const prev = this.m; this.m = prev.clone().multiply(new THREE.Matrix4().makeScale(sx, sy, sz)); fn(); this.m = prev; }
  /** Esegue fn due volte: normale e specchiata rispetto al piano XY. */
  mirror(fn) { fn(1); this.scale(1, 1, -1, () => fn(-1)); }

  add(mat, geo, crease = 0.55) {
    let g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position') g.deleteAttribute(k);
    g.computeVertexNormals();
    g = toCreasedNormals(g, crease);
    if (g.index) g = g.toNonIndexed();
    g.applyMatrix4(this.m);
    if (this.m.determinant() < 0) for (const k of ['position', 'normal']) {
      const a = g.attributes[k].array;
      for (let i = 0; i < a.length; i += 9) for (let j = 0; j < 3; j++) { const t = a[i + 3 + j]; a[i + 3 + j] = a[i + 6 + j]; a[i + 6 + j] = t; }
    }
    if (!this.parts.has(mat)) this.parts.set(mat, []);
    this.parts.get(mat).push(g);
  }
  build() { return [...this.parts].map(([mat, gs]) => ({ mat, geo: mergeGeometries(gs, false) })); }

  /** Parallelepipedo smussato, centrato in (x,y,z). */
  box(mat, x, y, z, sx, sy, sz, { r = null, rot = [0, 0, 0] } = {}) {
    const lo = Math.min(sx, sy, sz), rad = Math.min(r ?? lo * 0.14, lo * 0.49, 0.12 * Math.max(sx, sy, sz));
    this.at([x, y, z], rot, () => this.add(mat, rad > 0.004 ? new RoundedBoxGeometry(sx, sy, sz, 2, rad) : new THREE.BoxGeometry(sx, sy, sz), 0.5));
  }
  /** Profilo laterale [x,y] estruso in larghezza. taper(x,y) → fattore su z. */
  prof(mat, pts, width, { z = 0, taper = null, bevel = 0.03, crease = 0.5 } = {}) {
    const s = new THREE.Shape(pts.map((p) => new THREE.Vector2(p[0], p[1])));
    const b = Math.min(bevel, width * 0.2);
    const g = new THREE.ExtrudeGeometry(s, { depth: width - 2 * b, bevelEnabled: b > 0, bevelSize: b, bevelOffset: -b, bevelThickness: b, bevelSegments: 1, steps: 1, curveSegments: 6 });
    g.translate(0, 0, -(width - 2 * b) / 2);
    if (taper) { const p = g.attributes.position; for (let i = 0; i < p.count; i++) p.setZ(i, p.getZ(i) * taper(p.getX(i), p.getY(i))); }
    if (z) g.translate(0, 0, z);
    this.add(mat, g, crease);
  }
  /** Tronco di prisma tra due poligoni in pianta [x,z] con lo stesso numero di vertici. */
  prism(mat, bottom, top, y0, y1, { crease = 0.35, y1f = null, y0f = null } = {}) {
    const n = bottom.length, v = [];
    const B = bottom.map((p) => [p[0], y0f ? y0f(p[0], p[1]) : y0, p[1]]), T = top.map((p) => [p[0], y1f ? y1f(p[0], p[1]) : y1, p[1]]);
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; v.push(...B[i], ...B[j], ...T[j], ...B[i], ...T[j], ...T[i]); }
    for (const P of [T, B]) {
      const f = THREE.ShapeUtils.triangulateShape(P.map((p) => new THREE.Vector2(p[0], p[2])), []);
      for (const [a, b, c] of f) P === T ? v.push(...P[a], ...P[c], ...P[b]) : v.push(...P[a], ...P[b], ...P[c]);
    }
    this.add(mat, orient(fromTris(v)), crease);
  }
  /** Pianta simmetrica: si dà solo la metà z>=0 (da poppa a prua). */
  sym(half) { return [...half, ...half.slice().reverse().filter((p) => p[1] > 1e-6).map((p) => [p[0], -p[1]])]; }
  cyl(mat, x, y, z, r1, r2, len, axis = 'y', seg = 20) {
    const g = new THREE.CylinderGeometry(r2, r1, len, seg);
    if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
    g.translate(x, y, z); this.add(mat, g, 0.6);
  }
  /** Tubo tra due punti; round = estremità sferiche. */
  tube(mat, a, b, r1, r2 = r1, { seg = 10, round = false } = {}) {
    const A = V(a), d = V(b).sub(A), L = d.length();
    if (L < 1e-5) return;
    const g = new THREE.CylinderGeometry(r2, r1, L, seg, 1); g.translate(0, L / 2, 0);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize()));
    g.translate(A.x, A.y, A.z); this.add(mat, g, 0.8);
    if (round) { this.sphere(mat, a, r1, [1, 1, 1], seg); this.sphere(mat, b, r2, [1, 1, 1], seg); }
  }
  sphere(mat, c, r, s = [1, 1, 1], seg = 16) { const g = new THREE.SphereGeometry(r, seg, Math.max(6, seg >> 1)); g.scale(...s); g.translate(...c); this.add(mat, g, 1.2); }
  dome(mat, c, r, s = [1, 1, 1], seg = 20) { const g = new THREE.SphereGeometry(r, seg, seg >> 1, 0, Math.PI * 2, 0, Math.PI / 2); g.scale(...s); g.translate(...c); this.add(mat, g, 1.2); }
  /** Solido di rotazione: pts [posizione lungo asse, raggio]. */
  lathe(mat, x, y, z, pts, axis = 'x', seg = 24) {
    const g = new THREE.LatheGeometry(pts.map((p) => new THREE.Vector2(Math.max(p[1], 1e-4), p[0])), seg);
    if (axis === 'x') g.rotateZ(-Math.PI / 2); else if (axis === 'z') g.rotateX(Math.PI / 2);
    g.translate(x, y, z); this.add(mat, g, 0.6);
  }
  /**
   * Corpo lungo X per stazioni {x,y,z,w,h,n,top,bot}: superellisse di semiassi w (z), h (y); n esponente (2 ellisse, >2 squadrata);
   * top/bot scalano la metà superiore/inferiore; pinch stringe la larghezza in alto, pinchB in basso.
   */
  loft(mat, st, { seg = 24, crease = 0.7 } = {}) {
    const ring = (s) => Array.from({ length: seg }, (_, i) => {
      const e = 2 / (s.n ?? 2), t = (i / seg) * Math.PI * 2, c = Math.cos(t), k = Math.sin(t);
      let zz = Math.sign(c) * Math.abs(c) ** e * s.w, yy = Math.sign(k) * Math.abs(k) ** e * s.h;
      if (k > 0) { yy *= s.top ?? 1; zz *= 1 - (s.pinch ?? 0) * k; } else { yy *= s.bot ?? 1; zz *= 1 + (s.pinchB ?? 0) * k; }
      return [s.x, (s.y ?? 0) + yy, (s.z ?? 0) + zz];
    });
    const R = st.map(ring), v = [];
    for (let i = 0; i + 1 < R.length; i++) for (let j = 0; j < seg; j++) { const k = (j + 1) % seg; v.push(...R[i][j], ...R[i][k], ...R[i + 1][k], ...R[i][j], ...R[i + 1][k], ...R[i + 1][j]); }
    for (const [r, s, f] of [[R[0], st[0], 0], [R[R.length - 1], st[st.length - 1], 1]]) {
      const c = [s.x, s.y ?? 0, s.z ?? 0];
      for (let j = 0; j < seg; j++) { const k = (j + 1) % seg; f ? v.push(...c, ...r[j], ...r[k]) : v.push(...c, ...r[k], ...r[j]); }
    }
    this.add(mat, orient(fromTris(v)), crease);
  }
  /** Superficie portante: stazioni {p: bordo d'attacco, c: corda, t: spessore}; up = direzione dello spessore. */
  wing(mat, st, { up = [0, 1, 0], crease = 0.6 } = {}) {
    const prof = [[0, 0], [0.04, 0.5], [0.15, 0.85], [0.35, 1], [0.6, 0.75], [0.85, 0.3], [1, 0.04]];
    const loop = [...prof, ...prof.slice(1).reverse().map(([a, b]) => [a, -b])];
    const R = st.map((s) => loop.map(([a, b]) => [s.p[0] - a * s.c + (b * up[0] * s.t) / 2, s.p[1] + (b * up[1] * s.t) / 2, s.p[2] + (b * up[2] * s.t) / 2]));
    const v = [], n = loop.length;
    for (let i = 0; i + 1 < R.length; i++) for (let j = 0; j < n; j++) { const k = (j + 1) % n; v.push(...R[i][j], ...R[i][k], ...R[i + 1][k], ...R[i][j], ...R[i + 1][k], ...R[i + 1][j]); }
    for (const [r, f] of [[R[0], 0], [R[R.length - 1], 1]]) for (let j = 1; j + 1 < n; j++) f ? v.push(...r[0], ...r[j], ...r[j + 1]) : v.push(...r[0], ...r[j + 1], ...r[j]);
    this.add(mat, orient(fromTris(v)), crease);
  }
  /** Scafo navale: stazioni {x, d: semilarghezza al ponte, w: al galleggiamento, y: quota ponte, x0: x al galleggiamento}. */
  hull(mat, deckMat, st, { y0 = -0.6, boot = null } = {}) {
    const v = [], dk = [], bv = [];
    const row = (s, side) => [[s.x0 ?? s.x, y0, side * s.w], [s.x, s.y, side * s.d]];
    const lerp = (s, side, y) => { const [p, q] = row(s, side), t = (y - y0) / (q[1] - y0); return [p[0] + (q[0] - p[0]) * t, y, p[2] + (q[2] - p[2]) * t + side * 0.22]; };
    const quad = (o, side, a, b, c, d) => (side > 0 ? o.push(...a, ...b, ...c, ...a, ...c, ...d) : o.push(...b, ...a, ...d, ...b, ...d, ...c));
    for (let i = 0; i + 1 < st.length; i++) {
      const a = st[i], b = st[i + 1];
      for (const side of [1, -1]) {
        const [a0, a1] = row(a, side), [b0, b1] = row(b, side);
        quad(v, side, a0, b0, b1, a1);
        if (boot) quad(bv, side, lerp(a, side, y0), lerp(b, side, y0), lerp(b, side, boot.h), lerp(a, side, boot.h));
      }
      dk.push(a.x, a.y, -a.d, a.x, a.y, a.d, b.x, b.y, b.d, a.x, a.y, -a.d, b.x, b.y, b.d, b.x, b.y, -b.d);
    }
    const s = st[0], [p0, p1] = row(s, 1), [q0, q1] = row(s, -1);
    v.push(...q0, ...p0, ...p1, ...q0, ...p1, ...q1);
    this.add(mat, fromTris(v), 0.5); this.add(deckMat, fromTris(dk), 0.5);
    if (boot) this.add(boot.mat, fromTris(bv), 0.5);
  }
}
function orient(g) {
  const a = g.attributes.position.array, n = a.length / 3; let vol = 0, cx = 0, cy = 0, cz = 0;
  for (let i = 0; i < a.length; i += 3) { cx += a[i] / n; cy += a[i + 1] / n; cz += a[i + 2] / n; }
  for (let i = 0; i < a.length; i += 9) {
    const x1 = a[i] - cx, y1 = a[i + 1] - cy, z1 = a[i + 2] - cz, x2 = a[i + 3] - cx, y2 = a[i + 4] - cy, z2 = a[i + 5] - cz, x3 = a[i + 6] - cx, y3 = a[i + 7] - cy, z3 = a[i + 8] - cz;
    vol += x1 * (y2 * z3 - y3 * z2) - y1 * (x2 * z3 - x3 * z2) + z1 * (x2 * y3 - x3 * y2);
  }
  if (vol < 0) for (let i = 0; i < a.length; i += 9) for (let j = 0; j < 3; j++) { const t = a[i + 3 + j]; a[i + 3 + j] = a[i + 6 + j]; a[i + 6 + j] = t; }
  return g;
}
/** Schiuma attorno allo scafo e scia: la distanza dallo scafo (0-1) e la posizione lungo la nave viaggiano nella normale. */
Kit.prototype.wake = function wake(st, { spread = 2.2, tail = 0.5, len = null } = {}) {
  const v = [], nn = [], L = len ?? st[st.length - 1].x - st[0].x, xs = st[0].x;
  const put = (x, z, d, f) => { v.push(x, 0.05, z); nn.push(d, f, 0); };
  const pts = st.map((s) => [s.x0 ?? s.x, s.w]);
  const strip = (a, b, c, d) => { put(...a); put(...b); put(...c); put(...a); put(...c); put(...d); };
  for (const s of [1, -1]) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const [xa, wa] = pts[i], [xb, wb] = pts[i + 1], fa = (xa - xs) / L, fb = (xb - xs) / L;
      const oa = spread * (1.5 - fa * 0.9), ob = spread * (1.5 - fb * 0.9), nose = i + 2 === pts.length ? spread * 0.8 : 0;
      strip([xa, s * wa, 0, fa], [xb, s * wb, 0, fb], [xb + nose, s * (wb + ob), 1, fb], [xa, s * (wa + oa), 1, fa]);
    }
    const w0 = pts[0][1];
    strip([xs, 0, 0.12, 0], [xs, s * w0, 0, 0], [xs - L * tail, s * w0 * 1.5, 0.75, -tail], [xs - L * tail, 0, 0.6, -tail]);
    strip([xs, s * w0, 0, 0], [xs, s * (w0 + spread * 1.5), 1, 0], [xs - L * tail, s * (w0 * 1.5 + spread * 2.2), 1, -tail], [xs - L * tail, s * w0 * 1.5, 0.75, -tail]);
  }
  const g = fromTris(v); g.setAttribute('normal', new THREE.Float32BufferAttribute(nn, 3)); g.applyMatrix4(new THREE.Matrix4().copyPosition(this.m));
  if (!this.parts.has('foam')) this.parts.set('foam', []);
  this.parts.get('foam').push(g);
};
Kit.prototype.quad = function quad(mat, a, b, c, d) { this.add(mat, fromTris([...a, ...b, ...c, ...a, ...c, ...d]), 0.5); };
/** Disco (scia delle pale in rotazione). */
Kit.prototype.disc = function disc(mat, c, r, axis) {
  const g = new THREE.CircleGeometry(r, 48); if (axis === 'x') g.rotateY(Math.PI / 2); else if (axis === 'y') g.rotateX(-Math.PI / 2);
  g.translate(...c); this.add(mat, g, 0.5);
};
