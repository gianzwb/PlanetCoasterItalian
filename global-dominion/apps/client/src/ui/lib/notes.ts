import { haversineKm, type GameEvent } from '@gd/shared';
import type { Toast } from '../../game/store.ts';

/*
 * A 8x gli eventi di guerra arrivano a raffica. Due regole tengono leggibili le notifiche:
 * nello stesso luogo resta solo la più importante; lo stesso evento in luoghi diversi si riunisce in una sola voce.
 * Nulla va perso: l'elenco completo è in Altro › Eventi.
 */
const RANK: Partial<Record<GameEvent['type'], number>> = { provinceLost: 6, provinceCaptured: 5, armyDestroyed: 4, battleEnded: 3, battleStarted: 2, airStrike: 2, marketTrade: 1, armyArrived: 1 };
type Say = (n: number) => string;
const same = (f: Say) => ({ good: f, bad: f });
const GROUP: Partial<Record<GameEvent['type'], { good: Say; bad: Say }>> = {
  provinceCaptured: same((n) => `${n} province conquistate`),
  provinceLost: same((n) => `${n} province perdute`),
  armyDestroyed: { good: (n) => `${n} armate nemiche distrutte`, bad: (n) => `${n} armate perdute` },
  battleEnded: { good: (n) => `${n} battaglie vinte`, bad: (n) => `${n} battaglie perse` },
  battleStarted: { good: (n) => `${n} battaglie in corso`, bad: (n) => `Siamo sotto attacco in ${n} luoghi` },
  airStrike: same((n) => `${n} attacchi aerei`),
  unitProduced: same((n) => `${n} nuove unità`),
  buildingCompleted: same((n) => `${n} cantieri completati`),
  armyArrived: { good: (n) => `${n} armate a destinazione`, bad: (n) => `${n} armate con ordini interrotti` },
};
type Spot = Pick<GameEvent, 'pos' | 'provinceId'>;
export interface Note { type: GameEvent['type']; bad: boolean; severity: GameEvent['severity']; rank: number; places: string[]; at: Spot[]; title: string; body?: string; pos: GameEvent['pos']; cityId?: string }
const WEIGHT = { info: 0, good: 0, warning: 1, danger: 2 } as const;
const near = (a: Spot, b: Spot) => (!!a.provinceId && a.provinceId === b.provinceId) || (!!a.pos && !!b.pos && haversineKm(a.pos, b.pos) < 80);
export function noteOf(e: GameEvent, city?: string): Note {
  // «marketTrade» è anche il bottino di guerra: solo quello appartiene al combattimento
  const rank = e.type === 'marketTrade' && e.data?.side !== 'loot' ? 0 : (RANK[e.type] ?? 0);
  return { type: e.type, bad: e.severity === 'danger' || (e.severity === 'warning' && e.type !== 'battleStarted'), severity: e.severity, rank, places: city ? [city] : [], at: [e], title: e.title, body: e.body, pos: e.pos, cityId: typeof e.data?.cityId === 'string' ? e.data.cityId : undefined };
}
/** Confronta una nota con una precedente: 'drop' = non serve, Note = prende il posto della vecchia, null = indipendenti. */
export function merge(old: Note, n: Note): 'drop' | Note | null {
  if (old.rank && n.rank && old.at.some((x) => near(x, n.at[0]!))) {
    if (WEIGHT[n.severity] < WEIGHT[old.severity] || (WEIGHT[n.severity] === WEIGHT[old.severity] && n.rank <= old.rank)) return 'drop';
    if (old.at.length === 1) return n;
  }
  const g = GROUP[n.type];
  if (!g || old.type !== n.type || old.bad !== n.bad) return null;
  const at = [...old.at, ...n.at], places = [...new Set([...old.places, ...n.places])];
  return { ...n, at, places, title: g[n.bad ? 'bad' : 'good'](at.length), body: places.length ? `${places.slice(-3).join(', ')}${places.length > 3 ? ` e altri ${places.length - 3} luoghi` : ''}.` : undefined };
}

/** Quali mostrare quando lo spazio non basta: prima gli allarmi, poi le più recenti; l'ordine resta quello d'arrivo. */
export function visible(toasts: Toast[], max: number): Toast[] {
  const keep = new Set([...toasts].sort((a, b) => WEIGHT[b.severity] - WEIGHT[a.severity] || b.id - a.id).slice(0, max).map((t) => t.id));
  return toasts.filter((t) => keep.has(t.id));
}
