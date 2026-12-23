import type * as GeoJSON from 'geojson';
import { useEffect, useRef } from 'react';
import { AttributionControl, Map as MlMap, addProtocol, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from 'maplibre-gl';
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url';
import { relationKey, type BuildingId, type CityId, type LngLat, type NationId, type ProvinceId, type WorldData } from '@gd/shared';
import { audio } from '../audio/index.ts';
import { handleMapClick, handleMapHover, type MapHit } from '../game/interaction.ts';
import { useGame, type GameStore } from '../game/store.ts';
import { attachUnitLayer, type UnitLayer } from './units/index.ts';
import { Fog } from './fog.ts';
import { CityLocator, cityFC } from './cityLayer.ts';
import { ProvinceLocator, decode, navRoads, outline, provinceLabelFC, smooth, unpack, type Compact, type Geometry, type Topology } from './geometry.ts';
import { addImages } from './images.ts';
import { bindHighlight, detachCamera, emitMenuNationPick, mapApi, replayCamera } from './mapApi.ts';
import { mix, strategicPaint } from './strategic.ts';
import { BASE_LOOK, CLOSE_PROTOCOL, EMPTY, FOG_LAYER, TILE_PROTOCOL, WORLD_BASE, buildStyle } from './style.ts';
import './map.css';

setWorkerUrl(new URL(workerUrl, document.baseURI).href);

const json = async <T,>(name: string): Promise<T> => {
  const r = await fetch(`${WORLD_BASE}${name}`);
  if (!r.ok) throw new Error(`Dati della mappa non disponibili: ${name} (${r.status})`);
  return r.json() as Promise<T>;
};

/** Tessere dipinte. Il livello 6 esiste solo dove serve; altrove si restituisce un pixel trasparente e resta visibile il livello base. */
let detailIndex: Promise<Set<string>> | null = null;
const blank = () => createImageBitmap(new ImageData(1, 1));
const loadIndex = () => json<{ tiles: string[] }>('tiles/index.json').then((t) => new Set(t.tiles));
let protocolReady = false;
function registerTiles(): void {
  if (protocolReady) return;
  protocolReady = true;
  registerClose();
  addProtocol(TILE_PROTOCOL, async (req, abort) => {
    detailIndex ??= loadIndex();
    const [z, x, y] = req.url.slice(TILE_PROTOCOL.length + 3).split('/');
    if (Number(z) > 5 && !(await detailIndex).has(`${x}/${y}`)) return { data: await blank() };
    const r = await fetch(`${WORLD_BASE}tiles/${z}/${x}/${y}.webp`, { signal: abort.signal });
    return { data: r.ok ? await r.arrayBuffer() : await blank() };
  });
}

/** Il dettaglio ravvicinato nasce in un worker dedicato, così lo scorrimento resta fluido. */
let closeWorker: Worker | null = null, closeSeq = 0;
const closeJobs = new Map<number, (b: ImageBitmap | null) => void>();
/** Le tessere sorgente si leggono qui e non nel worker: la build impacchettata le serve sostituendo window.fetch. */
const sources = new Map<string, Promise<Blob>>();
function sourceTile(key: string): Promise<Blob> {
  let s = sources.get(key);
  if (s) sources.delete(key);
  else { s = fetch(`${WORLD_BASE}tiles/${key}.webp`).then((r) => { if (!r.ok) throw new Error(`Tessera ${key}: ${r.status}`); return r.blob(); }); s.catch(() => sources.delete(key)); }
  sources.set(key, s);
  if (sources.size > 32) sources.delete(sources.keys().next().value!);
  return s;
}
function registerClose(): void {
  addProtocol(CLOSE_PROTOCOL, async (req, abort) => {
    detailIndex ??= loadIndex();
    const [z, x, y, dense] = req.url.slice(CLOSE_PROTOCOL.length + 3).split('/').map(Number) as [number, number, number, number];
    const src = (await detailIndex).has(`${x >> (z - 6)}/${y >> (z - 6)}`) ? 6 : 5, key = `${src}/${x >> (z - src)}/${y >> (z - src)}`;
    const blob = await sourceTile(key);
    if (abort.signal.aborted) throw new DOMException('Annullato', 'AbortError');
    if (!closeWorker) {
      closeWorker = new Worker(new URL('./close.worker.ts', import.meta.url), { type: 'module' });
      closeWorker.onmessage = (e: MessageEvent<{ id: number; image: ImageBitmap | null }>) => { closeJobs.get(e.data.id)?.(e.data.image); closeJobs.delete(e.data.id); };
    }
    const id = ++closeSeq, w = closeWorker;
    const image = await new Promise<ImageBitmap | null>((ok, no) => {
      closeJobs.set(id, ok); w.postMessage({ id, z, x, y, dense, src, key, blob, base: WORLD_BASE });
      abort.signal.addEventListener('abort', () => { w.postMessage({ cancel: id }); closeJobs.delete(id); no(new DOMException('Annullato', 'AbortError')); });
    });
    return { data: image ?? await blank() };
  });
}

/** Dati caricati solo quando ci si avvicina. */
const LAZY: { zoom: number; source: string; file: string; smooth?: number }[] = [
  { zoom: 2.6, source: 'lakes', file: 'lakes' }, { zoom: 3.2, source: 'rivers', file: 'rivers' }, { zoom: 4.8, source: 'urban', file: 'urban' }, { zoom: 5.4, source: 'rivers-hi', file: 'rivers-hi', smooth: 1 },
  { zoom: 5.8, source: 'places', file: 'places' }, { zoom: 6, source: 'roads', file: 'roads', smooth: 2 }, { zoom: 6.6, source: 'rails', file: 'rails' },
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
  private cities: CityLocator;
  private cityIndex: Record<CityId, number>;
  private hoveredCity = -1;
  private pickedCity = -1;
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
    this.cities = new CityLocator(world); this.cityIndex = Object.fromEntries(world.cities.map((c) => [c.id, c.index]));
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
      this.src('cities').setData(cityFC(this.world, this.cities));
      this.src('provlab').setData(provinceLabelFC(this.world));
      this.src('nav').setData(navRoads(this.world));
      this.src('ports').setData(this.portFC());
      const g = decode(await json<Topology>('geo/topology.json'));
      if (this.dead) return;
      this.useGeometry(g);
      this.fog = new Fog(m, g, this.el.clientWidth < 700);
      m.addSource('fog', this.fog.source()); m.addLayer(FOG_LAYER, 'coast'); if (this.look) this.applyLook();
      this.units = attachUnitLayer(m, this.el);
      this.off.push(useGame.subscribe((s, p) => this.sync(s, p)));
      bindHighlight((id) => { this.highlight = id; this.paintHighlight(); });
      this.sync(useGame.getState(), null);
      this.bindApi();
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
    this.arcState = [];
    this.src('prov').setData(g.provinceFC); this.src('borders').setData(g.borderFC); this.src('glow').setData(g.glowFC);
    this.paint(useGame.getState()); this.paintSelection(useGame.getState()); this.paintHighlight();
  }

  /** Passa alle geometrie fini a piccoli passi e solo a mappa ferma, per non interrompere lo scorrimento. */
  private async refine(t: Topology): Promise<void> {
    const m = this.map;
    const rest = () => new Promise<boolean>((ok) => {
      const go = (): void => { if (this.dead) ok(false); else if (m.isMoving()) setTimeout(go, 120); else setTimeout(() => ok(!this.dead), 30); };
      go();
    });
    if (!(await rest())) return;
    const g = decode(t, 100000);
    if (!(await rest())) return;
    const locate = new ProvinceLocator(g);
    this.src('prov').setData(g.provinceFC);
    if (!(await rest())) return;
    this.src('borders').setData(g.borderFC); this.src('glow').setData(g.glowFC);
    this.geom = g; this.locate = locate; this.arcState = [];
    this.paint(useGame.getState());
    if (!(await rest())) return;
    this.paintSelection(useGame.getState()); this.paintHighlight();
  }

  /** Carica i dati di dettaglio quando la scala li richiede. */
  private lazy(): void {
    const z = this.map.getZoom();
    for (const l of LAZY) if (z >= l.zoom && !this.loaded.has(l.source)) { this.loaded.add(l.source); void this.fill(l.source, l.file, l.smooth); }
    if (z >= 5.2 && !this.hiPending) {
      this.hiPending = true;
      void json<Topology>('geo/topology-hi.json').then((t) => { return this.refine(t); }).catch((e: unknown) => { this.hiPending = false; console.error('[mappa]', e); });
    }
  }

  private async fill(source: string, file: string, times = 0): Promise<void> {
    try {
      const fc = unpack(await json<Compact>(`geo/${file}.json`)); if (this.dead) return;
      if (times) for (const f of fc.features) {
        const g = f.geometry;
        if (g.type === 'LineString') g.coordinates = smooth(g.coordinates as LngLat[], times); else if (g.type === 'MultiLineString') g.coordinates = g.coordinates.map((l) => smooth(l as LngLat[], times));
      }
      this.src(source).setData(fc);
    } catch (e) { this.loaded.delete(source); console.error('[mappa]', e); }
  }

  /* ── stato di gioco → mappa ── */
  private sync(s: GameStore, p: GameStore | null): void {
    if (!p || s.provinces !== p.provinces || s.phase !== p.phase || s.relations !== p.relations || s.coalitions !== p.coalitions || s.playerNationId !== p.playerNationId || s.mapStyle !== p.mapStyle || s.strategicColors !== p.strategicColors || (s.mapStyle === 'strategic' && s.nations !== p.nations)) {
      if (!p || s.phase !== p.phase || s.playerNationId !== p.playerNationId) { this.painted = []; }
      this.paint(s);
    }
    if (!p || s.provinces !== p.provinces || s.cities !== p.cities || s.phase !== p.phase) this.buildings(s);
    if (!p || s.selectedProvinceId !== p.selectedProvinceId) this.paintSelection(s);
    if (!p || s.selectedCityId !== p.selectedCityId) this.paintCity(s);
    if (!p || s.nations !== p.nations || s.phase !== p.phase) this.nationLabels(s);
    if (this.fog && (!p || s.vision !== p.vision || s.provinces !== p.provinces || s.phase !== p.phase || s.coalitions !== p.coalitions)) {
      const on = s.phase === 'playing' && s.playerNationId !== null;
      if (!p || on !== (p.phase === 'playing' && p.playerNationId !== null)) this.fog.show(on);
      if (on) { const f = this.friends(s); const l: number[] = []; this.owners.forEach((o, i) => { if (f.has(o)) l.push(i); }); this.fog.update(l, s.vision); }
    }
    if (s.phase === 'playing' && (p?.phase !== 'playing' || s.playerNationId !== p.playerNationId) && s.playerNationId) {
      bindHighlight(null); this.highlight = null; this.paintHighlight();
      this.goHome(s, p === null);
    } else if (p && s.phase === 'menu' && p.phase === 'playing') bindHighlight((id) => { this.highlight = id; this.paintHighlight(); });
  }
  /** Nuova partita o caricamento: la vista va sulla capitale, a una scala adatta all'estensione della nazione. */
  private goHome(s: GameStore, now: boolean): void {
    const n = s.nationById[s.playerNationId!], c = n && s.provinceById[n.capitalProvinceId]; if (!n || !c) return;
    const span = Math.max(n.bbox[3] - n.bbox[1], (n.bbox[2] - n.bbox[0]) * .6, 1), zoom = Math.min(5.8, Math.max(4.2, Math.log2(((this.el.clientHeight - 150) * 360) / (512 * span)) - .4));
    if (now) this.map.jumpTo({ center: c.center, zoom }); else this.map.flyTo({ center: this.nearest(c.center), zoom, duration: 1400 });
  }
  private friends(s: GameStore): Set<NationId> {
    const me = s.playerNationId; const out = new Set<NationId>();
    if (!me) return out;
    out.add(me);
    const c = s.nations[me]?.coalitionId;
    if (c) for (const id in s.nations) if (s.nations[id]!.coalitionId === c) out.add(id);
    return out;
  }
  /** Colori di province e confini dal proprietario attuale. In modalità strategica cambia solo la tavolozza: proprietari e dati restano gli stessi. */
  private paint(s: GameStore): void {
    const g = this.geom; if (!g) return;
    const m = this.map, me = s.playerNationId, playing = s.phase === 'playing', strategic = playing && s.mapStyle === 'strategic';
    let changed = this.arcState.length === 0;
    for (const p of this.world.provinces) this.owners[p.index] = (playing && s.provinces[p.id]?.owner) || p.nationId;
    const tint = strategic ? strategicPaint(s, this.world, this.owners, this.colors) : this.owners.map((o) => this.colors[o] ?? '#888888');
    for (const p of this.world.provinces) {
      const key = `${this.owners[p.index]}${tint[p.index]}`;
      if (this.painted[p.index] === key) continue;
      changed = true; this.painted[p.index] = key;
      m.setFeatureState({ source: 'prov', id: p.index }, { c: tint[p.index], occ: this.owners[p.index] === p.nationId ? 0 : 1 });
    }
    const free = strategic ? s.strategicColors.uncontrolled : '';
    if (this.look !== strategic || this.freeColor !== free) {
      this.freeColor = free; m.setPaintProperty('free', 'fill-color', free || '#888888');
      if (this.look !== strategic) { this.look = strategic; this.applyLook(); }
    }
    const friends = playing ? this.friends(s) : new Set<NationId>();
    const foes = new Set<NationId>();
    if (playing && me) for (const id in s.nations) if (!friends.has(id) && s.relations[relationKey(me, id)]?.war) foes.add(id);
    const sig = `${[...friends].sort()}|${[...foes].sort()}`;
    if (!changed && sig === this.warSig) return;
    this.warSig = sig;
    // in strategica molti vicini hanno la stessa tinta: l'alone più chiaro tiene leggibili i confini nazionali
    const light = new Map<string, string>(), edge = (c: string) => { if (!strategic) return c; let v = light.get(c); if (!v) light.set(c, v = mix(c, '#ffffff', .3)); return v; };
    g.topo.sides.forEach(([a, b], i) => {
      const l = this.owners[a]!, r = b < 0 ? null : this.owners[b]!, cl = edge(tint[a]!), cr = b < 0 ? '#000000' : edge(tint[b]!);
      const nation = r !== null && l !== r;
      const war = nation && ((friends.has(l) && foes.has(r)) || (friends.has(r) && foes.has(l)));
      const own = (o: NationId | null) => o !== null && friends.has(o);
      // bagliore interno: pieno sui confini tra nazioni, tenue sulla costa
      const st = nation ? `n${cl}${cr}${war ? 1 : 0}${own(l) ? 1 : 0}${own(r) ? 1 : 0}` : r === null ? `c${cl}${own(l) ? 1 : 0}` : '';
      if (this.arcState[i] === st || (st === '' && this.arcState[i] === undefined)) return;
      this.arcState[i] = st;
      const f = { k: nation ? 1 : 0, w: war ? 1 : 0, l: cl, r: cr, gl: nation ? (own(l) ? 1 : .8) : r === null ? (own(l) ? .6 : .18) : 0, gr: nation ? (own(r) ? 1 : .8) : 0 };
      m.setFeatureState({ source: 'borders', id: g.idBase + i }, f); m.setFeatureState({ source: 'glow', id: g.idBase + i }, f);
    });
  }
  private look = false;
  private applyLook(): void { for (const [layer, prop, political, tactical] of BASE_LOOK) if (this.map.getLayer(layer)) this.map.setPaintProperty(layer, prop as never, (this.look ? tactical : political) as never); }
  private freeColor = '';
  private warSig = '';
  private buildings(s: GameStore): void {
    const f: GeoJSON.Feature[] = [];
    const add = (b: Partial<Record<BuildingId, number>> | undefined, pos: LngLat, dy: number, kinds: readonly BuildingId[]) => {
      const ids = b ? kinds.filter((k) => (b[k] ?? 0) > 0) : [];
      ids.forEach((k, i) => f.push({ type: 'Feature', properties: { icon: `b-${k}`, off: [(i - (ids.length - 1) / 2) * 19, dy] }, geometry: { type: 'Point', coordinates: pos } }));
    };
    if (s.phase === 'playing') {
      for (const c of this.world.cities) add(s.cities[c.id]?.buildings, c.pos, 45, ['army_base', 'air_base', 'naval_base', 'recruiting_office', 'research_lab', 'hospital']);
      for (const p of this.world.provinces) add(s.provinces[p.id]?.buildings, p.center, p.isCity ? 65 : 30, ['industry', 'bunker']);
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
    for (const l of ['nation-name', 'nation-name-near']) this.map.setFilter(l, (dead.length ? [...this.baseFilter, ['!', ['in', ['get', 'id'], ['literal', dead]]]] : this.baseFilter) as never);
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
    const ll = e.lngLat.wrap(), pos: LngLat = [ll.lng, ll.lat], o = e.originalEvent, { x, y } = e.point;
    const city = this.world.cities[this.cities.at(this.map, x, y, this.touch(o))];
    const i = this.locate?.at(ll.lng, ll.lat) ?? -1;
    return {
      pos, point: [o.clientX, o.clientY], cityId: city?.id ?? null,
      provinceId: i >= 0 ? this.world.provinces[i]!.id : city?.provinceId ?? null, // città costiere e isole minuscole
      armyIds: this.units?.hitTest(x, y) ?? [], additive: o.shiftKey || o.ctrlKey || o.metaKey,
    };
  }
  private touch(o: MouseEvent): boolean { const t = (o as PointerEvent).pointerType; return t ? t === 'touch' : !matchMedia('(pointer: fine)').matches; }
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
          const s = useGame.getState(), h = this.hit(e), select = s.mapMode === 'select', army = select && h.armyIds.length > 0;
          this.hoverCity(army || h.cityId === null ? -1 : this.cityIndex[h.cityId]!);
          this.hover(army || h.cityId !== null || h.provinceId === null ? -1 : this.index[h.provinceId]!);
          if (s.phase === 'playing') void handleMapHover(h);
          m.getCanvas().style.cursor = s.phase === 'playing' && !select ? 'crosshair' : army || h.cityId !== null || h.provinceId !== null ? 'pointer' : '';
        });
      });
      const leave = (): void => { this.hover(-1); this.hoverCity(-1); void handleMapHover(null); };
      m.on('mouseout', leave); m.on('movestart', leave);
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
  private hoverCity(i: number): void {
    if (i === this.hoveredCity) return;
    if (this.hoveredCity >= 0) this.cityState(this.hoveredCity, { h: 0 });
    this.hoveredCity = i;
    if (i >= 0) this.cityState(i, { h: 1 });
  }
  /** Simbolo e area urbana della città hanno lo stesso indice nelle due sorgenti. */
  private cityState(id: number, state: Record<string, number>): void { for (const source of ['cities', 'urban']) this.map.setFeatureState({ source, id }, state); }
  private paintCity(s: GameStore): void {
    const i = s.selectedCityId === null ? -1 : this.cityIndex[s.selectedCityId] ?? -1;
    if (this.pickedCity >= 0) this.cityState(this.pickedCity, { sel: 0 });
    this.pickedCity = i;
    if (i >= 0) this.cityState(i, { sel: 1 });
  }
  private bindApi(): void {
    const m = this.map;
    mapApi.flyTo = (pos, zoom) => { m.flyTo({ center: this.nearest(pos), zoom: zoom ?? Math.max(m.getZoom(), 5), duration: 1100, essential: false }); };
    mapApi.fitBounds = ([w, s, e, n]) => {
      const cx = this.nearest([(w + e) / 2, (s + n) / 2])[0], half = (e - w) / 2, wide = this.el.clientWidth >= 900;
      m.fitBounds([[cx - half, s], [cx + half, n]], { padding: { top: 70, bottom: 80, left: wide ? 60 : 20, right: wide ? 60 : 20 }, maxZoom: 6, duration: 1200 });
    };
    mapApi.zoomBy = (d) => { m.zoomTo(m.getZoom() + d, { duration: 260 }); };
    mapApi.provinceAt = ([lng, lat]) => { const i = this.locate?.at(lng, lat) ?? -1; return i < 0 ? null : this.world.provinces[i]!.id; };
    replayCamera();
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
    detachCamera();
    this.map.remove();
  }
}
