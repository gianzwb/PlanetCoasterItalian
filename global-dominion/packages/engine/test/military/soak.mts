// Simulazione lunga senza grafica: npx tsx packages/engine/test/military/soak.mts [giorni] [seme] [cartella del mondo] [nazione]
import { existsSync, readFileSync } from 'node:fs';
import { UNITS, loadWorld, type WorldData } from '@gd/shared';
import { GameEngine, militaryView } from '../../src/index.ts';
import { SYSTEMS } from '../../src/core/registry.ts';
import { createBigWorld } from './bigWorld.ts';
import { audit } from './audit.ts';

const [days = '30', seed = '1', dir = 'apps/client/public/world', who] = process.argv.slice(2);
const read = async (n: string): Promise<unknown> => JSON.parse(readFileSync(`${dir}/${n}`, 'utf8'));
const world: WorldData = existsSync(`${dir}/navgrid.json`) ? await loadWorld(read) : existsSync(`${dir}/world.json`) && ((await read('world.json')) as WorldData).cities ? ((await read('world.json')) as WorldData) : createBigWorld(1, Number(process.env.CELLA ?? 2.6));
const human = who ?? (world.nations.some((n) => n.id === 'ITA') ? 'ITA' : world.nations[0]!.id);
const cost = new Map<string, number>();
for (const s of SYSTEMS) for (const k of ['tick', 'hourly', 'daily'] as const) { const f = s[k]; if (f) (s as unknown as Record<string, unknown>)[k] = (ctx: never) => { const t = performance.now(); (f as (c: never) => void).call(s, ctx); cost.set(`${s.id}.${k}`, (cost.get(`${s.id}.${k}`) ?? 0) + performance.now() - t); }; }
let t0 = performance.now();
const e = GameEngine.create(world, { nationId: human, difficulty: 'normal', seed: +seed });
console.log(`mondo: ${world.provinces.length} province, ${world.nations.length} nazioni, ${world.nav.nodes.length} nodi, ${world.nav.edges.length} archi; avvio ${(performance.now() - t0).toFixed(0)} ms; armate ${Object.keys(e.state.armies).length}`);
if (process.env.WARS) for (const w of process.env.WARS.split(',')) { const [a, b] = w.split('-'); const r = e.dispatch(a!, { type: 'declareWar', target: b! }); console.log(w, r); }
/** RANDWARS=n: guerre fra confinanti (o, ogni quattro, oltremare) scelte dal seme. */
let r = +seed;
const rnd = () => { r = (r * 1664525 + 1013904223) >>> 0; return r / 4294967296; };
const byId = new Map(world.provinces.map((p) => [p.id, p]));
for (let k = 0, left = +(process.env.RANDWARS ?? 0); left > 0 && k < 9999; k++) {
  const p = world.provinces[Math.floor(rnd() * world.provinces.length)]!, q = left % 4 === 0 ? world.provinces[Math.floor(rnd() * world.provinces.length)]! : byId.get(p.adjacent[Math.floor(rnd() * p.adjacent.length)] ?? '');
  if (!q || q.nationId === p.nationId || [p.nationId, q.nationId].includes(human) || !e.dispatch(p.nationId, { type: 'declareWar', target: q.nationId }).ok) continue;
  console.log(`guerra: ${world.nations.find((n) => n.id === p.nationId)!.name} → ${world.nations.find((n) => n.id === q.nationId)!.name}`); left--;
}
const own0 = Object.fromEntries(Object.values(e.state.provinces).map((p) => [p.id, p.owner]));
let worst = 0;
const times: number[] = [];
const seen = new Map<string, { t0: number; t1: number; n: number }>(), st = { sorties: 0, amph: 0 };
const flying = new Set<string>(), afloat = new Set<string>();
const sample = () => {
  const s = e.state;
  for (const b of Object.values(s.battles)) if (!b.ranged) { const x = seen.get(b.id); if (x) x.t1 = s.tick; else seen.set(b.id, { t0: s.tick, t1: s.tick, n: b.attackers.length + b.defenders.length }); }
  if (s.tick % 5 === 0) for (const a of Object.values(s.armies)) {
    if (a.order.kind === 'strike') { if (!flying.has(a.id)) { flying.add(a.id); st.sorties++; } } else flying.delete(a.id);
    if (a.embarked) { if (!afloat.has(a.id)) { afloat.add(a.id); st.amph++; } } else afloat.delete(a.id);
  }
};
for (let d = 1; d <= +days; d++) {
  t0 = performance.now();
  for (let i = 0; i < 720; i++) { const t = performance.now(); e.step(); const dt = performance.now() - t; worst = Math.max(worst, dt); times.push(dt); sample(); }
  const ms = (performance.now() - t0) / 720, s = e.state, A = Object.values(s.armies);
  const bad = audit(e);
  t0 = performance.now(); militaryView(e.ctx, human); const v = performance.now() - t0;
  const changed = Object.values(s.provinces).filter((p) => p.owner !== own0[p.id]).length, wars = Object.values(s.relations).filter((r) => r.war).length, alive = Object.values(s.nations).filter((n) => n.alive).length;
  if (d % Math.max(1, Math.round(+days / 15)) === 0 || bad.length) console.log(`g${d}: ${ms.toFixed(2)} ms/tick, vista ${v.toFixed(1)} ms, armate ${A.length} (in moto ${A.filter((a) => a.movement).length}, imbarcate ${A.filter((a) => a.embarked).length}, in volo ${A.filter((a) => a.airborne).length}), battaglie ${Object.values(s.battles).filter((b) => !b.ranged).length}+${Object.values(s.battles).filter((b) => b.ranged).length}, guerre ${wars}, province cambiate ${changed}, nazioni ${alive}`);
  if (s.outcome) { console.log('ESITO', JSON.stringify(s.outcome)); break; }
  if (bad.length) { console.log('INCOERENZE', bad.slice(0, 8)); process.exitCode = 1; break; }
}
times.sort((a, b) => a - b);
console.log('p50', times[times.length >> 1]!.toFixed(2), 'p95', times[Math.floor(times.length * 0.95)]!.toFixed(2), 'p99', times[Math.floor(times.length * 0.99)]!.toFixed(2), 'passo peggiore', worst.toFixed(1), 'ms; costo medio per tick:', [...cost].map(([k, v]) => `${k} ${(v / e.state.tick).toFixed(3)}`).join(', '));
const B = [...seen.values()], stats = Object.values(e.state.nations).map((n) => n.stats);
console.log(`battaglie ${B.length}, durata media ${(B.reduce((x, b) => x + b.t1 - b.t0, 0) / Math.max(1, B.length) / 30).toFixed(1)} h, sortite ${st.sorties}, imbarchi ${st.amph}, unità perse ${stats.reduce((x, n) => x + n.unitsLost, 0)}, conquiste ${stats.reduce((x, n) => x + n.provincesCaptured, 0)}`);
const units: Record<string, number> = {};
for (const a of Object.values(e.state.armies)) for (const u of a.units) units[UNITS[u.type].name] = (units[UNITS[u.type].name] ?? 0) + u.count;
console.log(units);
if (process.env.OUT) (await import('node:fs')).writeFileSync(process.env.OUT, JSON.stringify(e.state));
