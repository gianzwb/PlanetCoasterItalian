import type { ArmyId, LngLat, ProvinceId } from '@gd/shared';
import { useGame } from './store.ts';

export interface MapHit { pos: LngLat; provinceId: ProvinceId | null; armyIds: ArmyId[]; additive: boolean }

/** Unico punto in cui un tocco sulla mappa diventa selezione o ordine. Chiamato da MapView. */
export async function handleMapClick(hit: MapHit): Promise<void> {
  const s = useGame.getState();
  if (s.phase !== 'playing') return;
  if (s.mapMode !== 'select' && s.selectedArmyIds.length) {
    const armyIds = s.selectedArmyIds;
    if (s.mapMode === 'patrol') { await s.command({ type: 'patrol', armyIds, pos: hit.pos }); s.setMapMode('select'); return; }
    const enemy = hit.armyIds.find((id) => !armyIds.includes(id));
    const target = enemy ? { armyId: enemy } : hit.provinceId ? { provinceId: hit.provinceId } : { pos: hit.pos };
    const attack = s.mapMode === 'attack';
    const p = await s.query({ type: 'previewMove', armyIds, target, attack });
    if (p.willDeclareWarOn) { s.setPreview({ ...p, attack }); pendingOrder = { armyIds, target, attack }; return; } // l'interfaccia chiede conferma
    const r = await s.command({ type: attack ? 'attack' : 'move', armyIds, target });
    if (r.ok) s.setMapMode('select');
    return;
  }
  if (hit.armyIds.length) {
    // tocchi ripetuti sullo stesso gruppo: scorre le armate sovrapposte
    const i = s.selectedArmyIds.length === 1 ? hit.armyIds.indexOf(s.selectedArmyIds[0]!) : -1;
    return s.selectArmies([hit.armyIds[(i + 1) % hit.armyIds.length]!], hit.additive);
  }
  if (hit.provinceId) return hit.provinceId === s.selectedProvinceId ? s.clearSelection() : s.selectProvince(hit.provinceId);
  s.clearSelection();
}
let pendingOrder: { armyIds: ArmyId[]; target: { armyId: ArmyId } | { provinceId: ProvinceId } | { pos: LngLat }; attack: boolean } | null = null;
/** Conferma l'ordine in sospeso che comporta una dichiarazione di guerra (preview.willDeclareWarOn). */
export async function confirmPendingOrder(accept: boolean): Promise<void> {
  const s = useGame.getState(), o = pendingOrder, foe = s.preview?.willDeclareWarOn;
  pendingOrder = null; s.setPreview(null);
  if (!accept || !o || !foe) return;
  if (!(await s.command({ type: 'declareWar', target: foe })).ok) return;
  if ((await s.command({ type: o.attack ? 'attack' : 'move', armyIds: o.armyIds, target: o.target })).ok) s.setMapMode('select');
}

let hoverSeq = 0, hoverAt = 0;
/** Anteprima del percorso al passaggio del mouse (desktop), solo in modalità ordine. */
export async function handleMapHover(hit: MapHit | null): Promise<void> {
  const s = useGame.getState();
  if (s.phase !== 'playing' || s.mapMode === 'select' || s.mapMode === 'patrol' || !s.selectedArmyIds.length || s.preview?.willDeclareWarOn && pendingOrder) return;
  if (!hit) { s.setPreview(null); return; }
  const now = performance.now();
  if (now - hoverAt < 120) return;
  hoverAt = now;
  const n = ++hoverSeq, attack = s.mapMode === 'attack', armyIds = s.selectedArmyIds;
  const enemy = hit.armyIds.find((id) => !armyIds.includes(id));
  const target = enemy ? { armyId: enemy } : hit.provinceId ? { provinceId: hit.provinceId } : { pos: hit.pos };
  const p = await s.query({ type: 'previewMove', armyIds, target, attack });
  const t = useGame.getState();
  if (n !== hoverSeq || t.mapMode === 'select' || pendingOrder) return;
  t.setPreview({ ...p, willDeclareWarOn: undefined, attack }); // la conferma di guerra compare solo al clic
}
