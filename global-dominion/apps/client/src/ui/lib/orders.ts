// Testi e calcoli su ordini, rotte e volo: usati da scheda armata, suggerimenti, editor di rotte.
import { TICKS_PER_HOUR, haversineKm, unitStats, type AirPhase, type AirSpec, type ArmyView, type LngLat, type ProvinceId, type RoutePoint } from '@gd/shared';
import { mapApi } from '../../map/mapApi.ts';
import type { GameStore } from '../../game/store.ts';
import { duration, num, plural } from './format.ts';

type Names = Pick<GameStore, 'armies' | 'provinceById' | 'cityById' | 'nationById' | 'provinces'>;
const deg = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** «41,90° N 12,50° E» */
export const coords = ([lng, lat]: LngLat): string => `${deg.format(Math.abs(lat))}° ${lat < 0 ? 'S' : 'N'} ${deg.format(Math.abs(lng))}° ${lng < 0 ? 'O' : 'E'}`;
const provinceAt = (p: LngLat): ProvinceId | null => (mapApi as { provinceAt?(p: LngLat): ProvinceId | null }).provinceAt?.(p) ?? null;
/** Nome di una tappa: città o etichetta; altrimenti la provincia, con le coordinate a parte. */
export function pointName(s: Names, p: RoutePoint): { name: string; at?: string } {
  const label = (p.cityId && s.cityById[p.cityId]?.name) ?? p.label;
  if (p.cityId && label) return { name: label };
  const id = provinceAt(p.pos), name = label ?? (id ? s.provinceById[id]?.name : undefined);
  return name ? { name, at: coords(p.pos) } : { name: coords(p.pos) };
}
export const pointLabel = (s: Names, p: RoutePoint): string => pointName(s, p).name;

export const PHASE: Record<AirPhase, string> = { ready: 'Pronto', refuelling: 'Rifornimento', preparing: 'Preparazione', takeoff: 'Decollo', cruise: 'In crociera', station: 'In zona', approach: 'Avvicinamento', landing: 'Atterraggio' };
export const onGround = (p: AirPhase): boolean => p === 'ready' || p === 'refuelling' || p === 'preparing';
/** Tick mancanti alla fine della fase, se ha una scadenza nota. */
/** In circuito d'attesa l'arrivo è solo la virata successiva: non va mostrato come una scadenza. */
export const loitering = (a: ArmyView): boolean => a.air?.phase === 'station';
export const phaseLeft = (a: ArmyView, now: number): number | null => (!a.air ? null : a.air.phase === 'refuelling' || a.air.phase === 'preparing' ? Math.max(0, a.air.readyTick - now) : a.motion && !loitering(a) ? Math.max(0, a.motion.arrivalTick - now) : null);
/** Scheda di volo del reparto: la comanda il velivolo più limitato. */
export function flightSpec(a: ArmyView): (AirSpec & { radius: number }) | null {
  let out: (AirSpec & { radius: number }) | null = null;
  for (const u of a.units) {
    const s = unitStats(u.type, u.level), f = s.air;
    if (!f) continue;
    out = !out ? { ...f, oilPerHour: f.oilPerHour * u.count, radius: s.autonomy } : {
      cruise: Math.min(out.cruise, f.cruise), max: Math.min(out.max, f.max), rangeKm: Math.min(out.rangeKm, f.rangeKm), oilPerHour: out.oilPerHour + f.oilPerHour * u.count,
      refuelMinutes: Math.max(out.refuelMinutes, f.refuelMinutes), prepMinutes: Math.max(out.prepMinutes, f.prepMinutes), turnRadiusKm: Math.max(out.turnRadiusKm, f.turnRadiusKm), radius: Math.min(out.radius, s.autonomy),
    };
  }
  return out;
}
export const minutes = (m: number): string => duration(m / 60);

/** Luogo in cui si trova un punto: città vicina o provincia. */
export function placeOf(s: Names, pos: LngLat, id: ProvinceId | null): string | undefined {
  const p = id ? s.provinceById[id] : undefined;
  if (!p) return undefined;
  const c = p.cityIds.map((x) => s.cityById[x]).find((x) => x && haversineKm(x.pos, pos) < 12);
  return c?.name ?? (haversineKm(p.center, pos) < 8 ? p.cityName : p.name);
}
const TO_ARMY = (s: Names, id: string): string => { const a = s.armies[id]; return a ? (a.name || `armata di ${s.nationById[a.owner]?.name ?? 'nazione ignota'}`) : 'armata non più in vista'; };
/** Descrizione dell'ordine in corso, una frase. */
export function orderText(s: Names, a: ArmyView, now: number): string {
  const o = a.order, r = a.route, end = a.motion?.points.at(-1);
  if (r?.status === 'blocked') return 'Rotta bloccata';
  if (r?.status === 'paused' && !a.motion) return 'Rotta in pausa';
  if (r?.status === 'active' && r.points[r.next]) return `Segue la rotta verso ${pointLabel(s, r.points[r.next]!)}`;
  switch (o.kind) {
    case 'move': return end ? `Va verso ${placeOf(s, end, provinceAt(end)) ?? coords(end)}` : 'In movimento';
    case 'attackArmy': return `Attacca ${TO_ARMY(s, o.targetId)}`;
    case 'attackProvince': return `Attacca ${s.provinceById[o.provinceId]?.name ?? 'la provincia'}`;
    case 'defend': { const h = Math.floor((now - o.since) / TICKS_PER_HOUR); return h < 1 ? 'Si sta trincerando' : `Trincerata da ${plural(h, 'ora', 'ore')}`; }
    case 'join': return `Raggiunge ${TO_ARMY(s, o.targetId)} per unirsi`;
    case 'retreat': return 'Ripiega verso una posizione sicura';
    case 'patrol': return `Pattuglia un’area di ${num(o.radiusKm)} km`;
    case 'strike': return o.targetId ? `Colpisce ${TO_ARMY(s, o.targetId)}` : `Colpisce ${(o.provinceId && s.provinceById[o.provinceId]?.name) ?? 'il bersaglio'}`;
    case 'return': return 'Rientra alla base';
    default: return a.motion ? 'In movimento' : 'Nessun ordine';
  }
}
export const routeText = (r: NonNullable<ArmyView['route']>): string => `Tappa ${Math.min(r.next + 1, r.points.length)} di ${r.points.length}`;
