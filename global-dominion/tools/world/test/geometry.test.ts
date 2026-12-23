import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

interface Topo { q: number; provinces: number[][][][]; arcs: number[][]; sides: [number, number][] }
interface Measure { sha1: string; provinces: number; invalid: number; landKm2: number; spillKm2: number; deepSpillKm2: number; uncoveredKm2: number; holesKm2: number; overlapKm2: number; thinMainPieces: number }
const geo = new URL('../../../apps/client/public/world/geo/', import.meta.url);
/** Misure di `build.py validate` contro la costa disegnata dalle tessere (servono i dati NE, qui assenti): l'impronta garantisce che riguardino proprio questi file. */
const report = JSON.parse(readFileSync(new URL('./geometry.json', import.meta.url), 'utf8')) as Record<string, Measure>;

describe.each([['topology.json', .02], ['topology-hi.json', .003]] as const)('%s', (name, tol) => {
  const raw = readFileSync(new URL(name, geo)), t = JSON.parse(raw.toString('utf8')) as Topo, m = report[name]!;
  it('è il file misurato dal validatore', () => { expect(createHash('sha1').update(raw).digest('hex')).toBe(m.sha1); });
  it('condivide ogni arco tra al più due province, coerenti con i lati: né fessure né sovrapposizioni', () => {
    const left = new Int32Array(t.arcs.length).fill(-1), right = new Int32Array(t.arcs.length).fill(-1), bad: number[] = [];
    t.provinces.forEach((ps, i) => { for (const p of ps) for (const r of p) for (const a of r) { const k = a >= 0 ? a : ~a, side = a >= 0 ? left : right; if (side[k]! >= 0) bad.push(k); side[k] = i; } });
    expect(bad).toEqual([]);
    t.sides.forEach(([l, r], k) => { if (left[k] !== l || right[k] !== r) bad.push(k); });
    expect(bad).toEqual([]);
  });
  it('ha anelli chiusi e nessun pezzo nullo', () => {
    const end = t.arcs.map((a) => { let x = a[0]!, y = a[1]!; for (let i = 2; i < a.length; i += 2) { x += a[i]!; y += a[i + 1]!; } return [x, y]; });
    const s = (a: number) => (a >= 0 ? [t.arcs[a]![0], t.arcs[a]![1]] : end[~a]), e = (a: number) => (a >= 0 ? end[a] : [t.arcs[~a]![0], t.arcs[~a]![1]]);
    let open = 0;
    for (const ps of t.provinces) { expect(ps.length).toBeGreaterThan(0); for (const p of ps) for (const r of p) r.forEach((a, i) => { if (String(e(a)) !== String(s(r[(i + 1) % r.length]!))) open++; }); }
    expect(open).toBe(0);
  });
  it('sta sulla terra disegnata', () => {
    expect(m.invalid).toBe(0);
    expect(m.overlapKm2).toBeLessThan(1);
    expect(m.thinMainPieces).toBeLessThan(12);
    expect(m.spillKm2 / m.landKm2).toBeLessThan(tol); // solo l'errore di semplificazione, distribuito lungo la costa
    expect(m.deepSpillKm2 / m.landKm2).toBeLessThan(2e-4);
    expect(m.holesKm2 / m.landKm2).toBeLessThan(2e-4);
  });
});
