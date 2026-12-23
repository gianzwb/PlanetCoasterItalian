import type { CityView, NationId, NationPublic, ProvinceView, ViewUpdate } from '@gd/shared';
import type { GameEngine } from './engine.ts';
import { coalitionOf, sharesIntel } from './helpers.ts';
import { militaryStrength, militaryView } from '../military/index.ts';
import { provinceOutput } from '../systems/index.ts';

/** Produce aggiornamenti incrementali della vista di una nazione. Un'istanza per spettatore. */
export class ViewBuilder {
  private sig = new Map<string, string>();
  private lastEventId = 0;
  private first = true;
  private rankTick = -Infinity;
  private strength = new Map<NationId, number>();
  private engine: GameEngine;
  private nation: NationId;
  constructor(engine: GameEngine, nation: NationId) { this.engine = engine; this.nation = nation; }

  /** true se il valore è cambiato dall'ultimo invio. */
  private changed(key: string, value: unknown): boolean {
    const s = JSON.stringify(value);
    if (this.sig.get(key) === s) return false;
    this.sig.set(key, s);
    return true;
  }
  build(): ViewUpdate {
    const { ctx, state } = this.engine;
    const me = this.nation;
    const mil = militaryView(ctx, me);
    const u: ViewUpdate = {
      full: this.first, tick: state.tick, startDate: state.startDate, settings: state.settings, playerNationId: me,
      armies: mil.armies, battles: mil.battles, events: [], outcome: state.outcome,
    };
    const provinces: ProvinceView[] = [], cities: CityView[] = [];
    const count = new Map<NationId, number>();
    for (const id in state.provinces) {
      const p = state.provinces[id]!;
      count.set(p.owner, (count.get(p.owner) ?? 0) + 1);
      const friendly = sharesIntel(state, me, p.owner);
      const visible = friendly || mil.visibleProvinces.has(id);
      const v: ProvinceView = { id, owner: p.owner, morale: Math.round(p.morale), visible, seenTick: visible ? state.tick : state.intel[me]?.seen[id] ?? -1, capturedTick: p.capturedTick };
      if (visible) v.seenTick = 0; // non far cambiare la firma a ogni tick: riempito prima dell'invio
      if (visible) { v.buildings = p.buildings; v.buildingDamage = p.buildingDamage; }
      if (friendly) v.construction = p.construction;
      if (visible) for (const c of ctx.world.province(id).cityIds) {
        const x = state.cities[c]!, cv: CityView = { id: c, provinceId: id, buildings: x.buildings, damage: x.damage };
        if (friendly) { cv.construction = x.construction; cv.production = x.production; cv.queue = x.queue; }
        if (this.changed(`c:${c}`, cv)) cities.push(cv);
      } else for (const c of ctx.world.province(id).cityIds) if (this.changed(`c:${c}`, null) && !this.first) cities.push({ id: c, provinceId: id, buildings: {}, damage: 0 });
      if (p.owner === me) v.output = provinceOutput(ctx, id);
      if (this.changed(`p:${id}`, v)) provinces.push(visible ? { ...v, seenTick: state.tick } : v);
    }
    if (provinces.length) u.provinces = provinces;
    if (cities.length || this.first) u.cities = cities;
    const routes = Object.values(state.savedRoutes).filter((r) => r.owner === me);
    if (this.changed('routes', routes)) u.savedRoutes = routes;
    if (this.changed('vision', mil.vision)) u.vision = mil.vision;
    const mine = state.nations[me]!;
    if (this.changed('me', mine)) u.me = mine;
    if (state.tick - this.rankTick >= 30) {
      this.rankTick = state.tick;
      for (const id in state.nations) this.strength.set(id, militaryStrength(state, id));
    }
    const rank = new Map([...this.strength].sort((a, b) => b[1] - a[1]).map(([id], i) => [id, i + 1]));
    const nations: NationPublic[] = Object.values(state.nations).map((n) => ({
      id: n.id, alive: n.alive, human: n.human, victoryPoints: n.victoryPoints, provinceCount: count.get(n.id) ?? 0, morale: Math.round(n.morale),
      coalitionId: coalitionOf(state, n.id)?.id ?? null, militaryRank: rank.get(n.id) ?? 0,
    }));
    if (this.changed('nations', nations)) u.nations = nations;
    if (this.changed('market', state.market)) u.market = state.market;
    if (this.changed('relations', state.relations)) u.relations = state.relations;
    if (this.changed('coalitions', state.coalitions)) u.coalitions = state.coalitions;
    const proposals = Object.values(state.proposals).filter((p) => p.from === me || p.to === me);
    if (this.changed('proposals', proposals)) u.proposals = proposals;
    const deals = Object.values(state.tradeDeals).filter((d) => d.a === me || d.b === me);
    if (this.changed('deals', deals)) u.tradeDeals = deals;
    const messages = state.messages.filter((m) => m.from === me || m.to === me);
    if (this.changed('messages', messages)) u.messages = messages;
    if (this.changed('news', state.news.length ? state.news[state.news.length - 1]!.day : 0)) u.news = state.news.slice(-14);
    for (const e of state.events) if (e.id > this.lastEventId && (!e.audience.length || e.audience.includes(me))) u.events.push(e);
    if (state.events.length) this.lastEventId = state.events[state.events.length - 1]!.id;
    this.first = false;
    return u;
  }
}
