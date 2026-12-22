import { TRADABLE_IDS, type NationId } from '@gd/shared';
import type { Ctx } from '../../core/context.ts';
import { BASE_PRICE, buyCost, maxBuyable, maxSellable } from '../../systems/market.ts';
import { memory } from '../../systems/memory.ts';

/** Denaro da non toccare: un giorno di mantenimento più una quota fissa. */
export const reserve = (ctx: Ctx, n: NationId): number => { const x = ctx.state.nations[n]!; return Math.min(x.capacity.money * 0.2, 400 + x.expenses.money); };

/** Compra ciò che manca e vende le eccedenze, a piccoli lotti per non farsi muovere contro il prezzo. */
export function runFinance(ctx: Ctx, n: NationId): void {
  const nat = ctx.state.nations[n]!, m = memory(ctx.state);
  for (const r of TRADABLE_IDS) {
    const cap = nat.capacity[r], have = nat.resources[r], net = nat.income[r] - nat.expenses[r], price = ctx.state.market.prices[r], lot = Math.floor(m.marketBase[r] * 0.02);
    const cover = net < 0 ? have / -net : Infinity;
    if (have > cap * 0.6 && net > -have / 20) {
      const q = Math.floor(Math.min(have - cap * 0.5, lot, maxSellable(ctx, r)));
      if (q >= 50 && price > BASE_PRICE[r] * (have > cap * 0.85 ? 0.5 : 0.72)) ctx.dispatch(n, { type: 'marketSell', resource: r, amount: q });
    } else if (cover < 3 || have < cap * 0.09) {
      const urgent = cover < 1.5, target = Math.max(cap * 0.14, net < 0 ? -net * 5 : 0), q = Math.floor(Math.min(target - have, lot, maxBuyable(ctx, r), cap - have));
      if (q < 20 || price > BASE_PRICE[r] * (urgent ? 4 : 1.9)) continue;
      const budget = nat.resources.money - (urgent ? 0 : reserve(ctx, n));
      const cost = buyCost(ctx, n, r, q), amount = cost <= budget * 0.5 ? q : Math.floor((q * budget * 0.5) / cost);
      if (amount >= 20) ctx.dispatch(n, { type: 'marketBuy', resource: r, amount });
    }
  }
}
