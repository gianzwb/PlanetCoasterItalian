import { TERRAINS, type LngLat, type ProvinceId, type Terrain } from './ids.ts';
import type { WorldData } from './world.ts';

/**
 * Griglia di navigazione: la geografia fine su cui le unità si muovono liberamente.
 * Celle da 1/res di grado, riga 0 a nord, colonna 0 a -180°. Un byte per cella:
 *   bit 0-3  tipo: CELL_SEA, 1…9 = TERRAINS[tipo-1], CELL_LAKE (non attraversabile), CELL_VOID (terra non giocabile: invalicabile)
 *   bit 4-5  strada: 0 nessuna, 1 secondaria, 2 principale
 *   bit 6    fiume invalicabile fra questa cella e quella a EST
 *   bit 7    fiume invalicabile fra questa cella e quella a SUD
 * I ponti e i guadi sono semplicemente i varchi senza barriera. In diagonale si passa solo se è libero almeno uno dei due giri a gomito.
 */
export interface NavGrid {
  res: number; // celle per grado
  north: number; // latitudine del bordo superiore
  width: number; // 360 * res
  height: number;
  cells: Uint8Array;
  /** Provincia di ogni cella, compressa a tratti: riga r = tratti rowStart[r] … rowStart[r+1]-1, ognuno da runCol fino al successivo. */
  rowStart: Uint32Array;
  runCol: Uint16Array;
  runProv: Uint16Array; // indice della provincia o NO_PROVINCE
}
export const CELL_SEA = 0, CELL_LAKE = 10, CELL_VOID = 11, NO_PROVINCE = 0xffff;
export const RIVER_EAST = 64, RIVER_SOUTH = 128;
export const cellKind = (c: number): number => c & 15;
export const cellRoad = (c: number): 0 | 1 | 2 => ((c >> 4) & 3) as 0 | 1 | 2;
export const cellTerrain = (c: number): Terrain | null => TERRAINS[(c & 15) - 1] ?? null;
export const isLandCell = (c: number): boolean => { const k = c & 15; return k > 0 && k < CELL_LAKE; };

export const gridCol = (g: NavGrid, lng: number): number => ((Math.floor((lng + 180) * g.res) % g.width) + g.width) % g.width;
export const gridRow = (g: NavGrid, lat: number): number => Math.min(g.height - 1, Math.max(0, Math.floor((g.north - lat) * g.res)));
export const cellAt = (g: NavGrid, p: LngLat): number => g.cells[gridRow(g, p[1]) * g.width + gridCol(g, p[0])]!;
export const cellCenter = (g: NavGrid, row: number, col: number): LngLat => [(col + 0.5) / g.res - 180, g.north - (row + 0.5) / g.res];
/** Indice della provincia in cui cade la cella, o -1. */
export function provinceOfCell(g: NavGrid, row: number, col: number): number {
  let lo = g.rowStart[row]!, hi = g.rowStart[row + 1]! - 1;
  if (hi < lo) return -1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (g.runCol[m]! <= col) lo = m; else hi = m - 1; }
  const p = g.runCol[lo]! <= col ? g.runProv[lo]! : NO_PROVINCE;
  return p === NO_PROVINCE ? -1 : p;
}
export const provinceAt = (w: WorldData, p: LngLat): ProvinceId | null => {
  if (!w.grid) return null;
  const i = provinceOfCell(w.grid, gridRow(w.grid, p[1]), gridCol(w.grid, p[0]));
  return i < 0 ? null : w.provinces[i]!.id;
};

/** Contenuto di navgrid.json: vettori little-endian compressi con gzip e codificati in base64 (leggibile da ogni hosting statico). */
export interface NavGridFile { res: number; north: number; width: number; height: number; cells: string; rowStart: string; runCol: string; runProv: string }
// API web presenti in browser, worker e Node ≥ 22; tipizzate qui perché questo pacchetto non dipende né dal DOM né da Node.
const web = globalThis as unknown as {
  atob(s: string): string;
  Blob: new (parts: Uint8Array[]) => { stream(): { pipeThrough(t: unknown): unknown } };
  DecompressionStream: new (format: 'gzip') => unknown;
  Response: new (body: unknown) => { arrayBuffer(): Promise<ArrayBuffer> };
};
async function inflate(b64: string): Promise<ArrayBuffer> {
  const s = web.atob(b64), bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) bytes[i] = s.charCodeAt(i);
  return new web.Response(new web.Blob([bytes]).stream().pipeThrough(new web.DecompressionStream('gzip'))).arrayBuffer();
}
export async function decodeNavGrid(f: NavGridFile): Promise<NavGrid> {
  const [cells, rowStart, runCol, runProv] = await Promise.all([f.cells, f.rowStart, f.runCol, f.runProv].map(inflate)) as [ArrayBuffer, ArrayBuffer, ArrayBuffer, ArrayBuffer];
  const g: NavGrid = { res: f.res, north: f.north, width: f.width, height: f.height, cells: new Uint8Array(cells), rowStart: new Uint32Array(rowStart), runCol: new Uint16Array(runCol), runProv: new Uint16Array(runProv) };
  if (g.cells.length !== g.width * g.height || g.rowStart.length !== g.height + 1) throw new Error('Griglia di navigazione non valida.');
  return g;
}
/** Carica world.json e navgrid.json con la funzione di lettura del chiamante (fetch nel browser, file nel server e nei test). */
export async function loadWorld(read: (name: 'world.json' | 'navgrid.json') => Promise<unknown>): Promise<WorldData & { grid: NavGrid }> {
  const [w, g] = await Promise.all([read('world.json'), read('navgrid.json')]);
  return { ...(w as WorldData), grid: await decodeNavGrid(g as NavGridFile) };
}

/** Costruisce i tratti per provincia da una matrice piena di indici (-1 = nessuna). Per i mondi sintetici dei test. */
export function runsFrom(prov: ArrayLike<number>, width: number, height: number): Pick<NavGrid, 'rowStart' | 'runCol' | 'runProv'> {
  const rowStart = new Uint32Array(height + 1), col: number[] = [], val: number[] = [];
  for (let r = 0; r < height; r++) {
    rowStart[r] = col.length;
    for (let c = 0; c < width; c++) { const v = prov[r * width + c]!; if (c === 0 || v !== prov[r * width + c - 1]) { col.push(c); val.push(v < 0 ? NO_PROVINCE : v); } }
  }
  rowStart[height] = col.length;
  return { rowStart, runCol: Uint16Array.from(col), runProv: Uint16Array.from(val) };
}
