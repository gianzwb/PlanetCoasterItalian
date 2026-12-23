// Percorsi liberi sulla griglia di navigazione: A* con costo = tempo, poi il tracciato viene teso e ripulito dalla scalettatura.
import { CELL_LAKE, NO_PROVINCE, RIVER_EAST, RIVER_SOUTH, greatCircle, haversineKm, wrapLng, type LngLat, type NavGrid } from '@gd/shared';

/** Terreno visto da chi si muove: velocità in km/h per cella (0 = invalicabile) e penalità di costo che non incide sul tempo. */
export interface CellCost {
  /** Velocità per [tipo di cella 1-9 → indice terreno] × strada. */
  table: Float64Array;
  /** Moltiplicatore di velocità della provincia (indice); 0 = territorio chiuso. Interrogato una volta per provincia e ricerca. */
  prov: (index: number) => number;
  /** Avversione: il costo in quella provincia vale `avoid` volte il tempo reale. */
  avoid: (index: number) => number;
  /** Velocità indicativa per la stima della distanza residua. */
  vmax: number;
  /** In mare: velocità costante sulle celle d'acqua, terra invalicabile, fiumi ignorati. */
  sea?: number;
}
export interface GridPath { points: LngLat[]; speeds: number[]; km: number; hours: number; cost: number }

const KM_LAT = 111.195;
const MAX_CELLS = 420_000;

/* ── Memoria di lavoro riutilizzata ── */
let cap = 0, G = new Float32Array(0), V = new Float32Array(0), A = new Uint8Array(0), P = new Int32Array(0), stamp = new Int32Array(0), vstamp = new Int32Array(0), closed = new Int32Array(0), run = 0;
let hk = new Float32Array(4096), hn = new Int32Array(4096), hs = 0;
let provMul = new Float32Array(0), provAvoid = new Float32Array(0), provStamp = new Int32Array(0);
function reserve(cells: number, provs: number): void {
  if (cells > cap) {
    cap = Math.min(MAX_CELLS, Math.max(cells, 60_000));
    G = new Float32Array(cap); V = new Float32Array(cap); A = new Uint8Array(cap); P = new Int32Array(cap); stamp = new Int32Array(cap); vstamp = new Int32Array(cap); closed = new Int32Array(cap);
    provStamp.fill(0); run = 0;
  }
  if (provMul.length < provs) { provMul = new Float32Array(provs); provAvoid = new Float32Array(provs); provStamp = new Int32Array(provs); }
  if (++run > 2e9) { run = 1; stamp.fill(0); vstamp.fill(0); closed.fill(0); provStamp.fill(0); }
  hs = 0;
}
function push(n: number, k: number): void {
  if (hs === hn.length) { const a = new Float32Array(hs * 2), b = new Int32Array(hs * 2); a.set(hk); b.set(hn); hk = a; hn = b; }
  let i = hs++;
  while (i > 0) { const p = (i - 1) >> 1; if (hk[p]! <= k) break; hk[i] = hk[p]!; hn[i] = hn[p]!; i = p; }
  hk[i] = k; hn[i] = n;
}
function pop(): number {
  const top = hn[0]!, k = hk[--hs]!, n = hn[hs]!;
  let i = 0;
  for (;;) {
    let c = 2 * i + 1;
    if (c >= hs) break;
    if (c + 1 < hs && hk[c + 1]! < hk[c]!) c++;
    if (hk[c]! >= k) break;
    hk[i] = hk[c]!; hn[i] = hn[c]!; i = c;
  }
  hk[i] = k; hn[i] = n;
  return top;
}

/* ── Finestra di ricerca: riquadro della griglia con colonne che possono attraversare l'antimeridiano ── */
let g!: NavGrid, m!: CellCost, r0 = 0, c0 = 0, W = 0, H = 0, dx = new Float64Array(0), dy = 0;
function open(grid: NavGrid, cost: CellCost, row0: number, col0: number, rows: number, cols: number, provs: number): void {
  g = grid; m = cost; r0 = row0; c0 = col0; H = rows; W = cols;
  reserve(rows * cols, provs);
  dy = KM_LAT / g.res;
  if (dx.length < rows + 1) dx = new Float64Array(rows + 64);
  for (let r = 0; r < rows; r++) dx[r] = dy * Math.max(0.02, Math.cos(((g.north - (r0 + r + 0.5) / g.res) * Math.PI) / 180));
}
const wrapCol = (c: number): number => { const w = g.width; c %= w; return c < 0 ? c + w : c; };
const raw = (r: number, c: number): number => g.cells[(r0 + r) * g.width + wrapCol(c0 + c)]!;
let runHint = 0;
function provinceIndex(row: number, col: number): number {
  const a = g.rowStart[row]!, b = g.rowStart[row + 1]! - 1;
  if (b < a) return -1;
  let k = runHint;
  if (!(k >= a && k <= b && g.runCol[k]! <= col && (k === b || g.runCol[k + 1]! > col))) {
    let lo = a, hi = b;
    while (lo < hi) { const x = (lo + hi + 1) >> 1; if (g.runCol[x]! <= col) lo = x; else hi = x - 1; }
    k = lo;
    if (g.runCol[k]! > col) return -1;
  }
  runHint = k;
  const p = g.runProv[k]!;
  return p === NO_PROVINCE ? -1 : p;
}
/** Velocità nella cella (indice nella finestra), calcolata alla prima visita. */
function speedAt(i: number): number {
  if (vstamp[i] === run) return V[i]!;
  vstamp[i] = run; A[i] = 10;
  const r = (i / W) | 0, c = i - r * W, x = raw(r, c), k = x & 15;
  if (m.sea !== undefined) return (V[i] = k === 0 ? m.sea : 0);
  if (k === 0 || k >= CELL_LAKE) return (V[i] = 0);
  let v = m.table[(k - 1) * 3 + ((x >> 4) & 3)]!;
  const p = provinceIndex(r0 + r, wrapCol(c0 + c));
  if (p >= 0) {
    if (provStamp[p] !== run) { provStamp[p] = run; provMul[p] = m.prov(p); provAvoid[p] = m.avoid(p); }
    v *= provMul[p]!; A[i] = Math.round(provAvoid[p]! * 10);
  }
  return (V[i] = v);
}
/** Passo fra celle adiacenti ammesso da fiumi e spigoli? */
function crossE(r: number, c: number): boolean { return (raw(r, c) & RIVER_EAST) === 0 || m.sea !== undefined; } // fra c e c+1
function crossS(r: number, c: number): boolean { return (raw(r, c) & RIVER_SOUTH) === 0 || m.sea !== undefined; } // fra r e r+1
function step(r: number, c: number, dr: number, dc: number): boolean {
  if (dr === 0) return crossE(r, dc > 0 ? c : c - 1);
  if (dc === 0) return crossS(dr > 0 ? r : r - 1, c);
  const cE = dc > 0 ? c : c - 1, rS = dr > 0 ? r : r - 1;
  if (speedAt(r * W + c + dc) > 0 && crossE(r, cE) && crossS(rS, c + dc)) return true;
  return speedAt((r + dr) * W + c) > 0 && crossS(rS, c) && crossE(r + dr, cE);
}

/** Coordinate frazionarie nella finestra. */
const fx = (p: LngLat): number => { let x = (p[0] + 180) * g.res - c0; if (x < -g.width / 2) x += g.width; else if (x > g.width * 0.75) x -= g.width; return x; };
const fy = (p: LngLat): number => (g.north - p[1]) * g.res - r0;
const toPos = (x: number, y: number): LngLat => [round4(wrapLng((c0 + x) / g.res - 180)), round4(g.north - (r0 + y) / g.res)];
const round4 = (n: number): number => Math.round(n * 1e4) / 1e4;

/** Tratto rettilineo: costo totale, o Infinity se incontra ostacoli. Con `out` registra i cambi di velocità [t, velocità]. */
let lineTime = 0;
function trace(ax: number, ay: number, bx: number, by: number, out: number[] | null, limit = Infinity): number {
  let c = Math.floor(ax), r = Math.floor(ay);
  const ec = Math.floor(bx), er = Math.floor(by), ddx = bx - ax, ddy = by - ay;
  if (r < 0 || c < 0 || er < 0 || ec < 0 || r >= H || c >= W || er >= H || ec >= W) return Infinity;
  const sc = ddx > 0 ? 1 : -1, sr = ddy > 0 ? 1 : -1, len = Math.hypot(ddx * dx[Math.min(H - 1, Math.max(0, (r + er) >> 1))]!, ddy * dy);
  let tx = ddx === 0 ? Infinity : ((sc > 0 ? c + 1 : c) - ax) / ddx, ty = ddy === 0 ? Infinity : ((sr > 0 ? r + 1 : r) - ay) / ddy;
  const tdx = ddx === 0 ? Infinity : Math.abs(1 / ddx), tdy = ddy === 0 ? Infinity : Math.abs(1 / ddy);
  let t = 0, cost = 0, time = 0;
  for (let n = Math.abs(ec - c) + Math.abs(er - r); ; n--) {
    const i = r * W + c, v = speedAt(i), e = n <= 0 ? 1 : Math.min(1, tx, ty);
    if (v <= 0) return Infinity;
    const h = ((e - t) * len) / v;
    time += h; cost += h * A[i]! * 0.1;
    if (out && e > t) out.push(e, v);
    if (cost > limit) return Infinity;
    if (n <= 0) break;
    t = e;
    if (tx < ty) { if (!crossE(r, sc > 0 ? c : c - 1)) return Infinity; c += sc; tx += tdx; } else { if (!crossS(sr > 0 ? r : r - 1, c)) return Infinity; r += sr; ty += tdy; }
    if (r < 0 || c < 0 || r >= H || c >= W) return Infinity;
  }
  lineTime = time;
  return cost;
}

/** Cella percorribile più vicina al punto (indice nella finestra), entro `rad` celle; -1 se manca. */
function snap(x: number, y: number, rad: number): number {
  const c = Math.floor(x), r = Math.floor(y);
  if (r >= 0 && c >= 0 && r < H && c < W && speedAt(r * W + c) > 0) return r * W + c;
  let best = -1, bd = Infinity;
  for (let k = 1; k <= rad; k++) {
    if (best >= 0 && (k - 1) * dy * Math.min(1, dx[Math.min(H - 1, Math.max(0, r))]! / dy) > bd) break;
    for (let dr = -k; dr <= k; dr++) for (let dc = -k; dc <= k; dc++) {
      if (Math.max(Math.abs(dr), Math.abs(dc)) !== k) continue;
      const rr = r + dr, cc = c + dc;
      if (rr < 0 || cc < 0 || rr >= H || cc >= W) continue;
      const d = Math.hypot((cc + 0.5 - x) * dx[rr]!, (rr + 0.5 - y) * dy);
      if (d < bd && speedAt(rr * W + cc) > 0) { bd = d; best = rr * W + cc; }
    }
  }
  return best;
}

const colOf = (p: LngLat, grid: NavGrid): number => Math.floor((p[0] + 180) * grid.res);
function windowFor(grid: NavGrid, a: LngLat, b: LngLat, margin: number): { r: number; c: number; rows: number; cols: number } | null {
  let ca = colOf(a, grid), cb = colOf(b, grid);
  if (cb - ca > grid.width / 2) ca += grid.width; else if (ca - cb > grid.width / 2) cb += grid.width;
  const ra = Math.floor((grid.north - a[1]) * grid.res), rb = Math.floor((grid.north - b[1]) * grid.res);
  const lat = Math.min(80, Math.max(Math.abs(a[1]), Math.abs(b[1]))), mc = Math.ceil(margin / Math.max(0.2, Math.cos((lat * Math.PI) / 180)));
  const r = Math.max(0, Math.min(ra, rb) - margin), rEnd = Math.min(grid.height - 1, Math.max(ra, rb) + margin), c = Math.min(ca, cb) - mc, cEnd = Math.max(ca, cb) + mc;
  const rows = rEnd - r + 1, cols = cEnd - c + 1;
  return rows > 0 && cols <= grid.width && rows * cols <= MAX_CELLS ? { r, c, rows, cols } : null;
}

export interface GridOptions {
  /** Espansioni massime: oltre, la ricerca si arrende. */ maxNodes?: number;
  /** Raggio (celle) entro cui spostare una meta non percorribile sulla terra più vicina. */ goalSnap?: number;
  /** Conserva comunque il punto esatto della meta (centri abitati su isolette o coste). */ exactGoal?: boolean;
}
/** Percorso via terra fra due punti, o null. */
export function gridPath(grid: NavGrid, cost: CellCost, provs: number, a: LngLat, b: LngLat, o: GridOptions = {}): GridPath | null {
  const d = haversineKm(a, b), cellKm = KM_LAT / grid.res;
  const w = windowFor(grid, a, b, Math.ceil(Math.max(24, (d * 0.4) / cellKm))) ?? windowFor(grid, a, b, Math.ceil(Math.max(12, (d * 0.12) / cellKm)));
  if (!w) return null;
  open(grid, cost, w.r, w.c, w.rows, w.cols, provs);
  const ax = fx(a), ay = fy(a), bx = fx(b), by = fy(b);
  const s = snap(ax, ay, 8), t = snap(bx, by, o.goalSnap ?? 8);
  if (s < 0 || t < 0) return null;
  const tr = (t / W) | 0, tc = t - tr * W, inGoal = t === Math.floor(by) * W + Math.floor(bx);
  if (!astar(s, tr, tc, o.maxNodes ?? 30_000)) return null;
  // vertici in coordinate frazionarie: estremi esatti, in mezzo i centri delle celle
  const cells: number[] = [];
  for (let i = t; i !== -1; i = P[i]!) cells.push(i);
  cells.reverse();
  const xs: number[] = [], ys: number[] = [], n0 = cells.length;
  for (const i of cells) { const r = (i / W) | 0; xs.push(i - r * W + 0.5); ys.push(r + 0.5); }
  const startIn = s === Math.floor(ay) * W + Math.floor(ax);
  if (startIn) { xs[0] = ax; ys[0] = ay; }
  if (inGoal) { if (n0 === 1) { xs.push(bx); ys.push(by); } else { xs[n0 - 1] = bx; ys[n0 - 1] = by; } }
  const path = shape(xs, ys);
  if (!startIn) join(path, a, 0); else if (path.points.length) path.points[0] = [a[0], a[1]];
  if (inGoal) path.points[path.points.length - 1] = [b[0], b[1]]; else if (o.exactGoal) join(path, b, 1);
  return finish(path, G[t]!);
}
/** Ultimo passo fuori dalla rete (banchine, isolette): stessa velocità del tratto adiacente. */
function join(p: { points: LngLat[]; speeds: number[] }, q: LngLat, end: 0 | 1): void {
  const v = (end ? p.speeds[p.speeds.length - 1] : p.speeds[0]) ?? 20;
  if (end) { p.points.push([q[0], q[1]]); p.speeds.push(v); } else { p.points.unshift([q[0], q[1]]); p.speeds.unshift(v); }
}
function finish(p: { points: LngLat[]; speeds: number[] }, cost: number): GridPath {
  const points: LngLat[] = [p.points[0]!], speeds: number[] = [];
  let km = 0, hours = 0;
  for (let i = 1; i < p.points.length; i++) {
    const q = p.points[i]!, d = haversineKm(points[points.length - 1]!, q);
    if (d < 0.02 && i < p.points.length - 1) continue;
    const v = Math.max(1, Math.round(p.speeds[i - 1]! * 100) / 100);
    points.push(q); speeds.push(v); km += d; hours += d / v;
  }
  if (points.length < 2) { points.push([points[0]![0], points[0]![1]]); speeds.push(20); }
  return { points, speeds, km, hours, cost };
}

function astar(s: number, tr: number, tc: number, maxNodes: number): boolean {
  const goal = tr * W + tc, inv = 1.12 / m.vmax, dxg = dx[tr]!;
  const h = (r: number, c: number): number => { const x = Math.abs(c - tc) * Math.min(dxg, dx[r]!), y = Math.abs(r - tr) * dy; return Math.sqrt(x * x + y * y) * inv; };
  stamp[s] = run; G[s] = 0; P[s] = -1; push(s, 0);
  let n = 0;
  while (hs > 0) {
    const i = pop();
    if (closed[i] === run) continue;
    closed[i] = run;
    if (i === goal) return true;
    if (++n > maxNodes) return false;
    expand(i, h);
  }
  return false;
}
function expand(i: number, h: ((r: number, c: number) => number) | null): void {
  const r = (i / W) | 0, c = i - r * W, gi = G[i]!, vi = (0.05 * A[i]!) / speedAt(i), dxr = dx[r]!, diag = Math.sqrt(dxr * dxr + dy * dy);
  for (let dr = -1; dr <= 1; dr++) {
    const rr = r + dr;
    if (rr < 0 || rr >= H) continue;
    for (let dc = -1; dc <= 1; dc++) {
      const cc = c + dc;
      if ((dr === 0 && dc === 0) || cc < 0 || cc >= W) continue;
      const j = rr * W + cc;
      if (closed[j] === run) continue;
      const v = speedAt(j);
      if (v <= 0) continue;
      const g2 = gi + (dr === 0 ? dxr : dc === 0 ? dy : diag) * (vi + (0.05 * A[j]!) / v);
      if ((stamp[j] === run && G[j]! <= g2) || !step(r, c, dr, dc)) continue;
      stamp[j] = run; G[j] = g2; P[j] = i;
      push(j, h ? g2 + h(rr, cc) : g2);
    }
  }
}

/** Tende il tracciato dove il terreno lo consente, poi toglie la scalettatura delle strade senza alterare i tempi. */
function shape(xs: number[], ys: number[]): { points: LngLat[]; speeds: number[] } {
  const n = xs.length;
  if (n < 2) return { points: [toPos(xs[0]!, ys[0]!)], speeds: [] };
  const C = new Float64Array(n); // costo cumulato del tracciato grezzo
  for (let i = 1; i < n; i++) { const c = trace(xs[i - 1]!, ys[i - 1]!, xs[i]!, ys[i]!, null); C[i] = C[i - 1]! + (Number.isFinite(c) ? c : 1e-3 + elbow(xs, ys, i)); }
  // 1. corde libere: la più lunga che non costa più del tracciato
  const keep = [0];
  for (let i = 0; i < n - 1;) {
    let good = i + 1, bad = n;
    for (let k = 2; ; k *= 2) {
      const j = Math.min(n - 1, i + k);
      if (j <= good) break;
      if (chord(xs, ys, C, i, j)) { good = j; if (j === n - 1) break; } else { bad = j; break; }
    }
    while (bad - good > 1) { const j = (bad + good) >> 1; if (chord(xs, ys, C, i, j)) good = j; else bad = j; }
    keep.push(good); i = good;
  }
  // 2. segmenti con velocità propria, divisi dove cambia il terreno
  const X = [xs[0]!], Y = [ys[0]!], S: number[] = [], cuts: number[] = [];
  for (let k = 1; k < keep.length; k++) {
    const a = keep[k - 1]!, b = keep[k]!, x = xs[a]!, y = ys[a]!, ex = xs[b]!, ey = ys[b]!;
    cuts.length = 0;
    if (!Number.isFinite(trace(x, y, ex, ey, cuts))) { X.push(ex); Y.push(ey); S.push(Math.min(speedAt(Math.floor(y) * W + Math.floor(x)) || 5, speedAt(Math.floor(ey) * W + Math.floor(ex)) || 5)); continue; }
    let t0 = 0, time = 0, prev = 0;
    for (let q = 0; q < cuts.length; q += 2) {
      const e = cuts[q]!, v = cuts[q + 1]!;
      if (time > 0) { const mean = (prev - t0) / time; if (Math.abs(v - mean) > mean * 0.15 && prev - t0 > 1e-4) { X.push(x + (ex - x) * prev); Y.push(y + (ey - y) * prev); S.push(mean); t0 = prev; time = 0; } }
      time += (e - prev) / v; prev = e;
    }
    X.push(ex); Y.push(ey); S.push(time > 0 ? (1 - t0) / time : 20);
  }
  // 3. scalettatura: vertici a meno di 0,8 celle dalla corda, a velocità simile e senza toccare fiumi o acqua
  const px = [X[0]!], py = [Y[0]!], sp: number[] = [];
  for (let i = 0; i < X.length - 1;) {
    let j = i + 1, len = seg(X, Y, j), time = len / S[i]!;
    for (let k = i + 2; k < X.length && k - i < 60; k++) {
      const l = seg(X, Y, k), v = S[k - 1]!, mean = len / time;
      if (Math.abs(v - mean) > mean * 0.2 || !straight(X, Y, i, k) || !Number.isFinite(trace(X[i]!, Y[i]!, X[k]!, Y[k]!, null))) break;
      len += l; time += l / v; j = k;
    }
    px.push(X[j]!); py.push(Y[j]!); sp.push(len / time); i = j;
  }
  return { points: px.map((x, i) => toPos(x, py[i]!)), speeds: sp };
}
const seg = (X: number[], Y: number[], k: number): number => Math.max(1e-6, Math.hypot((X[k]! - X[k - 1]!) * dx[Math.min(H - 1, Math.max(0, Math.floor(Y[k]!)))]!, (Y[k]! - Y[k - 1]!) * dy));
function straight(X: number[], Y: number[], i: number, k: number): boolean {
  const ux = X[k]! - X[i]!, uy = Y[k]! - Y[i]!, l = Math.hypot(ux, uy);
  if (l < 1e-6) return false;
  for (let q = i + 1; q < k; q++) if (Math.abs((X[q]! - X[i]!) * uy - (Y[q]! - Y[i]!) * ux) / l > 0.8) return false;
  return true;
}
/** Passo diagonale oltre uno spigolo: la retta sfiora la barriera, il tempo resta quello del passo. */
function elbow(xs: number[], ys: number[], i: number): number {
  const a = speedAt(Math.floor(ys[i - 1]!) * W + Math.floor(xs[i - 1]!)) || 5, b = speedAt(Math.floor(ys[i]!) * W + Math.floor(xs[i]!)) || 5;
  return (seg(xs, ys, i) / 2) * (1 / a + 1 / b);
}
const chord = (xs: number[], ys: number[], C: Float64Array, i: number, j: number): boolean => { const lim = (C[j]! - C[i]!) * 1.015 + 1e-4; return trace(xs[i]!, ys[i]!, xs[j]!, ys[j]!, null, lim) <= lim; };

/** Costo in ore dal punto ai nodi più vicini raggiungibili via terra: si ferma dopo `k` nodi. */
export function gridReach(grid: NavGrid, cost: CellCost, provs: number, a: LngLat, nodesAt: (cell: number) => readonly number[] | undefined, k: number, radiusKm: number, maxNodes: number): { node: number; hours: number }[] {
  const w = windowFor(grid, a, a, Math.ceil((radiusKm * grid.res) / KM_LAT));
  if (!w) return [];
  open(grid, cost, w.r, w.c, w.rows, w.cols, provs);
  const out: { node: number; hours: number }[] = [], s = snap(fx(a), fy(a), 8);
  if (s < 0) return out;
  stamp[s] = run; G[s] = 0; P[s] = -1; push(s, 0);
  let n = 0, limit = Infinity;
  while (hs > 0) {
    const i = pop();
    if (closed[i] === run) continue;
    closed[i] = run;
    const gi = G[i]!;
    if (gi > limit || ++n > maxNodes) break;
    const r = (i / W) | 0, at = nodesAt((r0 + r) * g.width + wrapCol(c0 + i - r * W));
    if (at) { for (const node of at) out.push({ node, hours: gi }); if (out.length >= k) break; limit = Math.min(limit, gi * 2.5 + 2); }
    expand(i, null);
  }
  return out;
}

/* ── Mare aperto ── */
/** Mare navigabile nella cella che contiene il punto. */
export const isSea = (grid: NavGrid, p: LngLat): boolean => {
  const r = Math.floor((grid.north - p[1]) * grid.res);
  if (r < 0 || r >= grid.height) return false;
  const c = ((Math.floor((p[0] + 180) * grid.res) % grid.width) + grid.width) % grid.width;
  return (grid.cells[r * grid.width + c]! & 15) === 0;
};
/** Il segmento resta sempre in acqua? `slackA`/`slackB`: chilometri di terra tollerati dagli estremi (porti e baie più piccole di una cella). */
function wet(grid: NavGrid, a: LngLat, b: LngLat, slackA: number, slackB: number): boolean {
  const ax = (a[0] + 180) * grid.res;
  let bx = (b[0] + 180) * grid.res;
  if (bx - ax > grid.width / 2) bx -= grid.width; else if (ax - bx > grid.width / 2) bx += grid.width;
  const ay = (grid.north - a[1]) * grid.res, by = (grid.north - b[1]) * grid.res, ddx = bx - ax, ddy = by - ay;
  let c = Math.floor(ax), r = Math.floor(ay);
  const ec = Math.floor(bx), er = Math.floor(by), sc = ddx > 0 ? 1 : -1, sr = ddy > 0 ? 1 : -1, km = haversineKm(a, b);
  let tx = ddx === 0 ? Infinity : ((sc > 0 ? c + 1 : c) - ax) / ddx, ty = ddy === 0 ? Infinity : ((sr > 0 ? r + 1 : r) - ay) / ddy, t = 0;
  const tdx = ddx === 0 ? Infinity : Math.abs(1 / ddx), tdy = ddy === 0 ? Infinity : Math.abs(1 / ddy), w = grid.width;
  for (let n = Math.abs(ec - c) + Math.abs(er - r); ; n--) {
    if (r >= 0 && r < grid.height && (grid.cells[r * w + ((c % w) + w) % w]! & 15) !== 0) {
      const e = n <= 0 ? 1 : Math.min(1, tx, ty);
      if (e * km > slackA && (1 - t) * km > slackB) return false;
    }
    if (n <= 0) return true;
    t = Math.min(1, tx, ty);
    if (tx < ty) { c += sc; tx += tdx; } else { r += sr; ty += tdy; }
  }
}
/** Rotta diretta in mare aperto (arco di cerchio massimo sulle lunghe distanze), o null se tocca terra. */
export function seaLine(grid: NavGrid, a: LngLat, b: LngLat, slackA = 0, slackB = 0): LngLat[] | null {
  const d = haversineKm(a, b), pts = d > 350 ? greatCircle(a, b, 220).map((p, i, l): LngLat => (i === 0 || i === l.length - 1 ? [p[0], p[1]] : [round4(p[0]), round4(p[1])])) : [[a[0], a[1]] as LngLat, [b[0], b[1]] as LngLat];
  let done = 0;
  for (let i = 1; i < pts.length; i++) {
    const l = haversineKm(pts[i - 1]!, pts[i]!);
    if (!wet(grid, pts[i - 1]!, pts[i]!, slackA - done, slackB - (d - done - l))) return null;
    done += l;
  }
  return pts;
}
/** Accorcia una rotta marittima unendo i punti che si vedono fra loro. */
export function pullSea(grid: NavGrid, pts: readonly LngLat[], slackA: number, slackB: number): LngLat[] {
  const out: LngLat[] = [pts[0]!], n = pts.length;
  for (let i = 0; i < n - 1;) {
    let good = i + 1, line: LngLat[] | null = null;
    const at = (j: number) => seaLine(grid, pts[i]!, pts[j]!, i === 0 ? slackA : 0, j === n - 1 ? slackB : 0);
    for (let k = 2, bad = n; ; ) {
      const j = Math.min(n - 1, i + k);
      if (j <= good) break;
      const l = at(j);
      if (l) { good = j; line = l; k *= 2; if (j === n - 1) break; } else {
        bad = j;
        while (bad - good > 1) { const q = (bad + good) >> 1, x = at(q); if (x) { good = q; line = x; } else bad = q; }
        break;
      }
    }
    if (line) for (let q = 1; q < line.length; q++) out.push(line[q]!); else out.push(pts[good]!);
    i = good;
  }
  return out;
}
/** Punto di mare più vicino, entro `maxKm`; null se manca. */
export function nearestSea(grid: NavGrid, p: LngLat, maxKm: number): LngLat | null {
  return nearestCell(grid, p, maxKm, (c) => (c & 15) === 0);
}
export function nearestLand(grid: NavGrid, p: LngLat, maxKm: number): LngLat | null {
  return nearestCell(grid, p, maxKm, (c) => (c & 15) > 0 && (c & 15) < CELL_LAKE);
}
function nearestCell(grid: NavGrid, p: LngLat, maxKm: number, ok: (c: number) => boolean): LngLat | null {
  const r = Math.floor((grid.north - p[1]) * grid.res), c = Math.floor((p[0] + 180) * grid.res), cy = KM_LAT / grid.res, cx = cy * Math.max(0.05, Math.cos((p[1] * Math.PI) / 180));
  let best: LngLat | null = null, bd = maxKm;
  for (let k = 0; k * Math.min(cx, cy) <= bd + cy && k < 400; k++) for (let dr = -k; dr <= k; dr++) for (let dc = -k; dc <= k; dc += Math.abs(dr) === k ? 1 : 2 * k || 1) {
    const rr = r + dr, cc = (((c + dc) % grid.width) + grid.width) % grid.width;
    if (rr < 0 || rr >= grid.height || !ok(grid.cells[rr * grid.width + cc]!)) continue;
    const q: LngLat = k === 0 ? [p[0], p[1]] : [round4((cc + 0.5) / grid.res - 180), round4(grid.north - (rr + 0.5) / grid.res)], d = haversineKm(p, q);
    if (d < bd) { bd = d; best = q; }
  }
  return best;
}
