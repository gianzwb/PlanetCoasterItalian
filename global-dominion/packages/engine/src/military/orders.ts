// Pianificazione degli ordini: la stessa logica serve comandi, anteprime e IA.
import { UNITS, haversineKm, type Army, type ArmyOrder, type CityId, type FuelInfo, type LngLat, type MoveTarget, type MovementLeg, type NationId, type ProvinceId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { atWar, firesAtSurface, friends, isAlive, maxRange, mayEnter, statOf, type ArmyX } from './armies.ts';
import { launchAir, planAir } from './air.ts';
import { afloat, applyRoute, halt } from './movement.ts';
import { findRoute, locusOf, moverOf, type LegX, type Locus, type Route } from './pathfinding.ts';
import { sliceEdge, statics } from './statics.ts';
import { detects } from './vision.ts';

export interface Plan {
  legs: MovementLeg[]; hours: number; km: number; embarks: boolean;
  destination: { provinceId?: ProvinceId; pos: LngLat };
  order: ArmyOrder;
  /** Nazione con cui l'ordine comporta la guerra. */
  war?: NationId;
  /** Nuova base aerea. */
  base?: NonNullable<Army['base']>;
  /** Avviso che non impedisce la partenza. */
  warning?: string;
  /** Solo aviazione. */
  fuel?: FuelInfo;
}
export type Planned = Plan | { error: string };
export const isError = (p: Planned): p is { error: string } => 'error' in p;
export const err = (error: string) => ({ error });
const nationName = (ctx: Ctx, n: NationId) => ctx.world.nation(n).name;

/** Distanza di tiro da mantenere durante un attacco, 0 = cercare il contatto. */
export function standoff(a: Army): number {
  let r = Infinity;
  for (const u of a.units) {
    if (firesAtSurface(u.type)) r = Math.min(r, statOf(u).range);
    else if (a.domain === 'land' && UNITS[u.type].category !== 'support') return 0; // ci sono truppe d'assalto
  }
  return Number.isFinite(r) ? r * 0.85 : 0;
}

export function planOrder(ctx: Ctx, a: ArmyX, target: MoveTarget, attack: boolean, append = false): Planned {
  if ('cityId' in target) { // TODO gameplay: raggiungere la città esatta, non il centro della provincia
    const c = ctx.world.cities.get(target.cityId);
    if (!c) return err('Città sconosciuta.');
    target = { provinceId: c.provinceId };
  }
  return a.domain === 'air' ? planAir(ctx, a, target, attack) : planSurface(ctx, a, target, attack, append);
}

/** Punto di mare navigabile più vicino a una posizione. */
const seaNear = (ctx: Ctx, pos: LngLat) => ctx.world.nearestNode(pos, ['sea'], 700);

function planSurface(ctx: Ctx, a: ArmyX, target: Exclude<MoveTarget, { cityId: CityId }>, attack: boolean, append: boolean): Planned {
  const naval = a.domain === 'sea', nodes = ctx.world.nodes, range = maxRange(a), hold = attack ? standoff(a) : 0;
  let goal: Locus, pos: LngLat, order: ArmyOrder = { kind: 'move' }, war: NationId | undefined, provinceId: ProvinceId | undefined, stay = false;
  if ('armyId' in target) {
    const t = ctx.state.armies[target.armyId] as ArmyX | undefined;
    if (!t || t === a) return err('Armata non trovata.');
    if (!detects(ctx, a.owner, t)) return err('Bersaglio non più visibile.');
    pos = t.pos;
    if (t.provinceId) provinceId = t.provinceId;
    const hostile = atWar(ctx, a.owner, t.owner);
    if (attack || hostile) {
      if (friends(ctx, a.owner, t.owner)) return err('Non puoi attaccare unità amiche.');
      if (!hostile) war = t.owner;
      if (t.airborne) return err('Il bersaglio è in volo: serve la caccia o la contraerea.');
      order = { kind: 'attackArmy', targetId: t.id };
      const wet = afloat(t), near = haversineKm(a.pos, t.pos);
      if (hold > 0 && near <= hold && !a.embarked) stay = true;
      else if (naval !== wet) {
        if (!naval) return err(range > 0 ? 'La nave è fuori portata dell’artiglieria.' : 'Le truppe di terra non possono attaccare unità in mare.');
        const n = seaNear(ctx, t.pos);
        if (!n || haversineKm(n.pos, t.pos) > range) return err('Bersaglio fuori portata dal mare.');
      }
    }
    if (naval) {
      const l = locusOf(ctx, t), port = 'node' in l && nodes[l.node]!.kind === 'port';
      if (!afloat(t)) goal = { node: seaNear(ctx, t.pos)?.id ?? -1 };
      else if (port && provinceId && !friends(ctx, a.owner, ctx.state.provinces[provinceId]!.owner)) goal = { node: seaBeside(ctx, (l as { node: number }).node) };
      else goal = l;
      if ('node' in goal && goal.node < 0) return err('Nessuna rotta navale utile.');
    } else if (t.domain === 'air') goal = { node: ctx.world.province(t.provinceId ?? '').landNode }; else goal = locusOf(ctx, t);
  } else if ('provinceId' in target) {
    const p = ctx.state.provinces[target.provinceId], st = ctx.world.provinces.get(target.provinceId);
    if (!p || !st) return err('Provincia sconosciuta.');
    provinceId = p.id; pos = st.center;
    const hostile = atWar(ctx, a.owner, p.owner);
    if (attack) {
      if (friends(ctx, a.owner, p.owner)) return err('Non puoi attaccare un territorio amico.');
      if (!hostile) war = p.owner;
      order = { kind: 'attackProvince', provinceId: p.id };
    } else if (!naval && !mayEnter(ctx, a.owner, p.owner)) war = p.owner;
    if (naval) {
      if (!attack && !hostile && st.portNode !== undefined && mayEnter(ctx, a.owner, p.owner)) { goal = { node: st.portNode }; pos = nodes[st.portNode]!.pos; } else {
        const n = st.portNode !== undefined ? nodes[seaBeside(ctx, st.portNode)] : seaNear(ctx, st.center);
        if (!n) return err('La provincia non è raggiungibile dal mare.');
        if (attack && haversineKm(n.pos, st.center) > range) {
          const m = seaNear(ctx, st.center);
          if (!m || haversineKm(m.pos, st.center) > range) return err('La provincia è fuori portata dal mare.');
          goal = { node: m.id }; pos = m.pos;
        } else { goal = { node: n.id }; pos = n.pos; }
      }
    } else goal = { node: st.landNode };
  } else {
    const n = ctx.world.nearestNode(target.pos, naval ? ['sea', 'port'] : ['land', 'sea'], 1200);
    if (!n) return err('Destinazione non raggiungibile.');
    let node = n.id;
    if (n.provinceId) {
      const owner = ctx.state.provinces[n.provinceId]!.owner;
      if (naval && (!mayEnter(ctx, a.owner, owner) || atWar(ctx, a.owner, owner))) node = seaBeside(ctx, n.id);
      else if (!naval && !mayEnter(ctx, a.owner, owner)) war = owner;
      if (node === n.id) provinceId = n.provinceId;
    }
    goal = { node }; pos = nodes[node]!.pos;
  }
  const destination = { pos: [pos[0], pos[1]] as LngLat, ...(provinceId ? { provinceId } : {}) };
  if (stay) return { legs: [], hours: 0, km: 0, embarks: false, destination, order, ...(war ? { war } : {}) };
  let start = locusOf(ctx, a);
  if (append && a.movement) { const l = a.movement.legs[a.movement.legs.length - 1] as LegX; start = l.to !== null ? { node: l.to } : { edge: l.edge!, km: l.k1 }; }
  const here = a.provinceId ? ctx.state.provinces[a.provinceId]?.owner : undefined;
  const r: Route | null = findRoute(ctx, moverOf(a), start, goal, { ...(war ? { assumeWar: war } : {}), ...(here ? { exitFrom: here } : {}) });
  if (!r) return err(naval ? 'Nessuna rotta navale disponibile.' : 'Nessun percorso: territori neutrali o assenza di porti bloccano il passaggio.');
  return { legs: r.legs, hours: r.hours, km: r.km, embarks: r.embarks, destination, order, ...(war ? { war } : {}) };
}
function seaBeside(ctx: Ctx, port: number): number {
  const e = ctx.world.adjacency[port]!.find((x) => x.mode === 'sea');
  return e ? (e.a === port ? e.b : e.a) : port;
}
export const warError = (ctx: Ctx, n: NationId): string => `Siamo in pace con ${nationName(ctx, n)}: serve una dichiarazione di guerra o il diritto di passaggio.`;

/** Applica un piano già convalidato. */
export function execute(ctx: Ctx, a: ArmyX, p: Plan, append = false): void {
  if (a.domain === 'air') return launchAir(ctx, a, p);
  if (!p.legs.length) { if (!append) halt(ctx, a, p.order.kind === 'move' ? { kind: 'idle' } : p.order); } else applyRoute(ctx, a, p, p.destination, p.order, append);
}

/** Punti geografici completi del piano, per l'anteprima. */
export function planPoints(ctx: Ctx, p: Plan, from: LngLat): LngLat[] {
  const s = statics(ctx.world), out: LngLat[] = [[from[0], from[1]]];
  for (const l of p.legs) {
    const x = l as LegX, g = x.edge === null ? x.points : sliceEdge(s, ctx.world.edges[x.edge]!, x.k0, x.k1);
    for (let i = 1; i < g.length; i++) out.push(g[i]!);
  }
  return out;
}

/** Inseguimento: aggiorna la rotta verso un'armata che si sposta. */
export function chase(ctx: Ctx, a: ArmyX): void {
  if (a.order.kind !== 'attackArmy' || a.battleId) return;
  const t = ctx.state.armies[a.order.targetId];
  if (!t || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || t.airborne || !detects(ctx, a.owner, t)) {
    if (a.movement) a.order = { kind: 'move' }; else a.order = { kind: 'idle' };
    return;
  }
  const hold = standoff(a), d = haversineKm(a.pos, t.pos);
  if (hold > 0 && d <= hold && !a.embarked) { if (a.movement) halt(ctx, a, a.order); return; }
  if (a.movement && haversineKm(a.movement.destination.pos, t.pos) < 5) return;
  const p = planSurface(ctx, a, { armyId: t.id }, true, false);
  if (isError(p) || p.war) { if (a.movement) a.order = { kind: 'move' }; else a.order = { kind: 'idle' }; return; }
  execute(ctx, a, p);
}
/** Artiglieria e navi si fermano appena il bersaglio dell'attacco entra nella distanza di tiro. */
export function holdAtRange(ctx: Ctx, a: ArmyX): boolean {
  const o = a.order;
  if ((o.kind !== 'attackArmy' && o.kind !== 'attackProvince') || (a.domain === 'land' && a.embarked)) return false;
  const h = standoff(a);
  if (h <= 0) return false;
  if (o.kind === 'attackArmy') {
    const t = ctx.state.armies[o.targetId];
    if (!t || haversineKm(a.pos, t.pos) > h || !detects(ctx, a.owner, t)) return false;
  } else {
    const c = ctx.world.province(o.provinceId).center;
    if (haversineKm(a.pos, c) > h || !atWar(ctx, a.owner, ctx.state.provinces[o.provinceId]!.owner)) return false;
    if (a.domain === 'land' && !defended(ctx, a, o.provinceId)) return false; // sguarnita: si va a occuparla
  }
  halt(ctx, a, o);
  return true;
}
export function defended(ctx: Ctx, a: Army, id: ProvinceId): boolean {
  for (const k in ctx.state.armies) { const t = ctx.state.armies[k]!; if (t.provinceId === id && t.domain === 'land' && !afloat(t) && atWar(ctx, a.owner, t.owner)) return true; }
  return false;
}
