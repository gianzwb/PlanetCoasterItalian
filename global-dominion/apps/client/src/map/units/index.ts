import type { Map as MlMap } from 'maplibre-gl';
import {
  TICK_MINUTES, UNITS, alongLine, alongTimed, haversineKm, relationKey, tickToDate, type ArmyId, type ArmyView, type CityId, type LngLat, type NationId,
} from '@gd/shared';
import { moveWaypoint, selectWaypoint } from '../../game/interaction.ts';
import { liveTick, onGameEvents, useGame, type GameStore } from '../../game/store.ts';
import { drawSprite, drawSymbol, flagBitmap, loadSprites } from './assets.ts';
import { MotionSmoother } from './motion.ts';
import { addEffect, drawEffects, hasEffects } from './effects.ts';

/** Strato delle unità: canvas 2D sopra MapLibre. Interpola il moto tra due aggiornamenti del motore. */
export interface UnitLayer { hitTest(x: number, y: number): ArmyId[]; destroy(): void }

type Side = 'own' | 'ally' | 'enemy' | 'neutral';
const SIDE: Record<Side, string> = { own: '#7fd0a0', ally: '#6fb7e6', enemy: '#ea5a4a', neutral: '#b9bfc4' };
interface Token { ids: ArmyId[]; lead: ArmyView; x: number; y: number; r: number; heading: number; side: Side; size: number; hp: number; moving: boolean; selected: boolean; battle: boolean; /** Quota apparente 0-1 dei velivoli. */ alt: number; trail: LngLat[] | null }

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
  const smooth = new MotionSmoother();
  /** Tappa trascinata: indice nella bozza e posizione provvisoria. */
  let drag: { i: number; pos: LngLat; moved: boolean } | null = null;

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
  /** Posizione prevista dal motore a questo istante; `index` = segmento raggiunto, `v` = velocità locale rispetto alla massima del tragitto. */
  const livePos = (a: ArmyView, elapsedTicks: number): { pos: LngLat; heading: number; index: number; v: number } => {
    const m = a.motion;
    if (!m || m.points.length < 2) return { pos: a.pos, heading: a.heading, index: -1, v: a.airborne ? 1 : 0 };
    const hours = Math.max(0, (elapsedTicks * TICK_MINUTES) / 60);
    if (!m.speeds) return { ...alongLine(m.points, hours * m.speed), v: 1 };
    const p = alongTimed(m.points, m.speeds, hours);
    return { ...p, v: (m.speeds[p.index] ?? m.speed) / Math.max(1, m.speed) };
  };
  /** Zoom da cui una città è disegnata, per rango (allineato a MapView). */
  const CITY_ZOOM = [9, 5, 4, 3.2];
  const cityNear = (s: GameStore, x: number, y: number, max: number): CityId | null => {
    const z = map.getZoom();
    let best: CityId | null = null, bd = max;
    for (const c of s.world?.cities ?? []) {
      if (z < CITY_ZOOM[c.tier]! && !c.isCapital) continue;
      const q = project(c.pos), d = Math.hypot(q.x - x, q.y - y);
      if (d < bd) { bd = d; best = c.id; }
    }
    return best;
  };
  /** Ferma dentro un centro abitato: il gettone si alza per non coprirne il simbolo. */
  const inTown = (s: GameStore, a: ArmyView): boolean => {
    const p = a.provinceId ? s.provinceById[a.provinceId] : undefined;
    return !!p && (haversineKm(p.center, a.pos) < 6 || p.cityIds.some((c) => haversineKm(s.cityById[c]!.pos, a.pos) < 6));
  };

  const buildTokens = (s: GameStore, zoom: number, now: number): Token[] => {
    const elapsed = liveTick(s) - s.tick;
    const sel = new Set(s.selectedArmyIds);
    const out: Token[] = [];
    const groups = new Map<string, { t: Token; x: number; y: number }[]>();
    // raggruppa armate ferme della stessa nazione che si sovrapporrebbero
    const [cw, ch] = zoom < 3.6 ? [36, 28] : zoom < 4.4 ? [40, 30] : zoom < 5.6 ? [54, 40] : [38, 26];
    const m = 60;
    for (const id in s.armies) {
      const a = s.armies[id]!;
      const side = sideOf(s, a.owner);
      const selected = sel.has(id);
      if (zoom < 3 && side === 'neutral') continue; // a scala continentale solo forze rilevanti
      const live = livePos(a, elapsed), flying = a.domain === 'air' && a.airborne;
      const { pos, heading, trail } = smooth.apply(id, live.pos, live.heading, now, s.viewAt, a.motion !== null || flying);
      let { x, y } = project(pos);
      // navi in porto: scostate verso il largo, così la città resta leggibile e toccabile
      const city = a.domain === 'sea' && !a.motion && a.provinceId ? s.provinceById[a.provinceId]?.center : null;
      if (city && zoom >= 3.6) {
        const c = project(city), dx = x - c.x, dy = y - c.y, d = Math.hypot(dx, dy), want = zoom < 4.4 ? 34 : 62;
        if (d < want) { const k = d > 0.5 ? want / d : 0; x = c.x + (k ? dx * k : 0); y = c.y + (k ? dy * k : want); }
      }
      if (x < -m || y < -m || x > w + m || y > h + m) continue;
      const moving = !!a.motion;
      const key = `${a.owner}:${a.domain === 'air' ? 'a' : a.domain === 'sea' ? 's' : ''}${a.intel === 'stale' ? '?' : ''}`;
      const alone = selected || (moving && zoom >= 4);
      const prev = alone ? undefined : groups.get(key)?.find((q) => Math.abs(q.x - x) < cw && Math.abs(q.y - y) < ch)?.t;
      if (prev) {
        prev.ids.push(id);
        prev.hp = (prev.hp * prev.size + a.hp * a.size) / Math.max(1, prev.size + a.size);
        prev.size += a.size;
        prev.battle ||= a.inBattle;
        if (rankOf(a) > rankOf(prev.lead)) { prev.lead = a; prev.heading = heading; }
        continue;
      }
      // ferme: sopra il punto della città, per non coprirne nome ed edifici
      const lift = moving || a.airborne || a.domain === 'sea' || a.embarked || !inTown(s, a) ? 0 : a.intel === 'stale' || a.leadUnit === null ? 26 : zoom < 3.6 ? 12 : zoom < 4.4 ? 18 : 22 + spriteSize(zoom) * 0.42;
      const t: Token = { ids: [id], lead: a, x, y: y - lift, r: 0, heading, side, size: a.size, hp: a.hp, moving, selected, battle: a.inBattle, alt: flying ? Math.min(1, Math.max(0.15, live.v * 1.05)) : 0, trail: flying && zoom >= 4.4 ? trail : null };
      out.push(t);
      if (!alone) { const l = groups.get(key); if (l) l.push({ t, x, y }); else groups.set(key, [{ t, x, y }]); }
    }
    // separa gettoni sovrapposti di nazioni diverse o dominî diversi
    const gap = zoom < 4.4 ? 30 : 52;
    for (let pass = 0; pass < 2; pass++) for (let i = 0; i < out.length; i++) for (let j = i + 1; j < out.length; j++) {
      const a = out[i]!, b = out[j]!;
      if (Math.abs(a.y - b.y) > gap || (a.moving && b.moving)) continue;
      const dx = b.x - a.x, d = Math.abs(dx);
      if (d >= gap) continue;
      const push = (gap - d) / 2 * (dx < 0 ? -1 : 1);
      a.x -= push; b.x += push;
    }
    smooth.prune(s.armies, now);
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

  /** Ultimo avvistamento: sagoma tratteggiata e spenta, con l'età dell'informazione. */
  const drawStale = (t: Token, s: GameStore) => {
    const { x, y, lead } = t, min = Math.max(2, (s.tick - lead.seenTick) * 2);
    g.save(); g.globalAlpha = 0.72;
    if (t.selected) { g.strokeStyle = '#f0c45c'; g.lineWidth = 2; g.beginPath(); g.ellipse(x, y, 26, 17, 0, 0, Math.PI * 2); g.stroke(); }
    g.fillStyle = 'rgba(30,36,41,.85)'; g.strokeStyle = SIDE[t.side]; g.lineWidth = 1.5; g.setLineDash([4, 3]);
    g.beginPath(); g.roundRect(x - 17, y - 10, 34, 20, 3); g.fill(); g.stroke(); g.setLineDash([]);
    g.strokeStyle = '#aeb6bc'; g.fillStyle = '#aeb6bc'; g.lineWidth = 1.3; drawSymbol(g, lead.leadUnit, x - 6, y, 14, 10);
    g.font = `700 14px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText('?', x + 9, y + 1);
    g.font = `600 11px ${FONT}`; g.lineWidth = 3; g.strokeStyle = 'rgba(8,12,15,.85)';
    const age = min < 60 ? `${min} min fa` : `${Math.round(min / 60)} h fa`; g.strokeText(age, x, y - 18); g.fillStyle = '#cfd5d9'; g.fillText(age, x, y - 18);
    g.restore();
    t.r = 20;
  };
  /** Scia dei reattori: si assottiglia e svanisce dietro il velivolo. */
  const drawTrail = (t: Token, dy: number) => {
    if (!t.trail || t.trail.length < 2 || reduced) return;
    const pts = projectLine(t.trail);
    g.lineCap = 'round';
    for (let i = 1; i < pts.length; i++) {
      const k = i / pts.length;
      g.strokeStyle = `rgba(235,240,244,${0.42 * k * k * t.alt})`; g.lineWidth = 0.8 + 2.2 * k;
      g.beginPath(); g.moveTo(pts[i - 1]!.x, pts[i - 1]!.y - dy); g.lineTo(pts[i]!.x, pts[i]!.y - dy); g.stroke();
    }
  };
  const badge = (x: number, y: number, bg: string, draw: () => void) => {
    g.fillStyle = bg; g.strokeStyle = 'rgba(8,12,15,.9)'; g.lineWidth = 1; g.beginPath(); g.arc(x, y, 7, 0, Math.PI * 2); g.fill(); g.stroke();
    g.strokeStyle = '#fff'; g.fillStyle = '#fff'; g.lineWidth = 1.6; g.beginPath(); draw();
  };
  const drawToken = (t: Token, zoom: number, now: number, s: GameStore) => {
    if (t.lead.intel === 'stale') return drawStale(t, s);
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
      const lift = lead.airborne ? sprite * (0.06 + 0.24 * t.alt) : 0;
      if (lead.airborne) { // ombra a terra: più lontana e tenue con la quota
        const blur = 0.34 - 0.16 * t.alt;
        g.fillStyle = `rgba(10,16,14,${blur})`; g.beginPath(); g.ellipse(x + lift * 0.7, y + lift * 0.55, sprite * (0.3 - 0.06 * t.alt), sprite * (0.17 - 0.03 * t.alt), 0, 0, Math.PI * 2); g.fill();
        if (UNITS[lead.leadUnit!].category === 'aircraft') drawTrail(t, lift);
      }
      // basetta nel colore dello schieramento: stacca la sagoma dal terreno
      if (!lead.airborne && lead.domain !== 'sea' && !lead.embarked) {
        g.beginPath(); g.ellipse(x, y + sprite * 0.1, sprite * 0.42, sprite * 0.25, 0, 0, Math.PI * 2);
        g.fillStyle = 'rgba(236,232,214,.34)'; g.fill(); g.strokeStyle = `${col}b0`; g.lineWidth = 1.2; g.stroke();
      }
      const type = lead.embarked ? 'transport_ship' : lead.leadUnit!;
      if (drawSprite(g, type, t.heading, x, y - lift, sprite)) plateY = y + sprite * 0.36 + 7;
    } else if (lead.airborne) drawTrail(t, 0);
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
    const own = t.side === 'own' && t.ids.length === 1;
    if (own && lead.air) { // carburante
      g.fillStyle = '#0d1114'; g.fillRect(px, py + ph + 4, pw, 3);
      g.fillStyle = lead.air.fuel > 0.35 ? '#6fb7e6' : lead.air.fuel > 0.18 ? '#e0b040' : '#dd4b39'; g.fillRect(px, py + ph + 4, pw * Math.max(0.03, lead.air.fuel), 3);
    }
    if (own && !t.battle) {
      const bx = px - 8, by = py + ph / 2;
      if (lead.route?.status === 'blocked') badge(bx, by, '#c6362a', () => { g.moveTo(bx, by - 4); g.lineTo(bx, by + 1); g.moveTo(bx, by + 3.4); g.lineTo(bx, by + 3.8); g.stroke(); });
      else if (lead.route?.status === 'paused') badge(bx, by, '#8a6a1f', () => { g.moveTo(bx - 2, by - 3); g.lineTo(bx - 2, by + 3); g.moveTo(bx + 2, by - 3); g.lineTo(bx + 2, by + 3); g.stroke(); });
      else if (lead.order.kind === 'defend') badge(bx, by, '#2f6f52', () => { g.moveTo(bx, by - 4); g.lineTo(bx + 3.4, by - 2.6); g.lineTo(bx + 3, by + 1); g.lineTo(bx, by + 4); g.lineTo(bx - 3, by + 1); g.lineTo(bx - 3.4, by - 2.6); g.closePath(); g.stroke(); });
      else if (lead.air && lead.air.phase === 'refuelling') badge(bx, by, '#2c5f80', () => { g.moveTo(bx, by - 4); g.quadraticCurveTo(bx + 4.5, by + 1.5, bx, by + 3.6); g.quadraticCurveTo(bx - 4.5, by + 1.5, bx, by - 4); g.fill(); });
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

  /** Tappa numerata. */
  const waypoint = (p: { x: number; y: number }, n: number, state: 'done' | 'next' | 'todo' | 'picked') => {
    const rad = state === 'picked' ? 13 : 11;
    g.beginPath(); g.arc(p.x, p.y, rad, 0, Math.PI * 2);
    g.fillStyle = state === 'done' ? 'rgba(60,68,74,.9)' : state === 'picked' ? '#f0c45c' : 'rgba(17,23,28,.95)'; g.fill();
    g.strokeStyle = state === 'done' ? '#7d868c' : '#f0c45c'; g.lineWidth = state === 'next' ? 3 : 2; g.stroke();
    g.fillStyle = state === 'picked' ? '#14191d' : state === 'done' ? '#aeb6bc' : '#f7e6b8';
    g.font = `700 13px ${FONT}`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), p.x, p.y + 1);
  };
  /** Collegamento provvisorio, in attesa del percorso calcolato. */
  const hint = (pts: readonly LngLat[], color: string) => {
    if (pts.length < 2) return;
    polyline(projectLine(pts)); g.strokeStyle = 'rgba(8,12,15,.5)'; g.lineWidth = 4; g.setLineDash([]); g.stroke();
    polyline(projectLine(pts)); g.strokeStyle = color; g.lineWidth = 1.8; g.setLineDash([3, 7]); g.stroke(); g.setLineDash([]);
  };
  const drawDraft = (s: GameStore, elapsed: number, now: number) => {
    const d = s.draft;
    if (!d) return;
    const at = (i: number): LngLat => (drag?.moved && drag.i === i ? drag.pos : d.points[i]!.pos), lead = d.armyIds[0] ? s.armies[d.armyIds[0]] : undefined;
    let prev: LngLat | null = lead ? livePos(lead, elapsed).pos : null, hours = 0;
    for (let i = d.next; i < d.points.length; i++) {
      const leg = d.preview?.legs[i - d.next], loose = drag?.moved && (drag.i === i || drag.i === i - 1);
      if (leg?.ok && leg.points.length > 1 && !loose) drawPath(leg.points, '#f0c45c', now, 3); else if (prev) hint([prev, at(i)], leg && !leg.ok ? '#ea5a4a' : '#f0c45c');
      prev = at(i);
    }
    if (d.loop && d.points.length - d.next > 1) hint([prev!, at(0)], 'rgba(240,196,92,.7)');
    d.points.forEach((p, i) => {
      const q = project(at(i)), leg = i >= d.next ? d.preview?.legs[i - d.next] : undefined;
      if (leg?.ok) hours += leg.hours;
      waypoint(q, i + 1, i < d.next ? 'done' : d.selected === i || drag?.i === i ? 'picked' : 'todo');
      if (leg && !drag) label(leg.ok ? time(s, s.tick + Math.round(hours * 30)) : 'non raggiungibile', q.x, q.y - 24, leg.ok ? '#f0c45c' : '#ff8a72');
      void p;
    });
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
      if (a.owner === s.playerNationId) { // osservazione: vista e radar
        if (a.radar > a.sight) rangeCircle(lp.pos, a.radar, 'rgba(150,205,225,.4)', 'rgba(150,205,225,.025)', [2, 7]);
        if (a.sight > 0) rangeCircle(lp.pos, a.sight, 'rgba(225,232,220,.45)', 'rgba(225,232,220,.04)', []);
      }
      if (a.route && !s.draft) { // tappe successive a quella in corso
        const rest = a.route.points.slice(a.route.next).map((p) => p.pos);
        hint(a.motion ? rest : [lp.pos, ...rest], a.route.status === 'active' ? '#8fe0ae' : '#d8a64a');
        a.route.points.forEach((p, i) => waypoint(project(p.pos), i + 1, i < a.route!.next ? 'done' : i === a.route!.next ? 'next' : 'todo'));
      }
      if (a.range > 0) rangeCircle(lp.pos, a.range, 'rgba(234,90,74,.85)', 'rgba(234,90,74,.07)', [4, 5]);
      if (a.order.kind === 'patrol') rangeCircle(a.order.center, a.order.radiusKm, 'rgba(240,196,92,.8)', 'rgba(240,196,92,.06)', [3, 5]);
      if (a.motion) {
        const hostile = a.order.kind.startsWith('attack') || a.order.kind === 'strike';
        const end = drawPath([lp.pos, ...a.motion.points.slice(lp.index + 1)], a.owner !== s.playerNationId ? SIDE.enemy : hostile ? '#ff7a5c' : '#8fe0ae', now);
        if (end && a.owner === s.playerNationId) label(time(s, a.motion.arrivalTick), end.x, end.y - 18);
      }
    }
    if (s.preview?.points.length) {
      const e = drawPath(s.preview.points, s.preview.ok ? (s.preview.attack ? '#ff7a5c' : '#f0c45c') : '#8a9299', now, 3);
      if (e && s.preview.ok) label(`${Math.round(s.preview.km).toLocaleString('it-IT')} km · ${time(s, s.preview.arrivalTick)}`, e.x, e.y - 18, '#f0c45c');
    }
    tokens = buildTokens(s, zoom, now);
    for (const t of tokens) drawToken(t, zoom, now, s);
    drawDraft(s, elapsed, now); // sopra le unità: le tappe si devono poter leggere e afferrare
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
    const animating = s.phase === 'playing' && (s.speed > 0 || s.selectedArmyIds.length > 0 || hasEffects() || s.preview !== null || s.draft !== null || smooth.settling(now));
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

  // tappe della bozza: trascinare per spostare, toccare per evidenziare
  const grab = (x: number, y: number, max: number): number => {
    const d = useGame.getState().draft;
    let best = -1, bd = max;
    d?.points.forEach((p, i) => { if (i < d.next) return; const q = project(p.pos), k = Math.hypot(q.x - x, q.y - y); if (k < bd) { bd = k; best = i; } });
    return best;
  };
  const xy = (e: MouseEvent | Touch) => { const q = container.getBoundingClientRect(); return { x: e.clientX - q.left, y: e.clientY - q.top }; };
  const beginDrag = (e: MouseEvent | TouchEvent) => {
    const touch = 'touches' in e;
    if (touch ? e.touches.length !== 1 : e.button !== 0 || e.shiftKey) return;
    const from = xy(touch ? e.touches[0]! : e), i = grab(from.x, from.y, touch ? 24 : 15);
    if (i < 0) return;
    e.stopPropagation(); if (e.cancelable) e.preventDefault();
    drag = { i, pos: useGame.getState().draft!.points[i]!.pos, moved: false };
    map.dragPan.disable();
    const move = (ev: MouseEvent | TouchEvent) => {
      const p = xy('touches' in ev ? ev.touches[0]! : ev);
      if (!drag || (!drag.moved && Math.hypot(p.x - from.x, p.y - from.y) < 5)) return;
      const ll = map.unproject([p.x, p.y]).wrap();
      drag.moved = true; drag.pos = [ll.lng, ll.lat]; invalidate();
      if (ev.cancelable) ev.preventDefault();
    };
    const end = () => {
      removeEventListener('mousemove', move); removeEventListener('mouseup', end); removeEventListener('touchmove', move); removeEventListener('touchend', end); removeEventListener('touchcancel', end);
      map.dragPan.enable();
      const d = drag; drag = null; invalidate();
      const mute = (ev: MouseEvent) => ev.stopPropagation(); // il clic che segue non deve aggiungere una tappa
      addEventListener('click', mute, { capture: true, once: true }); setTimeout(() => removeEventListener('click', mute, true), 350);
      if (!d) return;
      const s = useGame.getState();
      if (!d.moved) return selectWaypoint(s.draft?.selected === d.i ? null : d.i);
      const q = project(d.pos);
      moveWaypoint(d.i, d.pos, cityNear(s, q.x, q.y, 14));
    };
    if (touch) { addEventListener('touchmove', move, { passive: false }); addEventListener('touchend', end); addEventListener('touchcancel', end); } else { addEventListener('mousemove', move); addEventListener('mouseup', end); }
  };
  el.addEventListener('mousedown', beginDrag, true);
  el.addEventListener('touchstart', beginDrag, { capture: true, passive: false });

  return {
    hitTest(x, y) {
      // il simbolo della città ha la precedenza sulle armate vicine
      const s = useGame.getState();
      const onCity = cityNear(s, x, y, 11) !== null;
      if (onCity && !tokens.some((t) => Math.hypot(t.x - x, t.y - y) < 11)) return [];
      let best: Token | null = null, bd = Infinity;
      for (const t of tokens) { const d = Math.hypot(t.x - x, (t.y - y) * 1.05); if (d < t.r && d < bd) { bd = d; best = t; } }
      return best ? [...best.ids].sort((a, b) => Number(b === best!.lead.id) - Number(a === best!.lead.id)) : [];
    },
    destroy() {
      destroyed = true; cancelAnimationFrame(raf); ro.disconnect(); unsub(); unEvents();
      map.off('render', onRender); map.off('move', invalidate); map.off('resize', invalidate); el.removeEventListener('mousedown', onDown, true); el.removeEventListener('mousedown', beginDrag, true); el.removeEventListener('touchstart', beginDrag, true); canvas.remove();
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
