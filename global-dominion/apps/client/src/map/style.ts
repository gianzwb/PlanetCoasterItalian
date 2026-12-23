import type * as GeoJSON from 'geojson';
import type { ExpressionSpecification, FilterSpecification, LayerSpecification, StyleSpecification } from 'maplibre-gl';

/** Radice dei dati statici, relativa alla pagina: funziona sotto qualunque sottocartella. */
export const WORLD_BASE = new URL('world/', document.baseURI).href;
/** Alcuni hosting rifiutano i .geojson: la build impacchettata li rinomina in .json. */
const GEO_EXT = import.meta.env.VITE_PACKED ? 'json' : 'geojson';
export const TILE_PROTOCOL = 'gdtile';
export const CLOSE_PROTOCOL = 'gdclose';
export const EMPTY: GeoJSON.FeatureCollection = { type: 'FeatureCollection', features: [] };

type E = ExpressionSpecification;
/** Rampa di opacità sullo zoom: [z, valore, z, valore…]. */
const z = (...s: number[]): E => ['interpolate', ['linear'], ['zoom'], ...s] as unknown as E;
const zx = (...s: (number | E)[]): E => ['interpolate', ['exponential', 1.6], ['zoom'], ...s] as unknown as E;
const fs = (k: string, d: unknown): E => ['coalesce', ['feature-state', k], d] as unknown as E;
/**
 * Dimensione del testo solidale con la mappa (raddoppia a ogni zoom), con limiti.
 * L'ultima tappa è un artificio: MapLibre verifica che il testo stia sulla linea alla dimensione che avrebbe a zoom 18.
 */
const scaled = (k: number, min: number, max: number): E => ['interpolate', ['exponential', 2], ['zoom'],
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].flatMap((q) => [q, ['max', min, ['min', max, ['*', ['get', 's'], k * 2 ** q]]]]), 18, 2] as unknown as E;
/** Visibile quando il testo solidale è leggibile e non smisurato. */
const readable = (k: number, min: number, max: number): FilterSpecification => ['all', ['>=', ['*', ['get', 's'], ['^', 2, ['zoom']], k], min], ['<=', ['*', ['get', 's'], ['^', 2, ['zoom']], k], max]] as unknown as FilterSpecification;
const and = (...f: unknown[]): FilterSpecification => ['all', ...f] as unknown as FilterSpecification;
/** Opacità dei confini di provincia: nulla sui confini nazionali; `dry` anche sui tratti lungo i fiumi. */
const inner = (o: number): E => ['*', o, ['-', 1, fs('k', 0)]] as unknown as E;
const dry = (o: number): E => ['*', o, ['-', 1, fs('k', 0)], ['-', 1, ['get', 'w']]] as unknown as E;
const HALO = '#11181d';

/** Aggiunto a mappa pronta: una sorgente canvas non è ammessa nello stile iniziale. Va sotto 'coast'. */
export const FOG_LAYER: LayerSpecification = { id: 'fog', type: 'raster', source: 'fog', layout: { visibility: 'none' }, paint: { 'raster-fade-duration': 0, 'raster-resampling': 'linear' } };

const TINT = ['interpolate', ['linear'], ['zoom'], 1.5, .46, 3.5, .36, 5, .27, 6.5, .18, 8, .12];
/** Proprietà che distinguono le due modalità: [strato, proprietà, politica, strategica]. In quella strategica la pittura si smorza e la tinta prevale, il rilievo resta. */
export const BASE_LOOK: [string, string, unknown, unknown][] = [
  ['tint', 'fill-opacity', TINT, ['interpolate', ['linear'], ['zoom'], 1.5, .86, 4, .8, 6, .68, 8, .52]],
  ['free', 'fill-opacity', 0, ['interpolate', ['linear'], ['zoom'], 1.5, .7, 6, .55, 8, .4]],
  ['fog', 'raster-opacity', 1, .5], // il mai osservato è già scurito dalla tinta
  ...['base', 'detail', 'close'].flatMap((l): [string, string, unknown, unknown][] => [[l, 'raster-saturation', 0, -.15], [l, 'raster-contrast', 0, -.1]]),
];

export function buildStyle(tileSize: number): StyleSpecification {
  const geo = (data: string | GeoJSON.FeatureCollection, extra: object = {}) => ({ type: 'geojson' as const, data, tolerance: .3, ...extra });
  const layers: LayerSpecification[] = [
    { id: 'bg', type: 'background', paint: { 'background-color': '#183546' } },
    { id: 'base', type: 'raster', source: 'base', paint: { 'raster-fade-duration': 180, 'raster-resampling': 'linear' } },
    { id: 'detail', type: 'raster', source: 'detail', minzoom: 5, paint: { 'raster-fade-duration': 180 } },

    // ── dettaglio ravvicinato calcolato nel worker: chiome, campi, dune, roccia ──
    { id: 'close', type: 'raster', source: 'close', minzoom: 6.5, paint: { 'raster-fade-duration': 220 } },

    // ── tinta politica dal proprietario attuale ──
    { id: 'tint', type: 'fill', source: 'prov', filter: ['!', ['has', 'f']], paint: {
      'fill-color': ['to-color', fs('c', '#888888')] as unknown as E, 'fill-antialias': false,
      'fill-opacity': TINT as unknown as E } },
    { id: 'free', type: 'fill', source: 'prov', filter: ['has', 'f'], paint: { 'fill-color': '#888888', 'fill-antialias': false, 'fill-opacity': 0 } },
    { id: 'occupied', type: 'fill', source: 'prov', minzoom: 3, paint: { 'fill-pattern': 'p-hatch', 'fill-antialias': false, 'fill-opacity': ['interpolate', ['linear'], ['zoom'], 3, ['*', .4, fs('occ', 0)], 6, ['*', .6, fs('occ', 0)]] as unknown as E } },
    { id: 'hover', type: 'fill', source: 'prov', paint: { 'fill-color': '#fff6df', 'fill-opacity': ['*', .10, fs('h', 0)] as unknown as E } },

    // ── acque interne ──
    { id: 'lakes', type: 'fill', source: 'lakes', minzoom: 3, filter: ['<=', ['get', 'r'], ['step', ['zoom'], 2, 5, 5, 6, 9]] as unknown as FilterSpecification, paint: { 'fill-color': '#2f6174', 'fill-opacity': z(3, .55, 6, .9) } },
    { id: 'lakes-line', type: 'line', source: 'lakes', minzoom: 5, filter: ['<=', ['get', 'r'], ['step', ['zoom'], 5, 6, 9]] as unknown as FilterSpecification, paint: { 'line-color': '#86b2b6', 'line-width': .7, 'line-opacity': .5 } },
    // ── abitato ──
    { id: 'urban', type: 'fill', source: 'urban', minzoom: 5.6, filter: ['>=', ['get', 'a'], ['step', ['zoom'], 120, 6.6, 40, 7.4, 0]] as unknown as FilterSpecification, paint: { 'fill-color': '#a39a83', 'fill-opacity': z(5.6, 0, 6.6, .16, 7.6, .26, 9, .6) } },
    { id: 'urban-blocks', type: 'fill', source: 'urban', minzoom: 7.2, paint: { 'fill-pattern': 'p-urban', 'fill-opacity': z(7.2, 0, 8, .3, 9.2, .8) } },
    { id: 'urban-edge', type: 'line', source: 'urban', minzoom: 7, layout: { 'line-join': 'round' }, paint: { 'line-color': '#7e8250', 'line-width': z(7, 2, 8, 5, 10, 16), 'line-blur': z(7, 1.5, 8, 4, 10, 13), 'line-opacity': z(7.4, 0, 9, .7) } },

    // i fiumi maggiori fermano le truppe (barriere della griglia di navigazione): letto scuro e acqua chiara, leggibili sotto le strade
    { id: 'rivers-case', type: 'line', source: 'rivers', minzoom: 4, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': '#12303d', 'line-opacity': z(4, 0, 4.8, .6, 8, .7), 'line-width': zx(4, ['-', 2.4, ['*', .18, ['get', 'r']]] as unknown as E, 6, ['-', 5.2, ['*', .34, ['get', 'r']]] as unknown as E, 10, ['-', 16, ['*', 1.2, ['get', 'r']]] as unknown as E) } },
    ...(['rivers-hi', 'rivers'] as const).map((s): LayerSpecification => ({
      id: s, type: 'line', source: s, minzoom: s === 'rivers' ? 3.4 : 5.8, layout: { 'line-cap': 'round', 'line-join': 'round' },
      paint: { 'line-color': s === 'rivers' ? '#6db3cc' : '#3f7588', 'line-opacity': s === 'rivers' ? z(3.4, 0, 4.4, .8, 6, .95) : z(5.8, 0, 6.6, .75),
        'line-width': s === 'rivers' ? zx(3.4, .5, 5, ['-', 2.4, ['*', .18, ['get', 'r']]] as unknown as E, 6, ['-', 3.3, ['*', .24, ['get', 'r']]] as unknown as E, 10, ['-', 12, ['*', 1, ['get', 'r']]] as unknown as E)
          : zx(5.8, ['max', .6, ['-', 2.6, ['*', .24, ['get', 'r']]]] as unknown as E, 10, ['max', 2, ['-', 11, ['*', 1, ['get', 'r']]]] as unknown as E) },
    })),

    // ── area urbana delle città-entità: contorno netto, distinto dai confini di provincia ──
    { id: 'urban-line', type: 'line', source: 'urban', minzoom: 5.4, filter: ['has', 'c'], layout: { 'line-join': 'round' }, paint: {
      'line-color': ['case', ['==', fs('sel', 0), 1], '#ffc24d', '#e2d3ab'] as unknown as E,
      'line-width': ['interpolate', ['linear'], ['zoom'], 5.4, ['case', ['==', fs('sel', 0), 1], 1.4, .5], 7, ['case', ['==', fs('sel', 0), 1], 2.2, .8], 10, ['case', ['==', fs('sel', 0), 1], 3.2, 1.2]] as unknown as E,
      'line-opacity': ['interpolate', ['linear'], ['zoom'], 5.4, ['max', fs('sel', 0), ['*', .6, fs('h', 0)]], 7, ['max', fs('sel', 0), ['*', .8, fs('h', 0)], .1], 9.5, ['max', fs('sel', 0), ['*', .85, fs('h', 0)], .3]] as unknown as E } },
    { id: 'urban-sel', type: 'fill', source: 'urban', minzoom: 5, filter: ['has', 'c'], paint: { 'fill-color': '#ffc24d', 'fill-opacity': ['+', ['*', .26, fs('sel', 0)], ['*', .12, fs('h', 0)]] as unknown as E } },

    // ── vie di comunicazione ──
    { id: 'rails', type: 'line', source: 'rails', minzoom: 7, paint: { 'line-color': '#25292c', 'line-width': z(7, .7, 10, 2), 'line-opacity': z(7, 0, 7.8, .7) } },
    { id: 'rails-ties', type: 'line', source: 'rails', minzoom: 7.6, paint: { 'line-color': '#25292c', 'line-width': z(7.6, 3, 10, 6), 'line-dasharray': [.25, 2.2], 'line-opacity': z(7.6, 0, 8.4, .65) } },
    { id: 'roads2-case', type: 'line', source: 'roads', minzoom: 6.4, layout: { 'line-join': 'round' }, paint: { 'line-color': '#39312a', 'line-width': zx(6.4, 1.2, 10, 5), 'line-opacity': z(6.4, 0, 7.4, .3, 9, .55) } },
    { id: 'roads2', type: 'line', source: 'roads', minzoom: 6.4, layout: { 'line-join': 'round' }, paint: { 'line-color': '#cfc0a0', 'line-width': zx(6.4, .6, 10, 3), 'line-opacity': z(6.4, 0, 7.4, .5, 9, .8) } },
    { id: 'track', type: 'line', source: 'nav', minzoom: 5, filter: ['==', ['get', 'r'], 0], paint: { 'line-color': '#4a3b2a', 'line-width': zx(5, .8, 10, 3.4), 'line-dasharray': [2.6, 1.8], 'line-opacity': z(5.6, 0, 7, .5, 9, .7) } },
    { id: 'road-case', type: 'line', source: 'nav', minzoom: 4.4, filter: ['>', ['get', 'r'], 0], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#2e2720', 'line-width': zx(4.4, 1, 6, ['match', ['get', 'r'], 2, 2.8, 2.1] as unknown as E, 10, ['match', ['get', 'r'], 2, 9.5, 7] as unknown as E), 'line-opacity': z(4.4, 0, 5.4, .35, 8, .6) } },
    { id: 'road', type: 'line', source: 'nav', minzoom: 5, filter: ['>', ['get', 'r'], 0], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': ['match', ['get', 'r'], 2, '#e3c98f', '#d6c8aa'] as unknown as E, 'line-width': zx(5, .4, 6, ['match', ['get', 'r'], 2, 1.4, .9] as unknown as E, 10, ['match', ['get', 'r'], 2, 6.4, 4.4] as unknown as E), 'line-opacity': z(5, 0, 5.8, .62, 8, .8) } },

    // ── confini ──
    { id: 'coast', type: 'line', source: 'borders', filter: ['==', ['get', 'c'], 1], layout: { 'line-join': 'round' }, paint: { 'line-color': '#0f1c23', 'line-width': z(2, .5, 5, 1, 8, 1.8), 'line-opacity': z(2, .4, 5, .75) } },
    { id: 'coast-light', type: 'line', source: 'borders', minzoom: 5.4, filter: ['==', ['get', 'c'], 1], layout: { 'line-join': 'round' }, paint: { 'line-color': '#a8d0cd', 'line-width': z(5.4, 1, 8, 3.2, 10, 6), 'line-offset': z(5.4, 1, 8, 2.8, 10, 4.6), 'line-blur': z(5.4, .8, 10, 5), 'line-opacity': z(5.4, 0, 6.6, .38) } },
    // dove il confine corre su un fiume maggiore, da vicino è il fiume a segnarlo
    { id: 'pborder-case', type: 'line', source: 'borders', minzoom: 3.4, filter: ['==', ['get', 'c'], 0], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#f6edd6', 'line-width': z(3.6, 1.2, 5, 2.8, 6, 4, 9, 6), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 3.6, 0, 4.6, dry(.26), 6, dry(.44), 7.6, dry(.47), 8.6, inner(.5)] as unknown as E } },
    { id: 'pborder', type: 'line', source: 'borders', minzoom: 3.2, filter: ['==', ['get', 'c'], 0], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#12140f', 'line-width': z(3.2, .45, 4.5, 1, 6, 1.8, 9, 2.8), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 3.2, 0, 4, inner(.7), 6, dry(.9), 7.6, dry(.9), 8.6, inner(.9)] as unknown as E } },
    ...([['l', -1], ['r', 1]] as const).map(([side, sg]): LayerSpecification => ({
      id: `glow-${side}`, type: 'line', source: 'glow', layout: { 'line-join': 'round' },
      paint: { 'line-color': ['to-color', fs(side, '#000000')] as unknown as E,
        'line-width': z(2, 2.4, 4, 5, 6, 8, 9, 13), 'line-offset': z(2, sg * 1.1, 4, sg * 2.3, 6, sg * 3.7, 9, sg * 6), 'line-blur': z(2, 1, 4, 2.4, 6, 4, 9, 7),
        // da lontano le coste frastagliate restano pulite: il colore corre soprattutto sui confini
        'line-opacity': ['interpolate', ['linear'], ['zoom'], 1.5, ['*', ['case', ['==', ['get', 'c'], 1], .1, .6], fs('g' + side, 0)], 4.6, ['*', ['case', ['==', ['get', 'c'], 1], .3, .85], fs('g' + side, 0)], 6, ['*', .85, fs('g' + side, 0)]] as unknown as E },
    })),
    { id: 'nborder', type: 'line', source: 'borders', filter: ['==', ['get', 'c'], 0], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#0e1215', 'line-width': z(1.5, .6, 4, 1.3, 6, ['case', ['==', ['get', 'w'], 1], 3, 2] as unknown as number, 9, ['case', ['==', ['get', 'w'], 1], 5.4, 3] as unknown as number), 'line-opacity': ['*', .92, fs('k', 0)] as unknown as E } },
    // fiume maggiore sul confine nazionale: anima d'acqua dentro la linea scura
    { id: 'nborder-river', type: 'line', source: 'borders', minzoom: 4.4, filter: ['==', ['get', 'w'], 1], layout: { 'line-join': 'round', 'line-cap': 'round' },
      paint: { 'line-color': '#6db3cc', 'line-width': z(4.4, .6, 6, 1.4, 9, 3), 'line-opacity': ['interpolate', ['linear'], ['zoom'], 4.4, 0, 5, fs('k', 0)] as unknown as E } },
    { id: 'front-glow', type: 'line', source: 'borders', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff3b26', 'line-width': z(2, 3, 5, 8, 8, 14), 'line-blur': z(2, 2, 5, 6, 8, 10), 'line-opacity': ['*', .55, fs('w', 0)] as unknown as E } },
    { id: 'front', type: 'line', source: 'borders', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ff5a43', 'line-width': z(2, .9, 5, 1.8, 8, 2.8), 'line-opacity': ['*', .95, fs('w', 0)] as unknown as E } },

    // ── evidenziazioni ──
    { id: 'hl-glow', type: 'line', source: 'hl', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffcf6b', 'line-width': z(2, 6, 6, 14), 'line-blur': z(2, 5, 6, 11), 'line-opacity': .75 } },
    { id: 'hl', type: 'line', source: 'hl', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffe3a3', 'line-width': z(2, 1.2, 6, 2.4) } },
    { id: 'sel-glow', type: 'line', source: 'sel', layout: { 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': z(3, 5, 6, 10, 9, 14), 'line-blur': z(3, 4, 6, 8, 9, 11), 'line-opacity': .55 } },
    { id: 'sel', type: 'line', source: 'sel', layout: { 'line-join': 'round' }, paint: { 'line-color': '#fff8e6', 'line-width': z(3, 1.3, 6, 2.4, 9, 3.2) } },

    // ── infrastrutture ──
    { id: 'crossings', type: 'symbol', source: 'places', minzoom: 6, filter: ['==', ['get', 'k'], 'cross'],
      layout: { 'icon-image': ['match', ['get', 'r'], 0, 'ford', 'bridge'] as unknown as E, 'icon-size': zx(6, .55, 8, .95, 10, 1.7), 'icon-rotate': ['get', 'a'], 'icon-rotation-alignment': 'map', 'icon-padding': 0, 'symbol-sort-key': ['-', 0, ['get', 'r']] as unknown as E }, paint: { 'icon-opacity': z(6, 0, 6.6, 1) } },
    { id: 'air', type: 'symbol', source: 'places', minzoom: 6.8, filter: ['==', ['get', 'k'], 'air'],
      layout: { 'icon-image': ['concat', 'runway-', ['to-string', ['get', 'mil']]] as unknown as E, 'icon-size': zx(6.8, .28, 8, .55, 10, 1.5), 'icon-rotate': ['get', 'a'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': z(6.8, 0, 7.4, .95) } },
    { id: 'docks', type: 'symbol', source: 'ports', minzoom: 6.6, layout: { 'icon-image': 'docks', 'icon-size': zx(6.6, .3, 8, .55, 10, 1.3), 'icon-rotate': ['get', 'a'], 'icon-rotation-alignment': 'map', 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': z(6.6, 0, 7.2, 1) } },

    // ── toponimi fisici ──
    ...labels(),

    nation('nation-name-near', { minzoom: 5, maxzoom: 6.6 }, true),

    // ── città ──
    { id: 'towns', type: 'symbol', source: 'places', minzoom: 6.2, filter: and(['==', ['get', 'k'], 'town'], ['>=', ['get', 'pop'], ['step', ['zoom'], 250000, 7, 60000, 8, 0]]),
      layout: { 'icon-image': 'town', 'icon-size': z(6, .8, 9, 1.3), 'text-field': ['get', 'name'], 'text-font': ['gd-medium'], 'text-size': z(6.2, 10.5, 9, 14), 'text-anchor': 'left', 'text-offset': [.55, 0], 'text-optional': true, 'symbol-sort-key': ['-', 0, ['get', 'pop']] as unknown as E },
      paint: { 'text-color': '#f6f0e0', 'text-halo-color': HALO, 'text-halo-width': 1.5, 'text-halo-blur': .3, 'text-opacity': z(6.2, 0, 6.8, 1), 'icon-opacity': z(6.2, 0, 6.8, 1) } },
    { id: 'prov-name', type: 'symbol', source: 'provlab', minzoom: 5, filter: ['>=', ['*', ['get', 'a'], ['^', 2, ['zoom']]], 11000] as unknown as FilterSpecification,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['gd-italic'], 'text-size': z(5, 10.5, 7, 13.5, 9, 17), 'text-letter-spacing': .16, 'text-max-width': 8, 'text-padding': 6 },
      paint: { 'text-color': '#e8dcbd', 'text-halo-color': 'rgba(13,18,22,.9)', 'text-halo-width': 1.3, 'text-halo-blur': .3, 'text-opacity': z(5, 0, 5.6, .8, 7, .9) } },
    // alone della città sotto il puntatore e anello di quella scelta
    { id: 'city-ring', type: 'circle', source: 'cities', filter: ['>=', ['zoom'], ['get', 'z']] as unknown as FilterSpecification, paint: {
      'circle-radius': ['interpolate', ['linear'], ['zoom'], 2.5, ['+', 4.5, ['*', .62, ['get', 'r']]], 7, ['+', 6, ['*', 1.15, ['get', 'r']]], 10, ['+', 7, ['*', 1.5, ['get', 'r']]]] as unknown as E,
      'circle-color': '#ffd98a', 'circle-opacity': ['+', ['*', .22, fs('sel', 0)], ['*', .16, fs('h', 0)]] as unknown as E,
      'circle-stroke-color': ['case', ['==', fs('sel', 0), 1], '#ffc24d', '#fff6df'] as unknown as E, 'circle-stroke-width': ['case', ['==', fs('sel', 0), 1], 2.6, 1.6] as unknown as E,
      'circle-stroke-opacity': ['max', fs('sel', 0), ['*', .85, fs('h', 0)]] as unknown as E } },
    { id: 'cities', type: 'symbol', source: 'cities', filter: ['>=', ['zoom'], ['get', 'z']] as unknown as FilterSpecification,
      layout: { 'icon-image': ['get', 'icon'], 'icon-size': z(2.5, .62, 4.5, .85, 7, 1.15, 10, 1.5), 'icon-allow-overlap': true, 'icon-ignore-placement': true, 'symbol-sort-key': ['get', 'o'] } },
    { id: 'city-name', type: 'symbol', source: 'cities', minzoom: 3, filter: ['>=', ['zoom'], ['+', ['get', 'z'], .3]] as unknown as FilterSpecification,
      layout: { 'text-field': ['get', 'name'], 'text-font': ['match', ['get', 'cap'], 1, ['literal', ['gd-bold']], ['literal', ['gd-medium']]] as unknown as E,
        'text-size': ['interpolate', ['linear'], ['zoom'], 3, ['+', 9.5, ['*', .7, ['get', 't']]], 6, ['+', 11.5, ['*', 1.3, ['get', 't']]], 9, ['+', 14, ['*', 2, ['get', 't']]]] as unknown as E,
        'text-variable-anchor': ['top', 'bottom', 'right', 'left'], 'text-radial-offset': .74, 'text-justify': 'auto', 'text-padding': 2, 'symbol-sort-key': ['get', 'o'] },
      paint: { 'text-color': ['match', ['get', 'cap'], 1, '#ffe9bd', '#fbf6e9'] as unknown as E, 'text-halo-color': HALO, 'text-halo-width': 1.35, 'text-halo-blur': .4 } },
    { id: 'buildings', type: 'symbol', source: 'buildings', minzoom: 6.4, layout: { 'icon-image': ['get', 'icon'], 'icon-size': z(6.4, .7, 9, 1.15), 'icon-offset': ['get', 'off'], 'icon-allow-overlap': true, 'icon-ignore-placement': true }, paint: { 'icon-opacity': z(6.4, 0, 6.9, 1) } },
    nation('nation-name', { maxzoom: 5 }, false),
  ];
  return {
    version: 8,
    glyphs: `${WORLD_BASE}fonts/{fontstack}/{range}.pbf`,
    sources: {
      base: { type: 'raster', tiles: [`${TILE_PROTOCOL}://{z}/{x}/{y}`], tileSize, minzoom: 0, maxzoom: 5, attribution: 'Rilievo: Terrain Tiles (Mapzen, NASA SRTM, USGS, ETOPO1, GMTED2010, EU-DEM) · Dati: Natural Earth' },
      detail: { type: 'raster', tiles: [`${TILE_PROTOCOL}://{z}/{x}/{y}`], tileSize, minzoom: 6, maxzoom: 6 },
      close: { type: 'raster', tiles: [`${CLOSE_PROTOCOL}://{z}/{x}/{y}/${tileSize === 256 ? 1 : 0}`], tileSize, minzoom: tileSize === 256 ? 8 : 7, maxzoom: tileSize === 256 ? 11 : 10 },
      prov: geo(EMPTY, { maxzoom: 12 }), borders: geo(EMPTY, { maxzoom: 12, tolerance: .25 }), glow: geo(EMPTY, { maxzoom: 9, tolerance: 2.2 }), hl: geo(EMPTY), sel: geo(EMPTY), nav: geo(EMPTY), cities: geo(EMPTY), provlab: geo(EMPTY), ports: geo(EMPTY), buildings: geo(EMPTY),
      lakes: geo(EMPTY), rivers: geo(EMPTY), 'rivers-hi': geo(EMPTY), urban: geo(EMPTY), roads: geo(EMPTY), rails: geo(EMPTY), places: geo(EMPTY), 
      // un'unica tessera: le etichette su linea non vengono spezzate né ripetute ai bordi
      labels: geo(`${WORLD_BASE}geo/labels.${GEO_EXT}`, { maxzoom: 0, tolerance: 0 }),
    },
    layers,
  };
}

/** Nomi delle nazioni lungo la dorsale del territorio; da vicino diventano una filigrana che lascia il posto alle città. */
function nation(id: string, zoom: { minzoom?: number; maxzoom?: number }, faded: boolean): LayerSpecification {
  return {
    id, type: 'symbol', source: 'labels', ...zoom, filter: and(['==', ['get', 'k'], 'nation'], ['==', ['geometry-type'], 'LineString'], ...(readable(.84, 4.6, 170) as unknown as unknown[]).slice(1)),
    layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'name'], 'text-font': ['gd-bold'], 'text-size': scaled(.84, 8.8, 46), 'text-letter-spacing': .16, 'text-max-angle': 60, 'text-keep-upright': true, 'text-padding': 1,
      'text-allow-overlap': faded, 'symbol-sort-key': ['-', 0, ['get', 's']] as unknown as E },
    paint: { 'text-color': '#fbf4e2', 'text-halo-color': 'rgba(14,18,21,.8)', 'text-halo-width': z(2, 1, 5, 1.6), 'text-halo-blur': .6, 'text-opacity': faded ? z(5, .5, 6, .24, 6.6, 0) : z(1.5, .95, 4.4, .92, 5, .5) },
  };
}
function labels(): LayerSpecification[] {
  const line = (id: string, kinds: string[], color: string, k: number, lo: number, hi: number, max: number, sp: number, halo: string, extra: Partial<Record<'minzoom' | 'maxzoom', number>> = {}, op: E | number = .85): LayerSpecification => ({
    id, type: 'symbol', source: 'labels', ...extra, filter: and(['in', ['get', 'k'], ['literal', kinds]], ...(readable(k, lo, hi) as unknown as unknown[]).slice(1)),
    layout: { 'symbol-placement': 'line-center', 'text-field': ['get', 'name'], 'text-font': ['gd-italic'], 'text-size': scaled(k, lo, max), 'text-letter-spacing': sp, 'text-max-angle': 60, 'text-padding': 4, 'symbol-sort-key': ['get', 'r'] },
    paint: { 'text-color': color, 'text-halo-color': halo, 'text-halo-width': 1, 'text-halo-blur': .6, 'text-opacity': op },
  });
  return [
    line('sea-name', ['ocean', 'sea'], '#c3e0e6', .75, 10, 90, 26, .2, 'rgba(10,30,42,.85)'),
    line('range-name', ['range'], '#e4d6b8', .8, 9.5, 110, 18, .22, 'rgba(30,24,18,.7)', { minzoom: 4.4, maxzoom: 8 }, z(4.4, 0, 5, .72, 7, .6)),
    line('desert-name', ['desert', 'land'], '#efdcb0', .7, 10, 90, 19, .3, 'rgba(46,34,20,.6)', { minzoom: 4.2, maxzoom: 7.5 }, z(4.2, 0, 4.8, .55, 7, .45)),
    line('island-name', ['island'], '#dfe6df', .8, 9.5, 90, 15, .1, 'rgba(14,24,30,.8)', { minzoom: 5 }, .85),
    { id: 'peaks', type: 'symbol', source: 'labels', minzoom: 6.4, filter: and(['==', ['get', 'k'], 'peak'], ['<=', ['get', 'r'], ['step', ['zoom'], 4, 7, 6, 8, 9]]),
      layout: { 'icon-image': 'peak', 'text-field': ['concat', ['get', 'name'], '\n', ['to-string', ['get', 'e']], ' m'], 'text-font': ['gd-italic'], 'text-size': 12.5, 'text-anchor': 'top', 'text-offset': [0, .5], 'text-optional': true },
      paint: { 'text-color': '#33271c', 'text-halo-color': 'rgba(240,232,212,.9)', 'text-halo-width': 1.4 } },
    { id: 'river-name', type: 'symbol', source: 'rivers', minzoom: 5.6, filter: ['!=', ['get', 'name'], ''], layout: { 'symbol-placement': 'line', 'symbol-spacing': 420, 'text-field': ['get', 'name'], 'text-font': ['gd-italic'], 'text-size': z(5.6, 10.5, 9, 14), 'text-letter-spacing': .08, 'text-offset': [0, -.7], 'text-max-angle': 35 },
      paint: { 'text-color': '#bfe0ea', 'text-halo-color': 'rgba(12,34,46,.85)', 'text-halo-width': 1.2, 'text-opacity': z(5.6, 0, 6.2, .95) } },
  ];
}
