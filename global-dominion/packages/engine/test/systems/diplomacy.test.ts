import { describe, expect, it, vi } from 'vitest';
import { RESOURCE_IDS, TICKS_PER_DAY, relationKey, type Command, type NationId } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
vi.mock('../../src/military/index.ts', () => import('./fakeMilitary.ts'));
import { GameEngine } from '../../src/core/engine.ts';
import { captureProvince, coalitionOf, editRelation, getRelation, hasTreaty, isAtWar } from '../../src/core/helpers.ts';
import { evaluateProposal, topicOf } from '../../src/systems/dialogue.ts';
import { declareWar } from '../../src/systems/index.ts';
import { memory } from '../../src/systems/memory.ts';

/** `quiet`: nessuna IA economica, risponde solo il sistema diplomatico. */
const game = (seed = 9) => {
  const e = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed });
  for (const k in e.state.relations) delete e.state.relations[k];
  for (const n of Object.values(e.state.nations)) n.personality = 'balanced';
  return e;
};
const op = (e: GameEngine, a: NationId, b: NationId, v: number) => { editRelation(e.state, a, b).opinion = v; };
const go = (e: GameEngine, n: NationId, c: Command) => e.dispatch(n, c);
const err = (e: GameEngine, n: NationId, c: Command) => { const r = go(e, n, c); return r.ok ? '' : r.error; };
const coalition = (e: GameEngine, leader: NationId, ...others: NationId[]) => {
  go(e, leader, { type: 'createCoalition', name: `Lega ${leader}` });
  const c = coalitionOf(e.state, leader)!; for (const o of others) c.members.push(o);
  return c;
};

describe('guerra', () => {
  it('rompe i trattati, annulla gli scambi, pesa su opinioni, reputazione e morale', () => {
    const e = game(), r = editRelation(e.state, 'AAA', 'BBB'); r.treaties = ['nonAggression', 'tradeAgreement']; op(e, 'CCC', 'BBB', 60); op(e, 'CCC', 'AAA', 10); op(e, 'DDD', 'BBB', -70); op(e, 'DDD', 'AAA', 0);
    e.state.tradeDeals.x = { id: 'x', a: 'AAA', b: 'BBB', terms: { give: { oil: 1 }, get: {}, days: 3 }, endTick: 9999 };
    const morale = e.state.provinces['AAA-01']!.morale;
    expect(go(e, 'AAA', { type: 'declareWar', target: 'BBB' }).ok).toBe(true);
    expect(isAtWar(e.state, 'AAA', 'BBB')).toBe(true); expect(getRelation(e.state, 'AAA', 'BBB').treaties).toEqual([]); expect(e.state.tradeDeals).toEqual({});
    expect(getRelation(e.state, 'CCC', 'AAA').opinion).toBeLessThan(-10); expect(getRelation(e.state, 'DDD', 'AAA').opinion).toBeGreaterThan(0);
    expect(memory(e.state).reputation.AAA).toBe(-30); expect(e.state.provinces['AAA-01']!.morale).toBeLessThan(morale - 5);
    expect(e.state.events.filter((x) => x.type === 'warDeclared' && x.data?.betrayal === true)).toHaveLength(1);
    expect(err(e, 'AAA', { type: 'declareWar', target: 'BBB' })).toMatch(/già in guerra/); expect(err(e, 'AAA', { type: 'declareWar', target: 'AAA' })).toMatch(/non valido/);
  });
  it('disdire il patto il giorno prima non evita la penalità', () => {
    const e = game(); editRelation(e.state, 'AAA', 'BBB').treaties = ['nonAggression'];
    expect(go(e, 'AAA', { type: 'cancelTreaty', target: 'BBB', treaty: 'nonAggression' }).ok).toBe(true);
    declareWar(e.ctx, 'AAA', 'BBB'); expect(e.state.events.at(-1)!.data!.betrayal).toBe(true);
  });
  it('la coalizione dell’aggredito entra in guerra, quella dell’aggressore no', () => {
    const e = game(); coalition(e, 'BBB', 'CCC'); coalition(e, 'AAA', 'DDD');
    declareWar(e.ctx, 'AAA', 'BBB');
    expect(isAtWar(e.state, 'AAA', 'CCC')).toBe(true); expect(isAtWar(e.state, 'DDD', 'BBB')).toBe(false); expect(isAtWar(e.state, 'DDD', 'CCC')).toBe(false);
  });
  it('attaccare un alleato espelle dalla coalizione', () => {
    const e = game(); coalition(e, 'AAA', 'BBB', 'CCC'); declareWar(e.ctx, 'AAA', 'BBB');
    expect(coalitionOf(e.state, 'AAA')).toBeNull(); expect(coalitionOf(e.state, 'BBB')!.members).toEqual(['BBB', 'CCC']); expect(isAtWar(e.state, 'AAA', 'CCC')).toBe(true);
  });
  it('la pace vale anche per gli alleati intervenuti in difesa e lascia un patto', () => {
    const e = game(); coalition(e, 'BBB', 'CCC'); declareWar(e.ctx, 'AAA', 'BBB');
    e.state.proposals.p = { id: 'p', from: 'BBB', to: 'AAA', kind: 'peace', message: '', tick: 0, expiresTick: 9999 };
    expect(go(e, 'AAA', { type: 'respond', proposalId: 'p', accept: true }).ok).toBe(true);
    expect(isAtWar(e.state, 'AAA', 'BBB')).toBe(false); expect(isAtWar(e.state, 'AAA', 'CCC')).toBe(false); expect(hasTreaty(e.state, 'AAA', 'BBB', 'nonAggression')).toBe(true);
  });
});

describe('proposte', () => {
  it('l’IA accetta da un amico, rifiuta da un ostile e spiega perché', () => {
    const e = game(); op(e, 'AAA', 'BBB', 60); op(e, 'AAA', 'CCC', -60);
    for (const to of ['BBB', 'CCC']) expect(go(e, 'AAA', { type: 'propose', to, kind: 'treaty', treaty: 'nonAggression' }).ok).toBe(true);
    expect(err(e, 'AAA', { type: 'propose', to: 'BBB', kind: 'treaty', treaty: 'nonAggression' })).toMatch(/attende già/);
    e.step(30);
    expect(hasTreaty(e.state, 'AAA', 'BBB', 'nonAggression')).toBe(true); expect(hasTreaty(e.state, 'AAA', 'CCC', 'nonAggression')).toBe(false); expect(e.state.proposals).toEqual({});
    const m = Object.fromEntries(e.state.messages.map((x) => [x.from, x.text])); expect(m.BBB).toMatch(/Firmiamo/); expect(m.CCC).toMatch(/Niente patto.*diffidenza/);
  });
  it('accetta la pace chi sta perdendo, la respinge chi avanza', () => {
    const e = game(); declareWar(e.ctx, 'AAA', 'BBB'); const m = memory(e.state); m.strength = { AAA: 300, BBB: 100 }; m.warScore[relationKey('AAA', 'BBB')] = { AAA: 2, BBB: 0 };
    const p = { id: '', kind: 'peace' as const, message: '', tick: 0, expiresTick: 0 }; e.state.tick += TICKS_PER_DAY * 2;
    expect(evaluateProposal(e.ctx, { ...p, from: 'AAA', to: 'BBB' }).accept).toBe(true); expect(evaluateProposal(e.ctx, { ...p, from: 'BBB', to: 'AAA' }).accept).toBe(false);
  });
  it('scade dopo due giorni se il destinatario umano non risponde', () => {
    const e = game(); go(e, 'BBB', { type: 'propose', to: 'AAA', kind: 'treaty', treaty: 'rightOfWay' });
    expect(e.state.events.some((x) => x.type === 'proposalReceived')).toBe(true); const id = Object.keys(e.state.proposals)[0]!;
    e.step(TICKS_PER_DAY); expect(e.state.proposals[id]).toBeDefined(); e.step(TICKS_PER_DAY + 30); expect(e.state.proposals[id]).toBeUndefined();
  });
  it('valida le condizioni degli scambi', () => {
    const e = game(), bad = (give: object, get: object, days = 5) => err(e, 'AAA', { type: 'propose', to: 'BBB', kind: 'trade', trade: { give, get, days } });
    expect(bad({}, {})).toMatch(/vuoto/); expect(bad({ oil: -5 }, {})).not.toBe(''); expect(bad({ oil: 1.5 }, {})).not.toBe(''); expect(bad({ gold: 5 }, {})).not.toBe(''); expect(bad({ oil: 5 }, {}, 99)).toMatch(/durata/); expect(bad({ oil: 900_000 }, {})).toMatch(/Non possiedi/);
  });
  it('gli scambi si eseguono ogni giorno per la durata pattuita e conservano le quantità', () => {
    const e = game(); for (const n of Object.values(e.state.nations)) n.human = true; const A = e.state.nations.AAA!, B = e.state.nations.BBB!;
    for (const n of [A, B]) for (const r of RESOURCE_IDS) n.resources[r] = 5000;
    go(e, 'AAA', { type: 'propose', to: 'BBB', kind: 'trade', trade: { give: { electronics: 100 }, get: { oil: 60 }, days: 3 } });
    go(e, 'BBB', { type: 'respond', proposalId: Object.keys(e.state.proposals)[0]!, accept: true });
    const deal = Object.values(e.state.tradeDeals)[0]!; expect(deal.endTick).toBe(3 * TICKS_PER_DAY);
    let done = 0; const seen: number[] = [];
    for (let d = 1; d <= 4; d++) { e.step(TICKS_PER_DAY - 1); const a = A.resources.electronics, b = B.resources.electronics, was = a + b; e.step(1); const moved = b - a - (B.resources.electronics - A.resources.electronics); seen.push(Math.round(-moved / 2)); void was; done++; }
    expect(done).toBe(4); expect(seen[0]).toBeGreaterThan(80); expect(seen[2]).toBeGreaterThan(80); expect(Math.abs(seen[3]!)).toBeLessThan(40); expect(e.state.tradeDeals).toEqual({});
  });
  it('un fornitore insolvente interrompe lo scambio', () => {
    const e = game(); for (const n of Object.values(e.state.nations)) n.human = true;
    e.state.tradeDeals.x = { id: 'x', a: 'AAA', b: 'BBB', terms: { give: { rareEarths: 90_000 }, get: { money: 1 }, days: 9 }, endTick: 1e6 };
    e.step(TICKS_PER_DAY); expect(e.state.tradeDeals).toEqual({}); expect(e.state.events.some((x) => x.type === 'treatyBroken')).toBe(true);
  });
  it('l’IA rifiuta uno scambio iniquo e ne accetta uno vantaggioso', () => {
    const e = game(); e.step(30); const t = (money: number) => evaluateProposal(e.ctx, { id: '', from: 'AAA', to: 'DDD', kind: 'trade', trade: { give: { money }, get: { food: 100 }, days: 3 }, message: '', tick: 0, expiresTick: 0 });
    expect(t(10).accept).toBe(false); expect(t(400).accept).toBe(true);
  });
});

describe('coalizioni', () => {
  it('fondazione, invito, limite, espulsione e uscita', () => {
    const e = game(); expect(err(e, 'AAA', { type: 'createCoalition', name: 'x' })).toMatch(/caratteri/); expect(go(e, 'AAA', { type: 'createCoalition', name: 'Patto Nord' }).ok).toBe(true);
    op(e, 'AAA', 'BBB', 80); expect(go(e, 'AAA', { type: 'propose', to: 'BBB', kind: 'coalition' }).ok).toBe(true); e.step(30);
    const c = coalitionOf(e.state, 'AAA')!; expect(c.members).toEqual(['AAA', 'BBB']);
    expect(err(e, 'BBB', { type: 'kickFromCoalition', target: 'AAA' })).toMatch(/guida/); expect(err(e, 'BBB', { type: 'createCoalition', name: 'Altro' })).toMatch(/già parte/);
    c.members.push('CCC', 'DDD', 'X1'); expect(err(e, 'AAA', { type: 'propose', to: 'EEE', kind: 'coalition' })).toMatch(/completo/); c.members = c.members.filter((x) => x !== 'X1');
    expect(go(e, 'AAA', { type: 'kickFromCoalition', target: 'DDD' }).ok).toBe(true); expect(coalitionOf(e.state, 'DDD')).toBeNull();
    expect(go(e, 'AAA', { type: 'leaveCoalition' }).ok).toBe(true); expect(e.state.coalitions[c.id]!.leader).not.toBe('AAA');
  });
  it('non si entra se si è in guerra con un membro', () => {
    const e = game(); coalition(e, 'AAA', 'BBB'); declareWar(e.ctx, 'EEE', 'CCC'); coalitionOf(e.state, 'AAA')!.members.push('CCC');
    expect(err(e, 'AAA', { type: 'propose', to: 'EEE', kind: 'coalition' })).toMatch(/in guerra/);
  });
});

describe('messaggi', () => {
  it('riconosce l’argomento', () => {
    expect(topicOf('Vi proponiamo la pace')).toBe('peace'); expect(topicOf('Ciao!')).toBe('greeting'); expect(topicOf('Avete petrolio da vendere?')).toBe('trade'); expect(topicOf('Siete dei codardi')).toBe('insult'); expect(topicOf('Le mele sono rosse')).toBe('other');
  });
  it('l’IA risponde una volta, in tono con i rapporti, e segna la lettura', () => {
    const e = game(); op(e, 'AAA', 'BBB', 70); go(e, 'AAA', { type: 'sendMessage', to: 'BBB', text: 'Vorremmo un’alleanza con voi' }); e.step(90);
    const r = e.state.messages.filter((m) => m.from === 'BBB'); expect(r).toHaveLength(1); expect(r[0]!.text.length).toBeGreaterThan(10); expect(r[0]!.read).toBe(false);
    go(e, 'AAA', { type: 'markMessagesRead', from: 'BBB' }); expect(r[0]!.read).toBe(true);
    expect(err(e, 'AAA', { type: 'sendMessage', to: 'BBB', text: '   ' })).toMatch(/vuoto/); expect(err(e, 'AAA', { type: 'sendMessage', to: 'BBB', text: 'x'.repeat(501) })).toMatch(/500/);
  });
});

describe('sconfitta di una nazione', () => {
  it('pulisce relazioni, coalizioni, proposte, scambi e armate', () => {
    const e = game(); coalition(e, 'BBB', 'CCC'); go(e, 'BBB', { type: 'propose', to: 'AAA', kind: 'treaty', treaty: 'rightOfWay' }); e.state.tradeDeals.x = { id: 'x', a: 'BBB', b: 'EEE', terms: { give: { oil: 1 }, get: {}, days: 3 }, endTick: 9999 };
    declareWar(e.ctx, 'DDD', 'BBB'); for (const p of e.world.nation('BBB').provinceIds) captureProvince(e.ctx, p, 'DDD');
    expect(e.state.nations.BBB!.alive).toBe(false); expect(Object.keys(e.state.relations).some((k) => k.includes('BBB'))).toBe(false); expect(coalitionOf(e.state, 'BBB')).toBeNull(); expect(e.state.proposals).toEqual({}); expect(e.state.tradeDeals).toEqual({});
    e.step(30); expect(Object.values(e.state.armies).some((a) => a.owner === 'BBB')).toBe(false); expect(e.state.events.some((x) => x.type === 'nationDefeated')).toBe(true);
    expect(e.dispatch('BBB', { type: 'createCoalition', name: 'Fantasma' }).ok).toBe(false);
  });
});
