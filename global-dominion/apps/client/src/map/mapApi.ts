import type { LngLat, NationId } from '@gd/shared';
/** Comandi di camera esposti al resto dell'app; MapView li collega alla mappa reale. */
export interface MapApi {
  flyTo(pos: LngLat, zoom?: number): void;
  fitBounds(b: [number, number, number, number]): void;
  zoomBy(delta: number): void;
}
export const mapApi: MapApi = { flyTo() {}, fitBounds() {}, zoomBy() {} };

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
