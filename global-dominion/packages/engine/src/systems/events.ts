import { TECHS, TICKS_PER_DAY, days, type CityStatic, type GameEvent, type NationId, type ProvinceId, type ProvinceStatic, type ResourceId, type TradableId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../core/context.ts';
import { buildingLevel, getRelation, hasTreaty } from '../core/helpers.ts';
import { moraleShift, shiftOpinion } from './diplomacy.ts';
import { shockPrice } from './market.ts';
import { foesOf, clamp, isHuman, memory, num, ownedProvinces, pick, resourceName, type TimedEffect } from './memory.ts';
import { grantTech } from './research.ts';
import { Names } from './text.ts';

/** Cosa è accaduto: testo per la notifica e per il giornale. `weight` = interesse per la stampa. */
interface Outcome { title: string; body: string; severity: GameEvent['severity']; province?: ProvinceId; category?: 'economy' | 'science' | 'world'; weight?: number; global?: boolean }
interface EventKind {
  id: string;
  weight: number;
  /** Restituisce null se le condizioni non ricorrono: nessun effetto applicato. */
  run(ctx: Ctx, n: NationId): Outcome | null;
}
const effect = (ctx: Ctx, e: Omit<TimedEffect, 'until'>, d: number): void => { memory(ctx.state).effects.push({ ...e, until: ctx.state.tick + days(d) }); };
const provs = (ctx: Ctx, n: NationId, f: (p: ProvinceStatic) => boolean = () => true): ProvinceStatic[] => ownedProvinces(ctx.state, n).map((id) => ctx.world.province(id)).filter(f);
const one = <T,>(ctx: Ctx, a: T[]): T | null => (a.length ? pick(ctx, a) : null);
const gain = (ctx: Ctx, n: NationId, r: ResourceId, q: number): number => { // rispetta i depositi
  const nat = ctx.state.nations[n]!, v = Math.max(0, Math.min(Math.round(q), Math.floor(nat.capacity[r] - nat.resources[r])));
  nat.resources[r] += v;
  return v;
};
const lose = (ctx: Ctx, n: NationId, r: ResourceId, q: number): number => { const nat = ctx.state.nations[n]!, v = Math.min(Math.floor(nat.resources[r]), Math.round(q)); nat.resources[r] -= v; return v; };
const mood = (ctx: Ctx, id: ProvinceId, d: number): void => { const p = ctx.state.provinces[id]!; p.morale = clamp(p.morale + d, 0, 100); };
const daily = (ctx: Ctx, n: NationId, r: ResourceId): number => ctx.state.nations[n]!.income[r];

/** Città della provincia estratta in proporzione agli abitanti: le metropoli fanno più notizia. */
function town(ctx: Ctx, p: ProvinceStatic, f: (c: CityStatic) => boolean = () => true): CityStatic {
  const all = ctx.world.citiesOf(p.id).filter(f);
  let roll = ctx.rng() * all.reduce((a, c) => a + Math.max(1, c.population), 0);
  return all.find((c) => (roll -= Math.max(1, c.population)) <= 0) ?? all[0]!;
}
const hurt = (ctx: Ctx, c: CityStatic, d: number): void => { const x = ctx.state.cities[c.id]!; x.damage = clamp(x.damage + d, 0, 1); };
/** Ritarda la produzione di tutte le città della provincia. */
const delay = (ctx: Ctx, p: ProvinceStatic, ticks: number): void => { for (const c of p.cityIds) { const j = ctx.state.cities[c]!.production; if (j) j.endTick += ticks; } };
export const EVENT_KINDS: EventKind[] = [
  { id: 'earthquake', weight: 6, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => ['mountains', 'hills', 'urban'].includes(x.terrain)));
    if (!p) return null;
    const s = ctx.state.provinces[p.id]!;
    s.buildingDamage = Math.min(1, s.buildingDamage + 0.3); mood(ctx, p.id, -10);
    for (const c of ctx.world.citiesOf(p.id)) hurt(ctx, c, 0.3);
    effect(ctx, { province: p.id, key: 'output', value: -0.3 }, 4);
    return { title: `Terremoto a ${p.cityName}`, body: 'Crolli e strade interrotte: impianti danneggiati del 30% e produzione locale ridotta per quattro giorni.', severity: 'danger', province: p.id, weight: 6 };
  } },
  { id: 'flood', weight: 6, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.coastal || ['plains', 'swamp', 'jungle'].includes(x.terrain)));
    if (!p) return null;
    effect(ctx, { province: p.id, key: 'output', value: -0.35 }, 3); mood(ctx, p.id, -5);
    return { title: `Alluvione nella zona di ${p.cityName}`, body: 'Campi e capannoni sott’acqua: la provincia produce il 35% in meno per tre giorni.', severity: 'warning', province: p.id, weight: 4 };
  } },
  { id: 'drought', weight: 5, run(ctx, n) {
    if (!provs(ctx, n, (x) => x.resource === 'food' || x.terrain === 'desert').length) return null;
    effect(ctx, { nation: n, key: 'food', value: -0.25 }, 5); shockPrice(ctx, 'food', 1.04);
    return { title: 'Siccità', body: 'I bacini sono ai minimi. Produzione di cibo −25% per cinque giorni.', severity: 'warning', category: 'economy', weight: 4 };
  } },
  { id: 'harvest', weight: 7, run(ctx, n) {
    const q = gain(ctx, n, 'food', daily(ctx, n, 'food') * 1.2);
    return q < 100 ? null : { title: 'Raccolto eccezionale', body: `I silos si riempiono: ${num(q)} unità di cibo in più.`, severity: 'good', category: 'economy', weight: 2 };
  } },
  { id: 'strike', weight: 7, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.isCity && ctx.state.provinces[x.id]!.morale < 78));
    if (!p) return null;
    const where = town(ctx, p);
    effect(ctx, { province: p.id, key: 'output', value: -0.6 }, 2);
    const c = ctx.state.provinces[p.id]!; if (c.construction) c.construction.endTick += 360; delay(ctx, p, 360);
    return { title: `Sciopero generale a ${where.name}`, body: 'Fabbriche e porti fermi: produzione −60% per due giorni, cantieri e linee di montaggio in ritardo di mezza giornata.', severity: 'warning', province: p.id, category: 'economy', weight: 4 };
  } },
  { id: 'oilDiscovery', weight: 3, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.coastal || x.terrain === 'desert' || x.terrain === 'tundra'));
    if (!p) return null;
    const q = gain(ctx, n, 'oil', 1200 + daily(ctx, n, 'oil')); effect(ctx, { nation: n, key: 'oil', value: 0.2 }, 10); shockPrice(ctx, 'oil', 0.96);
    return { title: `Nuovo giacimento presso ${p.cityName}`, body: `Prime estrazioni: ${num(q)} unità di petrolio. Produzione nazionale di petrolio +20% per dieci giorni.`, severity: 'good', province: p.id, category: 'economy', weight: 6 };
  } },
  { id: 'rareVein', weight: 3, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => ['mountains', 'hills', 'desert', 'tundra'].includes(x.terrain)));
    if (!p) return null;
    const q = gain(ctx, n, 'rareEarths', 500 + daily(ctx, n, 'rareEarths') * 1.5);
    return q < 50 ? null : { title: `Vena di terre rare vicino a ${p.cityName}`, body: `L’istituto geologico conferma: ${num(q)} unità già estratte.`, severity: 'good', province: p.id, category: 'economy', weight: 5 };
  } },
  { id: 'marketCrash', weight: 2, run(ctx, n) {
    for (const r of ['oil', 'materials', 'electronics'] as TradableId[]) shockPrice(ctx, r, 0.9);
    const q = lose(ctx, n, 'money', daily(ctx, n, 'money') * 0.5);
    return { title: 'Crollo delle borse', body: `Petrolio, materiali ed elettronica perdono circa un decimo del valore. La nazione più esposta brucia ${num(q)} di denaro.`, severity: 'warning', category: 'economy', weight: 8, global: true };
  } },
  { id: 'commodityRush', weight: 3, run(ctx) {
    const r = pick(ctx, ['oil', 'rareEarths', 'electronics', 'food', 'materials'] as TradableId[]);
    shockPrice(ctx, r, 1.14);
    return { title: `Corsa agli acquisti: ${resourceName(r)}`, body: `Gli operatori temono interruzioni delle forniture. Prezzo in rialzo del 14%.`, severity: 'info', category: 'economy', weight: 7, global: true };
  } },
  { id: 'refugees', weight: 5, run(ctx, n) {
    const war = Object.keys(ctx.state.nations).find((x) => x !== n && foesOf(ctx.state, x).length > 0 && provs(ctx, n).some((p) => p.adjacent.some((q) => ctx.state.provinces[q]!.owner === x)));
    if (!war) return null;
    const N = new Names(ctx), f = lose(ctx, n, 'food', 400 + daily(ctx, n, 'food') * 0.3), q = gain(ctx, n, 'manpower', 500 + daily(ctx, n, 'manpower') * 0.4);
    shiftOpinion(ctx, n, war, 5);
    return { title: `Profughi ${N.da(war)}`, body: `Migliaia di persone passano il confine. L’accoglienza costa ${num(f)} di cibo e porta ${num(q)} di manodopera.`, severity: 'info', weight: 5 };
  } },
  { id: 'breakthrough', weight: 4, run(ctx, n) {
    const j = ctx.state.nations[n]!.research[0];
    if (!j) return null;
    const left = j.endTick - ctx.state.tick; j.endTick = ctx.state.tick + Math.ceil(left / 2);
    return { title: 'Svolta in laboratorio', body: `«${TECHS[j.techId]?.name ?? j.techId}»: il tempo residuo della ricerca è dimezzato.`, severity: 'good', category: 'science', weight: 4 };
  } },
  { id: 'labFire', weight: 3, run(ctx, n) {
    const j = ctx.state.nations[n]!.research[0], p = one(ctx, provs(ctx, n, (x) => buildingLevel(ctx, x.id, 'research_lab') > 0));
    if (!j || !p) return null;
    j.endTick += 360;
    const where = town(ctx, p, (c) => !!ctx.state.cities[c.id]!.buildings.research_lab); hurt(ctx, where, 0.1);
    return { title: `Incendio nel laboratorio di ${where.name}`, body: `«${TECHS[j.techId]?.name ?? j.techId}» accumula dodici ore di ritardo.`, severity: 'warning', province: p.id, category: 'science', weight: 3 };
  } },
  { id: 'sabotage', weight: 6, run(ctx, n) {
    const foes = foesOf(ctx.state, n), rival = foes[0] ?? Object.keys(ctx.state.nations).find((x) => x !== n && ctx.state.nations[x]!.alive && getRelation(ctx.state, n, x).opinion < -40);
    const p = one(ctx, provs(ctx, n, (x) => !!ctx.state.provinces[x.id]!.buildings.industry || x.cityIds.some((c) => ctx.state.cities[c]!.production)));
    if (!rival || !p) return null;
    const s = ctx.state.provinces[p.id]!; s.buildingDamage = Math.min(1, s.buildingDamage + 0.2); delay(ctx, p, 240);
    shiftOpinion(ctx, n, rival, -6);
    return { title: `Sabotaggio ${p.isCity ? `a ${p.cityName}` : `agli impianti di ${p.name}`}`, body: `Esplosioni negli stabilimenti. Gli inquirenti seguono la pista che porta ${new Names(ctx).a(rival)}.`, severity: 'danger', province: p.id, weight: 6 };
  } },
  { id: 'cyberattack', weight: 4, run(ctx, n) {
    if (ctx.world.nation(n).tier > 3) return null;
    const q = lose(ctx, n, 'money', daily(ctx, n, 'money') * 0.35); effect(ctx, { nation: n, key: 'researchSpeed', value: -0.1 }, 3);
    return { title: 'Attacco informatico alle banche', body: `Persi ${num(q)} di denaro. Le nuove ricerche avviate nei prossimi tre giorni procederanno più lente del 10%.`, severity: 'warning', category: 'economy', weight: 5 };
  } },
  { id: 'epidemic', weight: 4, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.isCity));
    if (!p) return null;
    const h = buildingLevel(ctx, p.id, 'hospital'), d = h ? 2 : 4;
    effect(ctx, { province: p.id, key: 'output', value: h ? -0.15 : -0.3 }, d); mood(ctx, p.id, h ? -3 : -8);
    return { title: `Epidemia a ${town(ctx, p).name}`, body: h ? 'L’ospedale militare contiene il contagio: danni limitati per due giorni.' : 'Senza strutture adeguate il contagio dilaga: produzione −30% per quattro giorni.', severity: h ? 'info' : 'warning', province: p.id, weight: 5 };
  } },
  { id: 'nationalPride', weight: 5, run(ctx, n) {
    moraleShift(ctx, n, 4);
    return { title: pick(ctx, ['Trionfo sportivo internazionale', 'Festa nazionale, piazze piene', 'Premio internazionale alla cultura del Paese']), body: 'L’entusiasmo contagia tutti: morale +4 in ogni provincia.', severity: 'good', weight: 2 };
  } },
  { id: 'scandal', weight: 5, run(ctx, n) {
    moraleShift(ctx, n, -4); const q = lose(ctx, n, 'money', daily(ctx, n, 'money') * 0.15);
    return { title: 'Scandalo negli appalti militari', body: `Ministri sotto accusa: morale −4 e ${num(q)} di denaro svaniti.`, severity: 'warning', weight: 4 };
  } },
  { id: 'investment', weight: 5, run(ctx, n) {
    const partner = one(ctx, Object.keys(ctx.state.nations).filter((x) => x !== n && ctx.state.nations[x]!.alive && hasTreaty(ctx.state, n, x, 'tradeAgreement')));
    if (!partner) return null;
    const q = gain(ctx, n, 'money', 800 + daily(ctx, n, 'money') * 0.6); shiftOpinion(ctx, n, partner, 4);
    return { title: `Investimenti ${new Names(ctx).da(partner)}`, body: `L’accordo commerciale porta ${num(q)} di denaro in nuovi impianti.`, severity: 'good', category: 'economy', weight: 3 };
  } },
  { id: 'volunteers', weight: 4, run(ctx, n) {
    if (!foesOf(ctx.state, n).length) return null;
    const q = gain(ctx, n, 'manpower', 800 + daily(ctx, n, 'manpower') * 0.8);
    return q < 100 ? null : { title: 'File ai centri di reclutamento', body: `La guerra spinge i volontari ad arruolarsi: ${num(q)} di manodopera in più.`, severity: 'good', weight: 3 };
  } },
  { id: 'antiwar', weight: 5, run(ctx, n) {
    if (!foesOf(ctx.state, n).length || ctx.state.nations[n]!.morale > 70) return null;
    const p = one(ctx, provs(ctx, n, (x) => x.isCity)); if (!p) return null;
    moraleShift(ctx, n, -3); mood(ctx, p.id, -8);
    return { title: `Cortei contro la guerra a ${town(ctx, p).name}`, body: 'La protesta si allarga: morale −3 nel Paese, −8 in più in città.', severity: 'warning', province: p.id, weight: 5 };
  } },
  { id: 'refineryFire', weight: 4, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.resource === 'oil')); if (!p) return null;
    const q = lose(ctx, n, 'oil', 300 + daily(ctx, n, 'oil') * 0.5); effect(ctx, { province: p.id, key: 'output', value: -0.4 }, 3); shockPrice(ctx, 'oil', 1.05);
    return { title: `Rogo alla raffineria di ${p.cityName}`, body: `Bruciate ${num(q)} unità di petrolio, estrazione locale −40% per tre giorni.`, severity: 'warning', province: p.id, category: 'economy', weight: 5 };
  } },
  { id: 'borderIncident', weight: 5, run(ctx, n) {
    const near = new Set<NationId>(); for (const p of provs(ctx, n)) for (const q of p.adjacent) { const o = ctx.state.provinces[q]!.owner; if (o !== n && getRelation(ctx.state, n, o).opinion < 15 && !getRelation(ctx.state, n, o).war) near.add(o); }
    const x = one(ctx, [...near]); if (!x) return null;
    shiftOpinion(ctx, n, x, -10);
    return { title: `Incidente al confine ${new Names(ctx).con(x)}`, body: 'Scambio di colpi tra pattuglie: le due capitali si accusano a vicenda e i rapporti peggiorano.', severity: 'warning', weight: 6 };
  } },
  { id: 'summit', weight: 5, run(ctx, n) {
    const x = one(ctx, Object.keys(ctx.state.nations).filter((o) => { const r = getRelation(ctx.state, n, o); return o !== n && ctx.state.nations[o]!.alive && !r.war && r.opinion > 5 && r.opinion < 70; })); if (!x) return null;
    shiftOpinion(ctx, n, x, 10);
    return { title: `Vertice ${new Names(ctx).con(x)}`, body: 'Strette di mano e dichiarazioni comuni: i rapporti tra i due Paesi migliorano.', severity: 'good', weight: 4 };
  } },
  { id: 'defector', weight: 2, run(ctx, n) {
    const nat = ctx.state.nations[n]!, foe = Object.keys(ctx.state.nations).find((x) => x !== n && ctx.state.nations[x]!.alive && getRelation(ctx.state, n, x).opinion < -30 && ctx.state.nations[x]!.techs.length > nat.techs.length); if (!foe) return null;
    const t = ctx.state.nations[foe]!.techs.find((k) => !nat.techs.includes(k) && TECHS[k]?.requires.every((r) => nat.techs.includes(r))); if (!t) return null;
    grantTech(ctx, n, t);
    return { title: `Un ingegnere fugge ${new Names(ctx).da(foe)}`, body: `Con sé porta i progetti di «${TECHS[t]!.name}», ora disponibili.`, severity: 'good', category: 'science', weight: 7 };
  } },
  { id: 'surplus', weight: 4, run(ctx, n) {
    const r = pick(ctx, ['materials', 'electronics'] as ResourceId[]), q = gain(ctx, n, r, 300 + daily(ctx, n, r) * 0.8);
    return q < 100 ? null : { title: 'Produzione oltre le attese', body: `Le aziende consegnano in anticipo ${num(q)} unità di ${resourceName(r)}.`, severity: 'good', category: 'economy', weight: 2 };
  } },
  { id: 'storm', weight: 4, run(ctx, n) {
    const p = one(ctx, provs(ctx, n, (x) => x.portNode !== undefined)); if (!p) return null;
    const c = ctx.state.provinces[p.id]!; c.buildingDamage = Math.min(1, c.buildingDamage + 0.1); effect(ctx, { province: p.id, key: 'output', value: -0.25 }, 2);
    return { title: `Tempesta sul porto di ${p.cityName}`, body: 'Moli danneggiati e navi ferme in rada: produzione locale −25% per due giorni.', severity: 'warning', province: p.id, weight: 3 };
  } },
];
/** Prova a far accadere un evento a una nazione: estrazione pesata tra i tipi le cui condizioni ricorrono. */
export function triggerEvent(ctx: Ctx, n: NationId, only?: string): Outcome | null {
  const pool = EVENT_KINDS.filter((k) => !only || k.id === only);
  while (pool.length) {
    let roll = ctx.rng() * pool.reduce((a, k) => a + k.weight, 0), i = 0;
    while (i < pool.length - 1 && (roll -= pool[i]!.weight) > 0) i++;
    const kind = pool.splice(i, 1)[0]!, o = kind.run(ctx, n);
    if (!o) continue;
    const s = ctx.state, human = isHuman(s, n), st = ctx.world.nation(n), N = new Names(ctx);
    memory(s).day.world.push({ nation: o.global ? null : n, title: o.title, body: o.body, category: o.category ?? 'world', weight: (o.weight ?? 3) + (o.global ? 2 : 4 - st.tier) + (human ? 2 : 0), province: o.province });
    if (human || o.global) ctx.emit({ type: 'randomEvent', audience: o.global ? [] : [n], severity: o.severity, title: o.title, body: o.body, provinceId: o.province, pos: o.province ? ctx.world.province(o.province).center : undefined, data: { kind: kind.id, nation: n, where: N.bare(n) } });
    return o;
  }
  return null;
}
/** Incremento orario: gli eventi cadono a ore diverse, non tutti a mezzanotte. */
export const eventsSystem: EngineSystem = {
  id: 'events',
  hourly(ctx) {
    const s = ctx.state, m = memory(s);
    if (s.tick < TICKS_PER_DAY) return; // primo giorno tranquillo
    for (const n of s.humanNations) {
      if (!s.nations[n]?.alive || s.tick - (m.lastEventDay[n] ?? 0) < days(1.5) || ctx.rng() >= 1 / 30) continue;
      m.lastEventDay[n] = s.tick;
      triggerEvent(ctx, n);
    }
    if (ctx.rng() < 0.16) { // ~4 al giorno nel resto del mondo, più spesso ai Paesi grandi
      const alive = ctx.world.data.nations.filter((x) => s.nations[x.id]!.alive && !s.nations[x.id]!.human);
      let roll = ctx.rng() * alive.reduce((a, x) => a + 6 - x.tier, 0);
      const target = alive.find((x) => (roll -= 6 - x.tier) <= 0);
      if (target) triggerEvent(ctx, target.id);
    }
  },
};
