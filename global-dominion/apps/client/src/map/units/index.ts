import type { Map as MlMap } from 'maplibre-gl';
import {
  TICK_MINUTES, UNITS, alongLine, relationKey, tickToDate, type ArmyId, type ArmyView, type LngLat, type NationId,
} from '@gd/shared';
import { liveTick, onGameEvents, useGame, type GameStore } from '../../game/store.ts';
import { drawSprite, drawSymbol, flagBitmap, loadSprites } from './assets.ts';
import { addEffect, drawEffects, hasEffects } from './effects.ts';

/** Strato delle unità: canvas 2D sopra MapLibre. Interpola il moto tra due aggiornamenti del motore. */
export interface UnitLayer { hitTest(x: number, y: number): ArmyId[]; destroy(): void }

type Side = 'own' | 'ally' | 'enemy' | 'neutral';
const SIDE: Record<Side, string> = { own: '#7fd0a0', ally: '#6fb7e6', enemy: '#ea5a4a', neutral: '#b9bfc4' };
interface Token { ids: ArmyId[]; lead: ArmyView; x: number; y: number; r: number; heading: number; side: Side; size: number; hp: number; moving: boolean; selected: boolean; battle: boolean }

const FONT = '"Barlow Condensed","Roboto Condensed","Arial Narrow",system-ui,sans-serif';

export function attachUnitLayer(map: MlMap, container: HTMLElement): UnitLayer {
  (window as unknown as { __gdMap?: MlMap }).__gdMap = map; // aggancio per le prove e2e, come window.__gd
  const canvas = document.createElement('canvas');
  canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;pointer-events:none;z-index:2';
  canvas.dataset.layer = 'units';
  container.appendChild(canvas);
  const g = canvas.getContext('2d')!;
  let w = 0, h = 0, raf = 0, dirty = true, last = 0, destroyed = false;
  let tokens: Token[] = [];
  let box: { x0: number; y0: number; x1: number; y1: number } | null = null;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
  const invalidate = () => { dirty = true; };

  const resize = () => {
    const dpr = Math.min(2, devicePixelRatio || 1);
    w = container.clientWidth; h = container.clientHeight;
    canvas.width = Math.round(w * dpr); canvas.height = Math.round(h * dpr);
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    invalidate();
  };
  const ro = new ResizeObserver(resize); ro.observe(container); resize();
  loadSprites(invalidate);

  const sideOf = (s: GameStore, owner: NationId): Side => {
    const me = s.playerNationId;
    if (!me || owner === me) return 'own';
    if (s.relations[relationKey(me, owner)]?.war) return 'enemy';
    const c = s.nations[me]?.coalitionId;
    return c && c === s.nations[owner]?.coalitionId ? 'ally' : 'neutral';
  };
  /** Proietta scegliendo la copia del mondo più vicina al centro. */
  const project = (p: LngLat) => {
    const c = map.getCenter().lng;
    return map.project([p[0] + 360 * Math.round((c - p[0]) / 360), p[1]]);
  };
  const projectLine = (pts: readonly LngLat[]) => {
    const c = map.getCenter().lng;
    let prev = pts[0]![0] + 360 * Math.round((c - pts[0]![0]) / 360);
    return pts.map(([lng, lat]) => { prev = lng + 360 * Math.round((prev - lng) / 360); return map.project([prev, lat]); });
  };
  const livePos = (a: ArmyView, elapsedTicks: number): { pos: LngLat; heading: number; km: number } => {
    if (!a.motion || a.motion.points.length < 2) return { pos: a.pos, heading: a.heading, km: 0 };
    const km = Math.max(0, (elapsedTicks * TICK_MINUTES * a.motion.speed) / 60);
    const p = alongLine(a.motion.points, km);
    return { pos: p.pos, heading: p.heading, km };
  };

  const buildTokens = (s: GameStore, zoom: number): Token[] => {
    const elapsed = liveTick(s) - s.tick;
    const sel = new Set(s.selectedArmyIds);
    const out: Token[] = [];
    const cells = new Map<string, Token>();
    // raggruppa armate ferme della stessa nazione che si sovrapporrebbero
    const cell = zoom < 3.6 ? 40 : zoom < 5 ? 34 : 24;
    const m = 60;
    for (const id in s.armies) {
      const a = s.armies[id]!;
      const side = sideOf(s, a.owner);
      const selected = sel.has(id);
      if (zoom < 3 && side === 'neutral') continue; // a scala continentale solo forze rilevanti
      const { pos, heading } = livePos(a, elapsed);
      let { x, y } = project(pos);
      // navi in porto: scostate verso il largo, così la città resta leggibile e toccabile
      const city = a.domain === 'sea' && !a.motion && a.provinceId ? s.provinceById[a.provinceId]?.center : null;
      if (city && zoom >= 3.6) {
        const c = project(city), dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy), want = zoom < 4.4 ? 34 : 62;
        if (d < want) { const k = d > 0.5 ? want / d : 0; x = c.x + (k ? dx * k : 0); y = c.y + (k ? dy * k : want); }
      }
      if (x < -m || y < -m || x > w + m || y > h + m) continue;
      const moving = !!a.motion;
      const key = `${a.owner}:${a.domain === 'air' && a.airborne ? 'a' : ''}${Math.round(x / cell)}:${Math.round(y / cell)}`;
      const prev = selected || (moving && zoom >= 4) ? undefined : cells.get(key);
      if (prev && !prev.selected) {
        prev.ids.push(id);
        prev.hp = (prev.hp * prev.size + a.hp * a.size) / Math.max(1, prev.size + a.size);
        prev.size += a.size;
        prev.battle ||= a.inBattle;
        if (rankOf(a) > rankOf(prev.lead)) { prev.lead = a; prev.heading = heading; }
        continue;
      }
      // ferme: sopra il punto della città, per non coprirne nome ed edifici
      const lift = moving || a.airborne || a.domain === 'sea' || a.embarked ? 0 : zoom < 3.6 ? 12 : zoom < 4.4 ? 18 : 22 + spriteSize(zoom) * 0.42;
      const t: Token = { ids: [id], lead: a, x, y: y - lift, r: 0, heading, side, size: a.size, hp: a.hp, moving, selected, battle: a.inBattle };
      out.push(t);
      if (!selected && !(moving && zoom >= 4)) cells.set(key, t);
    }
    // separa gettoni sovrapposti di nazioni diverse o dominî diversi
    const gap = zoom < 5 ? 28 : 38;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i]!, b = out[j]!;
      if (Math.abs(a.y - b.y) > gap || (a.moving && b.moving)) continue;
      const dx = b.x - a.x, d = Math.abs(dx);
      if (d >= gap) continue;
      const push = (gap - d) / 2 * (dx < 0 ? -1 : 1);
      a.x -= push; b.x += push;
    }
    return out.sort((p, q) => Number(p.selected) - Number(q.selected) || p.y - q.y);
  };

  const polyline = (pts: { x: number; y: number }[]) => { g.beginPath(); pts.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y))); };
  const drawPath = (points: readonly LngLat[], color: string, now: number, width = 2.5) => {
    if (points.length < 2) return;
    const pts = projectLine(points);
    g.lineJoin = 'round'; g.lineCap = 'round';
    polyline(pts); g.strokeStyle = 'rgba(8,12,15,.6)'; g.lineWidth = width + 2.5; g.setLineDash([]); g.stroke();
    polyline(pts); g.strokeStyle = color; g.lineWidth = width; g.setLineDash([8, 6]); g.lineDashOffset = reduced ? 0 : -(now / 45) % 14; g.stroke();
    g.setLineDash([]);
    const e = pts[pts.length - 1]!;
    let k = pts.length - 2;
    while (k > 0 && Math.hypot(pts[k]!.x - e.x, pts[k]!.y - e.y) < 6) k--;
    const a = Math.atan2(e.y - pts[k]!.y, e.x - pts[k]!.x);
    g.fillStyle = color; g.strokeStyle = 'rgba(8,12,15,.8)'; g.lineWidth = 1;
    g.beginPath(); g.moveTo(e.x, e.y); g.lineTo(e.x - 13 * Math.cos(a - 0.45), e.y - 13 * Math.sin(a - 0.45)); g.lineTo(e.x - 9 * Math.cos(a), e.y - 9 * Math.sin(a)); g.lineTo(e.x - 13 * Math.cos(a + 0.45), e.y - 13 * Math.sin(a + 0.45)); g.closePath(); g.stroke(); g.fill();
    return e;
  };
  const label = (text: string, x: number, y: number, color = '#e9edf0') => {
    g.font = `600 13px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const tw = g.measureText(text).width + 12;
    g.fillStyle = 'rgba(14,19,23,.88)'; g.beginPath(); g.roundRect(x - tw / 2, y - 10, tw, 20, 3); g.fill();
    g.fillStyle = color; g.fillText(text, x, y + 1);
  };
  /** Cerchio geodetico di raggio km. */
  const rangeCircle = (c: LngLat, km: number, stroke: string, fill: string, dash: number[]) => {
    const pts: LngLat[] = [];
    const d = km / 6371, la = (c[1] * Math.PI) / 180;
    for (let i = 0; i <= 72; i++) {
      const b = (i / 72) * Math.PI * 2;
      const l2 = Math.asin(Math.sin(la) * Math.cos(d) + Math.cos(la) * Math.sin(d) * Math.cos(b));
      pts.push([c[0] + (Math.atan2(Math.sin(b) * Math.sin(d) * Math.cos(la), Math.cos(d) - Math.sin(la) * Math.sin(l2)) * 180) / Math.PI, (Math.max(-1.48, Math.min(1.48, l2)) * 180) / Math.PI]);
    }
    polyline(projectLine(pts)); g.fillStyle = fill; g.fill(); g.setLineDash(dash); g.strokeStyle = stroke; g.lineWidth = 1.5; g.stroke(); g.setLineDash([]);
  };

  const drawToken = (t: Token, zoom: number, now: number, s: GameStore) => {
    const { x, y, lead } = t, col = SIDE[t.side];
    const showSprite = zoom >= 4.4 && lead.leadUnit !== null;
    const sprite = spriteSize(zoom);
    const sizeText = String(Math.max(1, t.size));
    if (t.selected) {
      const p = reduced ? 1 : 1 + 0.06 * Math.sin(now / 220);
      const rx = (showSprite ? sprite * 0.5 : 24) * p;
      g.strokeStyle = '#f0c45c'; g.lineWidth = 2.5; g.beginPath(); g.ellipse(x, y + (showSprite ? sprite * 0.08 : 0), rx, rx * 0.62, 0, 0, Math.PI * 2); g.stroke();
      g.fillStyle = 'rgba(240,196,92,.16)'; g.fill();
    }
    let plateY = y;
    if (showSprite) {
      const lift = lead.airborne ? sprite * 0.18 : 0;
      // basetta nel colore dello schieramento: stacca la sagoma dal terreno
      if (!lead.airborne && lead.domain !== 'sea' && !lead.embarked) {
        g.beginPath(); g.ellipse(x, y + sprite * 0.1, sprite * 0.42, sprite * 0.25, 0, 0, Math.PI * 2);
        g.fillStyle = 'rgba(236,232,214,.34)'; g.fill(); g.strokeStyle = `${col}b0`; g.lineWidth = 1.2; g.stroke();
      }
      const type = lead.embarked ? 'transport_ship' : lead.leadUnit!;
      if (drawSprite(g, type, t.heading, x, y - lift, sprite)) plateY = y + sprite * 0.36 + 7;
    }
    // targhetta: bandiera · simbolo · numero · barra dei punti ferita
    g.font = `700 13px ${FONT}`;
    const tw = Math.max(9, g.measureText(sizeText).width);
    const small = zoom < 3.6;
    const pw = (small ? 20 : 20 + 17) + tw + 8, ph = 17, px = x - pw / 2, py = plateY - ph / 2;
    if (t.ids.length > 1) { g.fillStyle = 'rgba(14,19,23,.9)'; g.strokeStyle = col; g.lineWidth = 1; g.beginPath(); g.roundRect(px + 3, py - 3, pw, ph, 2.5); g.fill(); g.stroke(); }
    g.fillStyle = 'rgba(17,23,28,.94)'; g.strokeStyle = col; g.lineWidth = 1.5;
    g.beginPath(); g.roundRect(px, py, pw, ph, 2.5); g.fill(); g.stroke();
    const iso = s.nationById[lead.owner]?.iso2;
    const flag = iso ? flagBitmap(iso, invalidate) : null;
    if (flag) g.drawImage(flag, px + 2.5, py + 2.5, 16, 12); else { g.fillStyle = s.nationById[lead.owner]?.color ?? '#888'; g.fillRect(px + 2.5, py + 2.5, 16, 12); }
    let tx = px + 21;
    if (!small) {
      g.strokeStyle = '#dfe5e9'; g.fillStyle = '#dfe5e9'; g.lineWidth = 1.3; drawSymbol(g, lead.embarked ? 'transport_ship' : lead.leadUnit, tx + 7.5, py + ph / 2, 14, 10); tx += 17;
    }
    g.fillStyle = '#f2f5f7'; g.font = `700 13px ${FONT}`; g.textAlign = 'left'; g.textBaseline = 'middle'; g.fillText(sizeText, tx + 1, py + ph / 2 + 1);
    if (lead.intel === 'full') {
      g.fillStyle = '#0d1114'; g.fillRect(px, py + ph + 1, pw, 3);
      g.fillStyle = t.hp > 0.6 ? '#79c27d' : t.hp > 0.3 ? '#e0b040' : '#dd4b39'; g.fillRect(px, py + ph + 1, pw * Math.max(0.03, t.hp), 3);
    }
    if (t.battle) {
      const p = reduced ? 1 : 0.85 + 0.15 * Math.sin(now / 130), bx = px + pw + 7, by = py + ph / 2;
      g.fillStyle = '#c6362a'; g.beginPath(); g.arc(bx, by, 8 * p, 0, Math.PI * 2); g.fill();
      g.strokeStyle = '#fff'; g.lineWidth = 1.7; g.beginPath(); g.moveTo(bx - 4, by - 4); g.lineTo(bx + 4, by + 4); g.moveTo(bx + 4, by - 4); g.lineTo(bx - 4, by + 4); g.stroke();
    }
    t.r = showSprite ? Math.max(22, sprite * 0.42) : 22;
  };

  const time = (s: GameStore, tick: number) => {
    const d = tickToDate(s.startDate, tick), n = tickToDate(s.startDate, s.tick);
    const hm = `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
    const days = Math.floor(d.getTime() / 864e5) - Math.floor(n.getTime() / 864e5);
    return days > 0 ? `${hm} (+${days} g)` : hm;
  };

  const draw = (now: number) => {
    const s = useGame.getState();
    g.clearRect(0, 0, w, h);
    if (s.phase !== 'playing') { tokens = []; return; }
    const zoom = map.getZoom();
    const elapsed = liveTick(s) - s.tick;
    for (const id of s.selectedArmyIds) {
      const a = s.armies[id];
      if (!a || a.intel !== 'full') continue;
      const lp = livePos(a, elapsed);
      if (a.domain === 'air' && a.base && a.owner === s.playerNationId) {
        const base = a.base.provinceId ? s.provinceById[a.base.provinceId]?.center : a.base.carrierId ? s.armies[a.base.carrierId]?.pos : null;
        if (base && a.autonomy > 0) rangeCircle(base, a.autonomy, 'rgba(111,183,230,.75)', 'rgba(111,183,230,.05)', [10, 7]);
      }
      if (a.range > 0) rangeCircle(lp.pos, a.range, 'rgba(234,90,74,.85)', 'rgba(234,90,74,.07)', [4, 5]);
      if (a.order.kind === 'patrol') rangeCircle(a.order.center, 120, 'rgba(240,196,92,.8)', 'rgba(240,196,92,.06)', [3, 5]);
      if (a.motion) {
        const at = alongLine(a.motion.points, lp.km);
        const hostile = a.order.kind.startsWith('attack') || a.order.kind === 'strike';
        const end = drawPath([lp.pos, ...a.motion.points.slice(at.index + 1)], a.owner !== s.playerNationId ? SIDE.enemy : hostile ? '#ff7a5c' : '#8fe0ae', now);
        if (end && a.owner === s.playerNationId) label(time(s, a.motion.arrivalTick), end.x, end.y - 18);
      }
    }
    if (s.preview?.points.length) {
      const e = drawPath(s.preview.points, s.preview.ok ? (s.preview.attack ? '#ff7a5c' : '#f0c45c') : '#8a9299', now, 3);
      if (e && s.preview.ok) label(`${Math.round(s.preview.km).toLocaleString('it-IT')} km · ${time(s, s.preview.arrivalTick)}`, e.x, e.y - 18, '#f0c45c');
    }
    tokens = buildTokens(s, zoom);
    for (const t of tokens) drawToken(t, zoom, now, s);
    for (const b of s.battles) if (s.speed && Math.random() < 0.02 * s.speed) addEffect('shell', b.pos);
    drawEffects(g, now, Math.max(0.6, Math.min(1.6, (zoom - 1) / 4)), project);
    if (box) {
      g.strokeStyle = '#f0c45c'; g.fillStyle = 'rgba(240,196,92,.12)'; g.lineWidth = 1.5;
      g.beginPath(); g.rect(Math.min(box.x0, box.x1), Math.min(box.y0, box.y1), Math.abs(box.x1 - box.x0), Math.abs(box.y1 - box.y0)); g.fill(); g.stroke();
    }
  };
  const loop = (now: number) => {
    if (destroyed) return;
    raf = requestAnimationFrame(loop);
    const s = useGame.getState();
    const animating = s.phase === 'playing' && (s.speed > 0 || s.selectedArmyIds.length > 0 || hasEffects() || s.preview !== null);
    if (!dirty && !(animating && now - last >= 33)) return;
    dirty = false; last = now;
    draw(now);
  };
  raf = requestAnimationFrame(loop);
  // disegno sincrono al movimento: gettoni e mappa non si separano durante il trascinamento
  const onRender = () => { if (map.isMoving()) { dirty = false; last = performance.now(); draw(last); } };
  map.on('render', onRender);
  map.on('move', invalidate); // copre anche jumpTo e l'ultimo fotogramma delle animazioni
  map.on('resize', invalidate);
  const unsub = useGame.subscribe(invalidate);

  const unEvents = onGameEvents((events) => {
    for (const e of events) {
      if (!e.pos) continue;
      if (e.type === 'airStrike' || e.type === 'armyDestroyed') { addEffect('explosion', e.pos); addEffect('explosion', e.pos, 260); }
      else if (e.type === 'artilleryFired' || e.type === 'battleStarted') addEffect('shell', e.pos);
      else if (e.type === 'provinceCaptured' || e.type === 'provinceLost') addEffect('capture', e.pos);
      else if (e.type === 'unitProduced') addEffect('spawn', e.pos);
    }
  });

  // selezione a riquadro: Maiusc + trascinamento (desktop)
  map.boxZoom.disable();
  const el = map.getCanvasContainer();
  const at = (e: MouseEvent) => { const r = container.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const onDown = (e: MouseEvent) => {
    if (!e.shiftKey || e.button !== 0 || useGame.getState().phase !== 'playing') return;
    const p = at(e); box = { x0: p.x, y0: p.y, x1: p.x, y1: p.y };
    map.dragPan.disable();
    const move = (ev: MouseEvent) => { const q = at(ev); if (box) { box.x1 = q.x; box.y1 = q.y; invalidate(); } };
    const up = () => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', up); map.dragPan.enable();
      const b = box; box = null; invalidate();
      if (!b || Math.hypot(b.x1 - b.x0, b.y1 - b.y0) < 8) return;
      const [x0, x1, y0, y1] = [Math.min(b.x0, b.x1), Math.max(b.x0, b.x1), Math.min(b.y0, b.y1), Math.max(b.y0, b.y1)];
      const ids = tokens.filter((t) => t.side === 'own' && t.x >= x0 && t.x <= x1 && t.y >= y0 && t.y <= y1).flatMap((t) => t.ids);
      // il clic successivo al rilascio non deve annullare la selezione
      addEventListener('click', (ev) => ev.stopPropagation(), { capture: true, once: true });
      if (ids.length) useGame.getState().selectArmies(ids);
    };
    addEventListener('mousemove', move); addEventListener('mouseup', up);
  };
  el.addEventListener('mousedown', onDown, true);

  return {
    hitTest(x, y) {
      // il simbolo della città ha la precedenza sulle armate vicine
      const s = useGame.getState();
      const onCity = map.getZoom() >= 4 && s.world?.provinces.some((p) => { const c = project(p.center); return Math.hypot(c.x - x, c.y - y) < 11; });
      if (onCity && !tokens.some((t) => Math.hypot(t.x - x, t.y - y) < 11)) return [];
      let best: Token | null = null, bd = Infinity;
      for (const t of tokens) { const d = Math.hypot(t.x - x, (t.y - y) * 1.05); if (d < t.r && d < bd) { bd = d; best = t; } }
      return best ? [...best.ids].sort((a, b) => Number(b === best!.lead.id) - Number(a === best!.lead.id)) : [];
    },
    destroy() {
      destroyed = true; cancelAnimationFrame(raf); ro.disconnect(); unsub(); unEvents();
      map.off('render', onRender); map.off('move', invalidate); map.off('resize', invalidate); el.removeEventListener('mousedown', onDown, true); canvas.remove();
    },
  };
}
/** Lato dello sprite in pixel, crescente con lo zoom. */
const spriteSize = (zoom: number): number => Math.max(50, Math.min(92, 50 + (zoom - 4.4) * 12));
/** Priorità dell'unità mostrata quando più armate si sovrappongono. */
function rankOf(a: ArmyView): number {
  if (!a.leadUnit) return 0;
  const c = UNITS[a.leadUnit].category;
  return { ship: 8, submarine: 7, armor: 6, aircraft: 5, helicopter: 4, support: 3, infantry: 2, drone: 1 }[c] * 1000 + a.size;
}
