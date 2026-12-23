import {
  BUILDINGS, BUILDING_EFFECTS as BE, BUILDING_IDS, TECHS, UNITS, hours, unitCost, unitStats, unitTechId,
  type BuildSite, type BuildingId, type CityId, type CityState, type CityStatic, type LngLat, type NationId, type ProvinceState, type ProvinceStatic, type ResourceBundle, type UnitTypeId,
} from '@gd/shared';
import { OK, fail, type CommandHandlers, type Ctx, type EngineSystem } from '../core/context.ts';
import { buildingLevel, canAfford, missingResources, pay, refund, unitLevel } from '../core/helpers.ts';
import type { CommandResult, Resources } from '../core/types.ts';
import { spawnUnit } from '../military/index.ts';
import { slowdown } from './economy.ts';
import { bundleText, memory, notify, num, provinceList, resourceName } from './memory.ts';

export const MAX_QUEUE = 5;
const MIN_MORALE_OCCUPIED = 30;
/** Rallentamento di cantieri e produzione in una città distrutta del tutto. */
const DAMAGE_SLOWDOWN = 0.6;

const lacking = (r: Resources, c: ResourceBundle): CommandResult =>
  fail(`Risorse insufficienti: servono ancora ${missingResources(r, c).map((k) => `${num(Math.ceil((c[k] ?? 0) - r[k]))} ${resourceName(k)}`).join(', ')}.`);
/** Luogo di costruzione risolto: la città o il territorio, con la provincia che ne determina il proprietario. */
interface Place { p: ProvinceState; st: ProvinceStatic; city: CityStatic | null; works: Pick<CityState, 'buildings' | 'construction'>; name: string; pos: LngLat }
export function placeOf(ctx: Ctx, site: BuildSite): Place | null {
  if ('cityId' in site) {
    const city = ctx.world.cities.get(site.cityId), works = ctx.state.cities[site.cityId];
    return city && works ? { p: ctx.state.provinces[city.provinceId]!, st: ctx.world.province(city.provinceId), city, works, name: city.name, pos: city.pos } : null;
  }
  const p = ctx.state.provinces[site.provinceId];
  if (!p) return null;
  const st = ctx.world.province(site.provinceId);
  return { p, st, city: null, works: p, name: st.name, pos: st.center };
}
const NOT_YOURS = 'Il territorio non è sotto il tuo controllo.';
/** Porto: solo nella città principale di una provincia portuale. */
const hasPort = (st: ProvinceStatic, city: CityStatic): boolean => city.isMain && st.portNode !== undefined;
function ownCity(ctx: Ctx, n: NationId, id: CityId): CityState | CommandResult {
  const c = ctx.state.cities[id];
  if (!c) return fail('Città inesistente.');
  return ctx.state.provinces[c.provinceId]!.owner === n ? c : fail(NOT_YOURS);
}
const isFail = (x: CityState | CommandResult): x is CommandResult => 'ok' in x;

/* ───────────── Costruzioni ───────────── */
export function buildDuration(ctx: Ctx, n: NationId, p: ProvinceState, b: BuildingId, level: number): number {
  const speed = 1 + (ctx.state.nations[n]!.modifiers.buildSpeed ?? 0) + BE.infrastructureBuildSpeed * (p.buildings.infrastructure ?? 0);
  return Math.max(1, hours(BUILDINGS[b].buildHours(level) / speed));
}
/** Verifica completa; `null` = si può costruire. Usata anche dall'IA per scegliere senza tentativi a vuoto. */
export function buildError(ctx: Ctx, n: NationId, site: BuildSite, b: BuildingId): string | null {
  const x = placeOf(ctx, site), def = BUILDINGS[b];
  if (!x) return 'Luogo inesistente.';
  if (!def) return 'Edificio sconosciuto.';
  if (x.p.owner !== n) return NOT_YOURS;
  if (def.site === 'city' && !x.city) return `${def.name}: si costruisce in una città.`;
  if (def.site === 'province' && x.city) return `${def.name}: si costruisce nel territorio della provincia.`;
  if (def.coastalOnly && !(x.city && hasPort(x.st, x.city))) return `${def.name}: serve una città portuale.`;
  if (x.works.construction) return `È già in corso un cantiere: ${BUILDINGS[x.works.construction.building].name}.`;
  if ((x.works.buildings[b] ?? 0) >= def.maxLevel) return `${def.name} è già al livello massimo.`;
  return null;
}
function build(ctx: Ctx, n: NationId, site: BuildSite, b: BuildingId): CommandResult {
  const err = buildError(ctx, n, site, b);
  if (err) return fail(err);
  const { p, works } = placeOf(ctx, site)!, r = ctx.state.nations[n]!.resources, level = (works.buildings[b] ?? 0) + 1, cost = BUILDINGS[b].cost(level);
  if (!canAfford(r, cost)) return lacking(r, cost);
  pay(r, cost);
  works.construction = { building: b, level, startTick: ctx.state.tick, endTick: ctx.state.tick + buildDuration(ctx, n, p, b, level) };
  return OK;
}
/** Rimborso di un lavoro annullato: 90% di quanto non è ancora stato speso in proporzione al tempo. */
const refundRatio = (tick: number, j: { startTick: number; endTick: number }): number =>
  0.9 * Math.max(0, Math.min(1, (j.endTick - tick) / Math.max(1, j.endTick - j.startTick)));

/* ───────────── Produzione di unità ───────────── */
export function produceDuration(ctx: Ctx, n: NationId, p: CityState, t: UnitTypeId): number {
  const u = UNITS[t];
  let speed = 1 + (ctx.state.nations[n]!.modifiers.productionSpeed ?? 0);
  const base = u.domain === 'land' ? 'army_base' : u.domain === 'air' ? 'air_base' : 'naval_base';
  speed += BE.baseProductionSpeed * Math.max(0, (p.buildings[base] ?? 0) - 1);
  if (u.category === 'infantry') speed += BE.recruitingInfantrySpeed * (p.buildings.recruiting_office ?? 0);
  return Math.max(1, hours(u.buildHours / speed));
}
export function produceError(ctx: Ctx, n: NationId, id: CityId, t: UnitTypeId): string | null {
  const c = ctx.state.cities[id], u = UNITS[t];
  if (!c) return 'Città inesistente: le unità si producono solo nelle città.';
  if (!u) return 'Unità sconosciuta.';
  const p = ctx.state.provinces[c.provinceId]!, st = ctx.world.province(c.provinceId);
  if (p.owner !== n) return NOT_YOURS;
  if ((u.coastalOnly || u.domain === 'sea') && !hasPort(st, ctx.world.city(id))) return `${u.name}: serve una città con un porto.`;
  if (!unitLevel(ctx.state, n, t)) return `${u.name}: ricerca necessaria (${TECHS[unitTechId(t, 1)]?.name ?? u.name}).`;
  for (const b of BUILDING_IDS) {
    const need = u.requires[b] ?? 0;
    if ((c.buildings[b] ?? 0) < need) return `${u.name}: serve ${BUILDINGS[b].name} di livello ${need}.`;
  }
  if (st.nationId !== n && p.morale < MIN_MORALE_OCCUPIED) return `Popolazione ostile: serve un morale di almeno ${MIN_MORALE_OCCUPIED}% per produrre qui.`;
  return null;
}
/** Avvia la produzione pagando subito; false se le risorse non bastano. */
function start(ctx: Ctx, n: NationId, p: CityState, t: UnitTypeId): boolean {
  const level = unitLevel(ctx.state, n, t), cost = unitCost(t, level), r = ctx.state.nations[n]!.resources;
  if (!canAfford(r, cost)) return false;
  pay(r, cost);
  p.production = { unit: t, level, startTick: ctx.state.tick, endTick: ctx.state.tick + produceDuration(ctx, n, p, t) };
  return true;
}
function advanceQueue(ctx: Ctx, p: CityState): void {
  const owner = ctx.state.provinces[p.provinceId]!.owner;
  while (!p.production && p.queue.length) {
    const t = p.queue[0]!, err = produceError(ctx, owner, p.id, t);
    if (err) { // requisiti venuti meno (base distrutta, morale crollato): la voce esce dalla coda
      p.queue.shift();
      notify(ctx, [owner], { type: 'shortage', severity: 'warning', title: `Produzione annullata a ${ctx.world.city(p.id).name}`, body: err, provinceId: p.provinceId, pos: ctx.world.city(p.id).pos });
      continue;
    }
    if (!start(ctx, owner, p, t)) return; // si ritenta ogni ora
    p.queue.shift();
  }
}

/* ───────────── Comandi ───────────── */
export const productionCommands: CommandHandlers = {
  build: (ctx, n, c) => build(ctx, n, c.site, c.building),
  cancelBuild(ctx, n, c) {
    const x = placeOf(ctx, c.site);
    if (!x) return fail('Luogo inesistente.');
    if (x.p.owner !== n) return fail(NOT_YOURS);
    const w = x.works;
    if (!w.construction) return fail('Nessun cantiere in corso.');
    refund(ctx.state.nations[n]!.resources, BUILDINGS[w.construction.building].cost(w.construction.level), refundRatio(ctx.state.tick, w.construction));
    w.construction = null;
    return OK;
  },
  produce(ctx, n, c) {
    const err = produceError(ctx, n, c.cityId, c.unit);
    if (err) return fail(err);
    const p = ctx.state.cities[c.cityId]!;
    if (p.production || p.queue.length) {
      if (p.queue.length >= MAX_QUEUE) return fail(`Coda piena: al massimo ${MAX_QUEUE} unità in attesa.`);
      p.queue.push(c.unit);
      return OK;
    }
    return start(ctx, n, p, c.unit) ? OK : lacking(ctx.state.nations[n]!.resources, unitCost(c.unit, unitLevel(ctx.state, n, c.unit)));
  },
  cancelProduction(ctx, n, c) {
    const p = ownCity(ctx, n, c.cityId);
    if (isFail(p)) return p;
    if (!Number.isInteger(c.index) || c.index < 0) return fail('Voce di produzione non valida.');
    if (c.index === 0) {
      if (!p.production) return fail('Nessuna unità in produzione.');
      refund(ctx.state.nations[n]!.resources, unitCost(p.production.unit, p.production.level), refundRatio(ctx.state.tick, p.production));
      p.production = null;
      advanceQueue(ctx, p);
      return OK;
    }
    if (c.index > p.queue.length) return fail('Voce di produzione non valida.');
    p.queue.splice(c.index - 1, 1);
    return OK;
  },
  upgradeUnits(ctx, n, c) {
    const a = ctx.state.armies[c.armyId];
    if (!a || a.owner !== n) return fail('Armata non trovata.');
    if (a.battleId) return fail("Impossibile ammodernare un'armata in combattimento.");
    if (a.movement || a.airborne || a.embarked) return fail("L'armata deve essere ferma in una tua città.");
    const pid = a.provinceId ?? a.base?.provinceId, p = pid ? ctx.state.provinces[pid] : undefined;
    const base: BuildingId = a.domain === 'land' ? 'army_base' : a.domain === 'air' ? 'air_base' : 'naval_base';
    if (!p || p.owner !== n || !buildingLevel(ctx, p.id, base)) return fail(`L'ammodernamento richiede una tua città con ${BUILDINGS[base].name}.`);
    const todo = a.units.map((u) => ({ u, to: unitLevel(ctx.state, n, u.type) })).filter((x) => x.to > x.u.level);
    if (!todo.length) return fail('Le unità sono già al livello più recente.');
    const total: ResourceBundle = {};
    for (const { u, to } of todo) {
      const full = unitCost(u.type, to);
      for (const k in full) if (k !== 'manpower') total[k as 'money'] = (total[k as 'money'] ?? 0) + Math.round(full[k as 'money']! * 0.3 * (to - u.level) * u.count);
    }
    const r = ctx.state.nations[n]!.resources;
    if (!canAfford(r, total)) return lacking(r, total);
    pay(r, total);
    for (const { u, to } of todo) {
      const ratio = u.hp / Math.max(1, u.count * unitStats(u.type, u.level).hp);
      u.level = to;
      u.hp = Math.round(ratio * u.count * unitStats(u.type, to).hp * 100) / 100;
    }
    for (let i = a.units.length - 1; i > 0; i--) { // unisce i gruppi diventati identici
      const u = a.units[i]!, twin = a.units.findIndex((x, j) => j < i && x.type === u.type && x.level === u.level);
      if (twin >= 0) { a.units[twin]!.count += u.count; a.units[twin]!.hp += u.hp; a.units.splice(i, 1); }
    }
    notify(ctx, [n], { type: 'unitProduced', severity: 'good', title: `${a.name}: mezzi ammodernati`, body: `Spesa: ${bundleText(total)}.`, armyId: a.id, pos: a.pos });
    return OK;
  },
};

/* ───────────── Avanzamento ───────────── */
function finishWorks(ctx: Ctx, site: BuildSite): void {
  const { p, works, name, pos } = placeOf(ctx, site)!, c = works.construction!;
  works.construction = null;
  works.buildings[c.building] = Math.max(works.buildings[c.building] ?? 0, c.level);
  notify(ctx, [p.owner], {
    type: 'buildingCompleted', severity: 'good', title: `${BUILDINGS[c.building].name} di livello ${c.level} a ${name}`, body: `${BUILDINGS[c.building].effects[c.level - 1] ?? ''}.`,
    provinceId: p.id, pos, data: { building: c.building, level: c.level, ...('cityId' in site ? { cityId: site.cityId } : {}) },
  });
}
export const productionSystem: EngineSystem = {
  id: 'production',
  tick(ctx) {
    const s = ctx.state;
    for (const p of provinceList(s)) if (p.construction && s.tick >= p.construction.endTick) finishWorks(ctx, { provinceId: p.id });
    for (const id in s.cities) {
      const c = s.cities[id]!;
      if (c.construction && s.tick >= c.construction.endTick) finishWorks(ctx, { cityId: id });
      const j = c.production;
      if (j && s.tick >= j.endTick) {
        c.production = null;
        const owner = s.provinces[c.provinceId]!.owner, st = ctx.world.city(id), army = spawnUnit(ctx, owner, c.provinceId, j.unit, j.level, 1, id);
        const day = memory(s).day.produced, key = `${owner}|${j.unit}`;
        day[key] = (day[key] ?? 0) + 1;
        notify(ctx, [owner], {
          type: 'unitProduced', severity: 'good', title: `${UNITS[j.unit].name}: nuova unità a ${st.name}`, provinceId: c.provinceId, armyId: army.id, pos: st.pos, data: { unit: j.unit, level: j.level, cityId: id },
        });
        advanceQueue(ctx, c);
      }
    }
  },
  hourly(ctx) {
    const s = ctx.state;
    for (const p of provinceList(s)) if (p.construction) p.construction.endTick += Math.round(30 * slowdown(s.nations[p.owner]!));
    for (const id in s.cities) {
      const c = s.cities[id]!;
      if (!c.construction && !c.production && !c.queue.length) continue;
      const slow = Math.round(30 * slowdown(s.nations[s.provinces[c.provinceId]!.owner]!));
      const ruins = Math.round(30 * DAMAGE_SLOWDOWN * c.damage); // fabbriche e linee elettriche colpite
      if (c.construction) c.construction.endTick += slow + ruins;
      if (c.production) c.production.endTick += slow + ruins;
      if (!c.production && c.queue.length) advanceQueue(ctx, c);
    }
  },
};
