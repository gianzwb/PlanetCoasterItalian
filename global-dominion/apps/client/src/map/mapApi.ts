import type { LngLat } from '@gd/shared';
/** Comandi di camera esposti al resto dell'app; MapView li collega alla mappa reale. */
export interface MapApi {
  flyTo(pos: LngLat, zoom?: number): void;
  fitBounds(b: [number, number, number, number]): void;
  zoomBy(delta: number): void;
}
export const mapApi: MapApi = { flyTo() {}, fitBounds() {}, zoomBy() {} };
