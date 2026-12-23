import {
  RESOURCE_IDS, UNITS, relationKey, type BuildingId, type Coalition, type GameState, type NationId, type ProvinceId, type Relation, type ResourceBundle, type Resources, type TreatyType, type UnitTypeId,
} from '@gd/shared';
import type { Ctx } from './context.ts';

/* ── Relazioni ── */
const PEACE: Relation = Object.freeze({ war: false, treaties: [], opinion: 0, sinceTick: 0 }) as Relation;
export const getRelation = (s: GameState, a: NationId, b: NationId): Relation => s.relations[relationKey(a, b)] ?? PEACE;
/** Relazione modificabile (la crea se manca). */
export const editRelation = (s: GameState, a: NationId, b: NationId): Relation =>
  (s.relations[relationKey(a, b)] ??= { war: false, treaties: [], opinion: 0, sinceTick: s.tick });
export const isAtWar = (s: GameState, a: NationId, b: NationId): boolean => a !== b && getRelation(s, a, b).war;
export const hasTreaty = (s: GameState, a: NationId, b: NationId, t: TreatyType): boolean => getRelation(s, a, b).treaties.includes(t);
export const coalitionOf = (s: GameState, id: NationId): Coalition | null => {
  for (const k in s.coalitions) if (s.coalitions[k]!.members.includes(id)) return s.coalitions[k]!;
  return null;
};
export const areAllied = (s: GameState, a: NationId, b: NationId): boolean => a === b || !!coalitionOf(s, a)?.members.includes(b);
/** Può attraversare il territorio senza dichiarare guerra? */
export const canEnter = (s: GameState, mover: NationId, owner: NationId): boolean =>
  areAllied(s, mover, owner) || isAtWar(s, mover, owner) || hasTreaty(s, mover, owner, 'rightOfWay');
export const sharesIntel = (s: GameState, a: NationId, b: NationId): boolean => areAllied(s, a, b) || hasTreaty(s, a, b, 'intelSharing');
export const enemiesOf = (s: GameState, id: NationId): NationId[] => {
  const out: NationId[] = [];
  for (const k in s.relations) if (s.relations[k]!.war) {
    const [a, b] = k.split('|') as [string, string];
    if (a === id) out.push(b); else if (b === id) out.push(a);
  }
  return out;
};

/* ── Risorse ── */
export const emptyResources = (): Resources => ({ money: 0, food: 0, oil: 0, materials: 0, electronics: 0, rareEarths: 0, manpower: 0 });
export const canAfford = (r: Resources, cost: ResourceBundle): boolean => RESOURCE_IDS.every((k) => r[k] >= (cost[k] ?? 0));
export const missingResources = (r: Resources, cost: ResourceBundle) => RESOURCE_IDS.filter((k) => r[k] < (cost[k] ?? 0));
export const pay = (r: Resources, cost: ResourceBundle): void => { for (const k of RESOURCE_IDS) r[k] -= cost[k] ?? 0; };
export const refund = (r: Resources, cost: ResourceBundle, ratio = 1): void => { for (const k of RESOURCE_IDS) r[k] += (cost[k] ?? 0) * ratio; };

/* ── Nazioni, province, ricerca ── */
export const provincesOf = (s: GameState, id: NationId): ProvinceId[] => {
  const out: ProvinceId[] = [];
  for (const k in s.provinces) if (s.provinces[k]!.owner === id) out.push(k);
  return out;
};
/** Livello più alto ricercato per un tipo di unità; 0 = non disponibile. */
export function unitLevel(s: GameState, nation: NationId, type: UnitTypeId): number {
  const techs = s.nations[nation]?.techs ?? [];
  for (let l = UNITS[type].levels.length; l >= 1; l--) if (techs.includes(`unit:${type}:${l}`)) return l;
  return 0;
}

/** Livello di un edificio nella provincia: territorio o, per gli edifici urbani, la città che ne ha il livello più alto. */
export function buildingLevel(ctx: Pick<Ctx, 'world' | 'state'>, id: ProvinceId, b: BuildingId): number {
  let l = ctx.state.provinces[id]?.buildings[b] ?? 0;
  for (const c of ctx.world.provinces.get(id)?.cityIds ?? []) l = Math.max(l, ctx.state.cities[c]?.buildings[b] ?? 0);
  return l;
}
/** Cambia proprietario e avvisa tutti i sistemi. Unico punto autorizzato a modificare `owner`. */
export function captureProvince(ctx: Ctx, provinceId: ProvinceId, to: NationId): void {
  const p = ctx.state.provinces[provinceId];
  if (!p || p.owner === to) return;
  const from = p.owner;
  p.owner = to;
  p.capturedTick = ctx.state.tick;
  p.construction = null;
  for (const c of ctx.world.province(provinceId).cityIds) { const x = ctx.state.cities[c]!; x.construction = null; x.production = null; x.queue = []; }
  for (const s of ctx.systems) s.onProvinceCaptured?.(ctx, provinceId, from, to);
  if (ctx.state.nations[from]?.alive && !provincesOf(ctx.state, from).length) {
    ctx.state.nations[from]!.alive = false;
    for (const s of ctx.systems) s.onNationDefeated?.(ctx, from, to);
  }
}
