import { TRADABLE_IDS, type NationId, type TradableId } from '@gd/shared';
import { OK, fail, type CommandHandlers, type Ctx, type EngineSystem } from '../core/context.ts';
import { potential } from './economy.ts';
import { clamp, memory, notify, num, resourceName } from './memory.ts';

/**
 * Borsa mondiale. Prezzo = base × shock × (scorta di equilibrio / scorta)^ELASTICITY.
 * Il costo di un ordine è l'integrale della curva: gli ordini grandi muovono il prezzo e spezzarli non conviene.
 */
export const BASE_PRICE: Record<TradableId, number> = { food: 0.9, oil: 1.7, materials: 1.3, electronics: 2.4, rareEarths: 3.6 };
export const MARKET_FEE = 0.04;
const ELASTICITY = 0.7;
const MIN_STOCK = 0.12, MAX_STOCK = 5; // rispetto all'equilibrio
const REVERSION = 0.22; // al giorno: domanda e offerta civili riportano verso l'equilibrio
const HISTORY = 30;

export const feeOf = (ctx: Ctx, n: NationId): number => Math.max(0.01, MARKET_FEE + (ctx.state.nations[n]!.modifiers.tradeFee ?? 0));
/** Valore dell'area sotto la curva dei prezzi tra due livelli di scorta. */
function integral(ctx: Ctx, r: TradableId, lo: number, hi: number): number {
  const m = memory(ctx.state), e = 1 - ELASTICITY;
  return (BASE_PRICE[r] * m.shock[r] * Math.pow(m.marketBase[r], ELASTICITY) * (Math.pow(hi, e) - Math.pow(lo, e))) / e;
}
export const priceNow = (ctx: Ctx, r: TradableId): number => {
  const m = memory(ctx.state);
  return BASE_PRICE[r] * m.shock[r] * Math.pow(m.marketBase[r] / Math.max(1, ctx.state.market.stock[r]), ELASTICITY);
};
export const maxBuyable = (ctx: Ctx, r: TradableId): number => Math.max(0, Math.floor(ctx.state.market.stock[r] - memory(ctx.state).marketBase[r] * MIN_STOCK));
export const maxSellable = (ctx: Ctx, r: TradableId): number => Math.max(0, Math.floor(memory(ctx.state).marketBase[r] * MAX_STOCK - ctx.state.market.stock[r]));
/** Costo totale d'acquisto, commissione inclusa. */
export const buyCost = (ctx: Ctx, n: NationId, r: TradableId, amount: number): number => {
  const s = ctx.state.market.stock[r];
  return integral(ctx, r, s - amount, s) * (1 + feeOf(ctx, n));
};
/** Ricavo netto di vendita. */
export const sellRevenue = (ctx: Ctx, n: NationId, r: TradableId, amount: number): number => {
  const s = ctx.state.market.stock[r];
  return integral(ctx, r, s, s + amount) * (1 - feeOf(ctx, n));
};
const refreshPrice = (ctx: Ctx, r: TradableId): void => { ctx.state.market.prices[r] = Math.round(priceNow(ctx, r) * 1000) / 1000; };

export function initMarket(ctx: Ctx): void {
  const m = memory(ctx.state), total: Record<TradableId, number> = { food: 0, oil: 0, materials: 0, electronics: 0, rareEarths: 0 };
  for (const p of ctx.world.data.provinces) { const x = potential(ctx.world, p.id); for (const r of TRADABLE_IDS) total[r] += x[r]; }
  for (const r of TRADABLE_IDS) {
    // liquidità: poco più di una giornata di produzione mondiale, con un minimo per i mondi piccoli
    m.marketBase[r] = Math.round(Math.max(15000, total[r] * 1.3));
    m.shock[r] = 1;
    ctx.state.market.stock[r] = Math.round(m.marketBase[r] * (0.92 + ctx.rng() * 0.16));
    refreshPrice(ctx, r);
    m.dayOpen[r] = ctx.state.market.prices[r];
    ctx.state.market.history[r] = [ctx.state.market.prices[r]];
  }
}
/** Shock di prezzo (guerre, eventi): si riassorbe in alcuni giorni. */
export function shockPrice(ctx: Ctx, r: TradableId, factor: number): void {
  const m = memory(ctx.state);
  m.shock[r] = clamp(m.shock[r] * factor, 0.4, 2.5);
  refreshPrice(ctx, r);
}
const check = (r: string, amount: number): string | null =>
  !(TRADABLE_IDS as readonly string[]).includes(r) ? 'Questa risorsa non è quotata in borsa.' : !Number.isInteger(amount) || amount <= 0 ? 'Quantità non valida.' : null;

export const marketCommands: CommandHandlers = {
  marketBuy(ctx, n, c) {
    const err = check(c.resource, c.amount);
    if (err) return fail(err);
    const max = maxBuyable(ctx, c.resource), nat = ctx.state.nations[n]!;
    if (c.amount > max) return fail(`Offerta insufficiente: al momento si possono acquistare al massimo ${num(max)} ${resourceName(c.resource)}.`);
    const room = nat.capacity[c.resource] - nat.resources[c.resource];
    if (c.amount > room) return fail(room < 1 ? `Depositi di ${resourceName(c.resource)} pieni.` : `Spazio insufficiente nei depositi: ancora ${num(Math.floor(room))}.`);
    const cost = buyCost(ctx, n, c.resource, c.amount);
    if (cost > nat.resources.money) return fail(`Denaro insufficiente: servono ${num(Math.ceil(cost))}.`);
    nat.resources.money -= cost;
    nat.resources[c.resource] += c.amount;
    ctx.state.market.stock[c.resource] -= c.amount;
    refreshPrice(ctx, c.resource);
    notify(ctx, [n], { type: 'marketTrade', severity: 'info', title: `Acquistati ${num(c.amount)} ${resourceName(c.resource)}`, body: `Spesa: ${num(cost)} denaro.`, data: { resource: c.resource, amount: c.amount, total: Math.round(cost), side: 'buy' } });
    return OK;
  },
  marketSell(ctx, n, c) {
    const err = check(c.resource, c.amount);
    if (err) return fail(err);
    const nat = ctx.state.nations[n]!;
    if (c.amount > nat.resources[c.resource]) return fail(`Non hai abbastanza ${resourceName(c.resource)}: disponibili ${num(Math.floor(nat.resources[c.resource]))}.`);
    const max = maxSellable(ctx, c.resource);
    if (c.amount > max) return fail(`Mercato saturo: al momento si possono vendere al massimo ${num(max)} ${resourceName(c.resource)}.`);
    const gain = sellRevenue(ctx, n, c.resource, c.amount);
    nat.resources[c.resource] -= c.amount;
    nat.resources.money += gain;
    ctx.state.market.stock[c.resource] += c.amount;
    refreshPrice(ctx, c.resource);
    notify(ctx, [n], { type: 'marketTrade', severity: 'info', title: `Venduti ${num(c.amount)} ${resourceName(c.resource)}`, body: `Ricavo: ${num(gain)} denaro.`, data: { resource: c.resource, amount: c.amount, total: Math.round(gain), side: 'sell' } });
    return OK;
  },
};
export const marketSystem: EngineSystem = {
  id: 'market',
  hourly(ctx) {
    const m = memory(ctx.state), k = ctx.state.market;
    for (const r of TRADABLE_IDS) {
      const base = m.marketBase[r];
      // domanda civile con piccole oscillazioni casuali attorno all'equilibrio
      const noise = (ctx.rng() - 0.5) * 0.02 * base;
      k.stock[r] = Math.round(clamp(k.stock[r] + ((base - k.stock[r]) * REVERSION) / 24 + noise, base * MIN_STOCK, base * MAX_STOCK));
      m.shock[r] = 1 + (m.shock[r] - 1) * 0.992; // dimezza in ~3,5 giorni
      refreshPrice(ctx, r);
    }
  },
  daily(ctx) {
    const k = ctx.state.market;
    for (const r of TRADABLE_IDS) { k.history[r].push(k.prices[r]); if (k.history[r].length > HISTORY) k.history[r].splice(0, k.history[r].length - HISTORY); }
  },
};
