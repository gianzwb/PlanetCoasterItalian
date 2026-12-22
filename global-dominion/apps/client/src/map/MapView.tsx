import type * as GeoJSON from 'geojson';
import { useEffect, useRef } from 'react';
import { AttributionControl, Map as MlMap, addProtocol, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { relationKey, type LngLat, type NationId, type ProvinceId, type WorldData } from '@gd/shared';
import { audio } from '../audio/index.ts';
import { handleMapClick, handleMapHover, type MapHit } from '../game/interaction.ts';
import { useGame, type GameStore } from '../game/store.ts';
import { attachUnitLayer, type UnitLayer } from './units/index.ts';
import { Fog } from './fog.ts';
import { ProvinceLocator, cityFC, decode, navRoads, outline, provinceLabelFC, type Geometry, type Topology } from './geometry.ts';
import { addImages } from './images.ts';
import { bindHighlight, emitMenuNationPick, mapApi } from './mapApi.ts';
import { EMPTY, FOG_LAYER, TILE_PROTOCOL, WORLD_BASE, buildStyle } from './style.ts';
import './map.css';

setWorkerUrl(new URL(workerUrl, document.baseURI).href);

const json = async <T,>(name: string): Promise<T> => {
  const r = await fetch(`${WORLD_BASE}${name}`);
  if (!r.ok) throw new Error(`Dati della mappa non disponibili: ${name} (${r.status})`);
  return r.json() as Promise<T>;
};

/** Tessere di dettaglio: esistono solo dove servono; altrove si restituisce un pixel trasparente e resta visibile il livello base. */
let detailIndex: Promise<Set<string>> | null = null;
const BLANK = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='), (c) => c.charCodeAt(0));
let protocolReady = false;
function registerTiles(): void {
  if (protocolReady) return;
  protocolReady = true;
  addProtocol(TILE_PROTOCOL, async (req, abort) => {
    detailIndex ??= json<{ tiles: string[] }>('tiles/index.json').then((t) => new Set(t.tiles));
    const [z, x, y] = req.url.slice(TILE_PROTOCOL.length + 3).split('/');
    if (!(await detailIndex).has(`${x}/${y}`)) return { data: BLANK.slice().buffer };
    const r = await fetch(`${WORLD_BASE}tiles/${z}/${x}/${y}.webp`, { signal: abort.signal });
    return { data: r.ok ? await r.arrayBuffer() : BLANK.slice().buffer };
  });
}

/** Dati caricati solo quando ci si avvicina. */
const LAZY: { zoom: number; source: string; file: string }[] = [
  { zoom: 2.6, source: 'lakes', file: 'lakes' }, { zoom: 3.2, source: 'rivers', file: 'rivers' }, { zoom: 4.8, source: 'urban', file: 'urban' }, { zoom: 5.4, source: 'rivers-hi', file: 'rivers-hi' },
  { zoom: 5.8, source: 'places', file: 'places' }, { zoom: 6, source: 'roads', file: 'roads' }, { zoom: 6.2, source: 'cover', file: 'cover' }, { zoom: 6.6, source: 'rails', file: 'rails' },
];
const MAX_ZOOM = 10, LAT_TOP = 81, LAT_BOTTOM = -57;
const mercY = (lat: number) => .5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const latOf = (y: number) => (Math.atan(Math.sinh(Math.PI * (1 - 2 * y))) * 180) / Math.PI;

export function MapView() {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const world = useGame.getState().world;
    if (!box.current || !world) return;
    const c = new MapController(box.current, world);
    return () => c.destroy();
  }, []);
  return <div ref={box} className="gd-map" data-testid="map" />;
}

class MapController {
  private map: MlMap;
  private units: UnitLayer | null = null;
  private geom: Geometry | null = null;
  private locate: ProvinceLocator | null = null;
  private fog: Fog | null = null;
  private index: Record<ProvinceId, number>;
  private colors: Record<NationId, string>;
  private owners: NationId[];
  private painted: (string | undefined)[] = [];
  private arcState: string[] = [];
  private loaded = new Set<string>();
  private hovered = -1;
  private highlight: NationId | null = null;
  private off: (() => void)[] = [];
  private dead = false;
  private hiPending = false;
  private frame = 0;

  constructor(private el: HTMLElement, private world: WorldData) {
    registerTiles();
    this.index = Object.fromEntries(world.provinces.map((p) => [p.id, p.index]));
    this.colors = Object.fromEntries(world.nations.map((n) => [n.id, n.color]));
    this.owners = world.provinces.map((p) => p.nationId);
    const dense = (devicePixelRatio || 1) >= 2 && el.clientWidth < 900;
    this.map = new MlMap({
      container: el, style: buildStyle(dense ? 256 : 512), center: [14, 36], zoom: Math.max(2.4, this.minZoom()), minZoom: 0, maxZoom: MAX_ZOOM,
      dragRotate: false, pitchWithRotate: false, touchPitch: false, keyboard: false, boxZoom: false, maxPitch: 0, fadeDuration: 180, attributionControl: false,
      transformConstrain: (c, z) => this.constrain(c, z), clickTolerance: 5, refreshExpiredTiles: false, crossSourceCollisions: true, localIdeographFontFamily: false,
      canvasContextAttributes: { antialias: false, powerPreference: 'high-performance' }, maxTileCacheZoomLevels: 4,
    });
    const m = this.map;
    Object.assign(el, { gdMap: m }); // aggancio per i test e2e
    m.addControl(new AttributionControl({ compact: true }), 'bottom-right');
    m.touchZoomRotate.disableRotation();
    m.scrollZoom.setWheelZoomRate(1 / 320);
    m.on('error', (e) => { if (!this.dead) console.error('[mappa]', e.error?.message ?? e); });
    m.once('load', () => { void this.setup(); });
    this.bindApi();
    this.bindInput();
  }

  /** Il mondo riempie sempre la vista in altezza e quasi sempre in larghezza. */
  private minZoom(): number {
    const h = this.el.clientHeight || 600, w = this.el.clientWidth || 800;
    return Math.max(Math.log2(h / (512 * (mercY(LAT_BOTTOM) - mercY(LAT_TOP)))), Math.log2(w / 512) - .25, 1);
  }
  private constrain(c: { lng: number; lat: number }, zoom: number) {
    const z = Math.min(MAX_ZOOM, Math.max(this.minZoom(), zoom));
    const half = this.el.clientHeight / 2 / (512 * 2 ** z);
    const t = mercY(LAT_TOP) + half, b = mercY(LAT_BOTTOM) - half;
    const y = t > b ? (t + b) / 2 : Math.min(b, Math.max(t, mercY(Math.max(-85, Math.min(85, c.lat)))));
    const LngLatCtor = c.constructor as new (lng: number, lat: number) => never;
    return { center: new LngLatCtor(c.lng, latOf(y)), zoom: z };
  }

  private src(id: string): GeoJSONSource { return this.map.getSource(id) as GeoJSONSource; }

  private async setup(): Promise<void> {
    const m = this.map;
    try {
      addImages(m);
      this.src('cities').setData(cityFC(this.world));
      this.src('provlab').setData(provinceLabelFC(this.world));
      this.src('nav').setData(navRoads(this.world));
      this.src('ports').setData(this.portFC());
      const g = decode(await json<Topology>('geo/topology.json'));
      if (this.dead) return;
      this.useGeometry(g);
      this.fog = new Fog(m, g, this.el.clientWidth < 700);
      m.addSource('fog', this.fog.source()); m.addLayer(FOG_LAYER, 'coast');
      this.units = attachUnitLayer(m, this.el);
      this.off.push(useGame.subscribe((s, p) => this.sync(s, p)));
      this.sync(useGame.getState(), null);
      bindHighlight((id) => { this.highlight = id; this.paintHighlight(); });
      m.on('zoom', () => this.lazy()); this.lazy();
      m.on('moveend', () => this.sea()); this.sea();
      this.foldAttribution();
      this.el.dataset.ready = 'true';
    } catch (e) {
      console.error('[mappa]', e);
      useGame.getState().toast({ severity: 'danger', title: 'Mappa non caricata', body: e instanceof Error ? e.message : String(e) });
    }
  }
  /** L'attribuzione parte chiusa: resta a un tocco di distanza. */
  private foldAttribution(): void {
    const a = this.el.querySelector('.maplibregl-ctrl-attrib'); a?.classList.remove('maplibregl-compact-show'); a?.removeAttribute('open');
  }
  private portFC(): GeoJSON.FeatureCollection {
    const { nodes, edges } = this.world.nav;
    return { type: 'FeatureCollection', features: edges.filter((e) => e.mode === 'port').map((e) => {
      // il molo guarda il mare: direzione dell'ultimo tratto verso il porto
      const p = nodes[e.b]!.pos, q = e.geom[Math.max(0, e.geom.length - 2)]!;
      const a = (Math.atan2((p[0] - q[0]) * Math.cos((p[1] * Math.PI) / 180), p[1] - q[1]) * 180) / Math.PI;
      return { type: 'Feature', properties: { a: Math.round(a + 180) % 360 }, geometry: { type: 'Point', coordinates: p } };
    }) };
  }

  private useGeometry(g: Geometry): void {
    const m = this.map;
    this.geom = g; this.locate = new ProvinceLocator(g);
    m.removeFeatureState({ source: 'prov' }); m.removeFeatureState({ source: 'borders' });
    this.painted = []; this.arcState = []; this.hovered = -1;
    this.src('prov').setData(g.provinceFC); this.src('borders').setData(g.borderFC);
    this.paint(useGame.getState()); this.paintSelection(useGame.getState()); this.paintHighlight();
  }

  /** Carica i dati di dettaglio quando la scala li richiede. */
  private lazy(): void {
    const z = this.map.getZoom();
    for (const l of LAZY) if (z >= l.zoom && !this.loaded.has(l.source)) { this.loaded.add(l.source); this.src(l.source).setData(`${WORLD_BASE}geo/${l.file}.geojson`); }
    if (z >= 5.2 && !this.hiPending) {
      this.hiPending = true;
      void json<Topology>('geo/topology-hi.json').then((t) => { if (!this.dead) this.useGeometry(decode(t)); }).catch((e: unknown) => { this.hiPending = false; console.error('[mappa]', e); });
    }
  }

  /* ── stato di gioco → mappa ── */
  private sync(s: GameStore, p: GameStore | null): void {
    if (!p || s.provinces !== p.provinces || s.phase !== p.phase || s.relations !== p.relations || s.coalitions !== p.coalitions || s.playerNationId !== p.playerNationId) {
      if (!p || s.phase !== p.phase || s.playerNationId !== p.playerNationId) { this.painted = []; }
      this.paint(s); this.buildings(s);
    }
    if (!p || s.selectedProvinceId !== p.selectedProvinceId) this.paintSelection(s);
    if (!p || s.nations !== p.nations || s.phase !== p.phase) this.nationLabels(s);
    if (this.fog && (!p || s.vision !== p.vision || s.provinces !== p.provinces || s.phase !== p.phase || s.coalitions !== p.coalitions)) {
      const on = s.phase === 'playing' && s.playerNationId !== null;
      if (!p || on !== (p.phase === 'playing' && p.playerNationId !== null)) this.fog.show(on);
      if (on) { const f = this.friends(s); const l: number[] = []; this.owners.forEach((o, i) => { if (f.has(o)) l.push(i); }); this.fog.update(l, s.vision); }
    }
    if (p && s.phase === 'playing' && (p.phase !== 'playing' || s.playerNationId !== p.playerNationId) && s.playerNationId) {
      bindHighlight(null); this.highlight = null; this.paintHighlight();
      const n = s.nationById[s.playerNationId]; if (n) mapApi.fitBounds(n.bbox);
    } else if (p && s.phase === 'menu' && p.phase === 'playing') bindHighlight((id) => { this.highlight = id; this.paintHighlight(); });
  }
  private friends(s: GameStore): Set<NationId> {
    const me = s.playerNationId; const out = new Set<NationId>();
    if (!me) return out;
    out.add(me);
    const c = s.nations[me]?.coalitionId;
    if (c) for (const id in s.nations) if (s.nations[id]!.coalitionId === c) out.add(id);
    return out;
  }
  private paint(s: GameStore): void {
    const g = this.geom; if (!g) return;
    const m = this.map, me = s.playerNationId, playing = s.phase === 'playing';
    let changed = this.arcState.length === 0;
    for (const p of this.world.provinces) {
      const owner = (playing && s.provinces[p.id]?.owner) || p.nationId;
      if (this.painted[p.index] === owner) continue;
      changed = true; this.owners[p.index] = owner; this.painted[p.index] = owner;
      m.setFeatureState({ source: 'prov', id: p.index }, { c: this.colors[owner] ?? '#888888', occ: owner === p.nationId ? 0 : 1 });
    }
    const friends = playing ? this.friends(s) : new Set<NationId>();
    const foes = new Set<NationId>();
    if (playing && me) for (const id in s.nations) if (!friends.has(id) && s.relations[relationKey(me, id)]?.war) foes.add(id);
    const sig = `${[...friends].sort()}|${[...foes].sort()}`;
    if (!changed && sig === this.warSig) return;
    this.warSig = sig;
    g.topo.sides.forEach(([a, b], i) => {
      const l = this.owners[a]!, r = b < 0 ? null : this.owners[b]!;
      const nation = r !== null && l !== r;
      const war = nation && ((friends.has(l) && foes.has(r)) || (friends.has(r) && foes.has(l)));
      const own = (o: NationId | null) => o !== null && friends.has(o);
      // bagliore interno: pieno sui confini tra nazioni, tenue sulla costa
      const st = nation ? `n${l}${r}${war ? 1 : 0}${own(l) ? 1 : 0}${own(r) ? 1 : 0}` : r === null ? `c${l}${own(l) ? 1 : 0}` : '';
      if (this.arcState[i] === st || (st === '' && this.arcState[i] === undefined)) return;
      this.arcState[i] = st;
      m.setFeatureState({ source: 'borders', id: i }, {
        k: nation ? 1 : 0, w: war ? 1 : 0, l: this.colors[l] ?? '#888888', r: r ? this.colors[r] ?? '#888888' : '#000000',
        gl: nation ? (own(l) ? 1 : .8) : r === null ? (own(l) ? .6 : .2) : 0, gr: nation ? (own(r) ? 1 : .8) : 0,
      });
    });
  }
  private warSig = '';
  private buildings(s: GameStore): void {
    const f: GeoJSON.Feature[] = [];
    if (s.phase === 'playing') for (const p of this.world.provinces) {
      const b = s.provinces[p.id]?.buildings; if (!b) continue;
      const ids = (['industry', 'army_base', 'air_base', 'naval_base', 'recruiting_office', 'research_lab', 'hospital', 'bunker'] as const).filter((k) => (b[k] ?? 0) > 0);
      ids.forEach((k, i) => f.push({ type: 'Feature', properties: { icon: `b-${k}`, off: [(i - (ids.length - 1) / 2) * 19, 46] }, geometry: { type: 'Point', coordinates: p.center } }));
    }
    const key = JSON.stringify(f.map((x) => [x.properties, (x.geometry as GeoJSON.Point).coordinates]));
    if (key !== this.bldKey) { this.bldKey = key; this.src('buildings').setData({ type: 'FeatureCollection', features: f }); }
  }
  private bldKey = '';
  private nationLabels(s: GameStore): void {
    const dead = s.phase === 'playing' ? Object.values(s.nations).filter((n) => !n.alive).map((n) => n.id).sort() : [];
    const key = dead.join();
    if (key === this.deadKey) return;
    if (this.deadKey === null) this.baseFilter = this.map.getFilter('nation-name') as unknown[];
    this.deadKey = key;
    this.map.setFilter('nation-name', (dead.length ? [...this.baseFilter, ['!', ['in', ['get', 'id'], ['literal', dead]]]] : this.baseFilter) as never);
  }
  private deadKey: string | null = null;
  private baseFilter: unknown[] = [];
  private paintSelection(s: GameStore): void {
    if (!this.geom) return;
    const i = s.selectedProvinceId === null ? undefined : this.index[s.selectedProvinceId];
    this.src('sel').setData(i === undefined ? EMPTY : outline(this.geom, (k) => k === i));
  }
  private paintHighlight(): void {
    if (!this.geom) return;
    const id = this.highlight;
    this.src('hl').setData(id === null ? EMPTY : outline(this.geom, (k) => this.world.provinces[k]!.nationId === id));
  }

  /* ── ingressi ── */
  private hit(e: MapMouseEvent): MapHit {
    const ll = e.lngLat.wrap(); const pos: LngLat = [ll.lng, ll.lat];
    let i = this.locate?.at(ll.lng, ll.lat) ?? -1;
    if (i < 0) { // città costiere e isole minuscole: tolleranza sull'icona
      const { x, y } = e.point; const f = this.map.queryRenderedFeatures([[x - 11, y - 11], [x + 11, y + 11]], { layers: ['cities'] })[0];
      if (f?.id !== undefined) i = Number(f.id);
    }
    const o = e.originalEvent;
    return { pos, provinceId: i < 0 ? null : this.world.provinces[i]!.id, armyIds: this.units?.hitTest(e.point.x, e.point.y) ?? [], additive: o.shiftKey || o.ctrlKey || o.metaKey };
  }
  private bindInput(): void {
    const m = this.map, fine = matchMedia('(hover: hover) and (pointer: fine)').matches;
    m.on('click', (e) => {
      if (!this.locate) return;
      const h = this.hit(e);
      if (useGame.getState().phase === 'menu') { const p = h.provinceId === null ? undefined : this.world.provinces[this.index[h.provinceId]!]; if (p) emitMenuNationPick(p.nationId); return; }
      void handleMapClick(h);
    });
    if (fine) {
      m.on('mousemove', (e) => {
        if (this.frame || !this.locate) return;
        this.frame = requestAnimationFrame(() => {
          this.frame = 0;
          if (this.dead || m.isMoving()) return;
          const s = useGame.getState();
          const ll = e.lngLat.wrap(); this.hover(this.locate!.at(ll.lng, ll.lat));
          if (s.phase === 'playing' && s.mapMode !== 'select') void handleMapHover(this.hit(e));
          const over = s.phase === 'playing' && s.mapMode === 'select' && (this.units?.hitTest(e.point.x, e.point.y).length ?? 0) > 0;
          m.getCanvas().style.cursor = s.mapMode !== 'select' ? 'crosshair' : over || this.hovered >= 0 ? 'pointer' : '';
        });
      });
      m.on('mouseout', () => { this.hover(-1); void handleMapHover(null); });
    }
    const key = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      if (e.altKey || e.ctrlKey || e.metaKey || (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)))) return;
      const d = 130; const pan: Record<string, [number, number]> = { ArrowLeft: [-d, 0], ArrowRight: [d, 0], ArrowUp: [0, -d], ArrowDown: [0, d] };
      if (pan[e.key]) { if (t?.closest('[role="tablist"],[role="slider"],[role="listbox"],[role="menu"]')) return; e.preventDefault(); m.panBy(pan[e.key]!, { duration: 180, easing: (x) => x }); }
      else if (e.key === '+' || e.key === '=') m.zoomTo(m.getZoom() + .7, { duration: 220 });
      else if (e.key === '-') m.zoomTo(m.getZoom() - .7, { duration: 220 });
    };
    addEventListener('keydown', key); this.off.push(() => removeEventListener('keydown', key));
  }
  private hover(i: number): void {
    if (i === this.hovered) return;
    if (this.hovered >= 0) this.map.setFeatureState({ source: 'prov', id: this.hovered }, { h: 0 });
    this.hovered = i;
    if (i >= 0) this.map.setFeatureState({ source: 'prov', id: i }, { h: 1 });
  }
  private bindApi(): void {
    const m = this.map;
    mapApi.flyTo = (pos, zoom) => { m.flyTo({ center: this.nearest(pos), zoom: zoom ?? Math.max(m.getZoom(), 5), duration: 1100, essential: false }); };
    mapApi.fitBounds = ([w, s, e, n]) => {
      const cx = this.nearest([(w + e) / 2, (s + n) / 2])[0], half = (e - w) / 2, wide = this.el.clientWidth >= 900;
      m.fitBounds([[cx - half, s], [cx + half, n]], { padding: { top: 70, bottom: 80, left: wide ? 60 : 20, right: wide ? 60 : 20 }, maxZoom: 6, duration: 1200 });
    };
    mapApi.zoomBy = (d) => { m.zoomTo(m.getZoom() + d, { duration: 260 }); };
  }
  private nearest(p: LngLat): [number, number] { const c = this.map.getCenter().lng; return [p[0] + 360 * Math.round((c - p[0]) / 360), p[1]]; }
  /** Quota di mare nell'intorno del centro della vista, per l'ambiente sonoro. */
  private sea(): void {
    if (!this.locate) return;
    const w = this.el.clientWidth, h = this.el.clientHeight; let n = 0, s = 0;
    for (const fx of [.3, .4, .5, .6, .7]) for (const fy of [.3, .5, .7]) { const p = this.map.unproject([w * fx, h * fy]); n++; if (this.locate.at(p.lng, p.lat) < 0) s++; }
    audio.setSeaRatio(s / n);
  }

  destroy(): void {
    this.dead = true;
    bindHighlight(null);
    for (const f of this.off) f();
    if (this.frame) cancelAnimationFrame(this.frame);
    this.fog?.destroy(); this.units?.destroy();
    mapApi.flyTo = mapApi.fitBounds = mapApi.zoomBy = () => {};
    this.map.remove();
  }
}
