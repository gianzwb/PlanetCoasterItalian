// Ponte provvisorio verso le funzioni di volo di air.ts non ancora fuse nel ramo.
import { TICKS_PER_HOUR, haversineKm, type Army, type AirState, type CommandResult, type FuelInfo, type LngLat, type MovementLeg } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import * as air from './air.ts';
import { airAutonomy, isAlive, type ArmyX } from './armies.ts';
import { setRoute } from './movement.ts';
import type { Plan } from './orders.ts';

export type AirRoutePlan = { legs: MovementLeg[]; km: number; hours: number; fuel: FuelInfo; warning?: string } | { error: string };
interface AirExt {
  airTick(ctx: Ctx, a: ArmyX, ph: number): void;
  launchAir(ctx: Ctx, a: ArmyX, p: Plan): void;
  airPatrol(ctx: Ctx, a: ArmyX, pos: LngLat, radiusKm?: number): CommandResult;
  airRecall(ctx: Ctx, a: ArmyX): CommandResult;
  splitAir(a: ArmyX): AirState | null;
  mergeAir(a: ArmyX, b: ArmyX): void;
  airReady(ctx: Ctx, a: ArmyX): string | null;
  planAirRoute(ctx: Ctx, a: ArmyX, points: LngLat[], loop: boolean): AirRoutePlan;
  startAirRoute(ctx: Ctx, a: ArmyX, plan: AirRoutePlan): void;
  rangeLeftKm(ctx: Ctx, a: Army): number;
}
const local: AirExt = {
  airTick(ctx, a, ph) {
    if (!a.airborne) { if (a.base?.carrierId) { const c = ctx.state.armies[a.base.carrierId]; if (c) a.pos = [c.pos[0], c.pos[1]]; } } else if (a.movement) { if (ph % 3 === 0) air.runGauntlet(ctx, a); } else if (a.order.kind === 'patrol') { air.patrolRound(ctx, a); if (ph % 10 === 0 && isAlive(ctx, a)) air.runGauntlet(ctx, a); } else air.goHome(ctx, a);
  },
  launchAir(ctx, a, p) { if (p.base) a.base = p.base; a.airborne = true; setRoute(ctx, a, p.legs, p.destination, p.order); },
  airPatrol(ctx, a, pos, radiusKm = 60) {
    if (!air.inReach(ctx, a, pos)) return { ok: false, error: 'Zona fuori dal raggio operativo dalla base.' };
    air.fly(ctx, a, pos, { kind: 'patrol', center: [pos[0], pos[1]], radiusKm });
    return { ok: true };
  },
  airRecall(ctx, a) { if (!a.airborne) return { ok: false, error: 'Il reparto è già alla base.' }; air.goHome(ctx, a); return { ok: true }; },
  splitAir: (a) => (a.air ? { ...a.air } : null),
  mergeAir() { /* carburante non ancora simulato */ },
  airReady: (ctx, a) => (a.airborne ? 'In volo.' : a.nextFireTick > ctx.state.tick ? 'Il reparto si sta riarmando.' : null),
  planAirRoute(ctx, a, points) {
    const home = air.basePos(ctx, a), v = air.airSpeed(a), legs: MovementLeg[] = [];
    if (!home) return { error: 'Nessuna base di rientro.' };
    let km = 0, from: LngLat = a.pos;
    for (const p of [...points, home]) { const d = Math.max(0.5, haversineKm(from, p)); legs.push({ to: null, edge: null, mode: 'air', points: [[from[0], from[1]], [p[0], p[1]]], km: d, speed: v }); km += d; from = p; }
    const needed = km / (airAutonomy(a) * 2.5);
    return needed > 1 ? { error: 'Rotta oltre l’autonomia dei velivoli.' } : { legs, km, hours: km / v, fuel: { available: 1, needed, left: 1 - needed } };
  },
  startAirRoute(ctx, a, plan) { if ('error' in plan) return; a.airborne = true; setRoute(ctx, a, plan.legs, { pos: plan.legs[plan.legs.length - 1]!.points[1]! }, { kind: 'return' }); },
  rangeLeftKm: (_ctx, a) => (a.domain === 'air' ? airAutonomy(a) * 2.5 : 0),
};
const ext = <K extends keyof AirExt>(k: K): AirExt[K] => ((air as unknown as Partial<AirExt>)[k] ?? local[k]) as AirExt[K];
export const airTick: AirExt['airTick'] = (...x) => ext('airTick')(...x);
export const launchAir: AirExt['launchAir'] = (...x) => ext('launchAir')(...x);
export const airPatrol: AirExt['airPatrol'] = (...x) => ext('airPatrol')(...x);
export const airRecall: AirExt['airRecall'] = (...x) => ext('airRecall')(...x);
export const splitAir: AirExt['splitAir'] = (...x) => ext('splitAir')(...x);
export const mergeAir: AirExt['mergeAir'] = (...x) => ext('mergeAir')(...x);
export const airReady: AirExt['airReady'] = (...x) => ext('airReady')(...x);
export const planAirRoute: AirExt['planAirRoute'] = (...x) => ext('planAirRoute')(...x);
export const startAirRoute: AirExt['startAirRoute'] = (...x) => ext('startAirRoute')(...x);
export const rangeLeftKm: AirExt['rangeLeftKm'] = (...x) => ext('rangeLeftKm')(...x);
void TICKS_PER_HOUR;
