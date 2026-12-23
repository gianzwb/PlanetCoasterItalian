// Pianificazione degli ordini: la stessa logica serve comandi, anteprime e IA.
import { CELL_SEA, UNITS, cellAt, cellKind, haversineKm, isLandCell, type Army, type ArmyOrder, type CityId, type FuelInfo, type LngLat, type MoveTarget, type MovementLeg, type NationId, type ProvinceId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { atWar, firesAtSurface, friends, isAlive, maxRange, mayEnter, statOf, type ArmyX } from './armies.ts';
import { launchAir, planAir } from './air.ts';
import { isSea, nearestLand, nearestSea } from './gridpath.ts';
import { afloat, applyRoute, halt } from './movement.ts';
import { moverOf, placeOf, travel, type LegX, type Place, type Route } from './pathfinding.ts';
import { nodeNear, sliceEdge, statics } from './statics.ts';
import { detects } from './vision.ts';

export interface Plan {
  legs: MovementLeg[]; hours: number; km: number; embarks: boolean;
  destination: { provinceId?: ProvinceId; pos: LngLat };
  order: ArmyOrder;
  /** Nazione con cui l'ordine comporta la guerra. */
  war?: NationId;
  /** Nuova base aerea. */
  base?: NonNullable<Army['base']>;
  /** Avviso che non impedisce la partenza, e consumo previsto (solo aviazione). */
  warning?: string;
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

export function planOrder(ctx: Ctx, a: ArmyX, target: MoveTarget, attack: boolean): Planned {
  let exact: LngLat | undefined;
  if ('cityId' in target) {
    const c = ctx.world.cities.get(target.cityId);
    if (!c) return err('Città sconosciuta.');
    if (a.domain === 'land' && !c.isMain && ctx.world.data.grid && haversineKm(c.pos, ctx.world.province(c.provinceId).center) > 1) exact = c.pos;
    target = { provinceId: c.provinceId };
  }
  return a.domain === 'air' ? planAir(ctx, a, target, attack) : planSurface(ctx, a, target, attack, exact);
}

/** Quanto dista dalla costa un punto in mare che le truppe di terra intendono come riva. */
const SHORE_KM = 12, LAND_SNAP_KM = 30, SEA_SNAP_KM = 60;
/** Punto di mare navigabile più vicino a una posizione. */
const seaNear = (ctx: Ctx, pos: LngLat) => (nodeNear(ctx.world, pos, ['sea'], 250) ?? nodeNear(ctx.world, pos, ['sea'], 700));
/** Punto d'acqua da cui battere un bersaglio a terra. */
function firingPoint(ctx: Ctx, pos: LngLat, range: number): Place | null {
  const n = seaNear(ctx, pos), g = ctx.world.data.grid;
  if (n && haversineKm(n.pos, pos) <= range * 0.85) return { pos: n.pos, at: { node: n.id }, wet: true };
  const p = g ? nearestSea(g, pos, range * 0.85) : null;
  return p ? { pos: p, at: null, wet: true } : n && haversineKm(n.pos, pos) <= range ? { pos: n.pos, at: { node: n.id }, wet: true } : null;
}
const nodePlace = (ctx: Ctx, id: number): Place => ({ pos: ctx.world.nodes[id]!.pos, at: { node: id }, wet: ctx.world.nodes[id]!.kind !== 'land', exact: true });
/** Dove si trova un'altra armata, come meta. */
function placeFor(ctx: Ctx, t: ArmyX): Place {
  const p = placeOf(ctx, t);
  return { ...p, wet: afloat(t) };
}

function planSurface(ctx: Ctx, a: ArmyX, target: Exclude<MoveTarget, { cityId: CityId }>, attack: boolean, exact?: LngLat): Planned {
  const naval = a.domain === 'sea', nodes = ctx.world.nodes, range = maxRange(a), hold = attack ? standoff(a) : 0, grid = ctx.world.data.grid;
  let goal: Place, order: ArmyOrder = { kind: 'move' }, war: NationId | undefined, provinceId: ProvinceId | undefined, stay = false;
  if ('armyId' in target) {
    const t = ctx.state.armies[target.armyId] as ArmyX | undefined;
    if (!t || t === a) return err('Armata non trovata.');
    if (!detects(ctx, a.owner, t)) return err('Bersaglio non più visibile.');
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
        if (!firingPoint(ctx, t.pos, range)) return err('Bersaglio fuori portata dal mare.');
      }
    }
    goal = placeFor(ctx, t);
    if (naval) {
      const port = goal.at && 'node' in goal.at && nodes[goal.at.node]!.kind === 'port' ? goal.at.node : -1;
      if (!afloat(t)) {
        const f = firingPoint(ctx, t.pos, Math.max(range, 60));
        const n = f ? null : seaNear(ctx, t.pos);
        if (!f && !n) return err('Nessuna rotta navale utile.');
        goal = f ?? nodePlace(ctx, n!.id);
      } else if (port >= 0 && provinceId && !friends(ctx, a.owner, ctx.state.provinces[provinceId]!.owner)) goal = nodePlace(ctx, seaBeside(ctx, port));
    } else if (t.domain === 'air') goal = nodePlace(ctx, ctx.world.province(t.provinceId ?? '').landNode);
    else if (!goal.wet) goal.exact = true;
    goal = { ...goal, pos: naval || t.domain === 'air' ? goal.pos : [t.pos[0], t.pos[1]] };
  } else if ('provinceId' in target) {
    const p = ctx.state.provinces[target.provinceId], st = ctx.world.provinces.get(target.provinceId);
    if (!p || !st) return err('Provincia sconosciuta.');
    provinceId = p.id;
    const hostile = atWar(ctx, a.owner, p.owner);
    if (attack) {
      if (friends(ctx, a.owner, p.owner)) return err('Non puoi attaccare un territorio amico.');
      if (!hostile) war = p.owner;
      order = { kind: 'attackProvince', provinceId: p.id };
    } else if (!naval && !mayEnter(ctx, a.owner, p.owner)) war = p.owner;
    if (naval) {
      if (!attack && !hostile && st.portNode !== undefined && mayEnter(ctx, a.owner, p.owner)) goal = nodePlace(ctx, st.portNode); else {
        const n = st.portNode !== undefined ? nodes[seaBeside(ctx, st.portNode)] : seaNear(ctx, st.center);
        if (!n) return err('La provincia non è raggiungibile dal mare.');
        goal = nodePlace(ctx, n.id);
        if (attack && haversineKm(n.pos, st.center) > range) {
          const f = firingPoint(ctx, st.center, range);
          if (!f) return err('La provincia è fuori portata dal mare.');
          goal = f;
        }
      }
    } else goal = exact ? { pos: [exact[0], exact[1]], at: null, wet: false, exact: true } : nodePlace(ctx, st.landNode);
  } else {
    const at = naval ? seaTarget(ctx, a, target.pos) : landTarget(ctx, a, target.pos);
    if ('error' in at) return at;
    goal = at;
    const p = goal.wet && !(goal.at && 'node' in goal.at) ? null : goal.at && 'node' in goal.at ? nodes[goal.at.node]!.provinceId ?? null : ctx.world.provinceAt(goal.pos);
    if (p) {
      provinceId = p;
      const owner = ctx.state.provinces[p]!.owner;
      if (!naval && !mayEnter(ctx, a.owner, owner)) war = owner;
      if (attack) { if (friends(ctx, a.owner, owner)) return err('Non puoi attaccare un territorio amico.'); if (!atWar(ctx, a.owner, owner)) war = owner; }
    }
  }
  const destination = { pos: [goal.pos[0], goal.pos[1]] as LngLat, ...(provinceId ? { provinceId } : {}) }, extra = war ? { war } : {};
  if (stay) return { legs: [], hours: 0, km: 0, embarks: false, destination, order, ...extra };
  const from = placeOf(ctx, a);
  if (sameLocus(from.at, goal.at) || (from.wet === goal.wet && haversineKm(from.pos, goal.pos) < 0.05)) return { legs: [], hours: 0, km: 0, embarks: false, destination, order, ...extra };
  const here = a.provinceId ? ctx.state.provinces[a.provinceId]?.owner : undefined;
  const r: Route | null = travel(ctx, moverOf(a), from, goal, { ...(war ? { assumeWar: war } : {}), ...(here ? { exitFrom: here } : {}), light: !!grid && !ctx.state.nations[a.owner]!.human });
  if (!r) return err(naval ? 'Nessuna rotta navale disponibile.' : 'Nessun percorso: fiumi, territori neutrali o assenza di porti bloccano il passaggio.');
  // la meta effettiva può essere stata corretta verso la terra raggiungibile
  const l = r.legs[r.legs.length - 1];
  if (l && l.edge === null && !naval && !goal.wet) { const e = l.points[l.points.length - 1]!; destination.pos = [e[0], e[1]]; }
  return { legs: r.legs, hours: r.hours, km: r.km, embarks: r.embarks, destination, order, ...extra };
}
const sameLocus = (a: Place['at'], b: Place['at']): boolean => !!a && !!b && 'node' in a && 'node' in b && a.node === b.node;
/** Nodo del grafo coincidente con il punto (centro amministrativo). */
function centerAt(ctx: Ctx, pos: LngLat): number | null {
  const p = ctx.world.provinceAt(pos);
  if (!p) return null;
  const st = ctx.world.province(p);
  return haversineKm(st.center, pos) < 0.5 ? st.landNode : null;
}
/** Meta libera delle truppe: terra, riva vicina o mare aperto (imbarco). */
function landTarget(ctx: Ctx, a: ArmyX, pos: LngLat): Place | { error: string } {
  const g = ctx.world.data.grid;
  if (!validPos(pos)) return err('Coordinate non valide.');
  if (!g) { const n = ctx.world.nearestNode(pos, ['land', 'sea'], 1200); return n ? nodePlace(ctx, n.id) : err('Destinazione non raggiungibile.'); }
  const node = centerAt(ctx, pos);
  if (node !== null) return nodePlace(ctx, node);
  const c = cellAt(g, pos), here: LngLat = [pos[0], pos[1]];
  if (isLandCell(c)) return { pos: here, at: null, wet: false };
  const sea = cellKind(c) === CELL_SEA, shore = nearestLand(g, pos, sea ? (a.embarked ? 0 : SHORE_KM) : LAND_SNAP_KM);
  if (shore) return { pos: shore, at: null, wet: false, snapKm: LAND_SNAP_KM };
  return sea ? { pos: here, at: null, wet: true } : err('Punto non raggiungibile: acque interne o territorio impraticabile.');
}
/** Meta libera delle navi: mare aperto, oppure un porto amico se si indica la costa. */
function seaTarget(ctx: Ctx, a: ArmyX, pos: LngLat): Place | { error: string } {
  const g = ctx.world.data.grid, nodes = ctx.world.nodes;
  if (!validPos(pos)) return err('Coordinate non valide.');
  const open = (id: number): Place => { // porti chiusi o nemici: si resta al largo
    const p = nodes[id]!.provinceId, owner = p ? ctx.state.provinces[p]!.owner : null;
    return nodePlace(ctx, owner && (!mayEnter(ctx, a.owner, owner) || atWar(ctx, a.owner, owner)) ? seaBeside(ctx, id) : id);
  };
  if (!g) { const n = ctx.world.nearestNode(pos, ['sea', 'port'], 1200); return n ? open(n.id) : err('Destinazione non raggiungibile.'); }
  const sea = isSea(g, pos), port = nodeNear(ctx.world, pos, ['port'], sea ? 5 : 25);
  if (port) return open(port.id);
  const node = sea ? nodeNear(ctx.world, pos, ['sea'], 2) : undefined;
  if (node) return nodePlace(ctx, node.id);
  if (sea) return { pos: [pos[0], pos[1]], at: null, wet: true };
  const p = nearestSea(g, pos, SEA_SNAP_KM);
  if (p) return { pos: p, at: null, wet: true };
  const n = nodeNear(ctx.world, pos, ['sea', 'port'], 400);
  return n ? open(n.id) : err('Le navi possono raggiungere solo il mare o un porto.');
}
export const validPos = (p: LngLat): boolean => Array.isArray(p) && Number.isFinite(p[0]) && Number.isFinite(p[1]) && Math.abs(p[1]) <= 85 && Math.abs(p[0]) <= 360;
function seaBeside(ctx: Ctx, port: number): number {
  const e = ctx.world.adjacency[port]!.find((x) => x.mode === 'sea');
  return e ? (e.a === port ? e.b : e.a) : port;
}
export const warError = (ctx: Ctx, n: NationId): string => `Siamo in pace con ${nationName(ctx, n)}: serve una dichiarazione di guerra o il diritto di passaggio.`;

/** Applica un piano già convalidato. */
export function execute(ctx: Ctx, a: ArmyX, p: Plan): void {
  if (a.domain === 'air') return launchAir(ctx, a, p);
  if (!p.legs.length) halt(ctx, a, p.order.kind === 'move' ? { kind: 'idle' } : p.order); else applyRoute(ctx, a, p, p.destination, p.order);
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
  if (!t || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || t.airborne) {
    if (a.movement) a.order = { kind: 'move' }; else a.order = { kind: 'idle' };
    return;
  }
  // bersaglio perso di vista: si raggiunge l'ultima posizione nota, sperando di ritrovarlo
  if (!detects(ctx, a.owner, t)) { if (!a.movement) a.order = { kind: 'idle' }; return; }
  const hold = standoff(a), d = haversineKm(a.pos, t.pos);
  if (hold > 0 && d <= hold && !a.embarked) { if (a.movement) halt(ctx, a, a.order); return; }
  if (a.movement && haversineKm(a.movement.destination.pos, t.pos) < 5) return;
  const p = planSurface(ctx, a, { armyId: t.id }, true);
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
