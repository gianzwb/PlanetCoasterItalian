import { describe, expect, it, vi } from 'vitest';
import { BUILDINGS, RESOURCE_IDS, TECHS, TICKS_PER_DAY, UNITS, UNIT_TYPE_IDS, hours, unitCost, unitTechId, type Command, type NationId, type UnitTypeId } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { GameEngine } from '../../src/core/engine.ts';
import { captureProvince, unitLevel } from '../../src/core/helpers.ts';
import { provinceOutput, refreshBudgets, refreshModifiers } from '../../src/systems/economy.ts';
import { ownedProvinces } from '../../src/systems/memory.ts';
import { produceDuration } from '../../src/systems/production.ts';
import { researchDuration } from '../../src/systems/research.ts';

/** Partita senza IA attiva: tutte le nazioni risultano umane, così gli effetti sono isolati. */
const game = (seed = 5) => {
  const e = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed });
  for (const n in e.state.nations) e.state.nations[n]!.human = true;
  return e;
};
const rich = (e: GameEngine, n: NationId = 'AAA') => { for (const r of RESOURCE_IDS) e.state.nations[n]!.resources[r] = 100_000; };
const run = (e: GameEngine, c: Command, n: NationId = 'AAA') => e.dispatch(n, c);
const errorOf = (e: GameEngine, c: Command, n?: NationId) => { const r = run(e, c, n); return r.ok ? '' : r.error; };

describe('avvio della partita', () => {
  const e = game();
  it('assegna edifici coerenti con città, porto e aeroporto', () => {
    for (const p of e.world.data.provinces) {
      const b = { ...e.state.provinces[p.id]!.buildings, ...(p.cityIds[0] ? e.state.cities[p.cityIds[0]]!.buildings : {}) };
      if (p.isCity) expect(b.army_base).toBeGreaterThan(0); else expect(Object.keys(b).every((k) => BUILDINGS[k as 'industry'].site === 'province')).toBe(true);
      if (b.naval_base) expect(p.portNode).toBeDefined();
      if (b.air_base) expect(p.hasAirport).toBe(true);
      for (const k in b) expect(b[k as 'industry']).toBeLessThanOrEqual(BUILDINGS[k as 'industry'].maxLevel);
    }
    expect(e.state.cities['AAA-01-c1']!.buildings.air_base).toBeGreaterThan(0);
  });
  it('dà a ogni nazione risorse entro la capienza, tecnologie con prerequisiti e prezzi positivi', () => {
    for (const n of Object.values(e.state.nations)) {
      for (const r of RESOURCE_IDS) { expect(n.resources[r]).toBeGreaterThan(0); expect(n.resources[r]).toBeLessThanOrEqual(n.capacity[r]); }
      for (const t of n.techs) for (const q of TECHS[t]!.requires) expect(n.techs).toContain(q);
      expect(n.income.money).toBeGreaterThan(0);
    }
    for (const p of Object.values(e.state.market.prices)) expect(p).toBeGreaterThan(0);
  });
});

describe('catalogo delle ricerche', () => {
  it('copre ogni livello di ogni unità, senza cicli né prerequisiti inesistenti', () => {
    for (const t of UNIT_TYPE_IDS) for (let l = 1; l <= UNITS[t].levels.length; l++) expect(TECHS[unitTechId(t, l)]).toBeDefined();
    const seen = new Map<string, number>();
    const depth = (id: string, path: string[]): number => {
      expect(path).not.toContain(id);
      if (!seen.has(id)) seen.set(id, 1 + Math.max(0, ...TECHS[id]!.requires.map((r) => { expect(TECHS[r]).toBeDefined(); return depth(r, [...path, id]); })));
      return seen.get(id)!;
    };
    for (const t of Object.values(TECHS)) { depth(t.id, []); for (const r of t.requires) expect(TECHS[r]!.minDay).toBeLessThanOrEqual(t.minDay); expect(t.hours).toBeGreaterThan(0); }
  });
  it('ha almeno 16 ricerche economiche, tutte con effetti', () => {
    const eco = Object.values(TECHS).filter((t) => t.branch === 'economy');
    expect(eco.length).toBeGreaterThanOrEqual(16);
    for (const t of eco) expect(Object.keys(t.effects ?? {}).length).toBeGreaterThan(0);
  });
});

describe('contabilità', () => {
  it('le risorse crescono esattamente di entrate meno uscite', () => {
    const e = game(), n = e.state.nations.AAA!;
    e.step(30); // primo bilancio
    for (const r of RESOURCE_IDS) n.resources[r] = 2000;
    e.step(30 * 5);
    for (const r of RESOURCE_IDS) expect(n.resources[r]).toBeCloseTo(2000 + ((n.income[r] - n.expenses[r]) / 24) * 5, -1.2);
  });
  it('morale, industria e occupazione cambiano la produzione', () => {
    const e = game(), p = e.state.provinces['AAA-02']!, base = provinceOutput(e.ctx, p.id).oil!;
    expect(e.world.province(p.id).resource).toBe('oil');
    p.buildings.industry = 3; expect(provinceOutput(e.ctx, p.id).oil!).toBeGreaterThan(base * 1.3);
    p.buildings.industry = 0; p.morale = 20; expect(provinceOutput(e.ctx, p.id).oil!).toBeLessThan(base * 0.7);
    const q = game(), before = provinceOutput(q.ctx, 'BBB-02').money!;
    captureProvince(q.ctx, 'BBB-02', 'AAA');
    expect(provinceOutput(q.ctx, 'BBB-02').money!).toBeLessThan(before * 0.5);
  });
  it('non supera i depositi e segnala le carenze con penalità leggibili dal motore militare', () => {
    const e = game(), n = e.state.nations.AAA!;
    n.resources.materials = n.capacity.materials - 1; e.step(60);
    expect(n.resources.materials).toBeLessThanOrEqual(n.capacity.materials);
    const a = Object.values(e.state.armies).find((x) => x.owner === 'AAA')!; a.units[0]!.count = 2000;
    n.resources.money = 0; n.resources.food = 0; e.step(60);
    expect(n.shortages).toEqual(expect.arrayContaining(['money', 'food']));
    expect(n.modifiers.combat).toBeLessThan(0); expect(n.resources.money).toBe(0);
    expect(e.state.events.some((x) => x.type === 'shortage')).toBe(true);
    const m0 = n.morale; e.step(TICKS_PER_DAY); expect(n.morale).toBeLessThan(m0);
    a.units[0]!.count = 1; n.resources.money = 5000; n.resources.food = 5000; e.step(60);
    expect(n.shortages).toEqual([]); expect(n.modifiers.combat ?? 0).toBe(0);
  });
  it('gli effetti delle tecnologie economiche sono applicati', () => {
    const e = game(), n = e.state.nations.AAA!, base = n.income.food;
    n.techs.push('eco:agriculture:1', 'eco:agriculture:2'); refreshModifiers(e.ctx, 'AAA'); refreshBudgets(e.ctx);
    expect(n.income.food / base).toBeCloseTo(1.3, 1);
    n.techs.push('eco:research:3'); refreshModifiers(e.ctx, 'AAA'); expect(n.researchSlots).toBe(3);
    const up = n.expenses.food; n.techs.push('eco:logistics:1'); refreshModifiers(e.ctx, 'AAA'); refreshBudgets(e.ctx); expect(n.expenses.food).toBeLessThan(up);
  });
});

describe('costruzioni', () => {
  it('valida con messaggi chiari', () => {
    const e = game();
    expect(errorOf(e, { type: 'build', site: { provinceId: 'AAA-03' }, building: 'army_base' })).toMatch(/città/);
    expect(errorOf(e, { type: 'build', site: { cityId: 'AAA-02-c1' }, building: 'naval_base' })).toMatch(/portuale/);
    expect(errorOf(e, { type: 'build', site: { provinceId: 'BBB-01' }, building: 'bunker' })).toMatch(/controllo/);
    e.state.nations.AAA!.resources.money = 0;
    expect(errorOf(e, { type: 'build', site: { provinceId: 'AAA-02' }, building: 'industry' })).toMatch(/insufficienti.*denaro/);
    e.state.provinces['AAA-02']!.buildings.bunker = 3;
    expect(errorOf(e, { type: 'build', site: { provinceId: 'AAA-02' }, building: 'bunker' })).toMatch(/massimo/);
  });
  it('completa nei tempi, applica il livello e rimborsa in parte se annullata', () => {
    const e = game(); rich(e);
    const n = e.state.nations.AAA!, p = e.state.provinces['AAA-02']!, was = p.buildings.industry ?? 0, cost = BUILDINGS.industry.cost(was + 1);
    expect(run(e, { type: 'build', site: { provinceId: p.id }, building: 'industry' }).ok).toBe(true);
    expect(n.resources.money).toBe(100_000 - cost.money!);
    expect(errorOf(e, { type: 'build', site: { provinceId: p.id }, building: 'bunker' })).toMatch(/già in corso/);
    const left = p.construction!.endTick - e.state.tick;
    e.step(left - 1); expect(p.construction).not.toBeNull();
    e.step(1); expect(p.construction).toBeNull(); expect(p.buildings.industry).toBe(was + 1);
    expect(e.state.events.some((x) => x.type === 'buildingCompleted' && x.provinceId === p.id)).toBe(true);
    const m = n.resources.money; run(e, { type: 'build', site: { provinceId: p.id }, building: 'bunker' }); run(e, { type: 'cancelBuild', site: { provinceId: p.id } });
    expect(n.resources.money).toBeLessThan(m); expect(n.resources.money).toBeCloseTo(m - BUILDINGS.bunker.cost(1).money! * 0.1, 0);
  });
});

describe('produzione', () => {
  const inf: UnitTypeId = 'infantry';
  it('valida città, porto, ricerca, basi e risorse', () => {
    const e = game(); rich(e);
    expect(errorOf(e, { type: 'produce', cityId: 'AAA-03-c1', unit: inf })).toMatch(/città/);
    expect(errorOf(e, { type: 'produce', cityId: 'AAA-02-c1', unit: 'corvette' })).toMatch(/porto/);
    expect(errorOf(e, { type: 'produce', cityId: 'AAA-01-c1', unit: 'stealth_bomber' })).toMatch(/ricerca necessaria/);
    e.state.cities['AAA-02-c1']!.buildings.army_base = 0;
    expect(errorOf(e, { type: 'produce', cityId: 'AAA-02-c1', unit: 'recon_vehicle' })).toMatch(/Base dell'esercito/);
    e.state.nations.AAA!.resources.manpower = 0;
    expect(errorOf(e, { type: 'produce', cityId: 'AAA-01-c1', unit: inf })).toMatch(/manodopera/);
  });
  it('produce, avanza la coda pagando all’avvio e crea le unità', () => {
    const e = game(); rich(e);
    const n = e.state.nations.AAA!, p = e.state.cities['AAA-01-c1']!, cost = unitCost(inf, unitLevel(e.state, 'AAA', inf)).money!;
    const count = () => Object.values(e.state.armies).filter((a) => a.owner === 'AAA').reduce((s, a) => s + a.units.reduce((x, u) => x + (u.type === inf ? u.count : 0), 0), 0), was = count();
    for (let i = 0; i < 3; i++) expect(run(e, { type: 'produce', cityId: p.id, unit: inf }).ok).toBe(true);
    expect(p.queue).toHaveLength(2); expect(n.resources.money).toBe(100_000 - cost);
    e.step(produceDuration(e.ctx, 'AAA', p, inf)); expect(count()).toBe(was + 1); expect(p.queue).toHaveLength(1); expect(p.production).not.toBeNull();
    expect(run(e, { type: 'cancelProduction', cityId: p.id, index: 1 }).ok).toBe(true); expect(p.queue).toHaveLength(0);
    const m = n.resources.money; expect(run(e, { type: 'cancelProduction', cityId: p.id, index: 0 }).ok).toBe(true);
    expect(n.resources.money).toBeCloseTo(m + cost * 0.9, -1); expect(p.production).toBeNull();
    expect(errorOf(e, { type: 'cancelProduction', cityId: p.id, index: 0 })).not.toBe('');
  });
  it('la coda attende le risorse e poi riparte da sola', () => {
    const e = game(); rich(e); const n = e.state.nations.AAA!, p = e.state.cities['AAA-01-c1']!;
    run(e, { type: 'produce', cityId: p.id, unit: inf }); run(e, { type: 'produce', cityId: p.id, unit: inf });
    p.production!.endTick = e.state.tick + 1; n.resources.manpower = 0; e.step(1);
    expect(p.production).toBeNull(); expect(p.queue).toHaveLength(1);
    n.resources.manpower = 50_000; e.step(30); expect(p.production).not.toBeNull();
  });
  it('la carenza di denaro rallenta gli stabilimenti', () => {
    const e = game(); rich(e); const p = e.state.cities['AAA-01-c1']!;
    run(e, { type: 'produce', cityId: p.id, unit: inf }); const end = p.production!.endTick;
    e.state.nations.AAA!.shortages = ['money']; e.state.nations.AAA!.resources.money = 0; e.state.nations.AAA!.income.money = 0;
    const a = Object.values(e.state.armies).find((x) => x.owner === 'AAA')!; a.units[0]!.count = 3000;
    e.step(60); expect(p.production!.endTick).toBeGreaterThan(end);
  });
  it('ammoderna le unità al livello ricercato mantenendo la salute in proporzione', () => {
    const e = game(); rich(e); const a = Object.values(e.state.armies).find((x) => x.owner === 'AAA')!, u = a.units.find((x) => x.type === inf)!;
    e.state.nations.AAA!.techs = e.state.nations.AAA!.techs.filter((t) => t !== unitTechId(inf, 2));
    expect(errorOf(e, { type: 'upgradeUnits', armyId: a.id })).toMatch(/già al livello/);
    e.state.nations.AAA!.techs.push(unitTechId(inf, 2)); u.hp = (u.count * UNITS.infantry.levels[0]!.hp) / 2;
    expect(run(e, { type: 'upgradeUnits', armyId: a.id }).ok).toBe(true);
    expect(u.level).toBe(2); expect(u.hp).toBeCloseTo((u.count * UNITS.infantry.levels[1]!.hp) / 2, 0); expect(e.state.nations.AAA!.resources.money).toBeLessThan(100_000);
  });
});

describe('ricerca', () => {
  it('rispetta giorno minimo, prerequisiti e squadre; completa e notifica', () => {
    const e = game(); rich(e); const n = e.state.nations.AAA!; n.techs = n.techs.filter((t) => !t.startsWith('eco:'));
    expect(errorOf(e, { type: 'research', techId: 'eco:tax:2' })).toMatch(/serve prima/);
    expect(errorOf(e, { type: 'research', techId: 'eco:oil:1' })).toMatch(/dal giorno 2/);
    expect(errorOf(e, { type: 'research', techId: 'nulla' })).toMatch(/sconosciuta/);
    expect(run(e, { type: 'research', techId: 'eco:tax:1' }).ok).toBe(true); expect(run(e, { type: 'research', techId: 'eco:metallurgy:1' }).ok).toBe(true);
    expect(errorOf(e, { type: 'research', techId: 'eco:agriculture:1' })).toMatch(/squadre/);
    expect(run(e, { type: 'cancelResearch', techId: 'eco:metallurgy:1' }).ok).toBe(true);
    e.step(hours(TECHS['eco:tax:1']!.hours)); expect(n.techs).toContain('eco:tax:1'); expect(n.modifiers.money).toBeGreaterThan(0);
    expect(e.state.events.some((x) => x.type === 'researchCompleted')).toBe(true); expect(n.research).toHaveLength(0);
  });
  it('i laboratori accelerano', () => {
    const e = game(), slow = researchDuration(e.ctx, 'AAA', 'eco:tax:2');
    for (const id of ownedProvinces(e.state, 'AAA').flatMap((x) => e.world.province(x).cityIds)) e.state.cities[id]!.buildings.research_lab = 3;
    expect(researchDuration(e.ctx, 'AAA', 'eco:tax:2')).toBeLessThan(slow * 0.85);
  });
});
