import type { ArmyId, CityId, LngLat, MoveTarget, ProvinceId, RoutePoint } from '@gd/shared';
import { useGame, type GameStore, type RouteDraft } from './store.ts';

/** Ciò che si trova sotto il puntatore. `cityId` è già risolto con priorità sulla provincia (area di tocco indipendente dalla grafica). */
export interface MapHit { pos: LngLat; point: [number, number]; provinceId: ProvinceId | null; cityId: CityId | null; armyIds: ArmyId[]; additive: boolean }

/** Movimento libero: la città se la si tocca, altrimenti la coordinata esatta. Un attacco senza bersaglio preciso punta alla provincia. */
const targetOf = (hit: MapHit, own: readonly ArmyId[], attack: boolean): MoveTarget => {
  const s = useGame.getState(), enemy = hit.armyIds.find((id) => !own.includes(id) && s.armies[id]?.owner !== s.playerNationId);
  if (enemy && s.armies[enemy]?.intel !== 'stale') return { armyId: enemy };
  if (hit.cityId) return { cityId: hit.cityId };
  return attack && hit.provinceId ? { provinceId: hit.provinceId } : { pos: hit.pos };
};

/** Unico punto in cui un tocco sulla mappa diventa selezione o ordine. Chiamato da MapView. */
export async function handleMapClick(hit: MapHit): Promise<void> {
  const s = useGame.getState();
  if (s.phase !== 'playing') return;
  if (s.mapMode === 'route' && s.draft) { addWaypoint(hit.pos, hit.cityId); return; }
  if (s.mapMode !== 'select' && s.selectedArmyIds.length) {
    const armyIds = s.selectedArmyIds;
    if (s.mapMode === 'patrol') { if ((await s.command({ type: 'patrol', armyIds, pos: hit.pos })).ok) s.setMapMode('select'); return; }
    if (s.mapMode === 'group') {
      const other = hit.armyIds.find((id) => !armyIds.includes(id) && s.armies[id]?.owner === s.playerNationId);
      if (!other) { s.toast({ severity: 'info', title: 'Tocca una tua armata a cui unirti' }); return; }
      if ((await s.command({ type: 'merge', armyIds: [other, ...armyIds] })).ok) s.setMapMode('select');
      return;
    }
    const attack = s.mapMode === 'attack', target = targetOf(hit, armyIds, attack);
    const p = await s.query({ type: 'previewMove', armyIds, target, attack });
    if (p.willDeclareWarOn) { s.setPreview({ ...p, attack }); pendingOrder = { armyIds, target, attack }; return; } // l'interfaccia chiede conferma
    const r = await s.command({ type: attack ? 'attack' : 'move', armyIds, target });
    if (r.ok) { s.setMapMode('select'); if (p.warning) s.toast({ severity: 'warning', title: p.warning }); }
    return;
  }
  if (hit.armyIds.length) {
    // tocchi ripetuti sullo stesso gruppo: scorre le armate sovrapposte
    const i = s.selectedArmyIds.length === 1 ? hit.armyIds.indexOf(s.selectedArmyIds[0]!) : -1;
    return s.selectArmies([hit.armyIds[(i + 1) % hit.armyIds.length]!], hit.additive);
  }
  // la città ha la precedenza; un secondo tocco sulla città già selezionata passa alla sua provincia
  if (hit.cityId && hit.cityId !== s.selectedCityId) return s.selectCity(hit.cityId);
  if (hit.provinceId) return hit.provinceId === s.selectedProvinceId ? s.clearSelection() : s.selectProvince(hit.provinceId);
  s.clearSelection();
}
let pendingOrder: { armyIds: ArmyId[]; target: MoveTarget; attack: boolean } | null = null;
/** Conferma l'ordine in sospeso che comporta una dichiarazione di guerra (preview.willDeclareWarOn). */
export async function confirmPendingOrder(accept: boolean): Promise<void> {
  const s = useGame.getState(), o = pendingOrder, foe = s.preview?.willDeclareWarOn;
  pendingOrder = null; s.setPreview(null);
  if (!accept || !o || !foe) return;
  if (!(await s.command({ type: 'declareWar', target: foe })).ok) return;
  if ((await s.command({ type: o.attack ? 'attack' : 'move', armyIds: o.armyIds, target: o.target })).ok) s.setMapMode('select');
}

let hoverSeq = 0, hoverAt = 0;
/** Passaggio del mouse (desktop): suggerimento in selezione, anteprima del percorso in modalità ordine. */
export async function handleMapHover(hit: MapHit | null): Promise<void> {
  const s = useGame.getState();
  if (s.phase !== 'playing') return;
  if (s.mapMode === 'select') {
    if (!hit) return s.setHover(null);
    const [x, y] = hit.point, a = hit.armyIds[0];
    const h = a ? { kind: 'army' as const, id: a, x, y } : hit.cityId ? { kind: 'city' as const, id: hit.cityId, x, y } : hit.provinceId ? { kind: 'province' as const, id: hit.provinceId, x, y } : null;
    const o = s.hover;
    if (o && h && o.kind === h.kind && o.id === h.id && Math.abs(o.x - x) + Math.abs(o.y - y) < 4) return;
    return s.setHover(h);
  }
  if ((s.mapMode !== 'move' && s.mapMode !== 'attack') || !s.selectedArmyIds.length || (s.preview?.willDeclareWarOn && pendingOrder)) return;
  if (!hit) { s.setPreview(null); return; }
  const now = performance.now();
  if (now - hoverAt < 120) return;
  hoverAt = now;
  const n = ++hoverSeq, attack = s.mapMode === 'attack', armyIds = s.selectedArmyIds;
  const p = await s.query({ type: 'previewMove', armyIds, target: targetOf(hit, armyIds, attack), attack });
  const t = useGame.getState();
  if (n !== hoverSeq || t.mapMode === 'select' || pendingOrder) return;
  t.setPreview({ ...p, willDeclareWarOn: undefined, attack }); // la conferma di guerra compare solo al clic
}

/* ───────────── Editor di rotte ───────────── */
/** Apre l'editor per le armate selezionate: nuova rotta, rotta salvata (`from`) o modifica di quella in corso. */
export function openRouteEditor(armyIds: ArmyId[], from?: { points: RoutePoint[]; loop: boolean; name: string }): void {
  const s = useGame.getState(), cur = armyIds.length === 1 && !from ? s.armies[armyIds[0]!]?.route : null;
  s.setMapMode('route');
  s.setDraft({
    armyIds, points: (from ?? cur)?.points.map((p) => ({ ...p })) ?? [], next: cur?.next ?? 0, editing: !!cur, loop: (from ?? cur)?.loop ?? false, name: from?.name ?? cur?.name ?? '', selected: null, preview: null,
  });
  void previewDraft();
}
export const closeRouteEditor = (): void => useGame.getState().setMapMode('select');
let draftSeq = 0;
async function previewDraft(): Promise<void> {
  const s = useGame.getState(), d = s.draft, n = ++draftSeq;
  if (!d || !d.armyIds.length || d.points.length <= d.next) return;
  const preview = await s.query({ type: 'previewRoute', armyIds: d.armyIds, points: d.points.slice(d.next), loop: d.loop });
  const t = useGame.getState();
  if (n === draftSeq && t.draft) t.setDraft({ ...t.draft, preview });
}
const edit = (f: (d: RouteDraft) => Partial<RouteDraft> | null, refresh = true): void => {
  const s = useGame.getState();
  const patch = s.draft && f(s.draft);
  if (!s.draft || !patch) return;
  s.setDraft({ ...s.draft, ...patch, ...(refresh ? { preview: null } : {}) });
  if (refresh) void previewDraft();
};
const pointAt = (s: GameStore, pos: LngLat, cityId: CityId | null): RoutePoint => {
  const c = cityId ? s.cityById[cityId] : undefined;
  return c ? { pos: c.pos, cityId: c.id, label: c.name } : { pos };
};
/** Aggiunge una tappa in coda, o dopo quella evidenziata. */
export const addWaypoint = (pos: LngLat, cityId: CityId | null = null): void => edit((d) => {
  if (d.points.length >= 30) { useGame.getState().toast({ severity: 'warning', title: 'Una rotta può avere al massimo 30 tappe' }); return null; }
  const at = d.selected === null ? d.points.length : d.selected + 1, points = [...d.points];
  points.splice(at, 0, pointAt(useGame.getState(), pos, cityId));
  return { points, selected: d.selected === null ? null : at };
});
export const moveWaypoint = (i: number, pos: LngLat, cityId: CityId | null = null): void => edit((d) => (i < d.next || i >= d.points.length ? null : { points: d.points.map((p, k) => (k === i ? pointAt(useGame.getState(), pos, cityId) : p)) }));
export const removeWaypoint = (i: number): void => edit((d) => (i < d.next || i >= d.points.length ? null : { points: d.points.filter((_, k) => k !== i), selected: null }));
/** Riordina: sposta la tappa `from` in posizione `to`. */
export const reorderWaypoint = (from: number, to: number): void => edit((d) => {
  if (Math.min(from, to) < d.next || Math.max(from, to) >= d.points.length || from === to) return null;
  const points = [...d.points], [p] = points.splice(from, 1);
  points.splice(to, 0, p!);
  return { points, selected: to };
});
export const selectWaypoint = (i: number | null): void => edit(() => ({ selected: i }), false);
export const setDraftLoop = (loop: boolean): void => edit(() => ({ loop }));
export const setDraftName = (name: string): void => edit(() => ({ name }), false);
/** Avvia la rotta (o applica le modifiche a quella in corso). true se accettata. */
export async function startDraft(paused = false): Promise<boolean> {
  const s = useGame.getState(), d = s.draft;
  if (!d || d.points.length <= d.next) return false;
  const name = d.name.trim() || undefined;
  const r = d.editing && d.armyIds.length === 1
    ? await s.command({ type: 'editRoute', armyId: d.armyIds[0]!, points: d.points, next: d.next, loop: d.loop })
    : await s.command({ type: 'setRoute', armyIds: d.armyIds, points: d.points, loop: d.loop, name, paused });
  if (r.ok) closeRouteEditor();
  return r.ok;
}
export async function saveDraft(name: string, routeId?: string): Promise<boolean> {
  const s = useGame.getState(), d = s.draft;
  if (!d?.points.length) return false;
  const r = await s.command({ type: 'saveRoute', name, points: d.points, loop: d.loop, routeId });
  if (r.ok) { setDraftName(name); s.toast({ severity: 'good', title: `Rotta «${name}» salvata` }); }
  return r.ok;
}
