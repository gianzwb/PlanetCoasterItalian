import { TICKS_PER_HOUR, tickToDate, type Continent, type Difficulty, type NationTier, type ResourceBundle, type ResourceId, type Stance, type Terrain, type TreatyType, type UnitCategory, type TargetClass, type TechBranch } from '@gd/shared';

const nf = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 0, useGrouping: 'always' } as Intl.NumberFormatOptions);
const nf1 = new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 });
const nf2 = new Intl.NumberFormat('it-IT', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (x: number): string => nf.format(Math.round(x));
export const dec1 = (x: number): string => nf1.format(x);
export const dec2 = (x: number): string => nf2.format(x);
/** Numero compatto: 9.540 · 54,3k · 1,2 mln */
export function compact(x: number): string {
  const a = Math.abs(x);
  if (a < 10_000) return nf.format(Math.trunc(x));
  if (a < 100_000) return `${nf1.format(Math.trunc(x / 100) / 10)}k`;
  if (a < 1_000_000) return `${nf.format(Math.trunc(x / 1000))}k`;
  if (a < 1_000_000_000) return `${nf1.format(Math.trunc(x / 100_000) / 10)} mln`;
  return `${nf1.format(Math.trunc(x / 100_000_000) / 10)} mld`;
}
export const signed = (x: number, f: (n: number) => string = compact): string => { const r = Math.round(x); return r > 0 ? `+${f(r)}` : r < 0 ? `−${f(-r)}` : '0'; };
export const pct = (x: number): string => `${Math.round(x)}%`;
/** PIL in milioni di USD. */
export const gdp = (m: number): string => (m >= 1000 ? `${nf.format(m / 1000)} mld $` : `${nf.format(m)} mln $`);

export function duration(hours: number): string {
  const m = Math.max(0, Math.round(hours * 60));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60), d = Math.floor(h / 24);
  if (d >= 1) return h % 24 ? `${d} g ${h % 24} h` : `${d} g`;
  return h < 10 && m % 60 ? `${h} h ${m % 60} min` : `${h} h`;
}
export const ticksLeft = (end: number, now: number): string => duration(Math.max(0, end - now) / TICKS_PER_HOUR);
const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const MONTHS_LONG = ['gennaio', 'febbraio', 'marzo', 'aprile', 'maggio', 'giugno', 'luglio', 'agosto', 'settembre', 'ottobre', 'novembre', 'dicembre'];
const DAYS = ['domenica', 'lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato'];
const p2 = (n: number) => String(n).padStart(2, '0');
export const dateShort = (start: number, tick: number): string => { const d = tickToDate(start, tick); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const dateLong = (start: number, tick: number): string => { const d = tickToDate(start, tick); return `${DAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS_LONG[d.getUTCMonth()]} ${d.getUTCFullYear()}`; };
export const clock = (start: number, tick: number): string => { const d = tickToDate(start, tick); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
/** «3 gen, 14:20» */
export const stamp = (start: number, tick: number): string => { const d = tickToDate(start, tick); return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}, ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };

export const RESOURCE: Record<ResourceId, { name: string; color: string }> = {
  money: { name: 'Denaro', color: '#e6c25f' }, food: { name: 'Cibo', color: '#b9c46a' }, oil: { name: 'Petrolio', color: '#c98f62' }, materials: { name: 'Materiali', color: '#a7b2b8' },
  electronics: { name: 'Elettronica', color: '#6fb7c9' }, rareEarths: { name: 'Terre rare', color: '#b598d3' }, manpower: { name: 'Manodopera', color: '#d8b295' },
};
export const TERRAIN: Record<Terrain, string> = { plains: 'Pianura', forest: 'Foresta', hills: 'Colline', mountains: 'Montagna', desert: 'Deserto', jungle: 'Giungla', tundra: 'Tundra', urban: 'Area urbana', swamp: 'Palude' };
/** Rango della città, da CityStatic.tier. */
export const CITY_TIER: Record<1 | 2 | 3, string> = { 1: 'Cittadina', 2: 'Grande città', 3: 'Metropoli' };
export const CONTINENT: Record<Continent, string> = { europe: 'Europa', asia: 'Asia', africa: 'Africa', north_america: 'Nord America', south_america: 'Sud America', oceania: 'Oceania' };
export const TIER: Record<NationTier, { name: string; start: string; level: number }> = {
  1: { name: 'Superpotenza', start: 'Molto facile', level: 1 }, 2: { name: 'Grande potenza', start: 'Facile', level: 2 }, 3: { name: 'Potenza regionale', start: 'Media', level: 3 },
  4: { name: 'Piccola nazione', start: 'Difficile', level: 4 }, 5: { name: 'Micro-stato', start: 'Estrema', level: 5 },
};
export const DIFFICULTY: Record<Difficulty, { name: string; hint: string }> = {
  easy: { name: 'Facile', hint: 'Produci il 25% in più, le altre nazioni il 15% in meno.' }, normal: { name: 'Normale', hint: 'Stesse regole per tutti.' }, hard: { name: 'Difficile', hint: 'Le altre nazioni producono il 15% in più.' },
};
export const TREATY: Record<TreatyType, { name: string; hint: string }> = {
  nonAggression: { name: 'Patto di non aggressione', hint: 'Attaccare senza prima disdirlo costa reputazione con tutti.' },
  rightOfWay: { name: 'Diritto di passaggio', hint: 'Le truppe attraversano il territorio senza dichiarare guerra.' },
  intelSharing: { name: 'Condivisione informazioni', hint: 'Ciascuno vede quello che vedono le unità dell’altro.' },
  tradeAgreement: { name: 'Accordo commerciale', hint: 'Entrate in denaro più alte per entrambi.' },
};
export const STANCE: Record<Stance, { name: string; hint: string }> = {
  hold: { name: 'Cessate il fuoco', hint: 'Non apre mai il fuoco.' }, return_fire: { name: 'Rispondi al fuoco', hint: 'Spara solo se attaccata.' },
  fire_at_will: { name: 'Fuoco a volontà', hint: 'Spara ai nemici a portata.' }, aggressive: { name: 'Aggressiva', hint: 'Attacca i nemici vicini di propria iniziativa.' },
};
export const CATEGORY: Record<UnitCategory, string> = { infantry: 'Fanteria', armor: 'Corazzati', support: 'Supporto', helicopter: 'Elicotteri', aircraft: 'Aerei', drone: 'Droni', ship: 'Navi', submarine: 'Sottomarini' };
export const TARGET: Record<TargetClass, string> = { soft: 'Fanteria', armor: 'Corazzati', heli: 'Elicotteri', plane: 'Aerei', ship: 'Navi', sub: 'Sottomarini', building: 'Edifici' };
export const BRANCH: Record<TechBranch, string> = { infantry: 'Fanteria', armor: 'Corazzati', support: 'Supporto', air: 'Aviazione', navy: 'Marina', economy: 'Economia' };
export const LEVEL = ['', 'I', 'II', 'III', 'IV', 'V', 'VI', 'VII'];

export const has = (stock: ResourceBundle | null | undefined, cost: ResourceBundle): boolean => Object.entries(cost).every(([k, v]) => (stock?.[k as ResourceId] ?? 0) >= (v ?? 0));
export const plural = (n: number, one: string, many: string): string => `${num(n)} ${n === 1 ? one : many}`;
export const asset = (path: string): string => new URL(path, document.baseURI).href;
/** Minuscole senza accenti, per le ricerche. */
export const fold = (s: string): string => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** I salvataggi di una versione precedente restano in elenco, ma si possono solo eliminare. */
export const usable = (m: object & { compatible?: boolean }): boolean => m.compatible !== false;
