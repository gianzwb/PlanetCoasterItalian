import { describe, expect, it, vi } from 'vitest';
import { TICKS_PER_DAY } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { GameEngine } from '../../src/core/engine.ts';
import { captureProvince } from '../../src/core/helpers.ts';
import { EVENT_KINDS, triggerEvent } from '../../src/systems/events.ts';
import { declareWar } from '../../src/systems/index.ts';
import { memory } from '../../src/systems/memory.ts';
import { writeIssue } from '../../src/systems/news.ts';
import { uprisings } from '../../src/systems/society.ts';
import { article, withArticle } from '../../src/systems/text.ts';
import { spawnUnit } from './fakeMilitary.ts';

const game = (seed = 4) => {
  const e = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed });
  for (const n of Object.values(e.state.nations)) n.human = true; // niente IA
  e.state.settings.victoryGoal = 1e6;
  return e;
};
describe('conquista', () => {
  it('saccheggio: il bottino passa al vincitore, una parte va distrutta, nulla si crea', () => {
    const e = game(), a = e.state.nations.AAA!, b = e.state.nations.BBB!, ma = a.resources.money, mb = b.resources.money;
    captureProvince(e.ctx, 'BBB-02', 'AAA'); const gain = a.resources.money - ma, loss = mb - b.resources.money;
    expect(gain).toBeGreaterThan(0); expect(gain).toBeLessThan(loss); expect(a.stats).toBeDefined();
  });
  it('la caduta della capitale sposta il governo e abbatte il morale', () => {
    const e = game(), b = e.state.nations.BBB!, m = e.state.provinces['BBB-02']!.morale;
    captureProvince(e.ctx, 'BBB-01', 'AAA'); expect(b.capitalProvinceId).toBe('BBB-02'); expect(e.state.provinces['BBB-02']!.morale).toBeLessThan(m - 8); expect(e.state.provinces['BBB-01']!.morale).toBeLessThanOrEqual(40);
    captureProvince(e.ctx, 'BBB-01', 'BBB'); expect(b.capitalProvinceId).toBe('BBB-01');
  });
  it('ricalcola i punti vittoria', () => {
    const e = game(), a = e.state.nations.AAA!.victoryPoints, b = e.state.nations.BBB!.victoryPoints; captureProvince(e.ctx, 'BBB-01', 'AAA');
    expect(e.state.nations.AAA!.victoryPoints).toBe(a + 10); expect(e.state.nations.BBB!.victoryPoints).toBe(b - 10);
  });
});
describe('morale e rivolte', () => {
  it('il morale di una provincia occupata risale con il tempo e con un presidio', () => {
    const run = (guard: boolean) => { const e = game(); captureProvince(e.ctx, 'BBB-02', 'AAA'); if (guard) spawnUnit(e.ctx, 'AAA', 'BBB-02', 'infantry', 1); e.state.nations.BBB!.alive = true; e.state.provinces['BBB-02']!.morale = 38; e.step(TICKS_PER_DAY * 5); return e.state.provinces['BBB-02']!.morale; };
    expect(run(true)).toBeGreaterThan(run(false)); expect(run(true)).toBeGreaterThan(40);
  });
  it('senza presidio una provincia ostile torna alla nazione d’origine; con presidio resta ma subisce danni', () => {
    for (const guard of [false, true]) {
      const e = game(); captureProvince(e.ctx, 'BBB-02', 'AAA'); if (guard) spawnUnit(e.ctx, 'AAA', 'BBB-02', 'infantry', 1);
      e.state.tick = TICKS_PER_DAY * 3; let i = 0; for (; i < 300 && !memory(e.state).day.uprisings.length; i++) { e.state.provinces['BBB-02']!.morale = 5; uprisings(e.ctx); }
      expect(i).toBeLessThan(300); expect(e.state.provinces['BBB-02']!.owner).toBe(guard ? 'AAA' : 'BBB'); if (guard) expect(e.state.provinces['BBB-02']!.buildingDamage).toBeGreaterThan(0);
      expect(e.state.events.some((x) => x.type === 'uprising')).toBe(true); expect(memory(e.state).day.captures).toHaveLength(1);
    }
  });
});
describe('esito', () => {
  it('vittoria in solitaria, di coalizione (×1,3) e sconfitta', () => {
    const solo = game(); solo.state.settings.victoryGoal = solo.state.nations.AAA!.victoryPoints; solo.step(30); expect(solo.state.outcome).toMatchObject({ kind: 'victory', winners: ['AAA'] }); const t = solo.state.tick; solo.step(10); expect(solo.state.tick).toBe(t);
    const c = game(); c.state.coalitions.k = { id: 'k', name: 'Lega', leader: 'AAA', members: ['AAA', 'BBB'], color: '#fff' }; const sum = c.state.nations.AAA!.victoryPoints + c.state.nations.BBB!.victoryPoints;
    c.state.settings.victoryGoal = Math.ceil(sum / 1.3) + 1; c.step(30); expect(c.state.outcome).toBeNull(); c.state.settings.victoryGoal = Math.floor(sum / 1.3); if (c.state.settings.victoryGoal > c.state.nations.DDD!.victoryPoints) { c.step(30); expect(c.state.outcome).toMatchObject({ kind: 'victory', winners: ['AAA', 'BBB'] }); }
    const d = game(); for (const n of Object.values(d.state.nations)) n.human = n.id === 'AAA'; declareWar(d.ctx, 'DDD', 'AAA'); for (const p of d.world.nation('AAA').provinceIds) captureProvince(d.ctx, p, 'DDD'); expect(d.state.outcome?.kind).toBe('defeat');
    const f = game(); f.state.settings.victoryGoal = 1; f.state.nations.DDD!.victoryPoints = 99; f.step(30); expect(f.state.outcome).toMatchObject({ kind: 'defeat', winners: ['DDD'] });
  });
});
describe('eventi casuali', () => {
  it('almeno venti tipi, tutti attivabili in condizioni adatte e con effetti reali', () => {
    expect(EVENT_KINDS.length).toBeGreaterThanOrEqual(20); const dead: string[] = [];
    for (const k of EVENT_KINDS) {
      let hit = false;
      for (let seed = 1; seed < 6 && !hit; seed++) {
        const e = game(seed); declareWar(e.ctx, 'BBB', 'CCC'); declareWar(e.ctx, 'EEE', 'AAA'); const A = e.state.nations.AAA!; A.morale = 60; e.state.provinces['AAA-02']!.morale = 50;
        e.state.relations['AAA|DDD'] = { war: false, treaties: ['tradeAgreement'], opinion: 20, sinceTick: 0 }; e.state.relations['AAA|BBB'] = { war: false, treaties: [], opinion: 0, sinceTick: 0 };
        for (const r of ['food', 'oil', 'materials', 'electronics', 'rareEarths', 'money', 'manpower'] as const) A.resources[r] = A.capacity[r] / 2;
        A.resources.electronics = 50_000; A.resources.money = 50_000; A.research = [{ techId: 'eco:tax:2', startTick: 0, endTick: 900 }]; e.state.cities['AAA-01-c1']!.production = { unit: 'infantry', level: 1, startTick: 0, endTick: 500 };
        if (k.id === 'defector') e.state.relations['AAA|DDD'] = { war: false, treaties: [], opinion: -50, sinceTick: 0 }, e.state.nations.DDD!.techs.push('eco:tax:1', 'eco:tax:2', 'eco:tax:3');
        const before = JSON.stringify([e.state.nations, e.state.provinces, e.state.relations, memory(e.state).effects, memory(e.state).shock]);
        const o = triggerEvent(e.ctx, 'AAA', k.id); if (!o) continue;
        hit = true; expect(JSON.stringify([e.state.nations, e.state.provinces, e.state.relations, memory(e.state).effects, memory(e.state).shock]), k.id).not.toBe(before);
        expect(o.title.length).toBeGreaterThan(3); expect(o.body).not.toMatch(/undefined|NaN/); expect(e.state.events.at(-1)!.type).toBe('randomEvent');
      }
      if (!hit) dead.push(k.id);
    }
    expect(dead).toEqual([]);
  });
});
describe('giornale', () => {
  it('racconta i fatti del giorno e solo quelli', () => {
    const e = game(); declareWar(e.ctx, 'DDD', 'BBB'); captureProvince(e.ctx, 'BBB-01', 'DDD'); e.state.nations.BBB!.stats.unitsLost = 4; e.state.tick = 720; writeIssue(e.ctx);
    const n = e.state.news[0]!, all = JSON.stringify(n); expect(n.day).toBe(1); expect(n.headline).toBe(n.articles[0]!.title); expect(all).toMatch(/Cade Città BBB-01/); expect(all).toMatch(/guerra/i); expect(all).toMatch(/4 unità perdute/); expect(all).not.toMatch(/undefined|NaN/);
    expect(e.state.events.at(-1)!.type).toBe('newspaper'); e.state.tick = 1440; writeIssue(e.ctx); expect(JSON.stringify(e.state.news[1])).not.toMatch(/BBB/); expect(e.state.news[1]!.articles.length).toBeGreaterThan(0);
  });
  it('articoli e preposizioni italiane', () => {
    const t = (n: string, p: '' | 'di' | 'a' = '') => withArticle(n, p);
    expect([t('Francia'), t('Italia'), t('Stati Uniti', 'di'), t('Regno Unito', 'a'), t('Cuba', 'a'), t('Paesi Bassi'), t('Spagna'), t('Sudafrica'), t('Yemen', 'di'), t('Emirati Arabi Uniti'), t('Filippine', 'di'), t('Kenya'), t('Arabia Saudita', 'di'), t('Zambia'), t('Repubblica Ceca'), t('Israele', 'di'), t('Bosnia ed Erzegovina'), t('Stato di Palestina'), t('Messico'), t('Città del Vaticano')])
      .toEqual(['la Francia', "l'Italia", 'degli Stati Uniti', 'al Regno Unito', 'a Cuba', 'i Paesi Bassi', 'la Spagna', 'il Sudafrica', 'dello Yemen', 'gli Emirati Arabi Uniti', 'delle Filippine', 'il Kenya', "dell'Arabia Saudita", 'lo Zambia', 'la Repubblica Ceca', 'di Israele', 'la Bosnia ed Erzegovina', 'lo Stato di Palestina', 'il Messico', 'la Città del Vaticano']);
    expect(article('Serbia')).toBe('la');
  });
});
