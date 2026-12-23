import { TICKS_PER_DAY, type NationId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../../core/context.ts';
import { runDiplomacy, seekPeace } from './diplomacy.ts';
import { foesOf } from '../../systems/memory.ts';
import { runFinance } from './finance.ts';
import { runBuilding, runProduction, runResearch } from './industry.ts';

const PERIOD = 120; // ogni nazione decide ogni 4 ore di gioco
const PEACE_PERIOD = 90; // chi è in guerra valuta la pace ogni 3 ore
/** Una tornata di decisioni economiche. Tutto passa da ctx.dispatch, come per il giocatore. */
export function think(ctx: Ctx, n: NationId, turn: number): void {
  runFinance(ctx, n);
  runResearch(ctx, n);
  if (turn % 2 === 0) { runBuilding(ctx, n); runProduction(ctx, n); } else { runProduction(ctx, n); runBuilding(ctx, n); }
}
/** IA economica e diplomatica. Le nazioni sono scaglionate: a ogni tick ne ragionano una o due. */
export const economyAi: EngineSystem = {
  id: 'ai-economy',
  tick(ctx) {
    const s = ctx.state, list = ctx.world.data.nations;
    for (let i = 0; i < list.length; i++) {
      const n = list[i]!.id, nat = s.nations[n]!;
      if (!nat.alive || nat.human) continue;
      if ((s.tick + i) % PERIOD === 0) think(ctx, n, Math.floor((s.tick + i) / PERIOD));
      if ((s.tick + i * 7) % PEACE_PERIOD === 0 && foesOf(s, n).length) seekPeace(ctx, n);
      if ((s.tick + i * 4) % TICKS_PER_DAY === 0) runDiplomacy(ctx, n);
    }
  },
};
