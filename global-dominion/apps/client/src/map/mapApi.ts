import type { LngLat, NationId, ProvinceId } from '@gd/shared';
/** Comandi di camera esposti al resto dell'app; MapView li collega alla mappa reale. */
export interface MapApi {
  flyTo(pos: LngLat, zoom?: number): void;
  fitBounds(b: [number, number, number, number]): void;
  zoomBy(delta: number): void;
  /** Provincia sotto una coordinata; null in mare o finché la mappa non è pronta. */
  provinceAt(pos: LngLat): ProvinceId | null;
}
/** Finché la mappa non è pronta si ricorda solo l'ultima inquadratura richiesta. */
let pending: (() => void) | null = null;
const waiting: MapApi = {
  flyTo: (pos, zoom) => { pending = () => mapApi.flyTo(pos, zoom); },
  fitBounds: (b) => { pending = () => mapApi.fitBounds(b); },
  zoomBy() {},
  provinceAt: () => null,
};
export const mapApi: MapApi = { ...waiting };
/** Uso interno di MapView: esegue l'inquadratura in attesa, dopo aver collegato i comandi reali. */
export function replayCamera(): void { const p = pending; pending = null; p?.(); }
/** Uso interno di MapView: torna alla modalità d'attesa. */
export function detachCamera(): void { pending = null; Object.assign(mapApi, waiting); }

/* ── Menu: scelta della nazione direttamente sulla mappa ── */
type PickListener = (id: NationId) => void;
const pickListeners = new Set<PickListener>();
/** Chiamata quando, nel menu, si tocca il territorio di una nazione. Restituisce la funzione di disiscrizione. */
export function onMenuNationPick(cb: PickListener): () => void {
  pickListeners.add(cb);
  return () => { pickListeners.delete(cb); };
}
/** Uso interno di MapView. */
export function emitMenuNationPick(id: NationId): void { for (const cb of pickListeners) cb(id); }

let highlighted: NationId | null = null;
let applyHighlight: ((id: NationId | null) => void) | null = null;
/** Evidenzia una nazione sulla mappa (null = nessuna). Funziona anche prima che la mappa sia pronta. */
export function highlightNation(id: NationId | null): void {
  highlighted = id;
  applyHighlight?.(id);
}
/** Uso interno di MapView: collega (o scollega) l'evidenziazione alla mappa reale. */
export function bindHighlight(fn: ((id: NationId | null) => void) | null): void {
  applyHighlight = fn;
  if (fn) fn(highlighted);
}
