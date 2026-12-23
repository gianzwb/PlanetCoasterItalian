import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_IDS, TRADABLE_IDS } from '@gd/shared';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { GameEngine } from '../../src/core/engine.ts';
import { BASE_PRICE } from '../../src/systems/market.ts';
import { createBigWorld } from './bigWorld.ts';

const finite = (v: unknown, path = ''): string | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? null : path;
  if (v && typeof v === 'object') for (const k in v) { const r = finite((v as Record<string, unknown>)[k], `${path}.${k}`); if (r) return r; }
  return null;
};
describe('IA economica: durata', () => {
  it('60 giorni con ~170 nazioni: nessun valore anomalo, economia sana', () => {
    const e = GameEngine.create(createBigWorld(), { nationId: 'ITA', difficulty: 'normal', seed: 11 });
    e.state.settings.victoryGoal = 1e9;
    const t0 = performance.now(), log: string[] = [];
    let wars = 0, worst = 0;
    for (let d = 1; d <= 60; d++) {
      const a = performance.now(); e.step(720); worst = Math.max(worst, (performance.now() - a) / 720);
      wars += e.state.news.at(-1)!.articles.filter((x) => x.category === 'war').length;
      if (d % 10 === 0) {
        const ns = Object.values(e.state.nations).filter((n) => n.alive), money = ns.map((n) => n.resources.money / n.capacity.money).sort((x, y) => x - y);
        log.push(`g${d} vive=${ns.length} medianaDenaro=${money[money.length >> 1]!.toFixed(2)} carenze=${ns.filter((n) => n.shortages.length).length} morale=${(ns.reduce((x, n) => x + n.morale, 0) / ns.length).toFixed(0)} guerre=${Object.values(e.state.relations).filter((r) => r.war).length} coal=${Object.keys(e.state.coalitions).length} accordi=${Object.keys(e.state.tradeDeals).length} prezzi=${TRADABLE_IDS.map((r) => (e.state.market.prices[r] / BASE_PRICE[r]).toFixed(2)).join('/')} unità=${Object.values(e.state.armies).reduce((x, y) => x + y.units.reduce((p, u) => p + u.count, 0), 0)} techs=${(ns.reduce((x, n) => x + n.techs.length, 0) / ns.length).toFixed(1)} rel=${Object.keys(e.state.relations).length}`);
      }
    }
    const ms = (performance.now() - t0) / (60 * 720);
    if (process.env.SOAK_LOG) { console.log(log.join('\n'), `\n${ms.toFixed(3)} ms/tick, giorno peggiore ${worst.toFixed(3)}, stato ${(JSON.stringify(e.state).length / 1e6).toFixed(2)} MB`); console.log(JSON.stringify(e.state.news.slice(-2), null, 1)); }
    expect(finite(e.state)).toBeNull();
    const alive = Object.values(e.state.nations).filter((n) => n.alive);
    for (const n of alive) for (const r of RESOURCE_IDS) expect(n.resources[r]).toBeGreaterThanOrEqual(0);
    expect(alive.length).toBeGreaterThan(Object.keys(e.state.nations).length * 0.6);
    expect(alive.filter((n) => !n.human && n.shortages.includes('money')).length).toBeLessThan(alive.length * 0.15); // le battaglie finte non logorano: chi perde territorio e firma la pace resta con un esercito troppo caro (col motore vero le carenze sono zero)
    for (const r of TRADABLE_IDS) { const k = e.state.market.prices[r] / BASE_PRICE[r]; expect(k).toBeGreaterThan(0.3); expect(k).toBeLessThan(3.5); }
    expect(wars).toBeGreaterThan(0);
    expect(ms).toBeLessThan(8); // margine ampio: intercetta una regressione quadratica anche su macchine cariche (misure vere in docs/SYSTEMS.md)
  });
});
