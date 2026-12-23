import type { GameState, NationId, ProvinceId, ProvinceState, CityState, ResourceBundle, TradableId, UnitTypeId } from '@gd/shared';
import type { ModifierKey } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { provincesOf } from '../core/helpers.ts';

/** Effetto temporaneo di un evento: nazionale, oppure su una provincia (`output`). */
export interface TimedEffect { nation?: NationId; province?: ProvinceId; key: ModifierKey | 'output'; value: number; until: number }

/** Fatti del giorno, materia prima del giornale. Azzerati a ogni edizione. */
export interface DayLog {
  wars: { a: NationId; b: NationId; allies: NationId[]; betrayal: boolean }[];
  peaces: { a: NationId; b: NationId }[];
  treaties: { a: NationId; b: NationId; type: string }[];
  coalitions: { name: string; nation: NationId; joined: boolean; founded: boolean }[];
  captures: { province: ProvinceId; from: NationId; to: NationId }[];
  defeats: { nation: NationId; by: NationId | null }[];
  uprisings: { province: ProvinceId; owner: NationId; freed: boolean }[];
  produced: Record<string, number>; // `${nation}|${unit}` → quantità
  research: { nation: NationId; tech: string }[];
  world: { nation: NationId | null; title: string; body: string; category: 'economy' | 'science' | 'world'; weight: number; province?: ProvinceId }[];
}

/** Ciò che serve per giudicare una guerra: chi l'ha aperta, con che forze, per ottenere quanto. */
export interface WarRecord {
  by: NationId;
  /** Per parte: province e unità all'inizio, unità perse in totale fino ad allora, province che bastano a dirsi soddisfatti. */
  side: Record<NationId, { provinces: number; units: number; lost: number; goal: number }>;
  /** Ultimo tick in cui una provincia è passata di mano tra i due. */
  moved: number;
}

/**
 * Memoria privata dei sistemi economici/diplomatici, dentro lo stato (quindi salvata e deterministica).
 * Vive in `state.ai['#systems']`: chi scorre `state.ai` per nazione deve partire da `state.nations`.
 */
export interface SystemsMemory extends Record<string, unknown> {
  /** Giacenza di equilibrio e moltiplicatore di shock per risorsa. */
  marketBase: Record<TradableId, number>;
  shock: Record<TradableId, number>;
  dayOpen: Record<TradableId, number>;
  effects: TimedEffect[];
  /** Reputazione internazionale: 0 neutra, negativa per chi aggredisce o tradisce. */
  reputation: Record<NationId, number>;
  /** relationKey → tick di disdetta di un patto di non aggressione. */
  brokenPact: Record<string, number>;
  /** `${difensore}|${aggressore}` → alleato in nome del quale il difensore è entrato in guerra. */
  joinedFor: Record<string, NationId>;
  /** relationKey → province cambiate di mano durante la guerra in corso. */
  warScore: Record<string, Record<NationId, number>>;
  /** relationKey → fotografia dell'inizio e obiettivo della guerra in corso. */
  wars: Record<string, WarRecord>;
  /** Risposte ai messaggi in attesa. */
  replies: { from: NationId; to: NationId; text: string; tick: number }[];
  /** Nazioni umane che hanno aperto una guerra: perdono la protezione dei primi giorni. */
  provoked?: Record<NationId, true>;
  day: DayLog;
  /** Fotografia delle perdite a inizio giornata, per il bollettino. */
  lossBase: Record<NationId, number>;
  lastEventDay: Record<NationId, number>; // tick
  /** Provincia che sta cambiando mano per una rivolta (solo durante la chiamata). */
  revolt?: ProvinceId;
  /** Forza militare campionata ogni ora: dato salvato, così il ricaricamento non altera le decisioni. */
  strength: Record<NationId, number>;
}
const KEY = '#systems';
export const emptyDay = (): DayLog => ({ wars: [], peaces: [], treaties: [], coalitions: [], captures: [], defeats: [], uprisings: [], produced: {}, research: [], world: [] });
const per = (v: number): Record<TradableId, number> => ({ food: v, oil: v, materials: v, electronics: v, rareEarths: v });

export function memory(s: GameState): SystemsMemory {
  const m = (s.ai[KEY] ??= {
    marketBase: per(1), shock: per(1), dayOpen: per(1), effects: [], reputation: {}, brokenPact: {}, joinedFor: {}, warScore: {}, wars: {}, replies: [], day: emptyDay(), lossBase: {}, lastEventDay: {}, strength: {},
  } satisfies SystemsMemory) as SystemsMemory;
  m.wars ??= {}; // salvataggi precedenti alla contabilità di guerra
  return m;
}
/** Memoria IA di una nazione, condivisa con l'IA militare (chiave `wantUnits` scritta da quest'ultima). */
export const aiMemory = (s: GameState, n: NationId): Record<string, unknown> & { wantUnits?: UnitTypeId[] } => (s.ai[n] ??= {});

/* ── Indici derivati: mai salvati, ricostruiti da zero in modo identico ── */
interface Derived { owners: Record<NationId, ProvinceId[]> | null; warTick: number; foes: Record<NationId, NationId[]> }
const derived = new WeakMap<GameState, Derived>();
const of = (s: GameState): Derived => {
  let d = derived.get(s);
  if (!d) derived.set(s, (d = { owners: null, warTick: -1, foes: {} }));
  return d;
};
/** Province di una nazione, in ordine stabile. Più veloce di provincesOf quando serve a molte nazioni. */
export function ownedProvinces(s: GameState, n: NationId): readonly ProvinceId[] {
  const d = of(s);
  if (!d.owners) {
    d.owners = {};
    for (const id in s.provinces) (d.owners[s.provinces[id]!.owner] ??= []).push(id);
  }
  return d.owners[n] ?? [];
}
export const invalidateOwners = (s: GameState): void => { of(s).owners = null; };
const lists = new WeakMap<GameState, readonly ProvinceState[]>();
/** Tutte le province in ordine stabile: gli oggetti non vengono mai sostituiti, quindi l'elenco vale per tutta la partita. */
export function provinceList(s: GameState): readonly ProvinceState[] {
  let l = lists.get(s);
  if (!l) lists.set(s, (l = Object.values(s.provinces)));
  return l;
}
const towns = new WeakMap<GameState, readonly CityState[]>();
/** Tutte le città in ordine stabile, come provinceList. */
export function cityList(s: GameState): readonly CityState[] {
  let l = towns.get(s);
  if (!l) towns.set(s, (l = Object.values(s.cities)));
  return l;
}
/** Come enemiesOf, ma con un indice ricostruito quando cambia una guerra (e comunque ogni ora): la domanda si ripete migliaia di volte. */
export function foesOf(s: GameState, n: NationId): readonly NationId[] {
  const d = of(s);
  if (d.warTick < 0 || s.tick < d.warTick || s.tick - d.warTick >= 30) {
    d.warTick = s.tick; d.foes = {};
    for (const k in s.relations) if (s.relations[k]!.war) {
      const i = k.indexOf('|'), a = k.slice(0, i), b = k.slice(i + 1);
      (d.foes[a] ??= []).push(b); (d.foes[b] ??= []).push(a);
    }
  }
  return d.foes[n] ?? [];
}
export const invalidateWars = (s: GameState): void => { of(s).warTick = -1; };

/* ── Utilità comuni ── */
export const isHuman = (s: GameState, n: NationId): boolean => s.nations[n]?.human === true;
export const nameOf = (ctx: Ctx, n: NationId): string => ctx.world.nations.get(n)?.name ?? n;
export const clamp = (x: number, lo: number, hi: number): number => (x < lo ? lo : x > hi ? hi : x);
export const pick = <T,>(ctx: Ctx, a: readonly T[]): T => a[Math.floor(ctx.rng() * a.length)]!;
/** Notifica riservata: emessa solo se almeno un destinatario è umano (la coda eventi è limitata). */
export function notify(ctx: Ctx, audience: NationId[], e: Omit<Parameters<Ctx['emit']>[0], 'audience'>): void {
  const humans = audience.filter((n, i) => isHuman(ctx.state, n) && audience.indexOf(n) === i);
  if (humans.length) ctx.emit({ ...e, audience: humans });
}
export const modifier = (s: GameState, n: NationId, k: ModifierKey): number => s.nations[n]?.modifiers[k] ?? 0;
const RES_NAME: Record<string, string> = {
  money: 'denaro', food: 'cibo', oil: 'petrolio', materials: 'materiali', electronics: 'elettronica', rareEarths: 'terre rare', manpower: 'manodopera',
};
export const resourceName = (r: string): string => RES_NAME[r] ?? r;
const SEP = /\B(?=(\d{3})+(?!\d))/g;
export const num = (x: number): string => String(Math.round(x)).replace(SEP, '.');
export const bundleText = (b: ResourceBundle): string =>
  Object.entries(b).filter(([, v]) => v).map(([k, v]) => `${num(v)} ${resourceName(k)}`).join(', ');
export { provincesOf };
