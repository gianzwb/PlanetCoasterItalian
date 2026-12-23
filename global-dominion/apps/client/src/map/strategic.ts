import { relationKey, type NationId, type WorldData } from '@gd/shared';
import type { GameStore, StrategicColors } from '../game/store.ts';

export type StrategicClass = 'own' | 'ally' | 'neutral' | 'enemy' | 'unknown' | 'uncontrolled';

const rgb = (h: string): number[] => { const x = h.length === 4 ? h.replace(/[0-9a-f]/gi, '$&$&') : h; return [1, 3, 5].map((i) => parseInt(x.slice(i, i + 2), 16) || 0); };
export const mix = (a: string, b: string, t: number): string => { const p = rgb(a), q = rgb(b); return `#${p.map((v, i) => Math.round(v + (q[i]! - v) * t).toString(16).padStart(2, '0')).join('')}`; };

/** Rapporto di ogni nazione col giocatore. Alleati: stessa coalizione, oppure trattato di transito o di condivisione dell'intelligence. */
export function nationClasses(s: GameStore): Map<NationId, StrategicClass> {
  const me = s.playerNationId, out = new Map<NationId, StrategicClass>(); if (!me) return out;
  const co = s.nations[me]?.coalitionId ?? null;
  for (const id in s.nations) {
    const n = s.nations[id]!, r = s.relations[relationKey(me, id)];
    out.set(id, id === me ? 'own' : !n.alive ? 'uncontrolled' : r?.war ? 'enemy' : (co !== null && n.coalitionId === co) || r?.treaties.some((t) => t === 'rightOfWay' || t === 'intelSharing') ? 'ally' : 'neutral');
  }
  return out;
}

/** Quanto un territorio mai osservato scende dal colore del suo rapporto verso 'unknown'. */
export const UNSEEN_SHADE = .45;

/** Colore di ogni provincia in modalità strategica: quello del rapporto col giocatore, scurito dove non si è mai osservato. */
export function strategicPaint(s: GameStore, w: WorldData, owners: readonly NationId[], national: Record<NationId, string>): string[] {
  const cls = nationClasses(s), c: StrategicColors = s.strategicColors, own = c.ownNational ? national[s.playerNationId ?? ''] ?? c.own : c.own;
  const full = { own, ally: c.ally, neutral: c.neutral, enemy: c.enemy, unknown: c.unknown, uncontrolled: c.uncontrolled };
  const dark = Object.fromEntries(Object.entries(full).map(([k, v]) => [k, mix(v, c.unknown, UNSEEN_SHADE)])) as typeof full;
  return w.provinces.map((p) => {
    const k = cls.get(owners[p.index]!) ?? 'unknown', unseen = (s.provinces[p.id]?.seenTick ?? -1) < 0;
    return k === 'own' || !unseen ? full[k] : dark[k];
  });
}
