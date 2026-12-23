/** Tempo di simulazione: passo fisso, indipendente dal rendering. */
export const TICK_MINUTES = 2;
export const TICKS_PER_HOUR = 60 / TICK_MINUTES; // 30
export const TICKS_PER_DAY = TICKS_PER_HOUR * 24; // 720
/** A 1x: 2 tick/s → 1 giorno di gioco = 6 minuti reali (45 s a 8x). */
export const TICKS_PER_SECOND_1X = 2;
/** 0,5x: passo tattico, per seguire voli e battaglie. */
export const SPEEDS = [0, 0.5, 1, 2, 4, 8] as const;
export type GameSpeed = (typeof SPEEDS)[number];
/** Data d'inizio della campagna (UTC). */
export const DEFAULT_START_DATE = Date.UTC(2027, 0, 1, 6, 0, 0);

export const hours = (h: number): number => Math.round(h * TICKS_PER_HOUR);
export const days = (d: number): number => Math.round(d * TICKS_PER_DAY);
export const tickToDate = (startDate: number, tick: number): Date => new Date(startDate + tick * TICK_MINUTES * 60_000);
/** Giorno di gioco, a partire da 1. */
export const tickToDay = (tick: number): number => Math.floor(tick / TICKS_PER_DAY) + 1;
