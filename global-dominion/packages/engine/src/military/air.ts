// Guerra aerea: sortite, pattuglie, intercettazione, difesa contraerea, basi e portaerei.
import { TICKS_PER_HOUR, UNITS, greatCircle, haversineKm, type Army, type ArmyOrder, type CityId, type LngLat, type MoveTarget, type NationId, type ProvinceId, type TargetClass } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { airAutonomy, aircraftOn, armyPower, atWar, carrierSlots, effective, friends, hasAirfield, isAlive, isStealth, report, runtime, statOf, unitCount, type ArmyX } from './armies.ts';
import { BUILDING, ROUND, cover, damageBuildings, destroyArmy, envAt, expectedDamage, hit, logRanged, powerOf, type Power } from './combat.ts';
import { setRoute } from './movement.ts';
import { err, type Plan, type Planned } from './orders.ts';
import { detects } from './vision.ts';

export const REARM = TICKS_PER_HOUR;
const STRIKE = 1.5; // una sortita vale un'ora e mezza di fuoco
const FERRY = 2; // un trasferimento può superare il raggio operativo (sola andata)
const HELI = 2, PLANE = 3; // indici in TARGET_CLASSES
export const patrolRadius = (a: Army): number => { let r = Infinity; for (const u of a.units) r = Math.min(r, UNITS[u.type].category === 'helicopter' ? 80 : UNITS[u.type].category === 'drone' ? 110 : 170); return r; };
export const airSpeed = (a: Army): number => { let v = Infinity; for (const u of a.units) v = Math.min(v, statOf(u).speed); return v; };

/* ── Basi ── */
export function provinceBase(ctx: Ctx, a: Army, id: ProvinceId): boolean {
  const p = ctx.state.provinces[id];
  return !!p && friends(ctx, a.owner, p.owner) && hasAirfield(ctx, id);
}
export function carrierRoom(ctx: Ctx, c: Army, a: Army): boolean {
  if (!isAlive(ctx, c) || c.owner !== a.owner || !a.units.every((u) => UNITS[u.type].carrierCapable)) return false;
  let used = 0;
  for (const x of aircraftOn(ctx.state, c.id)) if (x !== a) used += unitCount(x);
  return used + unitCount(a) <= carrierSlots(c);
}
export function basePos(ctx: Ctx, a: Army): LngLat | null {
  if (a.base?.provinceId) return provinceBase(ctx, a, a.base.provinceId) ? ctx.world.province(a.base.provinceId).center : null;
  if (a.base?.carrierId) return ctx.state.armies[a.base.carrierId]?.pos ?? null;
  return null;
}
/** Base amica più vicina entro maxKm. */
export function nearestBase(ctx: Ctx, a: Army, pos: LngLat, maxKm: number): NonNullable<Army['base']> | null {
  let best: NonNullable<Army['base']> | null = null, bd = maxKm;
  for (const id in ctx.state.provinces) {
    if (!friends(ctx, a.owner, ctx.state.provinces[id]!.owner) || !hasAirfield(ctx, id)) continue;
    const d = haversineKm(pos, ctx.world.province(id).center);
    if (d < bd) { bd = d; best = { provinceId: id }; }
  }
  if (a.units.every((u) => UNITS[u.type].carrierCapable)) for (const id in ctx.state.armies) {
    const c = ctx.state.armies[id]!;
    if (c.owner !== a.owner || c.domain !== 'sea' || !c.units.some((u) => u.type === 'carrier')) continue;
    const d = haversineKm(pos, c.pos);
    if (d < bd && carrierRoom(ctx, c, a)) { bd = d; best = { carrierId: id }; }
  }
  return best;
}

/* ── Volo ── */
export function fly(ctx: Ctx, a: ArmyX, to: LngLat, order: ArmyOrder): void {
  const km = Math.max(0.5, haversineKm(a.pos, to));
  a.airborne = true;
  setRoute(ctx, a, [{ to: null, edge: null, mode: 'air', points: greatCircle(a.pos, to), km, speed: airSpeed(a) }], { pos: [to[0], to[1]] }, order);
}
function land(ctx: Ctx, a: ArmyX): void {
  const b = a.base!;
  a.movement = null; a.airborne = false; a.order = { kind: 'idle' };
  if (b.provinceId) {
    const p = ctx.world.province(b.provinceId);
    a.pos = [p.center[0], p.center[1]]; a.node = p.landNode; a.provinceId = p.id;
  } else { const c = ctx.state.armies[b.carrierId!]!; a.pos = [c.pos[0], c.pos[1]]; a.node = null; a.provinceId = null; }
  a.nextFireTick = Math.max(a.nextFireTick, ctx.state.tick + REARM);
}
/** Rientro alla base; se è caduta, alla più vicina raggiungibile. Senza approdi il reparto è perduto. */
export function goHome(ctx: Ctx, a: ArmyX): void {
  const range = airAutonomy(a);
  let to = basePos(ctx, a);
  if (!to || haversineKm(a.pos, to) > range * 1.6) {
    a.base = nearestBase(ctx, a, a.pos, range * 1.6);
    to = basePos(ctx, a);
  }
  if (!to) return destroyArmy(ctx, a, null);
  if (!a.airborne) return;
  fly(ctx, a, to, { kind: 'return' });
}
export function airArrived(ctx: Ctx, a: ArmyX): void {
  const o = a.order;
  if (o.kind === 'strike') { a.movement = null; strike(ctx, a); return; }
  if (o.kind === 'patrol') { a.movement = null; a.node = null; a.provinceId = null; a.nextFireTick = Math.max(a.nextFireTick, ctx.state.tick + 5); return; }
  const to = basePos(ctx, a);
  if (!to || haversineKm(a.pos, to) > 5) { a.movement = null; return goHome(ctx, a); } // base persa o portaerei spostata
  const rebased = o.kind === 'move';
  land(ctx, a);
  if (rebased) report(ctx, { type: 'armyArrived', audience: [a.owner], severity: 'info', title: `${a.name} trasferito`, pos: a.pos, armyId: a.id, ...(a.provinceId ? { provinceId: a.provinceId, body: `Nuova base: ${ctx.world.province(a.provinceId).cityName}.` } : {}) });
}
/** Raggio operativo misurato dalla base. */
export function inReach(ctx: Ctx, a: Army, pos: LngLat, factor = 1): boolean {
  const b = basePos(ctx, a) ?? a.pos;
  return haversineKm(b, pos) <= airAutonomy(a) * factor;
}
export const inFerryRange = (a: Army, pos: LngLat): boolean => haversineKm(a.pos, pos) <= airAutonomy(a) * FERRY;

/* ── Pianificazione ── */
export function planAir(ctx: Ctx, a: ArmyX, target: Exclude<MoveTarget, { cityId: CityId }>, attack: boolean): Planned {
  let pos: LngLat, order: ArmyOrder = { kind: 'move' }, base: Plan['base'], war: NationId | undefined, provinceId: ProvinceId | undefined;
  if (attack) {
    if (!canStrike(a)) return err('Questi velivoli non possono attaccare bersagli in superficie: usa Pattuglia.');
    if ('armyId' in target) {
      const t = ctx.state.armies[target.armyId];
      if (!t || !detects(ctx, a.owner, t)) return err('Bersaglio non più visibile.');
      if (t.airborne) return err('Il bersaglio è in volo: usa Pattuglia per intercettarlo.');
      if (friends(ctx, a.owner, t.owner)) return err('Non puoi attaccare unità amiche.');
      if (!atWar(ctx, a.owner, t.owner)) war = t.owner;
      pos = t.pos; order = { kind: 'strike', targetId: t.id };
    } else if ('provinceId' in target) {
      const p = ctx.state.provinces[target.provinceId];
      if (!p) return err('Provincia sconosciuta.');
      if (friends(ctx, a.owner, p.owner)) return err('Non puoi attaccare un territorio amico.');
      if (!atWar(ctx, a.owner, p.owner)) war = p.owner;
      pos = ctx.world.province(p.id).center; provinceId = p.id; order = { kind: 'strike', provinceId: p.id };
    } else return err('Seleziona un’armata o una provincia nemica da colpire.');
    if (!inReach(ctx, a, pos)) return err('Bersaglio fuori dal raggio operativo: trasferisci il reparto in una base più vicina.');
  } else {
    if ('armyId' in target) {
      const c = ctx.state.armies[target.armyId];
      if (!c || !carrierRoom(ctx, c, a)) return err('Quella unità non può accogliere questi velivoli.');
      pos = c.pos; base = { carrierId: c.id };
    } else if ('provinceId' in target) {
      if (!ctx.state.provinces[target.provinceId]) return err('Provincia sconosciuta.');
      if (!provinceBase(ctx, a, target.provinceId)) return err('Serve una base aerea o un aeroporto amico. Per operare qui usa Pattuglia o Attacca.');
      pos = ctx.world.province(target.provinceId).center; base = { provinceId: target.provinceId }; provinceId = target.provinceId;
    } else { // punto in mare: portaerei nelle vicinanze
      const b = nearestBase(ctx, a, target.pos, 60);
      if (!b) return err('Gli aerei possono trasferirsi solo su basi aeree, aeroporti o portaerei amiche.');
      base = b; pos = b.carrierId ? ctx.state.armies[b.carrierId]!.pos : ctx.world.province(b.provinceId!).center;
    }
    if (!inFerryRange(a, pos)) return err('Base troppo lontana: effettua uno scalo intermedio.');
  }
  const km = Math.max(0.5, haversineKm(a.pos, pos)), speed = airSpeed(a);
  return {
    legs: [{ to: null, edge: null, mode: 'air', points: greatCircle(a.pos, pos), km, speed }], hours: km / speed, km, embarks: false,
    destination: { pos: [pos[0], pos[1]], ...(provinceId ? { provinceId } : {}) }, order, ...(base ? { base } : {}), ...(war ? { war } : {}),
  };
}

/* ── Difesa aerea ── */
/** Potenza contraerea di un'armata alla distanza data. */
function flak(ctx: Ctx, s: Army, km: number): Power | null {
  const P = new Float64Array(7);
  let any = false;
  const morale = 1 + (ctx.state.nations[s.owner]?.modifiers.combat ?? 0);
  if (s.domain === 'land' && s.embarked) return null;
  for (const u of s.units) {
    const st = statOf(u), t = st.attack, best = Math.max(t.heli ?? 0, t.plane ?? 0);
    if (best < 1.5) continue;
    let r: number;
    if (s.domain === 'air') r = s.airborne && s.order.kind === 'patrol' && !s.movement ? patrolRadius(s) : 0;
    else r = st.range > 0 ? Math.min(st.range, 190) : 0;
    if (u.type === 'sam' && s.movement) continue; // batteria in marcia: non operativa
    if (r <= 0 || km > r) continue;
    any = true;
    const e = effective(u, st) * morale;
    P[HELI]! += e * (t.heli ?? 0); P[PLANE]! += e * (t.plane ?? 0);
  }
  return any ? P : null;
}
/** Il reparto in volo attraversa zone difese: chi lo vede e ha armi pronte apre il fuoco. */
export function runGauntlet(ctx: Ctx, a: ArmyX): void {
  const src: { s: ArmyX; d: number }[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], 230, (s) => {
    if (s === a || s.owner === a.owner || s.nextFireTick > ctx.state.tick || s.stance === 'hold' || (s.domain === 'air' && !s.airborne) || !isAlive(ctx, s) || !atWar(ctx, s.owner, a.owner)) return;
    const d = haversineKm(s.pos, a.pos);
    if (d <= 200) src.push({ s, d });
  });
  if (!src.length) return;
  const stealth = isStealth(a);
  for (const { s, d } of src) {
    if (!isAlive(ctx, a)) return;
    if (!isAlive(ctx, s)) continue;
    const P = flak(ctx, s, d);
    if (!P || (stealth && !detects(ctx, s.owner, a))) continue;
    s.nextFireTick = ctx.state.tick + ROUND;
    logRanged(ctx, s, { army: a, pos: a.pos }, 'airStrike');
    a.hitTick = ctx.state.tick; a.hitBy = s.owner;
    const back = s.airborne ? powerOf(ctx, [a], 'defense', { terrain: null, bunker: 0 }) : null;
    hit(ctx, P, [a], 0.85 + ctx.rng() * 0.3, s.owner);
    if (back) hit(ctx, back, [s], 0.85 + ctx.rng() * 0.3, a.owner);
  }
}
/** Caccia in allarme a terra: decollano contro il raid e danno battaglia sul bersaglio. */
function scramble(ctx: Ctx, a: ArmyX): void {
  const src: ArmyX[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], 300, (s) => {
    if (s.domain !== 'air' || s.airborne || s.stance === 'hold' || s.nextFireTick > ctx.state.tick || !isAlive(ctx, s) || !atWar(ctx, s.owner, a.owner) || haversineKm(s.pos, a.pos) > 280) return;
    if (s.units.some((u) => (statOf(u).attack.plane ?? 0) >= 5)) src.push(s);
  });
  const stealth = isStealth(a);
  for (const s of src.slice(0, 2)) {
    if (!isAlive(ctx, a) || !isAlive(ctx, s) || (stealth && !detects(ctx, s.owner, a))) continue;
    s.nextFireTick = ctx.state.tick + ROUND * 2;
    const air = { terrain: null, bunker: 0 }, mine = powerOf(ctx, [s], 'attack', air), back = powerOf(ctx, [a], 'defense', air);
    s.airborne = true; // per la durata dello scontro è un bersaglio in volo
    hit(ctx, mine, [a], 0.6 * (0.85 + ctx.rng() * 0.3), s.owner);
    hit(ctx, back, [s], 0.6 * (0.85 + ctx.rng() * 0.3), a.owner);
    s.airborne = false;
  }
}

/* ── Attacchi al suolo ── */
/** Armate nemiche visibili presso una provincia, dalla più redditizia da colpire. */
function garrison(ctx: Ctx, a: ArmyX, id: ProvinceId): ArmyX[] {
  const st = ctx.world.province(id), out: ArmyX[] = [];
  runtime(ctx).grid.each(st.center[0], st.center[1], 60, (t) => {
    if (t.airborne || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || t.provinceId !== id || haversineKm(t.pos, st.center) > 60 || !detects(ctx, a.owner, t)) return;
    out.push(t);
  });
  const P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
  const v = (t: ArmyX) => Math.min(expectedDamage(P, [t]), t.units.reduce((h, u) => h + u.hp, 0));
  return out.sort((x, y) => v(y) - v(x));
}
function bombTarget(ctx: Ctx, a: ArmyX, t: ArmyX, mult: number): void {
  const air = { terrain: null, bunker: 0 }, P = powerOf(ctx, [a], 'attack', air), env = envAt(ctx, t);
  const back = powerOf(ctx, [t], 'defense', air);
  for (let c = 0; c < back.length; c++) if (c !== HELI && c !== PLANE) back[c] = 0;
  const power = t.domain === 'air' && !t.airborne ? 0 : 0.5;
  t.hitTick = ctx.state.tick; t.hitBy = a.owner;
  logRanged(ctx, a, { army: t, pos: t.pos }, 'airStrike');
  hit(ctx, P, [t], mult * (0.85 + ctx.rng() * 0.3) * cover(env), a.owner);
  if (power) hit(ctx, back, [a], power * mult * (0.85 + ctx.rng() * 0.3), t.owner);
}
function strike(ctx: Ctx, a: ArmyX): void {
  const o = a.order as Extract<ArmyOrder, { kind: 'strike' }>;
  if (o.targetId) {
    const t = ctx.state.armies[o.targetId];
    if (t && !t.airborne && atWar(ctx, a.owner, t.owner) && detects(ctx, a.owner, t)) {
      if (haversineKm(a.pos, t.pos) > 25) { if (inReach(ctx, a, t.pos, 1.1)) return fly(ctx, a, t.pos, o); } else {
        scramble(ctx, a);
        if (isAlive(ctx, a)) bombTarget(ctx, a, t, STRIKE);
      }
    }
  } else if (o.provinceId && atWar(ctx, a.owner, ctx.state.provinces[o.provinceId]!.owner)) {
    scramble(ctx, a);
    if (isAlive(ctx, a)) {
      const t = garrison(ctx, a, o.provinceId)[0], P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
      if (!t) logRanged(ctx, a, { province: o.provinceId, pos: ctx.world.province(o.provinceId).center }, 'airStrike');
      damageBuildings(ctx, o.provinceId, (P[BUILDING]! * STRIKE * (t ? 0.3 : 1)) / 700);
      if (t) bombTarget(ctx, a, t, STRIKE * 0.8);
    }
  }
  if (isAlive(ctx, a)) goHome(ctx, a);
}
/** Ogni ora di pattuglia: duello con chi vola nel raggio, altrimenti attacco d'opportunità al suolo. */
export function patrolRound(ctx: Ctx, a: ArmyX): void {
  if (a.nextFireTick > ctx.state.tick) return;
  if (!basePos(ctx, a)) { goHome(ctx, a); return; }
  a.nextFireTick = ctx.state.tick + ROUND;
  if (a.stance === 'hold' || a.stance === 'return_fire') return;
  const r = patrolRadius(a), air = { terrain: null, bunker: 0 }, P = powerOf(ctx, [a], 'attack', air), list: { t: ArmyX; v: number }[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], r + 30, (t) => {
    if (t.owner === a.owner || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || haversineKm(a.pos, t.pos) > r) return;
    const v = Math.min(expectedDamage(P, [t]), t.units.reduce((h, u) => h + u.hp, 0)) * (t.airborne ? 4 : 1);
    if (v > 1) list.push({ t, v });
  });
  list.sort((x, y) => y.v - x.v);
  for (const { t } of list.slice(0, 5)) {
    if (!detects(ctx, a.owner, t)) continue;
    if (t.airborne) {
      const back = powerOf(ctx, [t], 'defense', air);
      logRanged(ctx, a, { army: t, pos: t.pos }, 'airStrike');
      t.hitTick = ctx.state.tick; t.hitBy = a.owner;
      hit(ctx, P, [t], 0.85 + ctx.rng() * 0.3, a.owner); hit(ctx, back, [a], 0.85 + ctx.rng() * 0.3, t.owner);
    } else bombTarget(ctx, a, t, 0.6);
    return;
  }
}

/* ── Basi perdute ── */
/** Una provincia ha cambiato padrone: chi era in base tenta la fuga con perdite. */
export function evacuate(ctx: Ctx, id: ProvinceId, to: string): void {
  const st = ctx.world.province(id);
  for (const key in ctx.state.armies) {
    const a = ctx.state.armies[key] as ArmyX;
    if (!a) continue;
    if (a.domain === 'air' && a.base?.provinceId === id && !friends(ctx, a.owner, to)) {
      if (a.airborne) continue; // se ne accorgerà al rientro
      hurt(a, 0.35);
      a.base = nearestBase(ctx, a, a.pos, airAutonomy(a) * FERRY);
      const pos = basePos(ctx, a);
      if (pos && a.units.length) fly(ctx, a, pos, { kind: 'return' }); else destroyArmy(ctx, a, to);
    } else if (a.domain === 'sea' && st.portNode !== undefined && a.node === st.portNode && !friends(ctx, a.owner, to)) {
      const e = ctx.world.adjacency[st.portNode]!.find((x) => x.mode === 'sea');
      hurt(a, 0.25);
      if (!e || !a.units.length) { destroyArmy(ctx, a, to); continue; }
      const n = e.a === st.portNode ? e.b : e.a;
      setRoute(ctx, a, [{ to: n, edge: e.id, mode: 'sea', points: [e.a === n ? e.geom[e.geom.length - 1]! : e.geom[0]!, e.a === n ? e.geom[0]! : e.geom[e.geom.length - 1]!], km: Math.max(0.5, e.km), speed: airSpeed(a), ...{ k0: e.a === n ? Math.max(0.5, e.km) : 0, k1: e.a === n ? 0 : Math.max(0.5, e.km) } }], { pos: ctx.world.nodes[n]!.pos }, { kind: 'move' });
    }
  }
}
function hurt(a: Army, share: number): void {
  for (let i = a.units.length - 1; i >= 0; i--) {
    const u = a.units[i]!, max = statOf(u).hp;
    u.hp = Math.round(u.hp * (1 - share) * 1000) / 1000;
    u.count = Math.min(u.count, Math.max(1, Math.ceil(u.hp / (0.6 * max))));
  }
}
/** Valore del bersaglio per l'IA: danno atteso rispetto al rischio contraereo. */
export function strikeValue(ctx: Ctx, a: Army, t: Army): number {
  const P = powerOf(ctx, [a], 'attack', { terrain: null, bunker: 0 });
  let hp = 0, flakValue = 0;
  for (const u of t.units) { hp += u.hp; flakValue += u.count * Math.max(statOf(u).defense.plane ?? 0, 0); }
  return hp > 0 ? (Math.min(1, (expectedDamage(P, [t]) * STRIKE) / hp) * armyPower(t)) / (1 + flakValue / 25) : 0;
}
export const canStrike = (a: Army): boolean => a.units.some((u) => (['soft', 'armor', 'ship', 'sub', 'building'] as TargetClass[]).some((c) => (statOf(u).attack[c] ?? 0) >= 2.5));
