import { TICKS_PER_DAY, TRADABLE_IDS, days, tickToDay, type NationId, type Proposal, type TreatyType } from '@gd/shared';
import type { Ctx } from '../../core/context.ts';
import { areAllied, coalitionOf, getRelation, hasTreaty, isAtWar } from '../../core/helpers.ts';
import { grain } from '../../systems/economy.ts';
import { evaluateProposal } from '../../systems/dialogue.ts';
import { MAX_COALITION, TRUCE_DAYS, underGrace, joinError, proposalError, pushMessage, strengthOf } from '../../systems/diplomacy.ts';
import { foesOf, aiMemory, clamp, isHuman, ownedProvinces, pick } from '../../systems/memory.ts';
import { Names } from '../../systems/text.ts';

type WarTarget = { id: NationId; score: number };
const probe = (from: NationId, to: NationId, kind: Proposal['kind'], extra: Partial<Proposal> = {}): Proposal => ({ id: '', from, to, kind, message: '', tick: 0, expiresTick: 0, ...extra });
/** Un umano riceve al massimo una iniziativa non urgente ogni giorno e mezzo, da chiunque arrivi. */
function mayBother(ctx: Ctx, human: NationId): boolean {
  const m = aiMemory(ctx.state, human), last = typeof m.lastOffer === 'number' ? m.lastOffer : 0;
  if (ctx.state.tick - last < TICKS_PER_DAY * 1.5) return false;
  m.lastOffer = ctx.state.tick;
  return true;
}
/** Nazioni confinanti o raggiungibili indicate dall'IA militare; altrimenti i confinanti più deboli. */
export function warTargets(ctx: Ctx, n: NationId): WarTarget[] {
  const s = ctx.state, given = aiMemory(s, n).warTargets;
  if (Array.isArray(given) && given.length) return (given as WarTarget[]).filter((t) => t && s.nations[t.id]?.alive && t.id !== n);
  const near = new Set<NationId>();
  for (const id of ownedProvinces(s, n)) for (const q of ctx.world.province(id).adjacent) { const o = s.provinces[q]!.owner; if (o !== n) near.add(o); }
  return [...near].map((id) => ({ id, score: clamp((strengthOf(ctx, n) + 1) / (strengthOf(ctx, id) + 1) / 3, 0, 1) })).sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, 3);
}
const blocStrength = (ctx: Ctx, n: NationId): number => (coalitionOf(ctx.state, n)?.members ?? [n]).reduce((a, x) => a + strengthOf(ctx, x), 0);

/**
 * Offerte di pace. Tra IA partono solo se entrambe le parti le firmerebbero; al giocatore arrivano quando la nazione è
 * disposta a chiudere, al massimo una ogni due giorni e mezzo (ogni quattro se le ha già respinte due volte).
 */
export function seekPeace(ctx: Ctx, n: NationId): void {
  const s = ctx.state, foes = [...foesOf(s, n)], mem = aiMemory(s, n), tried = (mem.peaceTried ??= {}) as Record<string, number>, count = (mem.peaceCount ??= {}) as Record<string, number>;
  for (const f of Object.keys(tried)) if (!foes.includes(f)) { delete tried[f]; delete count[f]; }
  for (const f of foes) {
    const human = isHuman(s, f), wait = human ? ((count[f] ?? 0) >= 2 ? 4 : 2.5) : 0.4;
    if (s.tick - (tried[f] ?? -1e9) < days(wait) || s.tick - getRelation(s, n, f).sinceTick < days(human ? 2 : 1) || proposalError(ctx, n, f, 'peace')) continue;
    if (!evaluateProposal(ctx, probe(f, n, 'peace')).accept || (!human && !evaluateProposal(ctx, probe(n, f, 'peace')).accept)) continue;
    tried[f] = s.tick; count[f] = (count[f] ?? 0) + 1;
    ctx.dispatch(n, { type: 'propose', to: f, kind: 'peace' });
  }
}
/** Decide se aprire un conflitto. Ritmo contenuto: poche guerre nuove al giorno in tutto il mondo. */
function considerWar(ctx: Ctx, n: NationId, foes: readonly NationId[]): void {
  const s = ctx.state, nat = s.nations[n]!, day = tickToDay(s.tick), hard = s.settings.difficulty === 'hard', easy = s.settings.difficulty === 'easy';
  if (day < 4 || nat.morale < 48 || nat.shortages.length || foes.length > (nat.personality === 'aggressive' ? 1 : 0)) return;
  // dopo un conflitto serve tempo per riorganizzarsi: nessuno passa da una guerra all'altra senza pause
  const mem = aiMemory(s, n), rest = nat.personality === 'aggressive' ? 9 : 18;
  if (typeof mem.lastWar === 'number' && s.tick - mem.lastWar < days(rest)) return;
  const base = { aggressive: 0.055, balanced: 0.013, defensive: 0.003, trader: 0.002 }[nat.personality] * (hard ? 1.5 : easy ? 0.6 : 1);
  // il mondo si scalda gradualmente, e a muoversi sono soprattutto le potenze
  const heat = Math.min(1, (day - 2) / 10) * [1, 1.6, 1.5, 1.2, 0.8, 0.4][ctx.world.nation(n).tier]!;
  let wars = 0;
  for (const k in s.relations) if (s.relations[k]!.war) wars++;
  const calm = wars > 12 ? 0.25 : 1; // il mondo non deve bruciare tutto insieme
  for (const t of warTargets(ctx, n)) {
    if (isAtWar(s, n, t.id) || areAllied(s, n, t.id)) continue;
    const op = getRelation(s, n, t.id).opinion, human = isHuman(s, t.id);
    if (op > 20 || underGrace(ctx, n, t.id)) continue;
    if (hasTreaty(s, n, t.id, 'nonAggression') && s.tick - getRelation(s, n, t.id).sinceTick < days(TRUCE_DAYS)) continue; // tregua
    // annettere un piccolo Stato inerme porta poco e costa reputazione
    const size = ownedProvinces(s, t.id).length * grain(ctx.world), prize = size < 1.5 ? 0.3 : size < 2.5 ? 0.55 : 1;
    const ratio = (strengthOf(ctx, n) + 1) / (blocStrength(ctx, t.id) + 1), grudge = op < 0 ? 1 + -op / 40 : 0.35;
    if (ratio < (op < -60 ? 0.8 : 1.15)) continue;
    // chi è vicino a sostenitori potenti della vittima ci pensa due volte
    let guard = 0;
    for (const x in s.nations) if (x !== n && getRelation(s, x, t.id).opinion > 55 && strengthOf(ctx, x) > strengthOf(ctx, n)) guard++;
    const chance = base * heat * prize * grudge * calm * clamp(ratio - 0.6, 0.2, 1.8) * (0.4 + clamp(t.score, 0, 1)) * (guard ? 0.45 : 1) * (human ? (hard ? 5 : easy ? 1 : 2.5) : 1); // pressione sul giocatore secondo la difficoltà
    if (ctx.rng() >= chance) continue;
    if (hasTreaty(s, n, t.id, 'nonAggression')) { // prima la disdetta: la guerra eventualmente seguirà
      if (nat.personality === 'aggressive' || op < -30) ctx.dispatch(n, { type: 'cancelTreaty', target: t.id, treaty: 'nonAggression' });
      return;
    }
    if (human) pushMessage(ctx, n, t.id, pick(ctx, ['La nostra pazienza è finita. Da questo momento siamo in guerra.', 'Avete ignorato ogni avvertimento. Ora parleranno le armi.', 'I nostri interessi non possono più attendere. Le truppe hanno ricevuto l’ordine.']));
    if (ctx.dispatch(n, { type: 'declareWar', target: t.id }).ok) mem.lastWar = s.tick;
    return;
  }
}
/** Un alleato di coalizione è in guerra: si interviene se il nemico è alla portata. */
function supportAllies(ctx: Ctx, n: NationId, foes: readonly NationId[]): void {
  const s = ctx.state, c = coalitionOf(s, n);
  if (!c || foes.length > 1 || s.nations[n]!.morale < 50) return;
  for (const mate of c.members) if (mate !== n) for (const f of foesOf(s, mate)) {
    if (isAtWar(s, n, f) || hasTreaty(s, n, f, 'nonAggression') || getRelation(s, n, f).opinion > 25 || underGrace(ctx, n, f)) continue;
    if (blocStrength(ctx, n) > blocStrength(ctx, f) * 0.9 && ctx.rng() < 0.2) { ctx.dispatch(n, { type: 'declareWar', target: f }); return; }
  }
}
function seekTreaties(ctx: Ctx, n: NationId): void {
  const s = ctx.state, candidates: { id: NationId; t: TreatyType }[] = [];
  const order: [TreatyType, number][] = [['tradeAgreement', 8], ['nonAggression', 5], ['rightOfWay', 38], ['intelSharing', 52]];
  for (const k in s.relations) {
    const r = s.relations[k]!, i = k.indexOf('|'), a = k.slice(0, i), b = k.slice(i + 1);
    if (r.war || (a !== n && b !== n)) continue;
    const o = a === n ? b : a;
    if (!s.nations[o]?.alive) continue;
    const t = order.find(([x, min]) => r.opinion >= min && !r.treaties.includes(x));
    if (t) candidates.push({ id: o, t: t[0] });
  }
  if (!candidates.length) return;
  const c = pick(ctx, candidates);
  if (proposalError(ctx, n, c.id, 'treaty', c.t) || (isHuman(s, c.id) ? !mayBother(ctx, c.id) : !evaluateProposal(ctx, probe(n, c.id, 'treaty', { treaty: c.t })).accept)) return;
  ctx.dispatch(n, { type: 'propose', to: c.id, kind: 'treaty', treaty: c.t });
}
const PACT_NAMES = ['Patto di {c}', 'Intesa di {c}', 'Lega di {c}', 'Fronte di {c}', 'Alleanza di {c}'];
function handleCoalition(ctx: Ctx, n: NationId): void {
  const s = ctx.state, mine = coalitionOf(s, n);
  const friends = (min: number) => Object.keys(s.nations).filter((x) => x !== n && s.nations[x]!.alive && getRelation(s, n, x).opinion >= min && !coalitionOf(s, x));
  if (!mine) {
    if (tickToDay(s.tick) < 3 || ctx.rng() > 0.05) return;
    if (friends(58).length < 3) return; // fondarla ha senso solo se qualcuno aderirà
    const city = ctx.world.province(ctx.world.nation(n).capitalProvinceId).cityName;
    if (!ctx.dispatch(n, { type: 'createCoalition', name: pick(ctx, PACT_NAMES).replace('{c}', city).slice(0, 32) }).ok) return;
  } else if (mine.members.length >= MAX_COALITION) return;
  else if (mine.members.length > 1) {
    const worst = mine.members.filter((x) => x !== n && getRelation(s, n, x).opinion < -10).length;
    if (worst * 2 > mine.members.length - 1) { ctx.dispatch(n, { type: 'leaveCoalition' }); return; }
    if (mine.leader !== n || ctx.rng() > 0.2) return;
  } else if (!Object.values(s.proposals).some((p) => p.coalitionId === mine.id) && ctx.rng() < 0.5) { ctx.dispatch(n, { type: 'leaveCoalition' }); return; } // nessuna adesione
  const c = coalitionOf(s, n)!, invited = friends(48).filter((x) => !joinError(ctx, c, x)).sort((a, b) => getRelation(s, n, b).opinion - getRelation(s, n, a).opinion || (a < b ? -1 : 1));
  let sent = 0;
  for (const x of invited) {
    if (sent >= 2) break;
    if (proposalError(ctx, n, x, 'coalition') || (isHuman(s, x) ? !mayBother(ctx, x) : !evaluateProposal(ctx, probe(n, x, 'coalition', { coalitionId: c.id })).accept)) continue;
    if (ctx.dispatch(n, { type: 'propose', to: x, kind: 'coalition' }).ok) sent++;
  }
}
/** Contratto di fornitura per una risorsa in deficit, pagato in denaro. */
function seekTrade(ctx: Ctx, n: NationId): void {
  const s = ctx.state, nat = s.nations[n]!;
  const lack = TRADABLE_IDS.find((r) => nat.expenses[r] > nat.income[r] && nat.resources[r] < nat.capacity[r] * 0.3) ?? TRADABLE_IDS.find((r) => nat.resources[r] < nat.capacity[r] * 0.06);
  if (!lack || Object.values(s.tradeDeals).filter((d) => d.a === n || d.b === n).length >= 3) return;
  const q = Math.round(Math.max(100, (nat.expenses[lack] - nat.income[lack]) * 1.1) / 10) * 10, cost = Math.ceil(q * s.market.prices[lack] * 1.12);
  if (nat.resources.money < cost * 3 || nat.income.money - nat.expenses.money < cost) return;
  const sellers = Object.keys(s.nations).filter((x) => x !== n && s.nations[x]!.alive && getRelation(s, n, x).opinion > -10 && !isAtWar(s, n, x) && s.nations[x]!.income[lack] - s.nations[x]!.expenses[lack] > q && s.nations[x]!.resources[lack] > q * 4);
  if (!sellers.length) return;
  const to = pick(ctx, sellers), trade = { give: { money: cost }, get: { [lack]: q }, days: 5 };
  if (proposalError(ctx, n, to, 'trade', undefined, trade) || (isHuman(s, to) ? !mayBother(ctx, to) : !evaluateProposal(ctx, probe(n, to, 'trade', { trade })).accept)) return;
  ctx.dispatch(n, { type: 'propose', to, kind: 'trade', trade });
}
/** Avvertimenti dei vicini ostili: rari, e solo quando c'è un motivo concreto. */
function warnHuman(ctx: Ctx, n: NationId): void {
  const s = ctx.state, N = new Names(ctx);
  for (const h of s.humanNations) {
    const r = getRelation(s, n, h);
    if (!s.nations[h]?.alive || r.war || r.opinion > -35 || ctx.rng() > 0.05 || !mayBother(ctx, h)) continue;
    const victim = foesOf(s, h).find((x) => getRelation(s, x, n).opinion > 25);
    pushMessage(ctx, n, h, victim ? `La vostra guerra ${N.con(victim)} deve finire. ${N.The(n)} non ${N.verb(n, 'resterà', 'resteranno')} a guardare all’infinito.` : pick(ctx, ['I vostri movimenti militari non passano inosservati. Tenete le truppe lontane dai nostri confini.', 'I rapporti tra i nostri Paesi sono ai minimi. Un altro passo falso e ne risponderete.', 'Consideriamo ostile la vostra politica. Vi invitiamo a cambiarla finché siete in tempo.']));
  }
}
/** Tornata diplomatica quotidiana di una nazione. */
export function runDiplomacy(ctx: Ctx, n: NationId): void {
  const s = ctx.state, foes = foesOf(s, n);
  considerWar(ctx, n, foes);
  if (!s.nations[n]!.alive) return;
  supportAllies(ctx, n, foesOf(s, n));
  if (ctx.rng() < 0.3) seekTreaties(ctx, n);
  handleCoalition(ctx, n);
  if (ctx.rng() < 0.5) seekTrade(ctx, n);
  warnHuman(ctx, n);
}
