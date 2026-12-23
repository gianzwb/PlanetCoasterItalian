import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_IDS, type ProvinceStatic, type WorldData } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { runBuilding } from '../../src/ai/economy/industry.ts';
import { GameEngine } from '../../src/core/engine.ts';
import { WorldIndex } from '../../src/core/worldIndex.ts';
import { grain, potential, provinceOutput, refreshCapacity, urbanDamage } from '../../src/systems/economy.ts';
import { ownedProvinces } from '../../src/systems/memory.ts';
import { hasRealWorld, realWorld } from './realWorld.ts';

const game = (world: WorldData = createMiniWorld(), nationId = 'AAA') => {
  const e = GameEngine.create(world, { nationId, difficulty: 'normal', seed: 5 });
  for (const n in e.state.nations) e.state.nations[n]!.human = true;
  return e;
};
const sum = (w: WorldIndex, ids: Iterable<string>) => { const t = Object.fromEntries(RESOURCE_IDS.map((r) => [r, 0])) as Record<string, number>; for (const id of ids) { const p = potential(w, id); for (const r of RESOURCE_IDS) t[r]! += p[r]; } return t; };

describe('province e città', () => {
  it.skipIf(!hasRealWorld)('raddoppiare le province non raddoppia l’economia', async () => {
    const one = await realWorld(), two: WorldData = structuredClone({ ...one, grid: undefined }), by = new Map(two.nations.map((n) => [n.id, n]));
    two.provinces = []; for (const n of two.nations) n.provinceIds = [];
    for (const p of one.provinces) { // la città resta con parte del territorio, il resto diventa rurale
      const town: ProvinceStatic = { ...p, area: p.area / 2, population: p.population * 0.75 }, land: ProvinceStatic = { ...p, id: `${p.id}R`, area: p.area / 2, population: p.population * 0.25, isCity: false, isCapital: false, cityTier: 0, cityIds: [], resource: p.resource === 'money' ? 'food' : p.resource };
      two.provinces.push(town, land); by.get(p.nationId)!.provinceIds.push(town.id, land.id);
    }
    const a = new WorldIndex(one), b = new WorldIndex(two), all = (w: WorldIndex) => sum(w, w.data.provinces.map((p) => p.id)), x = all(a), y = all(b);
    for (const r of RESOURCE_IDS) expect(y[r]! / x[r]!).toBeGreaterThan(0.9);
    for (const r of RESOURCE_IDS) expect(y[r]! / x[r]!).toBeLessThan(1.1);
    for (const n of one.nations) { const k = sum(b, by.get(n.id)!.provinceIds).money! / sum(a, n.provinceIds).money!; expect(k).toBeGreaterThan(0.9); expect(k).toBeLessThan(1.1); }
    expect(grain(b)).toBeLessThan(grain(a));
  });
  it('i danni urbani riducono denaro e uomini, non miniere e campi; pesa la città più popolosa', () => {
    const e = game(), p = e.world.data.provinces.find((q) => q.cityIds.length > 1 && q.resource !== 'money' && q.resource !== 'electronics')!, before = provinceOutput(e.ctx, p.id);
    const by = [...p.cityIds].sort((a, b) => e.world.city(b).population - e.world.city(a).population);
    e.state.cities[by[0]!]!.damage = 1; const big = urbanDamage(e.ctx, p.id), after = provinceOutput(e.ctx, p.id);
    e.state.cities[by[0]!]!.damage = 0; e.state.cities[by.at(-1)!]!.damage = 1; expect(urbanDamage(e.ctx, p.id)).toBeLessThan(big);
    expect(after.money!).toBeLessThan(before.money!); expect(after[p.resource]).toBe(before[p.resource]);
  });
  it('una città distrutta rallenta cantieri e produzione', () => {
    const end = (damage: number) => {
      const e = game(), c = e.state.cities['AAA-01-c1']!; for (const r of RESOURCE_IDS) e.state.nations.AAA!.resources[r] = 100_000;
      c.damage = damage; expect(e.dispatch('AAA', { type: 'produce', cityId: c.id, unit: 'infantry' })).toEqual({ ok: true }); e.step(30); return c.production!.endTick;
    };
    expect(end(0.8)).toBeGreaterThan(end(0) + 10);
  });
  it('ogni nazione può arruolare fin dall’inizio, e le città secondarie importanti hanno un distretto', () => {
    const e = game();
    for (const c of e.world.data.cities) if (c.tier >= 2) expect(e.state.cities[c.id]!.buildings.recruiting_office).toBeGreaterThan(0);
    for (const n of e.world.data.nations) expect(n.provinceIds.some((id) => e.world.province(id).cityIds.some((c) => e.state.cities[c]!.buildings.recruiting_office))).toBe(true);
  });
  it('l’IA costruisce anche nelle città secondarie e nelle province rurali', () => {
    const e = game(), nat = e.state.nations.AAA!, sites = new Set<string>(); nat.human = false;
    for (let i = 0; i < 400; i++) {
      for (const r of RESOURCE_IDS) { nat.capacity[r] = 1e6; nat.resources[r] = 1e6; } nat.income.money = 1e6; nat.expenses.money = 0;
      e.state.tick += 720; runBuilding(e.ctx, 'AAA');
      for (const id of ownedProvinces(e.state, 'AAA')) {
        const p = e.state.provinces[id]!, st = e.world.province(id);
        if (p.construction) { sites.add(st.isCity ? 'territorio' : 'rurale'); p.buildings[p.construction.building] = p.construction.level; p.construction = null; }
        for (const c of st.cityIds) { const x = e.state.cities[c]!; if (x.construction) { sites.add(e.world.city(c).isMain ? 'principale' : 'secondaria'); x.buildings[x.construction.building] = x.construction.level; x.construction = null; } }
      }
    }
    expect(sites).toContain('principale'); expect(sites).toContain('secondaria'); if (ownedProvinces(e.state, 'AAA').some((id) => !e.world.province(id).isCity)) expect(sites).toContain('rurale');
  });
  it('i depositi crescono con il territorio, non con il numero di pezzi in cui è diviso', () => {
    const e = game(); refreshCapacity(e.ctx, 'AAA'); const cap = e.state.nations.AAA!.capacity.food;
    expect(cap).toBeGreaterThan(9000); expect(grain(e.world)).toBe(1);
  });
});
