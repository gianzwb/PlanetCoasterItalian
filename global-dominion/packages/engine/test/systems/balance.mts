// Bilanciamento economico: npx tsx packages/engine/test/systems/balance.mts [giorni] [seme] [world.json] [nazione]
import { existsSync, readFileSync } from 'node:fs';
import { RESOURCE_IDS, TECHS, TRADABLE_IDS, loadWorld, type Command, type WorldData } from '@gd/shared';
import { GameEngine } from '../../src/index.ts';
import { SYSTEMS } from '../../src/core/registry.ts';
import { BASE_PRICE } from '../../src/systems/market.ts';
import { createBigWorld } from '../military/bigWorld.ts';

const [days = '60', seed = '1', file = 'apps/client/public/world/world.json', who] = process.argv.slice(2);
const grid = file.replace(/world[^/]*\.json$/, 'navgrid.json'), json = (f: string) => JSON.parse(readFileSync(f, 'utf8'));
const world: WorldData = !existsSync(file) ? createBigWorld() : existsSync(grid) ? await loadWorld(async (n) => json(n === 'world.json' ? file : grid)) : json(file);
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
/** Flussi mondiali per tipo di comando: denaro e materiali spesi dall'IA. */
const flows: Record<string, { n: number; money: number; materials: number; electronics: number; oil: number }> = {};
const raw = e.ctx.dispatch;
e.ctx.dispatch = (n, c) => {
  const x = s.nations[n]!.resources, b = { ...x }, r = raw(n, c);
  if (r.ok) { const f = (flows[c.type] ??= { n: 0, money: 0, materials: 0, electronics: 0, oil: 0 }); f.n++; for (const k of ['money', 'materials', 'electronics', 'oil'] as const) f[k] += b[k] - x[k]; }
  return r;
};
/** ACTIVE=1: un giocatore che ogni due ore di gioco usa tutto ciò che può (PEACE=1: senza produrre unità oltre il triplo iniziale). */
const start = units(human), blocked: Record<string, number> = {}, spent: Record<string, number> = {};
function play(): void {
  const me = s.nations[human]!, own = Object.values(s.provinces).filter((p) => p.owner === human);
  const act = (c: Command) => { const m = me.resources.money, r = e.dispatch(human, c); if (r.ok) spent[c.type] = (spent[c.type] ?? 0) + m - me.resources.money; else { const k = /Servono|insufficient|non bastano|mancano/i.test(r.error ?? '') ? r.error!.replace(/[\d.,’' ]+/g, ' ').slice(0, 50) : 'altro'; blocked[k] = (blocked[k] ?? 0) + 1; } return r.ok; };
  for (const r of TRADABLE_IDS) { const cap = me.capacity[r], have = me.resources[r]; if (have > cap * 0.5) act({ type: 'marketSell', resource: r, amount: Math.floor(have - cap * 0.4) }); else if (have < cap * 0.06 && me.resources.money > 8000) act({ type: 'marketBuy', resource: r, amount: Math.floor(cap * 0.05) }); }
  if (me.research.length < me.researchSlots) for (const t of Object.values(TECHS)) if (!me.techs.includes(t.id) && t.requires.every((q) => me.techs.includes(q)) && act({ type: 'research', techId: t.id })) break;
  for (const p of own) {
    if (!p.construction) for (const b of ['industry', 'infrastructure'] as const) if ((p.buildings[b] ?? 0) < 3 && act({ type: 'build', site: { provinceId: p.id }, building: b })) break;
    for (const c of e.world.province(p.id).cityIds) if (!s.cities[c]!.construction && (s.cities[c]!.buildings.army_base ?? 0) < 3) act({ type: 'build', site: { cityId: c }, building: 'army_base' });
  }
  if (units(human) < start * 3) for (const p of own) for (const c of e.world.province(p.id).cityIds) if (!s.cities[c]!.production && !s.cities[c]!.queue.length) for (const u of (['mbt', 'multirole', 'infantry', 'frigate'] as const)) if (act({ type: 'produce', cityId: c, unit: u })) break;
}
report(0);
/** Esito delle guerre (coppie di belligeranti): trattato se entrambi sopravvivono, crollo se uno scompare. */
const wars = new Map<string, number>(), ends = { treaty: 0, collapse: 0, treatyDays: 0, started: 0, onHuman: [] as string[], offers: 0 }, perDay: number[] = [];
const watch = () => {
  for (const [k, t] of wars) if (!s.relations[k]?.war) { wars.delete(k); if (k.split('|').every((n) => s.nations[n]!.alive)) { ends.treaty++; ends.treatyDays += (s.tick - t) / 720; } else ends.collapse++; }
  for (const k in s.relations) if (s.relations[k]!.war && !wars.has(k)) { wars.set(k, s.tick); ends.started++; if (k.split('|').includes(human)) ends.onHuman.push(`${k} g${f(s.tick / 720 + 1, 1)}`); }
};
const base = SYSTEMS.at(-1)!, hourly = base.hourly;
(base as { hourly?: unknown }).hourly = function (this: unknown, ctx: never) { (hourly as ((c: never) => void) | undefined)?.call(base, ctx); watch(); };
const seenOffers = new Set<string>();
let worst = 0;
const swings: number[] = [], gone: number[] = [];
const t0 = performance.now();
for (let d = 1; d <= +days; d++) { const open = { ...s.market.prices }, a = performance.now(); { if (process.env.ACTIVE) for (let k = 0; k < 12; k++) { play(); e.step(60); } else e.step(720); } for (const r of TRADABLE_IDS) swings.push(Math.abs(s.market.prices[r] / open[r] - 1)); perDay.push(wars.size); for (const p of Object.values(s.proposals)) if (p.to === human && p.kind === 'peace' && !seenOffers.has(p.id)) { seenOffers.add(p.id); ends.offers++; } gone.push(Object.values(s.nations).filter((n) => !n.alive).length); worst = Math.max(worst, (performance.now() - a) / 720); if (d <= (process.env.DAILY ? 99 : 1) || d % 15 === 0 || d === +days) report(d); }
for (const k in flows) { const x = flows[k]!; console.log(`   ${k}: ${f(x.n / +days, 1)}/g, denaro ${f(x.money / +days, 0)}/g, materiali ${f(x.materials / +days, 0)}/g, elettronica ${f(x.electronics / +days, 0)}/g, petrolio ${f(x.oil / +days, 0)}/g`); }
if (process.env.ACTIVE) console.log('giocatore attivo: spese', JSON.stringify(spent, (_, v) => (typeof v === 'number' ? Math.round(v / +days) : v)), 'al giorno; rifiuti', JSON.stringify(blocked));
console.log(`guerre: iniziate ${ends.started}, chiuse con trattato ${ends.treaty} (${f((100 * ends.treaty) / Math.max(1, ends.treaty + ends.collapse), 0)}%, durata media ${f(ends.treatyDays / Math.max(1, ends.treaty), 1)} g), con il crollo ${ends.collapse}, in corso ${wars.size}; in media ${f(perDay.reduce((a, b) => a + b, 0) / perDay.length, 1)} al giorno; province passate di mano ${Object.values(s.provinces).filter((p) => p.owner !== world.provinces.find((q) => q.id === p.id)!.nationId).length}; contro ${human}: ${ends.onHuman.join(', ') || 'nessuna'}, offerte di pace ricevute ${ends.offers}`);
const sw = [...swings].sort((a, b) => a - b);
console.log(`variazione giornaliera dei prezzi: mediana ${f(100 * sw[sw.length >> 1]!, 1)}%, 95° percentile ${f(100 * sw[Math.floor(sw.length * 0.95)]!, 1)}%, massimo ${f(100 * sw.at(-1)!, 1)}%, primo giorno ${f(100 * Math.max(...swings.slice(0, 5)), 1)}%; eliminate a g15/30/45/60: ${[15, 30, 45, 60].map((d) => gone[d - 1] ?? '-').join('/')}`);
console.log(`\n${f((performance.now() - t0) / 720 / +days, 3)} ms/tick (giorno peggiore ${f(worst, 3)}), salvataggio ${f(JSON.stringify(s).length / 1e6)} MB; per sistema: ${[...cost].map(([k, v]) => `${k} ${f(v / s.tick, 3)}`).join(', ')}`);
