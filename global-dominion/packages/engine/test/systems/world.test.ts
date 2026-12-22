// Economia e diplomazia sul mondo reale, con tutti i sistemi veri. Per le prove lunghe: balance.mts.
import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { RESOURCE_IDS, TRADABLE_IDS, type WorldData } from '@gd/shared';
import { GameEngine } from '../../src/index.ts';
import { BASE_PRICE } from '../../src/systems/market.ts';

const file = new URL('../../../../apps/client/public/world/world.json', import.meta.url);
describe.skipIf(!existsSync(file))('mondo reale', () => {
  it('prima settimana: mercato stabile, poche eliminazioni, nessuna carenza diffusa, ricarica identica', () => {
    const world = JSON.parse(readFileSync(file, 'utf8')) as WorldData;
    const e = GameEngine.create(world, { nationId: 'ITA', difficulty: 'normal', seed: 21 }), s = e.state;
    for (let d = 1; d <= 6; d++) {
      const open = { ...s.market.prices };
      e.step(720);
      for (const r of TRADABLE_IDS) { expect(Math.abs(s.market.prices[r] / open[r] - 1), `${r}, giorno ${d}`).toBeLessThan(0.25); expect(s.market.prices[r] / BASE_PRICE[r]).toBeGreaterThan(0.45); expect(s.market.prices[r] / BASE_PRICE[r]).toBeLessThan(1.8); }
    }
    const all = Object.values(s.nations), alive = all.filter((n) => n.alive);
    for (const n of alive) for (const r of RESOURCE_IDS) expect(Number.isFinite(n.resources[r]) && n.resources[r] >= 0 && n.resources[r] <= n.capacity[r] * 1.6, `${n.id} ${r}`).toBe(true);
    expect(all.length - alive.length).toBeLessThanOrEqual(5);
    expect(alive.filter((n) => n.shortages.length).length).toBeLessThan(alive.length * 0.05);
    const b = GameEngine.load(world, JSON.parse(JSON.stringify(e.save({ id: 'x', name: 'x', auto: false, savedAt: 0 }))));
    e.step(720); b.step(720);
    expect(JSON.stringify(b.state) === JSON.stringify(e.state)).toBe(true);
  });
});
