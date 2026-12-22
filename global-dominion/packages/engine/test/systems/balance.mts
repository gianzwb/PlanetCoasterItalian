// Bilanciamento economico: npx tsx packages/engine/test/systems/balance.mts [giorni] [seme] [world.json] [nazione]
import { existsSync, readFileSync } from 'node:fs';
import { RESOURCE_IDS, TRADABLE_IDS, type WorldData } from '@gd/shared';
import { GameEngine } from '../../src/index.ts';
import { SYSTEMS } from '../../src/core/registry.ts';
import { BASE_PRICE } from '../../src/systems/market.ts';
import { createBigWorld } from '../military/bigWorld.ts';

const [days = '60', seed = '1', file = 'apps/client/public/world/world.json', who] = process.argv.slice(2);
const world: WorldData = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : createBigWorld();
const human = who ?? (world.nations.some((n) => n.id === 'ITA') ? 'ITA' : world.nations[0]!.id);
const cost = new Map<string, number>();
for (const s of SYSTEMS) for (const k of ['tick', 'hourly', 'daily'] as const) { const f = s[k]; if (f) (s as unknown as Record<string, unknown>)[k] = (ctx: never) => { const t = performance.now(); (f as (c: never) => void).call(s, ctx); cost.set(s.id, (cost.get(s.id) ?? 0) + performance.now() - t); }; }
const e = GameEngine.create(world, { nationId: human, difficulty: 'normal', seed: +seed }), s = e.state;
s.settings.victoryGoal = 1e9;
const med = (a: number[]): number => a.sort((x, y) => x - y)[a.length >> 1] ?? 0, f = (x: number, d = 2) => x.toFixed(d);
const tierOf = Object.fromEntries(world.nations.map((n) => [n.id, n.tier])), tiers = Array.from({ length: 5 }, (_, i) => i + 1).filter((t) => world.nations.some((n) => n.tier === t));
const units = (n: string) => Object.values(s.armies).reduce((x, a) => x + (a.owner === n ? a.units.reduce((p, u) => p + u.count, 0) : 0), 0);
const report = (d: number) => {
  const ns = Object.values(s.nations).filter((n) => n.alive), all = Object.values(s.nations);
  console.log(`\n== giorno ${d}: vive ${ns.length}/${all.length}, guerre ${Object.values(s.relations).filter((r) => r.war).length}, coalizioni ${Object.keys(s.coalitions).length}, accordi ${Object.keys(s.tradeDeals).length}, morale ${f(ns.reduce((x, n) => x + n.morale, 0) / ns.length, 0)}, carenze ${ns.filter((n) => n.shortages.length).length}, unità ${Object.values(s.armies).reduce((x, a) => x + a.units.reduce((p, u) => p + u.count, 0), 0)}, tech ${f(ns.reduce((x, n) => x + n.techs.length, 0) / ns.length, 1)}`);
  console.log(`   prezzi/base ${TRADABLE_IDS.map((r) => `${r} ${f(s.market.prices[r] / BASE_PRICE[r])}`).join('  ')}`);
  for (const t of tiers) { const g = ns.filter((n) => tierOf[n.id] === t); if (g.length) console.log(`   fascia ${t} (${g.length} vive): unità ${med(g.map((n) => units(n.id)))}; ${RESOURCE_IDS.map((r) => `${r} ${f(med(g.map((n) => n.resources[r])), 0)} (${f(100 * med(g.map((n) => n.resources[r] / (n.capacity[r] || 1))), 0)}%, ${f(med(g.map((n) => n.income[r] - n.expenses[r])), 0)}/g)`).join('  ')}`); }
  const h = s.nations[human]!; console.log(`   ${human}: unità ${units(human)}, province ${Object.values(s.provinces).filter((p) => p.owner === human).length}, morale ${f(h.morale, 0)}, ${RESOURCE_IDS.map((r) => `${r} ${f(h.resources[r], 0)} (+${f(h.income[r], 0)} -${f(h.expenses[r], 0)})`).join(' ')}`);
};
report(0);
let worst = 0;
const t0 = performance.now();
for (let d = 1; d <= +days; d++) { const a = performance.now(); e.step(720); worst = Math.max(worst, (performance.now() - a) / 720); if (d === 1 || d % 15 === 0 || d === +days) report(d); }
console.log(`\n${f((performance.now() - t0) / 720 / +days, 3)} ms/tick (giorno peggiore ${f(worst, 3)}), salvataggio ${f(JSON.stringify(s).length / 1e6)} MB; per sistema: ${[...cost].map(([k, v]) => `${k} ${f(v / s.tick, 3)}`).join(', ')}`);
