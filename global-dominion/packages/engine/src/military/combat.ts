// Combattimento: ripartizione dei danni per classe di bersaglio, battaglie a contatto e fuoco a distanza.
import { TARGET_CLASSES, TICKS_PER_HOUR, UNITS, haversineKm, type Army, type Battle, type LngLat, type NationId, type NationState, type ProvinceId, type TargetClass, type Terrain, type UnitStack } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { aircraftOn, atWar, effective, firesAtSurface, friends, isAlive, isStealth, markList, maxRange, report, runtime, statOf, touch, type ArmyX } from './armies.ts';
import { CONTACT_LAND, CONTACT_SEA, afloat, hostilesNear, occupy, reschedule, tryCapture } from './movement.ts';
import { terrainAt } from './statics.ts';
import { detects } from './vision.ts';

export const ROUND = TICKS_PER_HOUR;
/** Soglia di condizione media sotto cui un reparto comincia a perdere unità. */
const BREAK = 0.6;
const FULL_STACK = 10, CROWD = 0.45;
const CLS = Object.fromEntries(TARGET_CLASSES.map((c, i) => [c, i])) as Record<TargetClass, number>;
export const BUILDING = CLS.building;
export type Power = Float64Array;

export interface Env { terrain: Terrain | null; bunker: number }
/** Entro questa distanza dal centro (o da una città) i bunker difendono in pieno; altrove restano opere sparse. */
const FORT_KM = 15;
/** Condizioni sul posto per chi difende. */
export function envAt(ctx: Ctx, d: ArmyX): Env {
  if (afloat(d) || d.airborne) return { terrain: null, bunker: 0 };
  const terrain = terrainAt(ctx.world, d.pos, d.provinceId), p = d.provinceId ? ctx.state.provinces[d.provinceId] : undefined, level = p?.buildings.bunker ?? 0;
  if (!p || !level || !friends(ctx, d.owner, p.owner)) return { terrain, bunker: 0 };
  const near = haversineKm(d.pos, ctx.world.province(p.id).center) <= FORT_KM || ctx.world.citiesOf(p.id).some((c) => haversineKm(c.pos, d.pos) <= FORT_KM);
  return { terrain, bunker: level * (1 - 0.6 * p.buildingDamage) * (near ? 1 : 0.4) };
}
/** Trinceramento: la difesa cresce per 12 ore fino a +30%, e si perde appena ci si muove. */
export const DIG_HOURS = 12, DIG_BONUS = 0.3;
export function digIn(ctx: Ctx, a: Army): number {
  if (a.movement || a.domain !== 'land') return 1;
  const hold = a.stance === 'hold' ? 1.15 : 1;
  return a.order.kind === 'defend' ? Math.max(hold, 1 + DIG_BONUS * Math.min(1, Math.max(0, ctx.state.tick - a.order.since) / (DIG_HOURS * TICKS_PER_HOUR))) : hold;
}
const nationFactor = (n: NationState | undefined): number => (n ? Math.min(1.1, Math.max(0.7, 0.7 + 0.4 * (n.morale / 100))) * Math.max(0.3, 1 + (n.modifiers.combat ?? 0)) : 1);

const classOf = (a: Army, u: UnitStack): number => (a.domain === 'land' ? (afloat(a) ? CLS.ship : CLS[UNITS[u.type].targetClass]) : a.domain === 'air' && !a.airborne ? CLS.soft : CLS[UNITS[u.type].targetClass]);
/** I reparti di supporto restano in seconda linea: finché c'è chi li copre subiscono meno danni. */
function exposure(a: Army, u: UnitStack): number {
  if (a.domain === 'land') return UNITS[u.type].category === 'support' ? 0.35 : 1;
  return u.type === 'carrier' ? 0.4 : u.type === 'transport_ship' ? 0.5 : u.type === 'awacs' ? 0.4 : 1;
}
/** Truppe sbarcate direttamente sotto il fuoco nemico. */
const amphibious = (a: Army): boolean => a.domain === 'land' && a.embarked && !afloat(a);

/** Danno orario potenziale contro ciascuna classe. */
export function powerOf(ctx: Ctx, armies: readonly Army[], role: 'attack' | 'defense', env: Env, minRange = 0): Power {
  const P = new Float64Array(TARGET_CLASSES.length);
  let units = 0;
  for (const a of armies) {
    const f = nationFactor(ctx.state.nations[a.owner]) * (role === 'defense' ? (a.domain === 'land' ? digIn(ctx, a) : a.stance === 'hold' && !a.movement ? 1.15 : 1) : 1), wet = a.domain === 'land' && afloat(a);
    for (const u of a.units) {
      const st = statOf(u);
      if (minRange > 0 && (!firesAtSurface(u.type) || st.range < minRange)) continue;
      units += u.count;
      let e = effective(u, st) * f;
      if (wet) { P[CLS.ship]! += e * 0.4; P[CLS.soft]! += e * 0.3; continue; }
      if (a.domain === 'land' && env.terrain) e *= UNITS[u.type].terrainMod[env.terrain] ?? 1;
      if (role === 'attack' && amphibious(a) && u.type !== 'naval_infantry') e *= 0.6;
      if (minRange === 0 && a.domain === 'land' && firesAtSurface(u.type)) e *= 0.5; // artiglieria sorpresa a contatto
      const t = role === 'attack' ? st.attack : st.defense;
      for (let c = 0; c < P.length; c++) P[c]! += e * Math.max(minRange === 0 && c !== BUILDING && a.domain !== 'air' ? 0.15 : 0, t[TARGET_CLASSES[c]!] ?? 0);
    }
  }
  if (units > FULL_STACK) { const k = (FULL_STACK + (units - FULL_STACK) * CROWD) / units; for (let c = 0; c < P.length; c++) P[c]! *= k; }
  return P;
}
/** Riduzione dei danni di chi difende. */
export const cover = (env: Env): number => 1 / (1 + 0.25 * env.bunker);

/** Quota di ciascuna classe nella formazione, pesata per esposizione. */
function shares(armies: readonly Army[]): { w: Float64Array; total: number } {
  const w = new Float64Array(TARGET_CLASSES.length);
  let total = 0;
  for (const a of armies) for (const u of a.units) { const x = u.hp * exposure(a, u); w[classOf(a, u)]! += x; total += x; }
  return { w, total };
}
export function expectedDamage(P: Power, foes: readonly Army[]): number {
  const { w, total } = shares(foes);
  if (total <= 0) return 0;
  let d = 0;
  for (let c = 0; c < P.length; c++) d += (P[c]! * w[c]!) / total;
  return d;
}
/** Applica i danni; restituisce le unità perse per nazione. Non rimuove le armate vuote. */
export function applyDamage(P: Power, foes: readonly Army[], mult: number, lost: Map<NationId, number>): number {
  const { total } = shares(foes);
  if (total <= 0) return 0;
  // le navi da sbarco di scorta fanno da scudo ai convogli
  const escort = foes.some((a) => a.domain === 'sea' && a.units.some((u) => u.type === 'transport_ship'));
  let done = 0;
  for (const a of foes) for (let i = a.units.length - 1; i >= 0; i--) {
    const u = a.units[i]!, st = statOf(u), wet = a.domain === 'land' && afloat(a);
    const d = Math.min(u.hp, (P[classOf(a, u)]! * u.hp * exposure(a, u) * mult * (wet && escort ? 0.6 : 1)) / total);
    if (!(d > 0)) continue;
    done += d;
    u.hp = Math.round((u.hp - d) * 1000) / 1000;
    const n = u.hp <= 0.05 ? 0 : Math.min(u.count, Math.ceil(u.hp / (BREAK * st.hp)));
    if (n < u.count) { lost.set(a.owner, (lost.get(a.owner) ?? 0) + u.count - n); u.count = n; }
    if (n === 0) a.units.splice(i, 1);
  }
  return done;
}

/** Danno reale: aggiorna statistiche e rimuove le armate annientate. */
export function hit(ctx: Ctx, P: Power, foes: readonly Army[], mult: number, by: NationId): number {
  const lost = new Map<NationId, number>(), d = applyDamage(P, foes, mult, lost);
  let sum = 0;
  for (const [n, k] of lost) { ctx.state.nations[n]!.stats.unitsLost += k; sum += k; }
  if (sum) ctx.state.nations[by]!.stats.unitsKilled += sum;
  if (d > 0) touch(ctx.state);
  for (const a of foes) if (!a.units.length && isAlive(ctx, a)) destroyArmy(ctx, a, by);
  return d;
}
export function removeArmy(ctx: Ctx, a: Army): void {
  if (a.battleId) leaveBattle(ctx, a);
  delete ctx.state.armies[a.id];
  touch(ctx.state); markList(ctx.state);
}
export function destroyArmy(ctx: Ctx, a: Army, by: NationId | null): void {
  if (!isAlive(ctx, a)) return;
  const pos: LngLat = [a.pos[0], a.pos[1]], where = a.provinceId ? { provinceId: a.provinceId } : {};
  removeArmy(ctx, a);
  if (by) {
    report(ctx, { type: 'armyDestroyed', audience: [a.owner], severity: 'danger', title: `${a.name} annientata`, body: `Distrutta da ${ctx.world.nation(by).name}.`, pos, armyId: a.id, ...where, data: { owner: a.owner, by } });
    report(ctx, { type: 'armyDestroyed', audience: [by], severity: 'good', title: `Armata nemica distrutta`, body: `${a.name} (${ctx.world.nation(a.owner).name}) non esiste più.`, pos, armyId: a.id, ...where, data: { owner: a.owner, by } });
  } else report(ctx, { type: 'armyDestroyed', audience: [a.owner], severity: 'danger', title: `${a.name} perduta`, pos, armyId: a.id, ...where, data: { owner: a.owner } });
  if (a.domain === 'sea') for (const f of aircraftOn(ctx.state, a.id)) { if (f.airborne) f.base = null; else destroyArmy(ctx, f, by); }
}

/* ───────────── Battaglie a contatto ───────────── */
const sideOf = (ctx: Ctx, ids: string[]): ArmyX[] => ids.map((id) => ctx.state.armies[id]).filter((a): a is Army => !!a);
function join(b: Battle, side: 'attackers' | 'defenders', a: ArmyX): void {
  b[side].push(a.id); a.battleId = b.id;
}
/** `a` entra in contatto con `d`. */
export function engage(ctx: Ctx, a: ArmyX, d: ArmyX): void {
  if (a.battleId || !isAlive(ctx, a) || !isAlive(ctx, d) || !atWar(ctx, a.owner, d.owner)) return;
  // un sommergibile non localizzato non può essere agganciato; e non si espone a contatto
  if (isStealth(a) && a.domain === 'sea' && !detects(ctx, d.owner, a)) return;
  if (isStealth(d) && d.domain === 'sea' && !detects(ctx, a.owner, d)) return;
  const s = ctx.state, old = d.battleId ? s.battles[d.battleId] : undefined;
  if (old) { join(old, old.defenders.includes(d.id) ? 'attackers' : 'defenders', a); return; }
  const b: Battle = { id: ctx.nextId('B'), pos: [d.pos[0], d.pos[1]], provinceId: d.provinceId, attackers: [], defenders: [], startTick: s.tick, nextRoundTick: s.tick + 3, ranged: false };
  s.battles[b.id] = b;
  join(b, 'attackers', a); join(b, 'defenders', d);
  // gli alleati di chi difende presenti sul posto partecipano subito
  for (const x of hostilesNear(ctx, a, d.pos, afloat(d) ? CONTACT_SEA : CONTACT_LAND)) if (!x.battleId && friends(ctx, x.owner, d.owner)) join(b, 'defenders', x);
  const place = d.provinceId ? `presso ${ctx.world.province(d.provinceId).cityName}` : 'in mare aperto', where = { pos: b.pos, ...(d.provinceId ? { provinceId: d.provinceId } : {}) };
  report(ctx, { type: 'battleStarted', audience: [a.owner], severity: 'warning', title: `Battaglia ${place}`, body: `${a.name} attacca ${d.name} (${ctx.world.nation(d.owner).name}).`, armyId: a.id, ...where, data: { battleId: b.id } });
  report(ctx, { type: 'battleStarted', audience: [d.owner], severity: 'danger', title: `Siamo sotto attacco ${place}`, body: `${ctx.world.nation(a.owner).name} attacca ${d.name}.`, armyId: d.id, ...where, data: { battleId: b.id } });
}
export function leaveBattle(ctx: Ctx, a: Army): void {
  const b = a.battleId ? ctx.state.battles[a.battleId] : undefined;
  a.battleId = null;
  reschedule(ctx, a); // il tempo passato in battaglia sposta l'arrivo
  if (!b) return;
  b.attackers = b.attackers.filter((x) => x !== a.id); b.defenders = b.defenders.filter((x) => x !== a.id);
}
/** Sganciamento: chi si ritira subisce un ultimo colpo. */
export function retreat(ctx: Ctx, a: ArmyX): boolean {
  const b = a.battleId ? ctx.state.battles[a.battleId] : undefined;
  if (!b) { a.battleId = null; return isAlive(ctx, a); }
  const foes = sideOf(ctx, b.attackers.includes(a.id) ? b.defenders : b.attackers), env = envAt(ctx, a);
  leaveBattle(ctx, a);
  if (foes.length) hit(ctx, powerOf(ctx, foes, 'attack', env), [a], 0.5, foes[0]!.owner);
  if (!b.attackers.length || !b.defenders.length) endBattle(ctx, b);
  return isAlive(ctx, a);
}
function endBattle(ctx: Ctx, b: Battle): void {
  delete ctx.state.battles[b.id];
  const winners = sideOf(ctx, [...b.attackers, ...b.defenders]);
  const place = b.provinceId ? ` presso ${ctx.world.province(b.provinceId).cityName}` : '';
  const seen = new Set<NationId>();
  for (const a of winners) {
    a.battleId = null;
    reschedule(ctx, a);
    if (!seen.has(a.owner)) { seen.add(a.owner); report(ctx, { type: 'battleEnded', audience: [a.owner], severity: 'good', title: `Vittoria${place}`, body: `${a.name} ha vinto lo scontro.`, pos: b.pos, armyId: a.id, ...(b.provinceId ? { provinceId: b.provinceId } : {}), data: { won: true } }); }
  }
}
function round(ctx: Ctx, b: Battle): void {
  let att = sideOf(ctx, b.attackers), def = sideOf(ctx, b.defenders);
  // la pace può essere arrivata a metà scontro
  for (const a of [...att, ...def]) { const foes = att.includes(a) ? def : att; if (!foes.some((f) => atWar(ctx, a.owner, f.owner))) leaveBattle(ctx, a); }
  att = sideOf(ctx, b.attackers); def = sideOf(ctx, b.defenders);
  if (!att.length || !def.length) return endBattle(ctx, b);
  const env = envAt(ctx, def[0]!), owners = [...new Set([...att, ...def].map((a) => a.owner))];
  const vary = () => 0.85 + ctx.rng() * 0.3;
  const pa = powerOf(ctx, att, 'attack', env), pd = powerOf(ctx, def, 'defense', env), ma = vary() * cover(env), md = vary();
  const aOwner = att[0]!.owner, dOwner = def[0]!.owner;
  hit(ctx, pa, def, ma, aOwner);
  hit(ctx, pd, att, md, dOwner);
  if (b.provinceId && !afloat(def[0]!)) { const p = ctx.state.provinces[b.provinceId]!; p.buildingDamage = Math.min(0.9, p.buildingDamage + 0.006); }
  b.nextRoundTick = ctx.state.tick + ROUND;
  if (!b.attackers.length || !b.defenders.length) {
    const winner = b.attackers.length ? aOwner : b.defenders.length ? dOwner : null;
    for (const n of owners) if (n !== winner && !friendsOfWinner(ctx, n, b)) report(ctx, { type: 'battleEnded', audience: [n], severity: 'danger', title: `Sconfitta${b.provinceId ? ` presso ${ctx.world.province(b.provinceId).cityName}` : ' in mare'}`, pos: b.pos, ...(b.provinceId ? { provinceId: b.provinceId } : {}), data: { won: false } });
    endBattle(ctx, b);
  }
}
const friendsOfWinner = (ctx: Ctx, n: NationId, b: Battle): boolean => sideOf(ctx, [...b.attackers, ...b.defenders]).some((a) => a.owner === n);

export function tickBattles(ctx: Ctx): void {
  const s = ctx.state;
  for (const id in s.battles) {
    const b = s.battles[id]!;
    if (s.tick < b.nextRoundTick) continue;
    if (b.ranged) { delete s.battles[id]; continue; } // nessun nuovo colpo nell'ultima ora
    round(ctx, b);
  }
}

/* ───────────── Fuoco a distanza ───────────── */
/** Registra uno scambio a distanza (per la mappa) e avvisa la prima volta. */
export function logRanged(ctx: Ctx, a: ArmyX, t: { army?: ArmyX; province?: ProvinceId; pos: LngLat }, kind: 'artilleryFired' | 'airStrike'): void {
  const s = ctx.state, key = t.army?.id;
  let known = false;
  for (const id in s.battles) {
    const b = s.battles[id]!;
    if (b.ranged && (key ? b.defenders[0] === key : b.defenders.length === 0 && b.provinceId === t.province)) {
      if (!b.attackers.includes(a.id)) b.attackers.push(a.id);
      b.nextRoundTick = s.tick + ROUND + 6; b.pos = [t.pos[0], t.pos[1]]; known = true;
      break;
    }
  }
  if (!known) {
    const id = ctx.nextId('B');
    s.battles[id] = { id, pos: [t.pos[0], t.pos[1]], provinceId: t.army?.provinceId ?? t.province ?? null, attackers: [a.id], defenders: key ? [key] : [], startTick: s.tick, nextRoundTick: s.tick + ROUND + 6, ranged: true };
    const victim = t.army?.owner ?? (t.province ? s.provinces[t.province]!.owner : null), what = t.army?.name ?? (t.province ? ctx.world.province(t.province).cityName : '');
    const pid = t.army?.provinceId ?? t.province, where = { pos: [t.pos[0], t.pos[1]] as LngLat, ...(pid ? { provinceId: pid } : {}) };
    const verb = kind === 'airStrike' ? ['Attacco aereo su', 'Raid nemico su'] : a.domain === 'sea' ? ['Fuoco navale su', 'Fuoco navale nemico su'] : ['Fuoco d’artiglieria su', 'Artiglieria nemica su'];
    report(ctx, { type: kind, audience: [a.owner], severity: 'info', title: `${verb[0]} ${what}`, body: `${a.name} ha aperto il fuoco.`, armyId: a.id, ...where });
    if (victim) report(ctx, { type: kind, audience: [victim], severity: 'warning', title: `${verb[1]} ${what}`, ...(t.army ? { armyId: t.army.id } : {}), ...where });
  }
}
export function damageBuildings(ctx: Ctx, id: ProvinceId, amount: number): void {
  const p = ctx.state.provinces[id]!;
  p.buildingDamage = Math.min(1, Math.round((p.buildingDamage + amount) * 1e4) / 1e4);
}
/** Bersaglio dell'ordine d'attacco in corso, se esiste ancora. */
const orderedTarget = (ctx: Ctx, a: Army): Army | null => (a.order.kind === 'attackArmy' || (a.order.kind === 'strike' && a.order.targetId) ? ctx.state.armies[a.order.targetId!] ?? null : null);

function shoot(ctx: Ctx, a: ArmyX, t: ArmyX, km: number): void {
  const env = envAt(ctx, t), P = powerOf(ctx, [a], 'attack', { terrain: a.domain === 'land' ? envAt(ctx, a).terrain : null, bunker: 0 }, Math.max(1e-6, km));
  a.nextFireTick = ctx.state.tick + ROUND;
  logRanged(ctx, a, { army: t, pos: t.pos }, 'artilleryFired');
  t.hitTick = ctx.state.tick; t.hitBy = a.owner;
  hit(ctx, P, [t], (0.85 + ctx.rng() * 0.3) * cover(env), a.owner);
}
/** Artiglieria, navi e sottomarini: un colpo all'ora contro nemici visibili a portata. */
export function rangedFire(ctx: Ctx, a: ArmyX): void {
  if (a.stance === 'hold' || a.battleId || (a.domain === 'land' && (a.movement || a.embarked))) return;
  const range = maxRange(a);
  if (range <= 0) return;
  const wanted = orderedTarget(ctx, a);
  if (wanted && isValidTarget(ctx, a, wanted, range)) return shoot(ctx, a, wanted, haversineKm(a.pos, wanted.pos));
  const reactive = a.stance === 'return_fire';
  if (reactive && ctx.state.tick - (a.hitTick ?? -999) > ROUND * 2) return bombard(ctx, a, range);
  const list: { t: ArmyX; v: number; d: number }[] = [];
  runtime(ctx).grid.each(a.pos[0], a.pos[1], range, (t) => {
    if (t.airborne || t.owner === a.owner || !isAlive(ctx, t) || !atWar(ctx, a.owner, t.owner) || (reactive && t.owner !== a.hitBy)) return;
    const d = haversineKm(a.pos, t.pos);
    if (d > range) return;
    const P = powerOf(ctx, [a], 'attack', NEUTRAL, Math.max(1e-6, d)), v = Math.min(expectedDamage(P, [t]), t.units.reduce((h, u) => h + u.hp, 0));
    if (v > 0.5) list.push({ t, v: v * (t.battleId ? 1.3 : 1) * (t.domain === 'air' ? 0.6 : 1), d });
  });
  list.sort((x, y) => y.v - x.v);
  // la città bersaglio di un ordine d'attacco è un obiettivo dalle coordinate note
  const city = a.order.kind === 'attackProvince' ? a.order.provinceId : null;
  for (const c of list.slice(0, 6)) if ((city && c.t.provinceId === city) || detects(ctx, a.owner, c.t)) return shoot(ctx, a, c.t, c.d);
  bombard(ctx, a, range);
}
const NEUTRAL: Env = { terrain: null, bunker: 0 };
const isValidTarget = (ctx: Ctx, a: Army, t: Army, range: number): boolean => !t.airborne && atWar(ctx, a.owner, t.owner) && haversineKm(a.pos, t.pos) <= range && detects(ctx, a.owner, t) > 0 && expectedDamage(powerOf(ctx, [a], 'attack', NEUTRAL, Math.max(1e-6, haversineKm(a.pos, t.pos))), [t]) > 0;
/** Ordine d'attacco a una provincia senza guarnigione visibile: si colpiscono le infrastrutture. */
function bombard(ctx: Ctx, a: ArmyX, range: number): void {
  if (a.order.kind !== 'attackProvince') return;
  const id = a.order.provinceId, st = ctx.world.province(id), km = haversineKm(a.pos, st.center);
  if (km > range || !atWar(ctx, a.owner, ctx.state.provinces[id]!.owner)) return;
  const P = powerOf(ctx, [a], 'attack', NEUTRAL, Math.max(1e-6, km));
  a.nextFireTick = ctx.state.tick + ROUND;
  if (P[BUILDING]! <= 0) return;
  logRanged(ctx, a, { province: id, pos: st.center }, 'artilleryFired');
  damageBuildings(ctx, id, P[BUILDING]! / 1800);
}

/* ───────────── Previsioni ───────────── */
export interface Forecast { attackerLoss: number; defenderLoss: number; winChance: number; attackerWins: boolean }
const clone = (a: Army): Army => ({ ...a, units: a.units.map((u) => ({ ...u })) });
const totalHp = (l: readonly Army[]): number => { let h = 0; for (const a of l) for (const u of a.units) h += u.hp; return h; };
/** Simula lo scontro senza casualità. `landing`: l'attaccante sbarca sotto il fuoco. */
export function forecast(ctx: Ctx, attackers: readonly Army[], defenders: readonly Army[], env: Env, maxRounds = 96): Forecast {
  const A = attackers.map(clone), D = defenders.map(clone), a0 = totalHp(A), d0 = totalHp(D), lost = new Map<NationId, number>();
  if (!a0 || !d0) return { attackerLoss: a0 ? 0 : 1, defenderLoss: d0 ? 0 : 1, winChance: a0 ? 1 : 0, attackerWins: a0 > 0 };
  const m = cover(env);
  for (let i = 0; i < maxRounds; i++) {
    const pa = powerOf(ctx, A, 'attack', env), pd = powerOf(ctx, D, 'defense', env);
    applyDamage(pa, D, m, lost); applyDamage(pd, A, 1, lost);
    for (const L of [A, D]) for (let k = L.length - 1; k >= 0; k--) if (!L[k]!.units.length) L.splice(k, 1);
    if (!A.length || !D.length) break;
  }
  const la = 1 - totalHp(A) / a0, ld = 1 - totalHp(D) / d0;
  return { attackerLoss: la, defenderLoss: ld, winChance: Math.min(0.99, Math.max(0.01, 0.5 + (ld - la) * 0.75)), attackerWins: D.length === 0 && A.length > 0 };
}

/** Occupazione di una provincia ostile rimasta sguarnita sotto un'armata ferma (es. dopo una rivolta). */
export function standingChecks(ctx: Ctx, a: ArmyX): void {
  if (a.battleId || a.domain === 'air' || a.movement) return;
  const foes = hostilesNear(ctx, a, a.pos, a.domain === 'sea' || a.embarked ? CONTACT_SEA : CONTACT_LAND);
  if (foes.length) { engage(ctx, a, foes[0]!); return; }
  tryCapture(ctx, a);
  occupy(ctx, a);
}
