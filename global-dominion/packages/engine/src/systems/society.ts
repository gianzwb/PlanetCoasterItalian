import { RESOURCE_IDS, type NationId, type ProvinceId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../core/context.ts';
import { buildingLevel, captureProvince, emptyResources } from '../core/helpers.ts';
import { moraleShift } from './diplomacy.ts';
import { grain } from './economy.ts';
import { foesOf, bundleText, clamp, isHuman, memory, notify, ownedProvinces } from './memory.ts';
import { Names } from './text.ts';

const STEP = 180; // il morale si aggiorna ogni 6 ore
const BASE_MORALE = 75;
/** Province con truppe di terra ferme del proprietario. */
export function garrisoned(ctx: Ctx): Set<ProvinceId> {
  const out = new Set<ProvinceId>();
  for (const id in ctx.state.armies) {
    const a = ctx.state.armies[id]!;
    if (a.domain === 'land' && !a.movement && a.provinceId && ctx.state.provinces[a.provinceId]?.owner === a.owner) out.add(a.provinceId);
  }
  return out;
}
/** Componente nazionale del morale, uguale per tutte le province. */
export function nationalMorale(ctx: Ctx, n: NationId): number {
  const s = ctx.state, nat = s.nations[n]!, sh = nat.shortages;
  let m = nat.modifiers.morale ?? 0;
  m -= Math.min(12, foesOf(s, n).length * 3);
  m -= (sh.includes('food') ? 14 : 0) + (sh.includes('money') ? 9 : 0) + (sh.includes('oil') ? 4 : 0) + (sh.includes('electronics') || sh.includes('materials') ? 2 : 0);
  if (s.provinces[nat.capitalProvinceId]?.owner !== n) m -= 10;
  return m;
}
export function moraleTarget(ctx: Ctx, id: ProvinceId, national: number, garrison: boolean): number {
  const p = ctx.state.provinces[id]!, st = ctx.world.province(id), b = p.buildings;
  let t = BASE_MORALE + national + (id === ctx.state.nations[p.owner]!.capitalProvinceId ? 7 : 0) + 2 * buildingLevel(ctx, id, 'hospital') + (b.infrastructure ?? 0) - 15 * p.buildingDamage;
  if (st.nationId !== p.owner) {
    const held = p.capturedTick < 0 ? 99 : (ctx.state.tick - p.capturedTick) / 720;
    t -= 34 * (1 - Math.min(0.85, held / 30));
    if (garrison) t += 12;
  }
  return clamp(t, 0, 100);
}
function updateMorale(ctx: Ctx): void {
  const s = ctx.state, held = garrisoned(ctx), sum: Record<NationId, [number, number]> = {}, nat: Record<NationId, number> = {};
  for (const n in s.nations) if (s.nations[n]!.alive) nat[n] = nationalMorale(ctx, n);
  for (const id in s.provinces) {
    const p = s.provinces[id]!, d = moraleTarget(ctx, id, nat[p.owner] ?? 0, held.has(id)) - p.morale;
    p.morale = Math.round(clamp(p.morale + clamp(d * 0.07, -2.5, 2), 0, 100) * 100) / 100;
    const t = (sum[p.owner] ??= [0, 0]); t[0] += p.morale; t[1]++;
  }
  for (const n in sum) s.nations[n]!.morale = Math.round((sum[n]![0] / sum[n]![1]) * 100) / 100;
}

/* ───────────── Rivolte ───────────── */
const RIOT_MORALE = 32;
export function uprisings(ctx: Ctx): void {
  const s = ctx.state, held = garrisoned(ctx), N = new Names(ctx), m = memory(s), rate = grain(ctx.world);
  for (const id of Object.keys(s.provinces)) {
    const p = s.provinces[id]!, st = ctx.world.province(id), foreign = st.nationId !== p.owner, limit = foreign ? RIOT_MORALE : 12;
    if (p.morale >= limit || (p.capturedTick >= 0 && s.tick - p.capturedTick < 720)) continue;
    const guard = held.has(id), owner = p.owner;
    const chance = clamp((limit - p.morale) / 90, 0.02, 0.3) * (guard ? 0.35 : 1) * rate * Math.max(0.2, 1 + (s.nations[owner]!.modifiers.uprising ?? 0));
    if (ctx.rng() >= chance) continue;
    const freed = foreign && !guard && !!s.nations[st.nationId]?.alive;
    m.day.uprisings.push({ province: id, owner, freed });
    if (freed) {
      m.revolt = id;
      captureProvince(ctx, id, st.nationId);
      delete m.revolt;
      s.provinces[id]!.morale = 60;
    } else {
      p.buildingDamage = Math.min(1, p.buildingDamage + 0.12);
      if (p.construction) p.construction.endTick += 180;
      for (const c of st.cityIds) { const x = s.cities[c]!; x.damage = Math.min(1, x.damage + 0.12); if (x.construction) x.construction.endTick += 180; if (x.production) x.production.endTick += 180; }
      p.morale = Math.min(100, p.morale + (guard ? 14 : 8));
    }
    notify(ctx, [owner, st.nationId], {
      type: 'uprising', severity: 'danger', provinceId: id, pos: st.center, data: { freed },
      title: freed ? `${st.cityName} insorge e torna ${N.a(st.nationId)}` : `Rivolta a ${st.cityName}`,
      body: freed ? `Nessuna guarnigione presidiava ${st.isCity ? 'la città' : 'la zona'}.` : guard ? 'La guarnigione ha ripreso il controllo, ma i danni agli impianti sono seri.' : 'Scontri e incendi hanno danneggiato gli impianti.',
    });
  }
}

/* ───────────── Conquista ───────────── */
export function victoryPointsOf(ctx: Ctx, n: NationId): number {
  let v = 0;
  for (const id of ownedProvinces(ctx.state, n)) v += ctx.world.province(id).victoryPoints;
  return v;
}
function loot(ctx: Ctx, id: ProvinceId, from: NationId, to: NationId, wasCapital: boolean): void {
  const s = ctx.state, a = s.nations[from]!, b = s.nations[to]!, vp = Math.max(1, ctx.world.province(id).victoryPoints), left = victoryPointsOf(ctx, from);
  const share = Math.min(0.5, (0.45 * vp) / (left + vp) + (wasCapital ? 0.15 : 0)), gain: Record<string, number> = {};
  for (const r of RESOURCE_IDS) {
    if (r === 'manpower') continue;
    const lost = Math.floor(a.resources[r] * share), taken = Math.floor(Math.min(lost * 0.7, Math.max(0, b.capacity[r] - b.resources[r]))); // il resto va distrutto
    a.resources[r] -= lost;
    b.resources[r] += taken;
    if (taken > 0) gain[r] = taken;
  }
  if (Object.keys(gain).length) notify(ctx, [to], { type: 'marketTrade', severity: 'good', title: `Bottino a ${ctx.world.province(id).cityName}`, body: `${bundleText(gain)}.`, provinceId: id, data: { side: 'loot' } });
}
function relocateCapital(ctx: Ctx, n: NationId): void {
  const s = ctx.state, st = ctx.world.nation(n), N = new Names(ctx);
  const best = [...ownedProvinces(s, n)].map((id) => ctx.world.province(id))
    .sort((a, b) => Number(b.nationId === n) - Number(a.nationId === n) || Number(b.isCity) - Number(a.isCity) || b.victoryPoints - a.victoryPoints || b.population - a.population || (a.id < b.id ? -1 : 1))[0];
  if (!best) return;
  s.nations[n]!.capitalProvinceId = best.id;
  notify(ctx, [n], { type: 'randomEvent', severity: 'danger', title: 'La capitale è caduta', body: `Il governo ${N.di(n)} si trasferisce a ${best.cityName}. Il morale crolla in tutto il Paese.`, provinceId: st.capitalProvinceId, pos: best.center });
}
function onCaptured(ctx: Ctx, id: ProvinceId, from: NationId, to: NationId): void {
  const s = ctx.state, m = memory(s), p = s.provinces[id]!, st = ctx.world.province(id), revolt = m.revolt === id;
  s.nations[from]!.victoryPoints = victoryPointsOf(ctx, from);
  s.nations[to]!.victoryPoints = victoryPointsOf(ctx, to);
  if (!revolt) m.day.captures.push({ province: id, from, to });
  const wasCapital = s.nations[from]!.capitalProvinceId === id;
  if (!revolt) loot(ctx, id, from, to, wasCapital);
  const settled = st.nationId === to ? Math.max(60, p.morale) : clamp(p.morale * 0.45, 15, 40);
  if (wasCapital) {
    moraleShift(ctx, from, -12);
    moraleShift(ctx, to, 5);
    relocateCapital(ctx, from);
  } else if (st.nationId === from) moraleShift(ctx, from, -grain(ctx.world));
  if (ctx.world.nation(to).capitalProvinceId === id && s.nations[to]!.capitalProvinceId !== id) { // la capitale storica è stata liberata
    s.nations[to]!.capitalProvinceId = id;
    moraleShift(ctx, to, 8);
  }
  p.morale = settled; // per ultimo: gli scossoni nazionali non riguardano chi ha appena cambiato bandiera
}

/* ───────────── Esito della partita ───────────── */
function finish(ctx: Ctx, winners: NationId[], reason: string): void {
  const s = ctx.state, kind = winners.includes(s.playerNationId) ? 'victory' : 'defeat';
  s.outcome = { kind, winners, tick: s.tick, reason };
  ctx.emit({ type: 'gameOver', audience: [], severity: kind === 'victory' ? 'good' : 'danger', title: kind === 'victory' ? 'Vittoria' : 'Sconfitta', body: reason, data: { kind } });
}
export function checkOutcome(ctx: Ctx): void {
  const s = ctx.state, goal = s.settings.victoryGoal, N = new Names(ctx);
  if (s.outcome || goal <= 0) return;
  const alive = Object.keys(s.nations).filter((n) => s.nations[n]!.alive);
  // con più umani al tavolo la partita prosegue finché ne resta uno
  if (s.humanNations.every((n) => !s.nations[n]?.alive)) return finish(ctx, [], `${N.The(s.playerNationId)} non ${N.verb(s.playerNationId, 'controlla', 'controllano')} più alcuna provincia.`);
  let best: { ns: NationId[]; ratio: number; reason: string } | null = null;
  for (const n of alive) {
    const vp = s.nations[n]!.victoryPoints, ratio = vp / goal;
    if (ratio >= 1 && (!best || ratio > best.ratio)) best = { ns: [n], ratio, reason: `${N.The(n)} ${N.verb(n, 'raggiunge', 'raggiungono')} ${vp} punti vittoria e ${N.verb(n, 'impone', 'impongono')} la propria egemonia sul mondo.` };
  }
  for (const id in s.coalitions) {
    const c = s.coalitions[id]!, vp = c.members.reduce((a, n) => a + (s.nations[n]?.victoryPoints ?? 0), 0), ratio = vp / (goal * 1.3);
    if (c.members.length > 1 && ratio >= 1 && (!best || ratio > best.ratio)) best = { ns: [...c.members], ratio, reason: `La coalizione «${c.name}» raggiunge ${vp} punti vittoria e detta le condizioni della pace mondiale.` };
  }
  if (best) return finish(ctx, best.ns, best.reason);
  if (alive.length === 1) finish(ctx, alive, `${N.The(alive[0]!)} ${N.verb(alive[0]!, 'è l’unica nazione rimasta', 'sono l’unica nazione rimasta')}.`);
}

export const societySystem: EngineSystem = {
  id: 'society',
  tick(ctx) { if (ctx.state.tick % STEP === 0) updateMorale(ctx); },
  hourly(ctx) {
    const s = ctx.state;
    for (const id of Object.keys(s.armies)) if (!s.nations[s.armies[id]!.owner]?.alive) { // residui di nazioni sconfitte
      for (const b in s.battles) { const x = s.battles[b]!; x.attackers = x.attackers.filter((a) => a !== id); x.defenders = x.defenders.filter((a) => a !== id); }
      delete s.armies[id];
    }
    checkOutcome(ctx);
  },
  daily: uprisings,
  onProvinceCaptured: onCaptured,
  onNationDefeated(ctx, n, by) {
    const s = ctx.state, nat = s.nations[n]!, N = new Names(ctx), m = memory(s);
    Object.assign(nat, { resources: emptyResources(), income: emptyResources(), expenses: emptyResources(), research: [], shortages: [], victoryPoints: 0, morale: 0 });
    m.day.defeats.push({ nation: n, by });
    m.effects = m.effects.filter((e) => e.nation !== n);
    ctx.emit({
      type: 'nationDefeated', audience: [], severity: isHuman(s, n) ? 'danger' : by && isHuman(s, by) ? 'good' : 'warning', title: `${N.The(n)} ${N.verb(n, 'capitola', 'capitolano')}`,
      body: by ? `L’ultima provincia è ora sotto il controllo ${N.di(by)}.` : undefined, pos: ctx.world.nation(n).center, data: { nation: n, by: by ?? '' },
    });
    if (isHuman(s, n)) checkOutcome(ctx);
  },
};
