// Comandi militari e interrogazioni: unico accesso alle armate per giocatore, IA e rete.
import { UNITS, haversineKm, type Army, type ArmyId, type CommandResult, type NationId, type QueryResults, type Stance } from '@gd/shared';
import { OK, fail, type CommandHandlers, type Ctx, type QueryHandlers } from '../core/context.ts';
import {
  addStacks, aircraftOn, carrierSlots, condition, createArmy, detach, friends, newEpoch, touch, unitCount, type ArmyX,
} from './armies.ts';
import { fly, goHome, inReach } from './air.ts';
import { applyDamage, envAt, forecast, powerOf, removeArmy, retreat } from './combat.ts';
import { syncGrid } from './grid-sync.ts';
import { afloat, halt, ticksFor } from './movement.ts';
import { execute, isError, planOrder, planPoints, warError, type Plan } from './orders.ts';
import { detects } from './vision.ts';

const STANCES: Stance[] = ['hold', 'return_fire', 'fire_at_will', 'aggressive'];
function prepare(ctx: Ctx): void { newEpoch(ctx); syncGrid(ctx); }
/** Armate proprie esistenti fra quelle indicate. */
function own(ctx: Ctx, n: NationId, ids: readonly ArmyId[]): ArmyX[] {
  const out: ArmyX[] = [];
  if (Array.isArray(ids)) for (const id of ids) { const a = ctx.state.armies[id]; if (a && a.owner === n && !out.includes(a)) out.push(a); }
  return out;
}
/** Esegue su ogni armata; riesce se almeno una riesce, altrimenti riporta il primo errore. */
function each(ctx: Ctx, n: NationId, ids: readonly ArmyId[], f: (a: ArmyX) => CommandResult): CommandResult {
  prepare(ctx);
  const list = own(ctx, n, ids);
  if (!list.length) return fail('Nessuna armata selezionata.');
  let first: CommandResult | null = null, ok = false;
  for (const a of list) { const r = f(a); if (r.ok) ok = true; else first ??= r; }
  return ok ? OK : first!;
}
function order(ctx: Ctx, a: ArmyX, target: Parameters<typeof planOrder>[2], attack: boolean, append = false): CommandResult {
  const p = planOrder(ctx, a, target, attack, append);
  if (isError(p)) return fail(p.error);
  if (p.war) return fail(warError(ctx, p.war));
  if (a.battleId) {
    if (p.order.kind === 'attackArmy' && ctx.state.armies[p.order.targetId]?.battleId === a.battleId) return OK; // lo sta già combattendo
    if (!retreat(ctx, a)) return fail('L’armata è stata annientata durante lo sganciamento.');
  }
  execute(ctx, a, p, append);
  return OK;
}

export const militaryCommands: CommandHandlers = {
  move: (ctx, n, c) => each(ctx, n, c.armyIds, (a) => order(ctx, a, c.target, false, c.append === true)),
  attack: (ctx, n, c) => each(ctx, n, c.armyIds, (a) => order(ctx, a, c.target, true)),
  patrol: (ctx, n, c) => each(ctx, n, c.armyIds, (a) => {
    if (a.domain === 'land') return fail('Solo aerei, elicotteri e navi possono pattugliare.');
    if (a.domain === 'sea') {
      const r = order(ctx, a, { pos: c.pos }, false);
      if (r.ok) a.order = { kind: 'patrol', center: a.movement ? [...a.movement.destination.pos] : [a.pos[0], a.pos[1]], radiusKm: c.radiusKm ?? 60 };
      return r;
    }
    if (!inReach(ctx, a, c.pos)) return fail('Zona fuori dal raggio operativo dalla base.');
    fly(ctx, a, c.pos, { kind: 'patrol', center: [c.pos[0], c.pos[1]], radiusKm: c.radiusKm ?? 60 });
    return OK;
  }),
  stop: (ctx, n, c) => each(ctx, n, c.armyIds, (a) => {
    if (a.domain === 'air') { if (a.airborne) goHome(ctx, a); return OK; }
    if (a.battleId) { a.order = { kind: 'idle' }; return OK; }
    halt(ctx, a);
    return OK;
  }),
  returnToBase: (ctx, n, c) => each(ctx, n, c.armyIds, (a) => {
    if (a.domain === 'air') { if (!a.airborne) return fail('Il reparto è già alla base.'); goHome(ctx, a); return OK; }
    let best: string | null = null, bd = Infinity;
    for (const id in ctx.state.provinces) {
      const p = ctx.state.provinces[id]!, st = ctx.world.province(id);
      if (!friends(ctx, n, p.owner) || (a.domain === 'sea' ? st.portNode === undefined : !st.isCity)) continue;
      const d = haversineKm(a.pos, st.center);
      if (d < bd) { bd = d; best = id; }
    }
    return best ? order(ctx, a, { provinceId: best }, false) : fail('Nessuna base raggiungibile.');
  }),
  merge(ctx, n, c) {
    prepare(ctx);
    const list = own(ctx, n, c.armyIds), a = list[0];
    if (!a || list.length < 2) return fail('Seleziona almeno due armate da unire.');
    for (const b of list) {
      if (b.domain !== a.domain) return fail('Non puoi unire unità di terra, aria e mare.');
      if (b.battleId) return fail('Impossibile unire armate in combattimento.');
      if (b.movement || b.airborne) return fail('Le armate devono essere ferme.');
      const same = a.domain === 'air' ? a.base?.provinceId === b.base?.provinceId && a.base?.carrierId === b.base?.carrierId : a.node !== null ? a.node === b.node : haversineKm(a.pos, b.pos) < 3;
      if (!same || a.embarked !== b.embarked) return fail('Le armate devono trovarsi nello stesso luogo.');
    }
    for (const b of list.slice(1)) {
      addStacks(a, b.units);
      a.nextFireTick = Math.max(a.nextFireTick, b.nextFireTick);
      for (const f of aircraftOn(ctx.state, b.id)) f.base = { carrierId: a.id };
      removeArmy(ctx, b);
    }
    a.order = { kind: 'idle' };
    return OK;
  },
  split(ctx, n, c) {
    prepare(ctx);
    const a = own(ctx, n, [c.armyId])[0];
    if (!a) return fail('Armata non trovata.');
    if (a.battleId) return fail('Impossibile dividere un’armata in combattimento.');
    if (a.movement || a.airborne) return fail('L’armata deve essere ferma.');
    const take = new Map<string, number>();
    for (const t of c.take ?? []) if (Number.isInteger(t.count) && t.count > 0) take.set(t.stackId, (take.get(t.stackId) ?? 0) + t.count);
    let total = 0;
    for (const [id, k] of take) { const u = a.units.find((x) => x.id === id); if (!u || k > u.count) return fail('Selezione di unità non valida.'); total += k; }
    if (!total) return fail('Seleziona le unità da distaccare.');
    if (total >= unitCount(a)) return fail('Deve restare almeno un’unità nell’armata originale.');
    const stacks = detach(ctx, a, take);
    const b = createArmy(ctx, n, stacks, a, { stance: a.stance, embarked: a.embarked, base: a.base ? { ...a.base } : null, nextFireTick: a.nextFireTick, heading: a.heading, at: a.at ? { ...a.at } : null });
    // gli aerei imbarcati seguono la portaerei rimasta con posti sufficienti
    if (carrierSlots(b)) {
      let room = carrierSlots(a);
      for (const f of aircraftOn(ctx.state, a.id)) { room -= unitCount(f); if (room < 0) f.base = { carrierId: b.id }; }
    }
    return OK;
  },
  renameArmy(ctx, n, c) {
    const a = own(ctx, n, [c.armyId])[0], name = String(c.name ?? '').trim().replace(/\s+/g, ' ').slice(0, 40);
    if (!a) return fail('Armata non trovata.');
    if (!name) return fail('Il nome non può essere vuoto.');
    a.name = name;
    return OK;
  },
  stance: (ctx, n, c) => (STANCES.includes(c.stance) ? each(ctx, n, c.armyIds, (a) => { a.stance = c.stance; return OK; }) : fail('Condotta non valida.')),
  disband(ctx, n, c) {
    prepare(ctx);
    const a = own(ctx, n, [c.armyId])[0];
    if (!a) return fail('Armata non trovata.');
    if (a.battleId) return fail('Impossibile sciogliere un’armata in combattimento.');
    if (a.airborne) return fail('Il reparto è in volo: attendi il rientro.');
    if (aircraftOn(ctx.state, a.id).length) return fail('Trasferisci prima i velivoli imbarcati.');
    const p = a.provinceId ? ctx.state.provinces[a.provinceId] : undefined;
    if (p?.owner === n) { // il personale congedato in patria torna disponibile
      const r = ctx.state.nations[n]!.resources, q = condition(a) * 0.5;
      for (const u of a.units) r.manpower += Math.round((UNITS[u.type].cost.manpower ?? 0) * u.count * q);
    }
    removeArmy(ctx, a);
    touch(ctx.state);
    return OK;
  },
};

export const militaryQueries: QueryHandlers = {
  previewMove(ctx, n, q): QueryResults['previewMove'] {
    prepare(ctx);
    const none = { points: [], km: 0, hours: 0, arrivalTick: ctx.state.tick };
    const list = own(ctx, n, q.armyIds);
    if (!list.length) return { ok: false, error: 'Nessuna armata selezionata.', ...none };
    let error: string | undefined, best: { p: Plan; a: ArmyX } | null = null;
    for (const a of list) { // il gruppo arriva quando arriva l'ultima
      const p = planOrder(ctx, a, q.target, q.attack === true);
      if (isError(p)) error ??= p.error; else if (!best || p.hours > best.p.hours) best = { p, a };
    }
    if (!best) return { ok: false, error: error!, ...none };
    const { p, a } = best;
    return {
      ok: true, points: planPoints(ctx, p, a.pos), km: Math.round(p.km), hours: p.hours, arrivalTick: ctx.state.tick + (p.legs.length ? ticksFor(p.hours) : 0),
      ...(p.war ? { willDeclareWarOn: p.war } : {}), ...(p.embarks ? { embarks: true } : {}),
    };
  },
  previewBattle(ctx, n, q): QueryResults['previewBattle'] {
    prepare(ctx);
    const no = (error: string) => ({ ok: false, error, attackerLoss: 0, defenderLoss: 0, winChance: 0 });
    const list = own(ctx, n, q.armyIds), t = ctx.state.armies[q.targetId] as ArmyX | undefined;
    if (!list.length) return no('Nessuna armata selezionata.');
    if (!t || t.owner === n) return no('Bersaglio non valido.');
    if (detects(ctx, n, t) < 2) return no('Composizione nemica sconosciuta: avvicina un ricognitore.');
    const env = envAt(ctx, t), air = list.filter((a) => a.domain === 'air'), surf = list.filter((a) => a.domain === (afloat(t) ? 'sea' : 'land'));
    if (surf.length) {
      const f = forecast(ctx, surf.map((a) => ({ ...a, embarked: false, movement: null })), [t], env);
      return { ok: true, attackerLoss: round2(f.attackerLoss), defenderLoss: round2(f.defenderLoss), winChance: round2(f.winChance) };
    }
    const shooters = air.length ? air : list; // sortita singola o bombardamento: un solo scambio
    const A = shooters.map((a) => ({ ...a, airborne: a.domain === 'air', units: a.units.map((u) => ({ ...u })) })), D = [{ ...t, units: t.units.map((u) => ({ ...u })) }];
    const hp = (l: Army[]) => l.reduce((s, a) => s + a.units.reduce((h, u) => h + u.hp, 0), 0), a0 = hp(A), d0 = hp(D), none = { terrain: null, bunker: 0 };
    const pa = powerOf(ctx, A, 'attack', none), pd = powerOf(ctx, D, 'defense', none);
    applyDamage(pa, D, (air.length ? 1.5 : 1) / (1 + 0.25 * env.bunker), new Map());
    if (air.length) applyDamage(pd, A, 0.75, new Map());
    const al = 1 - hp(A) / a0, dl = 1 - hp(D) / d0;
    return { ok: true, attackerLoss: round2(al), defenderLoss: round2(dl), winChance: round2(Math.min(0.99, Math.max(0.01, 0.5 + (dl - al) * 0.75))) };
  },
};
const round2 = (x: number) => Math.round(x * 100) / 100;
