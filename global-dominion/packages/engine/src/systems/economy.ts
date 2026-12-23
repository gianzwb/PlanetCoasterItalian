import {
  BUILDING_EFFECTS as BE, BUILDING_UPKEEP, RESOURCE_IDS, TECHS, UNITS, UNIT_TYPE_IDS,
  type BuildingId, type NationId, type ProvinceId, type ResourceBundle, type ResourceId, type Resources,
} from '@gd/shared';
import type { Ctx, EngineSystem } from '../core/context.ts';
import { buildingLevel, emptyResources } from '../core/helpers.ts';
import type { WorldIndex } from '../core/worldIndex.ts';
import { clamp, memory, notify, ownedProvinces, resourceName } from './memory.ts';

/* ───────────── Potenziale statico di ogni provincia (derivato dal mondo, non salvato) ───────────── */
const RESOURCE_SCALE = [280, 560, 900, 1300]; // per rango della città principale, al giorno
const RURAL_PRIMARY = 1.35; // le province rurali vivono della loro risorsa: miniere, pozzi, campi
const TOWNS = 0.12; // ogni raddoppio del numero di città aggiunge questa quota di attività
const DEVELOPMENT = [1, 1.25, 1.1, 1, 0.85, 0.75]; // per fascia della nazione
/** Quota di risorse prodotte ovunque, oltre a quella principale: nessuno parte da zero assoluto. */
const BASELINE: Partial<Record<ResourceId, number>> = { food: 0.3, materials: 0.26, oil: 0.1, electronics: 0.08, rareEarths: 0.03 };
/**
 * Offerta mondiale desiderata, in rapporto alle entrate monetarie mondiali: ricavata dai consumi di eserciti e cantieri.
 * La geografia decide CHI produce cosa; questo livella QUANTO se ne produce in totale, qualunque sia la mappa.
 */
const SUPPLY: Partial<Record<ResourceId, number>> = { food: 0.31, materials: 0.47, oil: 0.285, electronics: 0.13, rareEarths: 0.043, manpower: 0.22 };
/** Numero di province su cui è tarato il gioco. */
const REFERENCE_PROVINCES = 1286;
/**
 * Finezza della mappa, 1 = quella di riferimento, 0,5 = province grandi la metà. Riporta alla stessa scala ciò che si conta
 * per provincia: depositi, rivolte, obiettivi di guerra. Denaro, uomini e risorse mondiali sono ripartiti, non sommati.
 */
export const grain = (world: WorldIndex): number => clamp(REFERENCE_PROVINCES / Math.max(1, world.data.provinces.length), 0.35, 1);
export const nationMoney = (gdp: number): number => Math.max(500, 6.2 * Math.sqrt(Math.max(0, gdp)));

const potentials = new WeakMap<WorldIndex, Map<ProvinceId, Resources>>();
export function potential(world: WorldIndex, id: ProvinceId): Resources {
  let m = potentials.get(world);
  if (!m) {
    m = new Map();
    const meanArea = world.data.provinces.reduce((a, p) => a + p.area, 0) / Math.max(1, world.data.provinces.length);
    for (const n of world.data.nations) {
      const ps = n.provinceIds.map((p) => world.province(p));
      const weight = ps.map((p) => Math.pow(Math.max(1000, p.population), 0.8) * (p.isCapital ? 1.4 : 1) * (1 + 0.15 * p.cityTier));
      const total = weight.reduce((a, b) => a + b, 0) || 1;
      const money = nationMoney(n.gdp);
      ps.forEach((p, i) => {
        // un territorio diviso in due non deve rendere il doppio: conta anche l'estensione
        const land = clamp(Math.pow(Math.max(1, p.area) / meanArea, 0.35), 0.6, 1.5), towns = 1 + TOWNS * Math.log2(Math.max(1, p.cityIds.length));
        const hub = RESOURCE_SCALE[p.cityTier]! * DEVELOPMENT[n.tier]!, scale = hub * land * towns * grain(world);
        const r = emptyResources();
        for (const k in BASELINE) r[k as ResourceId] += scale * BASELINE[k as ResourceId]!;
        r.money += (money * weight[i]!) / total;
        r.manpower += 45 * grain(world) + 65 * Math.pow(Math.max(0, p.population) / 1e6, 0.6);
        if (p.resource === 'money') r.money += hub * 0.9; // le piazze finanziarie sono poche e non dipendono dall'estensione
        else r[p.resource] += scale * (p.resource === 'manpower' ? 0.4 : 1) * (p.isCity ? 1 : RURAL_PRIMARY);
        m!.set(p.id, r);
      });
    }
    const total = emptyResources();
    for (const r of m.values()) add(total, r);
    for (const k in SUPPLY) {
      const f = clamp((SUPPLY[k as ResourceId]! * total.money) / Math.max(1, total[k as ResourceId]), 0.1, 3);
      for (const r of m.values()) r[k as ResourceId] *= f;
    }
    potentials.set(world, m);
  }
  return m.get(id)!;
}

/* ───────────── Produzione ───────────── */
const OCCUPIED_BASE = 0.45;
/** Quota di resa di una provincia occupata: cresce lentamente con il tempo e con la ricerca. */
export function occupationFactor(ctx: Ctx, id: ProvinceId): number {
  const p = ctx.state.provinces[id]!;
  if (ctx.world.province(id).nationId === p.owner) return 1;
  const daysHeld = p.capturedTick < 0 ? 0 : (ctx.state.tick - p.capturedTick) / 720;
  return Math.min(1, OCCUPIED_BASE + Math.min(0.25, daysHeld * 0.01) + (ctx.state.nations[p.owner]?.modifiers.occupiedOutput ?? 0));
}
function difficultyFactor(ctx: Ctx, n: NationId): number {
  const d = ctx.state.settings.difficulty;
  if (ctx.state.nations[n]?.human) return d === 'easy' ? 1.25 : 1;
  return d === 'easy' ? 0.85 : d === 'hard' ? 1.15 : 1;
}
/** Danni alle città di una provincia, pesati sugli abitanti; senza città valgono quelli del territorio. */
export function urbanDamage(ctx: Ctx, id: ProvinceId): number {
  let d = 0, w = 0;
  for (const c of ctx.world.province(id).cityIds) { const k = Math.max(1, ctx.world.city(c).population); d += ctx.state.cities[c]!.damage * k; w += k; }
  return w ? d / w : ctx.state.provinces[id]!.buildingDamage;
}
/** Produzione giornaliera attuale di una provincia. */
export function provinceOutput(ctx: Ctx, id: ProvinceId): ResourceBundle {
  const p = ctx.state.provinces[id];
  if (!p) return {};
  const base = potential(ctx.world, id), owner = ctx.state.nations[p.owner]!, primary = ctx.world.province(id).resource;
  const b = p.buildings, recruiting = buildingLevel(ctx, id, 'recruiting_office'), industry = (b.industry ?? 0) * (1 - 0.7 * p.buildingDamage);
  let k = (0.45 + 0.55 * clamp(p.morale / 75, 0, 1.2)) * occupationFactor(ctx, id) * (1 + BE.infrastructureOutput * (b.infrastructure ?? 0)) * difficultyFactor(ctx, p.owner);
  const rural = 1 - 0.4 * p.buildingDamage, urban = 1 - 0.2 * (p.buildingDamage + urbanDamage(ctx, id));
  for (const e of memory(ctx.state).effects) if (e.province === id && e.key === 'output') k *= 1 + e.value;
  const out: ResourceBundle = {};
  for (const r of RESOURCE_IDS) {
    let v = base[r] * k * (r === 'money' || r === 'manpower' || r === 'electronics' ? urban : rural) * (1 + (owner.modifiers[r] ?? 0)); // le città danno denaro, uomini ed elettronica
    if (r === primary) v *= 1 + BE.industryResource * industry;
    if (r === 'money') v *= 1 + BE.industryMoney * industry;
    if (r === 'manpower') v *= 1 + BE.recruitingManpower * recruiting;
    if (v >= 0.5) out[r] = Math.round(v);
  }
  return out;
}

/* ───────────── Bilancio nazionale ───────────── */
/** Partner commerciali in pace, per nazione. */
function tradePartners(ctx: Ctx): Record<NationId, number> {
  const s = ctx.state, out: Record<NationId, number> = {};
  for (const k in s.relations) if (s.relations[k]!.treaties.includes('tradeAgreement')) {
    const i = k.indexOf('|'), a = k.slice(0, i), b = k.slice(i + 1);
    if (s.nations[a]?.alive && s.nations[b]?.alive) { out[a] = (out[a] ?? 0) + 1; out[b] = (out[b] ?? 0) + 1; }
  }
  return out;
}
/** Maggiorazione delle entrate dovuta agli accordi commerciali, con rendimenti decrescenti (tetto 16% prima della ricerca). */
export const tradeBonus = (partners: number, techBonus = 0): number => 0.16 * (1 - Math.exp(-partners / 4)) * (1 + techBonus);
const add = (t: Resources, b: ResourceBundle, k = 1) => { for (const r in b) t[r as ResourceId] += (b[r as ResourceId] ?? 0) * k; };
/** Mantenimento giornaliero degli edifici di una provincia e delle sue città. */
export function buildingUpkeep(ctx: Ctx, id: ProvinceId): number {
  let m = 0;
  const sum = (b: Partial<Record<BuildingId, number>>) => { for (const k in b) m += BUILDING_UPKEEP[k as BuildingId] * (b[k as BuildingId] ?? 0); };
  sum(ctx.state.provinces[id]!.buildings);
  for (const c of ctx.world.province(id).cityIds) sum(ctx.state.cities[c]!.buildings);
  return m;
}
let peakCost: Resources | null = null;
/** Costo massimo di una unità per risorsa: i depositi devono sempre poterlo contenere. */
function maxUnitCost(): Resources {
  if (!peakCost) {
    peakCost = emptyResources();
    for (const t of UNIT_TYPE_IDS) for (const r of RESOURCE_IDS) peakCost[r] = Math.max(peakCost[r], (UNITS[t].cost[r] ?? 0) * (1 + 0.2 * (UNITS[t].levels.length - 1)));
  }
  return peakCost;
}
export function refreshModifiers(ctx: Ctx, n: NationId): void {
  const nat = ctx.state.nations[n]!, m: Record<string, number> = {};
  const put = (k: string, v: number) => { m[k] = Math.round(((m[k] ?? 0) + v) * 1e4) / 1e4; };
  for (const t of nat.techs) { const e = TECHS[t]?.effects; if (e) for (const k in e) put(k, e[k]!); }
  for (const e of memory(ctx.state).effects) if (e.nation === n && e.until > ctx.state.tick) put(e.key, e.value);
  if (nat.shortages.includes('food')) put('combat', -0.15);
  if (nat.shortages.includes('oil')) put('combat', -0.2);
  if (nat.shortages.includes('money')) put('combat', -0.1);
  nat.modifiers = m;
  nat.researchSlots = 2 + Math.round(m.researchSlots ?? 0);
}
export function refreshCapacity(ctx: Ctx, n: NationId): void {
  const s = ctx.state, nat = s.nations[n]!, own = ownedProvinces(s, n), peak = maxUnitCost();
  let industry = 0;
  for (const id of own) industry += s.provinces[id]!.buildings.industry ?? 0;
  const base = (9000 + 900 * own.length * grain(ctx.world) + 350 * industry) * (1 + (nat.modifiers.storage ?? 0));
  for (const r of RESOURCE_IDS) nat.capacity[r] = Math.round(Math.max(base * (r === 'money' ? 5 : r === 'manpower' ? 1.6 : r === 'rareEarths' ? 0.7 : 1), peak[r] * 1.5));
}
/** Aggiorna `income` ed `expenses` giornalieri di tutte le nazioni in un'unica passata. */
export function refreshBudgets(ctx: Ctx, only?: NationId): void {
  const s = ctx.state, wanted = (n: NationId) => s.nations[n]?.alive && (!only || n === only);
  for (const n in s.nations) if (!only || n === only) { s.nations[n]!.income = emptyResources(); s.nations[n]!.expenses = emptyResources(); }
  for (const id in s.provinces) {
    const o = s.provinces[id]!.owner;
    if (!wanted(o)) continue;
    add(s.nations[o]!.income, provinceOutput(ctx, id));
    s.nations[o]!.expenses.money += buildingUpkeep(ctx, id);
  }
  for (const id in s.armies) {
    const a = s.armies[id]!;
    if (!wanted(a.owner)) continue;
    const nat = s.nations[a.owner]!, k = 1 + (nat.modifiers.upkeep ?? 0);
    for (const u of a.units) add(nat.expenses, UNITS[u.type].upkeep, k * u.count);
  }
  for (const id in s.tradeDeals) {
    const d = s.tradeDeals[id]!;
    if (wanted(d.a)) { add(s.nations[d.a]!.expenses, d.terms.give); add(s.nations[d.a]!.income, d.terms.get); }
    if (wanted(d.b)) { add(s.nations[d.b]!.expenses, d.terms.get); add(s.nations[d.b]!.income, d.terms.give); }
  }
  const partners = tradePartners(ctx);
  for (const n in s.nations) if (wanted(n)) {
    const nat = s.nations[n]!;
    nat.income.money *= 1 + tradeBonus(partners[n] ?? 0, nat.modifiers.tradeBonus);
    for (const r of RESOURCE_IDS) { nat.income[r] = Math.round(nat.income[r]); nat.expenses[r] = Math.round(nat.expenses[r]); }
  }
}

const SHORTAGE_TEXT: Partial<Record<ResourceId, string>> = {
  money: 'Le casse sono vuote: cantieri e fabbriche rallentano, il morale cala.',
  food: 'I magazzini sono vuoti: la popolazione protesta e le truppe combattono peggio.',
  oil: 'Senza carburante mezzi, navi e aerei combattono molto peggio.',
};
/** Accredito orario: una frazione del bilancio giornaliero, senza scendere sotto zero né oltre la capienza. */
function accrue(ctx: Ctx, n: NationId, deals: Resources | undefined): void {
  const nat = ctx.state.nations[n]!;
  for (const r of RESOURCE_IDS) {
    // gli scambi giornalieri sono regolati a parte dalla diplomazia
    const net = nat.income[r] - nat.expenses[r] - (deals?.[r] ?? 0);
    const before = nat.resources[r], delta = net / 24;
    let v = before + delta;
    if (delta > 0 && v > nat.capacity[r]) v = Math.max(before, nat.capacity[r]);
    const short = v <= 0 && net < 0;
    nat.resources[r] = Math.max(0, Math.round(v * 100) / 100);
    const listed = nat.shortages.includes(r);
    if (short && !listed) {
      nat.shortages.push(r);
      notify(ctx, [n], { type: 'shortage', severity: 'danger', title: `Carenza di ${resourceName(r)}`, body: SHORTAGE_TEXT[r] ?? 'Il fabbisogno supera scorte e produzione.', data: { resource: r } });
    } else if (listed && (net >= 0 || v > -net / 4)) nat.shortages = nat.shortages.filter((x) => x !== r);
  }
}
/** Saldo giornaliero degli scambi concordati, per nazione. */
function dealBalances(ctx: Ctx): Record<NationId, Resources> {
  const out: Record<NationId, Resources> = {};
  for (const id in ctx.state.tradeDeals) {
    const { a, b, terms } = ctx.state.tradeDeals[id]!, x = (out[a] ??= emptyResources()), y = (out[b] ??= emptyResources());
    add(x, terms.get); add(x, terms.give, -1); add(y, terms.give); add(y, terms.get, -1);
  }
  return out;
}
/** Rallentamento di cantieri e fabbriche in crisi (0 = nessuno). */
export const slowdown = (nat: { shortages: string[] }): number =>
  (nat.shortages.includes('money') ? 0.5 : 0) + (nat.shortages.includes('oil') ? 0.15 : 0) + (nat.shortages.includes('food') ? 0.15 : 0);

export const economySystem: EngineSystem = {
  id: 'economy',
  hourly(ctx) {
    const s = ctx.state, mem = memory(s);
    if (mem.effects.some((e) => e.until <= s.tick)) mem.effects = mem.effects.filter((e) => e.until > s.tick);
    for (const n in s.nations) if (s.nations[n]!.alive) { refreshModifiers(ctx, n); refreshCapacity(ctx, n); }
    refreshBudgets(ctx);
    const deals = dealBalances(ctx);
    for (const n in s.nations) if (s.nations[n]!.alive) accrue(ctx, n, deals[n]);
  },
};
