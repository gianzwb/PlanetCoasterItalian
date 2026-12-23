import { useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import type { ArmyView, CityStatic, CityView, NationId, NationStatic, ProvinceView, Relation } from '@gd/shared';
import { relationKey } from '@gd/shared';
import { liveTick, useGame } from '../../game/store.ts';

const media = (q: string) => { const m = window.matchMedia(q); return { sub: (f: () => void) => { m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, get: () => m.matches }; };
const wide = media('(min-width: 1024px) and (min-height: 480px)'), landscape = media('(min-width: 600px) and (max-height: 479px), (min-width: 700px) and (max-width: 1023px)'), roomy = media('(min-width: 1240px)');
/** desktop: pannelli agganciati ai lati · side: telefono orizzontale/tablet, pannello laterale compatto · sheet: foglio dal basso */
export type Layout = 'desktop' | 'side' | 'sheet';
export function useLayout(): Layout {
  const w = useSyncExternalStore(wide.sub, wide.get), l = useSyncExternalStore(landscape.sub, landscape.get);
  return w ? 'desktop' : l ? 'side' : 'sheet';
}
export const useRoomy = (): boolean => useSyncExternalStore(roomy.sub, roomy.get);
/** Tick frazionario aggiornato ogni `ms`: solo chi mostra orologi o barre si ridisegna. */
export function useLive(ms = 500): number {
  const [t, set] = useState(() => liveTick(useGame.getState()));
  useEffect(() => {
    const f = () => set(liveTick(useGame.getState()));
    f();
    const i = setInterval(f, ms), un = useGame.subscribe((a, b) => { if (a.speed !== b.speed || a.startDate !== b.startDate) f(); });
    return () => { clearInterval(i); un(); };
  }, [ms]);
  return t;
}
const PEACE: Relation = { war: false, treaties: [], opinion: 0, sinceTick: 0 };
export const relationWith = (relations: Record<string, Relation>, a: NationId | null, b: NationId): Relation => (a ? relations[relationKey(a, b)] : undefined) ?? PEACE;
export type Attitude = 'me' | 'war' | 'coalition' | 'ally' | 'neutral';
export function attitudeOf(s: Pick<ReturnType<typeof useGame.getState>, 'playerNationId' | 'relations' | 'nations'>, n: NationId): Attitude {
  const me = s.playerNationId;
  if (!me || n === me) return 'me';
  if (relationWith(s.relations, me, n).war) return 'war';
  const c = s.nations[me]?.coalitionId;
  if (c && s.nations[n]?.coalitionId === c) return 'coalition';
  return relationWith(s.relations, me, n).treaties.some((t) => t === 'rightOfWay' || t === 'intelSharing') ? 'ally' : 'neutral';
}
export const useAttitude = (n: NationId | null): Attitude => useGame((s) => (n ? attitudeOf(s, n) : 'neutral'));
export const useNation = (id: NationId | null | undefined): NationStatic | undefined => useGame((s) => (id ? s.nationById[id] : undefined));
export function useMyProvinces(): ProvinceView[] {
  const provinces = useGame((s) => s.provinces), me = useGame((s) => s.playerNationId);
  return useMemo(() => Object.values(provinces).filter((p) => p.owner === me), [provinces, me]);
}
export interface MyCity { c: CityView; st: CityStatic; p: ProvinceView }
export function useMyCities(): MyCity[] {
  const mine = useMyProvinces(), cities = useGame((s) => s.cities), by = useGame((s) => s.cityById), prov = useGame((s) => s.provinceById);
  return useMemo(() => mine.flatMap((p) => (prov[p.id]?.cityIds ?? []).flatMap((id) => { const c = cities[id], st = by[id]; return c && st ? [{ c, st, p }] : []; })), [mine, cities, by, prov]);
}
/** Città che possono produrre ma sono ferme. */
export const isIdle = (c: CityView): boolean => !c.production && !c.queue?.length && !c.construction && !!(c.buildings.army_base || c.buildings.air_base || c.buildings.naval_base);
export function useMyArmies(): ArmyView[] {
  const armies = useGame((s) => s.armies), me = useGame((s) => s.playerNationId);
  return useMemo(() => Object.values(armies).filter((a) => a.owner === me), [armies, me]);
}
