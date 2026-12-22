import { TRADABLE_IDS, type NationId } from '@gd/shared';
import type { Ctx } from '../../core/context.ts';
import { BASE_PRICE, buyCost, maxBuyable, maxSellable } from '../../systems/market.ts';
import { aiMemory, clamp, memory } from '../../systems/memory.ts';

/** Denaro da non toccare: un giorno di mantenimento più una quota fissa. */
export const reserve = (ctx: Ctx, n: NationId): number => { const x = ctx.state.nations[n]!; return Math.min(x.capacity.money * 0.2, 400 + x.expenses.money); };

/**
 * Quote del bilancio: dopo una spesa si aspetta che le entrate la riassorbano alla quota assegnata al capitolo.
 * Ciò che resta va alle forze armate; così nessun capitolo prosciuga gli altri.
 */
const SHARE = { research: 0.22, building: 0.33 } as const;
export const mayInvest = (ctx: Ctx, n: NationId, k: keyof typeof SHARE): boolean => { const t = aiMemory(ctx.state, n)[`${k}Until`]; return typeof t !== 'number' || ctx.state.tick >= t; };
export function invested(ctx: Ctx, n: NationId, k: keyof typeof SHARE, cost: number): void {
  const m = aiMemory(ctx.state, n), t = m[`${k}Until`], from = Math.max(ctx.state.tick, typeof t === 'number' ? t : 0);
  m[`${k}Until`] = Math.round(from + (720 * cost) / Math.max(200, ctx.state.nations[n]!.income.money * SHARE[k]));
}

/** Scorta minima desiderata, come quota del deposito: le risorse rare servono in piccole quantità. */
const STOCK = { food: 0.08, oil: 0.09, materials: 0.09, electronics: 0.03, rareEarths: 0.02 } as const;
/** Compra ciò che manca e vende le eccedenze, a piccoli lotti per non farsi muovere contro il prezzo. */
export function runFinance(ctx: Ctx, n: NationId): void {
  const nat = ctx.state.nations[n]!, m = memory(ctx.state);
  for (const r of TRADABLE_IDS) {
    const cap = nat.capacity[r], have = nat.resources[r], net = nat.income[r] - nat.expenses[r], price = ctx.state.market.prices[r], lot = Math.floor(m.marketBase[r] * 0.003);
    const cover = net < 0 ? have / -net : Infinity;
    if (have > cap * 0.6 && net > -have / 20) {
      // più il prezzo è basso, meno si vende: l'offerta segue la quotazione invece di accendersi e spegnersi
      const eager = clamp((price / BASE_PRICE[r] - (have > cap * 0.85 ? 0.4 : 0.55)) / 0.6, 0, 1), q = Math.floor(Math.min(have - cap * 0.5, lot * eager, maxSellable(ctx, r)));
      if (q >= 20) ctx.dispatch(n, { type: 'marketSell', resource: r, amount: q });
    } else if (cover < 3 || have < cap * STOCK[r]) {
      const urgent = cover < 1.5, target = Math.max(cap * STOCK[r] * 1.5, net < 0 ? -net * 5 : 0), keen = urgent ? 1 : clamp((1.8 - price / BASE_PRICE[r]) / 0.8, 0, 1), q = Math.floor(Math.min(target - have, lot * keen, maxBuyable(ctx, r), cap - have));
      if (q < 20 || price > BASE_PRICE[r] * 4) continue;
      const budget = nat.resources.money - (urgent ? 0 : reserve(ctx, n));
      const cost = buyCost(ctx, n, r, q), amount = cost <= budget * 0.5 ? q : Math.floor((q * budget * 0.5) / cost);
      if (amount >= 20) ctx.dispatch(n, { type: 'marketBuy', resource: r, amount });
    }
  }
}
