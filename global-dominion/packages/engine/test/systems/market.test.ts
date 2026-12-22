import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_IDS, TICKS_PER_DAY } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { GameEngine } from '../../src/core/engine.ts';
import { BASE_PRICE, buyCost, maxBuyable, priceNow, shockPrice } from '../../src/systems/market.ts';
import { memory } from '../../src/systems/memory.ts';

const game = () => {
  const e = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed: 2 });
  for (const n of Object.values(e.state.nations)) { n.human = true; for (const r of RESOURCE_IDS) { n.capacity[r] = 1e6; n.resources[r] = 50_000; } }
  return e;
};
describe('borsa', () => {
  it('conserva le merci: ciò che entra nei depositi esce dalla scorta mondiale, e viceversa', () => {
    const e = game(), n = e.state.nations.AAA!, k = e.state.market, total = n.resources.oil + k.stock.oil;
    expect(e.dispatch('AAA', { type: 'marketBuy', resource: 'oil', amount: 1500 }).ok).toBe(true);
    expect(n.resources.oil).toBe(51_500); expect(n.resources.oil + k.stock.oil).toBe(total);
    expect(e.dispatch('AAA', { type: 'marketSell', resource: 'oil', amount: 700 }).ok).toBe(true); expect(n.resources.oil + k.stock.oil).toBe(total);
  });
  it('gli acquisti alzano il prezzo, le vendite lo abbassano; il giro completo costa', () => {
    const e = game(), n = e.state.nations.AAA!, p0 = e.state.market.prices.food;
    e.dispatch('AAA', { type: 'marketBuy', resource: 'food', amount: 3000 }); expect(e.state.market.prices.food).toBeGreaterThan(p0 * 1.05);
    e.dispatch('AAA', { type: 'marketSell', resource: 'food', amount: 3000 }); expect(e.state.market.prices.food).toBeCloseTo(p0, 2);
    expect(n.resources.money).toBeLessThan(50_000); expect(n.resources.food).toBe(50_000);
  });
  it('spezzare un ordine non conviene', () => {
    const a = game(), b = game(); a.dispatch('AAA', { type: 'marketBuy', resource: 'oil', amount: 2000 });
    for (let i = 0; i < 20; i++) b.dispatch('AAA', { type: 'marketBuy', resource: 'oil', amount: 100 });
    expect(b.state.nations.AAA!.resources.money).toBeCloseTo(a.state.nations.AAA!.resources.money, 3);
  });
  it('rifiuta ordini non validi, senza fondi o oltre la scorta', () => {
    const e = game(), n = e.state.nations.AAA!, err = (amount: number) => { const r = e.dispatch('AAA', { type: 'marketBuy', resource: 'oil', amount }); return r.ok ? '' : r.error; };
    expect(err(0)).toMatch(/non valida/); expect(err(-5)).toMatch(/non valida/); expect(err(1.5)).toMatch(/non valida/); expect(err(NaN)).toMatch(/non valida/);
    expect(err(maxBuyable(e.ctx, 'oil') + 1)).toMatch(/Offerta insufficiente/); n.resources.money = 1; expect(err(500)).toMatch(/Denaro insufficiente/);
    n.capacity.oil = 50_100; expect(err(500)).toMatch(/depositi/);
    const s = e.dispatch('AAA', { type: 'marketSell', resource: 'oil', amount: 60_000 }); expect(s.ok).toBe(false);
    expect(e.dispatch('AAA', { type: 'marketBuy', resource: 'money' as 'oil', amount: 5 }).ok).toBe(false);
  });
  it('il prezzo torna verso la base e la cronologia ha un punto al giorno', () => {
    const e = game(); e.dispatch('AAA', { type: 'marketBuy', resource: 'electronics', amount: Math.min(6000, maxBuyable(e.ctx, 'electronics')) }); shockPrice(e.ctx, 'electronics', 1.5);
    const high = e.state.market.prices.electronics; e.step(TICKS_PER_DAY * 14);
    expect(e.state.market.prices.electronics).toBeLessThan(high * 0.7); expect(e.state.market.prices.electronics / BASE_PRICE.electronics).toBeGreaterThan(0.7);
    expect(e.state.market.history.electronics).toHaveLength(15); e.step(TICKS_PER_DAY * 20); expect(e.state.market.history.oil).toHaveLength(30);
  });
  it('il costo coincide con prezzo × quantità per ordini piccoli', () => {
    const e = game(); expect(buyCost(e.ctx, 'AAA', 'oil', 1)).toBeCloseTo(priceNow(e.ctx, 'oil') * 1.04, 3); expect(memory(e.state).shock.oil).toBe(1);
  });
});
