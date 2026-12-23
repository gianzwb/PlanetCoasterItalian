import {
  RESOURCE_IDS, days, relationKey, tickToDay, type Coalition, type NationId, type Proposal, type Relation, type ResourceBundle, type TradeTerms, type TreatyType,
} from '@gd/shared';
import { OK, fail, type CommandHandlers, type Ctx, type EngineSystem } from '../core/context.ts';
import { areAllied, canAfford, coalitionOf, editRelation, getRelation, hasTreaty, isAtWar } from '../core/helpers.ts';
import type { CommandResult } from '../core/types.ts';
import { militaryStrength } from '../military/index.ts';
import { evaluateProposal, proposalText, queueReply } from './dialogue.ts';
import { grain } from './economy.ts';
import { BLOCS, PAIRS } from './geopolitics.ts';
import { shockPrice } from './market.ts';
import { foesOf, bundleText, clamp, invalidateWars, isHuman, memory, nameOf, notify, ownedProvinces, type WarRecord } from './memory.ts';
import { Names } from './text.ts';

export const MAX_COALITION = 5;
export const PROPOSAL_DAYS = 2;
const MAX_MESSAGES = 300;
const TREATIES: TreatyType[] = ['nonAggression', 'rightOfWay', 'intelSharing', 'tradeAgreement'];
export const TREATY_NAME: Record<TreatyType, string> = {
  nonAggression: 'patto di non aggressione', rightOfWay: 'diritto di passaggio', intelSharing: 'condivisione delle informazioni', tradeAgreement: 'accordo commerciale',
};
const COLORS = ['#c9a227', '#3f8fb5', '#b5523f', '#5d9e5a', '#8b6bb0', '#c47a35', '#4fa39a', '#a84f74', '#7c8a3c', '#5a6fb0'];

/* ───────────── Opinioni ───────────── */
export function shiftOpinion(ctx: Ctx, a: NationId, b: NationId, delta: number): void {
  if (a === b || !delta) return;
  const r = editRelation(ctx.state, a, b);
  r.opinion = Math.round(clamp(r.opinion + delta, -100, 100) * 10) / 10;
}
let affinityTable: Map<string, number> | null = null;
/** Affinità di fondo verso cui le opinioni tornano lentamente. */
export function affinity(a: NationId, b: NationId): number {
  if (!affinityTable) {
    affinityTable = new Map();
    const put = (x: NationId, y: NationId, v: number) => { const k = relationKey(x, y); affinityTable!.set(k, (affinityTable!.get(k) ?? 0) + v); };
    for (const bl of BLOCS) for (let i = 0; i < bl.members.length; i++) for (let j = i + 1; j < bl.members.length; j++) put(bl.members[i]!, bl.members[j]!, bl.opinion);
    for (const [x, y, v] of PAIRS) put(x, y, v);
  }
  return clamp(affinityTable.get(relationKey(a, b)) ?? 0, -90, 80);
}
export const reputation = (ctx: Ctx, n: NationId): number => memory(ctx.state).reputation[n] ?? 0;
const addReputation = (ctx: Ctx, n: NationId, d: number): void => { const m = memory(ctx.state).reputation; m[n] = clamp((m[n] ?? 0) + d, -100, 30); };
export const strengthOf = (ctx: Ctx, n: NationId): number => memory(ctx.state).strength[n] ?? 0;
/** Rapporto di forze a/b, prudente quando i dati mancano. */
export function strengthRatio(ctx: Ctx, a: NationId, b: NationId): number {
  const x = strengthOf(ctx, a), y = strengthOf(ctx, b);
  return x + y <= 0 ? 1 : clamp((x + 1) / (y + 1), 0.05, 20);
}
export const moraleShift = (ctx: Ctx, n: NationId, delta: number): void => {
  for (const id of ownedProvinces(ctx.state, n)) { const p = ctx.state.provinces[id]!; p.morale = clamp(p.morale + delta, 0, 100); }
};

/* ───────────── Guerra e pace ───────────── */
function severTies(ctx: Ctx, a: NationId, b: NationId): void {
  const s = ctx.state, pair = (x: NationId, y: NationId) => (x === a && y === b) || (x === b && y === a);
  for (const id in s.tradeDeals) if (pair(s.tradeDeals[id]!.a, s.tradeDeals[id]!.b)) delete s.tradeDeals[id];
  for (const id in s.proposals) if (pair(s.proposals[id]!.from, s.proposals[id]!.to)) delete s.proposals[id];
}
const unitsOf = (ctx: Ctx, n: NationId): number => { let k = 0; for (const id in ctx.state.armies) { const a = ctx.state.armies[id]!; if (a.owner === n) for (const u of a.units) k += u.count; } return k; };
/**
 * Province che bastano a `n` per dirsi soddisfatta: dipende da indole, forze e dimensioni dell'avversario.
 * Chi si difende vuole soprattutto fermare l'altro. Solo un odio profondo punta alla resa totale.
 */
function warGoal(ctx: Ctx, n: NationId, foe: NationId, attacker: boolean, hatred: number): number {
  const theirs = ownedProvinces(ctx.state, foe).length, who = ctx.state.nations[n]!.personality;
  if (attacker && who === 'aggressive' && hatred < -60) return theirs;
  const appetite = (1 / grain(ctx.world)) * (who === 'aggressive' ? 5 : who === 'balanced' ? 3 : 1.5) * clamp(strengthRatio(ctx, n, foe), 0.6, 2), share = who === 'aggressive' ? 0.7 : 0.45;
  return Math.max(1, Math.round(attacker ? Math.min(appetite, theirs * share) : Math.min(appetite / 2, theirs * share)));
}
export function openRecord(ctx: Ctx, by: NationId, other: NationId, hatred = 0): WarRecord {
  const side = (n: NationId, foe: NationId) => ({ provinces: ownedProvinces(ctx.state, n).length, units: unitsOf(ctx, n), lost: ctx.state.nations[n]!.stats.unitsLost, goal: warGoal(ctx, n, foe, n === by, hatred) });
  return { by, side: { [by]: side(by, other), [other]: side(other, by) }, moved: ctx.state.tick };
}
/** Tregua dopo una guerra: nessuna nazione IA riapre lo stesso conflitto prima di questi giorni. */
export const TRUCE_DAYS = 14;
/**
 * Nei primi giorni il giocatore non subisce aggressioni dall'IA, salvo rapporti pessimi o se è stato lui a cominciare
 * una guerra. `true` = la nazione umana è protetta da `from`.
 */
export function underGrace(ctx: Ctx, from: NationId, human: NationId): boolean {
  const s = ctx.state;
  if (!isHuman(s, human) || tickToDay(s.tick) >= { easy: 8, normal: 5, hard: 4 }[s.settings.difficulty]) return false;
  return !memory(s).provoked?.[human] && getRelation(s, from, human).opinion > -70;
}
function startWar(ctx: Ctx, a: NationId, b: NationId): void {
  const s = ctx.state, r = editRelation(s, a, b), key = relationKey(a, b), m = memory(s);
  m.wars[key] = openRecord(ctx, a, b, r.opinion);
  r.war = true; r.treaties = []; r.sinceTick = s.tick; r.opinion = Math.max(-100, Math.min(r.opinion, -40) - 25);
  m.warScore[key] = { [a]: 0, [b]: 0 };
  delete m.brokenPact[key];
  severTies(ctx, a, b);
  invalidateWars(s);
}
/** Dichiara guerra con tutte le conseguenze diplomatiche. Usata anche dal movimento militare. */
export function declareWar(ctx: Ctx, attacker: NationId, target: NationId): void {
  const s = ctx.state, m = memory(s), N = new Names(ctx);
  if (attacker === target || !s.nations[attacker]?.alive || !s.nations[target]?.alive || isAtWar(s, attacker, target)) return;
  const key = relationKey(attacker, target), before = getRelation(s, attacker, target);
  const sameCoalition = areAllied(s, attacker, target);
  const betrayal = sameCoalition || before.treaties.includes('nonAggression') || (m.brokenPact[key] !== undefined && s.tick - m.brokenPact[key]! < days(2));
  const provoked = before.opinion <= -50;
  if (sameCoalition) leaveCoalition(ctx, attacker, true);
  // chi è amico della vittima raffredda i rapporti con l'aggressore, chi la detesta li migliora
  for (const x in s.nations) if (x !== attacker && x !== target && s.nations[x]!.alive) {
    const o = getRelation(s, x, target).opinion;
    if (!isAtWar(s, x, attacker)) {
      if (o > 20) shiftOpinion(ctx, x, attacker, -Math.round(o * (betrayal ? 0.4 : 0.25)));
      else if (o < -40) shiftOpinion(ctx, x, attacker, 5);
      if (betrayal && o >= -40 && getRelation(s, x, attacker).opinion !== 0) shiftOpinion(ctx, x, attacker, -10);
    }
  }
  startWar(ctx, attacker, target);
  if (isHuman(s, attacker)) (m.provoked ??= {})[attacker] = true;
  addReputation(ctx, attacker, (provoked ? -4 : -10) + (betrayal ? -20 : 0));
  moraleShift(ctx, attacker, betrayal ? -7 : -2);
  // clausola difensiva: la coalizione dell'aggredito entra in guerra
  const allies: NationId[] = [];
  for (const mate of coalitionOf(s, target)?.members ?? []) {
    if (mate === target || mate === attacker || !s.nations[mate]?.alive || isAtWar(s, mate, attacker)) continue;
    startWar(ctx, mate, attacker);
    m.joinedFor[`${mate}|${attacker}`] = target;
    allies.push(mate);
  }
  m.day.wars.push({ a: attacker, b: target, allies, betrayal });
  if ((ctx.world.nations.get(attacker)?.tier ?? 5) + (ctx.world.nations.get(target)?.tier ?? 5) <= 6) { shockPrice(ctx, 'oil', 1.06); shockPrice(ctx, 'food', 1.03); }
  ctx.emit({
    type: 'warDeclared', audience: [], severity: [attacker, target, ...allies].some((x) => isHuman(s, x)) ? 'danger' : 'warning',
    title: `${N.The(attacker)} ${N.verb(attacker, 'dichiara', 'dichiarano')} guerra ${N.a(target)}`,
    body: `${betrayal ? 'Violati gli accordi in vigore. ' : ''}${allies.length ? `In difesa ${N.di(target)} ${allies.length > 1 || N.verb(allies[0]!, '', 'x') ? 'intervengono' : 'interviene'} ${N.list(allies)}.` : ''}`.trim() || undefined,
    pos: ctx.world.nations.get(target)?.center, data: { attacker, target, betrayal },
  });
}
function endWar(ctx: Ctx, a: NationId, b: NationId): void {
  const s = ctx.state, r = editRelation(s, a, b), m = memory(s);
  r.war = false; r.sinceTick = s.tick; r.opinion = Math.max(r.opinion, -45) + 10; r.treaties = ['nonAggression'];
  delete m.warScore[relationKey(a, b)]; delete m.wars[relationKey(a, b)]; delete m.joinedFor[`${a}|${b}`]; delete m.joinedFor[`${b}|${a}`];
  severTies(ctx, a, b);
  invalidateWars(s);
}
export function makePeace(ctx: Ctx, a: NationId, b: NationId): void {
  const s = ctx.state, m = memory(s), N = new Names(ctx);
  if (!isAtWar(s, a, b)) return;
  endWar(ctx, a, b);
  // gli alleati entrati solo per difendere uno dei due depongono le armi (mai per conto di un umano)
  const extra: NationId[] = [];
  for (const [x, y] of [[a, b], [b, a]] as const) for (const mate of [...(coalitionOf(s, x)?.members ?? [])]) {
    if (mate !== x && !isHuman(s, mate) && isAtWar(s, mate, y) && m.joinedFor[`${mate}|${y}`] === x) { endWar(ctx, mate, y); extra.push(mate); }
  }
  m.day.peaces.push({ a, b });
  ctx.emit({
    type: 'peaceSigned', audience: [], severity: [a, b].some((x) => isHuman(s, x)) ? 'good' : 'info', title: `Pace tra ${N.the(a)} e ${N.the(b)}`,
    body: `Le province restano a chi le controlla e tra i due Paesi vige un patto di non aggressione.${extra.length ? ` Cessano le ostilità anche per ${N.list(extra)}.` : ''}`, data: { a, b },
  });
}

/* ───────────── Trattati ───────────── */
function signTreaty(ctx: Ctx, a: NationId, b: NationId, t: TreatyType): void {
  const s = ctx.state, r = editRelation(s, a, b), N = new Names(ctx);
  if (r.war || r.treaties.includes(t)) return;
  r.treaties.push(t);
  shiftOpinion(ctx, a, b, 8);
  delete memory(s).brokenPact[relationKey(a, b)];
  memory(s).day.treaties.push({ a, b, type: t });
  for (const [x, y] of [[a, b], [b, a]] as const) notify(ctx, [x], { type: 'treatySigned', severity: 'good', title: `Firmato: ${TREATY_NAME[t]} ${N.con(y)}`, data: { nation: y, treaty: t } });
}

/* ───────────── Coalizioni ───────────── */
export function joinError(ctx: Ctx, c: Coalition | undefined, n: NationId): string | null {
  const s = ctx.state, N = new Names(ctx);
  if (!c) return 'La coalizione non esiste più.';
  if (coalitionOf(s, n)) return `${N.The(n)} ${N.verb(n, 'fa', 'fanno')} già parte di una coalizione.`;
  if (c.members.length >= MAX_COALITION) return `Coalizione al completo: massimo ${MAX_COALITION} membri.`;
  const foe = c.members.find((x) => isAtWar(s, x, n));
  return foe ? `${N.The(n)} ${N.verb(n, 'è', 'sono')} in guerra ${N.con(foe)}.` : null;
}
function joinCoalition(ctx: Ctx, c: Coalition, n: NationId): void {
  const N = new Names(ctx);
  for (const x of c.members) shiftOpinion(ctx, x, n, 20);
  c.members.push(n);
  memory(ctx.state).day.coalitions.push({ name: c.name, nation: n, joined: true, founded: false });
  ctx.emit({ type: 'coalitionJoined', audience: [], severity: c.members.some((x) => isHuman(ctx.state, x)) ? 'good' : 'info', title: `${N.The(n)} ${N.verb(n, 'entra', 'entrano')} nella coalizione «${c.name}»`, data: { nation: n, coalition: c.id } });
}
/** Uscita volontaria, espulsione (`expelled`) o sconfitta. */
export function leaveCoalition(ctx: Ctx, n: NationId, expelled = false): void {
  const s = ctx.state, c = coalitionOf(s, n), N = new Names(ctx);
  if (!c) return;
  c.members = c.members.filter((x) => x !== n);
  for (const id in s.proposals) if (s.proposals[id]!.coalitionId === c.id && s.proposals[id]!.from === n) delete s.proposals[id];
  for (const x of c.members) shiftOpinion(ctx, x, n, expelled ? -20 : -12);
  if (c.leader === n && c.members.length) c.leader = [...c.members].sort((a, b) => Number(isHuman(s, b)) - Number(isHuman(s, a)) || strengthOf(ctx, b) - strengthOf(ctx, a) || (a < b ? -1 : 1))[0]!;
  const dissolved = !c.members.length || (c.members.length === 1 && !isHuman(s, c.members[0]!));
  if (dissolved) delete s.coalitions[c.id];
  memory(s).day.coalitions.push({ name: c.name, nation: n, joined: false, founded: false });
  ctx.emit({
    type: 'coalitionLeft', audience: [], severity: [n, ...c.members].some((x) => isHuman(s, x)) ? 'warning' : 'info',
    title: expelled ? `${N.The(n)} ${N.verb(n, 'è', 'sono')} fuori dalla coalizione «${c.name}»` : `${N.The(n)} ${N.verb(n, 'lascia', 'lasciano')} la coalizione «${c.name}»`,
    body: dissolved ? 'La coalizione si scioglie.' : undefined, data: { nation: n, coalition: c.id },
  });
}

/* ───────────── Messaggi ───────────── */
export function pushMessage(ctx: Ctx, from: NationId, to: NationId, text: string): void {
  const s = ctx.state;
  if (!isHuman(s, from) && !isHuman(s, to)) return; // la corrispondenza tra IA non serve a nessuno
  s.messages.push({ id: ctx.nextId('m'), from, to, tick: s.tick, text, read: false });
  if (s.messages.length > MAX_MESSAGES) s.messages.splice(0, s.messages.length - MAX_MESSAGES);
  notify(ctx, [to], { type: 'messageReceived', severity: 'info', title: `Messaggio ${new Names(ctx).da(from)}`, body: text, data: { from } });
}

/* ───────────── Proposte ───────────── */
function termsError(t: TradeTerms | undefined): string | null {
  if (!t || typeof t !== 'object') return 'Mancano le condizioni dello scambio.';
  if (!Number.isInteger(t.days) || t.days < 1 || t.days > 30) return 'La durata dello scambio va da 1 a 30 giorni.';
  let total = 0;
  for (const side of [t.give, t.get]) {
    if (!side || typeof side !== 'object') return 'Condizioni dello scambio non valide.';
    for (const [k, v] of Object.entries(side)) {
      if (!(RESOURCE_IDS as readonly string[]).includes(k) || !Number.isInteger(v) || v < 0 || v > 1_000_000) return 'Quantità dello scambio non valida.';
      total += v;
    }
  }
  return total > 0 ? null : 'Lo scambio è vuoto.';
}
const cleanBundle = (b: ResourceBundle): ResourceBundle => Object.fromEntries(Object.entries(b).filter(([, v]) => v > 0));

/** `null` = la proposta è ammissibile adesso. */
export function proposalError(ctx: Ctx, from: NationId, to: NationId, kind: Proposal['kind'], treaty?: TreatyType, trade?: TradeTerms): string | null {
  const s = ctx.state, N = new Names(ctx);
  if (from === to || !s.nations[to]) return 'Destinatario non valido.';
  if (!s.nations[to]!.alive) return `${N.The(to)} non ${N.verb(to, 'è', 'sono')} più in gioco.`;
  for (const id in s.proposals) {
    const p = s.proposals[id]!;
    if (p.from === from && p.to === to && p.kind === kind && p.treaty === treaty) return 'Una proposta identica attende già risposta.';
  }
  const war = isAtWar(s, from, to);
  if (kind === 'peace') return war ? null : `Non sei in guerra ${N.con(to)}.`;
  if (war) return `Sei in guerra ${N.con(to)}: serve prima la pace.`;
  if (kind === 'treaty') {
    if (!treaty || !TREATIES.includes(treaty)) return 'Trattato sconosciuto.';
    return hasTreaty(s, from, to, treaty) ? `Esiste già: ${TREATY_NAME[treaty]}.` : null;
  }
  if (kind === 'coalition') {
    const mine = coalitionOf(s, from), theirs = coalitionOf(s, to);
    if (mine) return joinError(ctx, mine, to);
    return theirs ? joinError(ctx, theirs, from) : 'Nessuno dei due Paesi ha una coalizione: fondane una prima.';
  }
  if (kind === 'trade') return termsError(trade);
  return 'Proposta non valida.';
}
/** Rende effettiva una proposta accettata. Le condizioni si ricontrollano: potrebbero essere cambiate. */
function applyProposal(ctx: Ctx, p: Proposal): CommandResult {
  const s = ctx.state, N = new Names(ctx);
  if (!s.nations[p.from]?.alive || !s.nations[p.to]?.alive) return fail('Una delle parti non è più in gioco.');
  const war = isAtWar(s, p.from, p.to);
  if (p.kind === 'peace') { if (!war) return fail('La guerra è già finita.'); makePeace(ctx, p.from, p.to); return OK; }
  if (war) return fail('I due Paesi sono in guerra.');
  if (p.kind === 'treaty') { signTreaty(ctx, p.from, p.to, p.treaty!); return OK; }
  if (p.kind === 'coalition') {
    const c = s.coalitions[p.coalitionId ?? ''], joiner = c?.members.includes(p.from) ? p.to : p.from;
    if (c && !c.members.includes(p.from) && !c.members.includes(p.to)) return fail('L’invito non è più valido.');
    const err = joinError(ctx, c, joiner);
    if (err) return fail(err);
    joinCoalition(ctx, c!, joiner);
    return OK;
  }
  const terms = p.trade!;
  const id = ctx.nextId('d');
  s.tradeDeals[id] = { id, a: p.from, b: p.to, terms, endTick: s.tick + days(terms.days) };
  shiftOpinion(ctx, p.from, p.to, 4);
  for (const [x, y] of [[p.from, p.to], [p.to, p.from]] as const) notify(ctx, [x], { type: 'treatySigned', severity: 'good', title: `Scambio concordato ${N.con(y)}`, body: `Per ${terms.days} giorni: ${bundleText(terms.give) || 'nulla'} in cambio di ${bundleText(terms.get) || 'nulla'}.`, data: { nation: y } });
  return OK;
}

export const diplomacyCommands: CommandHandlers = {
  declareWar(ctx, n, c) {
    const s = ctx.state, N = new Names(ctx);
    if (c.target === n || !s.nations[c.target]) return fail('Bersaglio non valido.');
    if (!s.nations[c.target]!.alive) return fail(`${N.The(c.target)} non ${N.verb(c.target, 'è', 'sono')} più in gioco.`);
    if (isAtWar(s, n, c.target)) return fail(`Sei già in guerra ${N.con(c.target)}.`);
    declareWar(ctx, n, c.target);
    return OK;
  },
  propose(ctx, n, c) {
    const s = ctx.state, trade = c.kind === 'trade' && c.trade ? { give: cleanBundle(c.trade.give ?? {}), get: cleanBundle(c.trade.get ?? {}), days: c.trade.days } : undefined;
    const treaty = c.kind === 'treaty' ? c.treaty : undefined;
    const err = proposalError(ctx, n, c.to, c.kind, treaty, trade);
    if (err) return fail(err);
    if (trade && !canAfford(s.nations[n]!.resources, trade.give)) return fail('Non possiedi quanto offri per il primo giorno.');
    const p: Proposal = { id: ctx.nextId('p'), from: n, to: c.to, kind: c.kind, message: '', tick: s.tick, expiresTick: s.tick + days(PROPOSAL_DAYS) };
    if (treaty) p.treaty = treaty;
    if (trade) p.trade = trade;
    if (c.kind === 'coalition') p.coalitionId = (coalitionOf(s, n) ?? coalitionOf(s, c.to))!.id;
    p.message = (c.message ?? '').trim().slice(0, 400) || proposalText(ctx, p);
    s.proposals[p.id] = p;
    notify(ctx, [c.to], { type: 'proposalReceived', severity: c.kind === 'peace' ? 'good' : 'info', title: `Proposta ${new Names(ctx).da(n)}`, body: p.message, data: { proposalId: p.id, from: n, kind: c.kind } });
    return OK;
  },
  respond(ctx, n, c) {
    const s = ctx.state, p = s.proposals[c.proposalId];
    if (!p || p.to !== n) return fail('Questa proposta non è più disponibile.');
    delete s.proposals[p.id];
    if (c.accept) return applyProposal(ctx, p);
    if (p.kind !== 'peace') shiftOpinion(ctx, p.from, n, -2);
    return OK;
  },
  cancelTreaty(ctx, n, c) {
    const s = ctx.state, N = new Names(ctx);
    if (!s.nations[c.target] || !hasTreaty(s, n, c.target, c.treaty)) return fail('Il trattato non è in vigore.');
    const r = editRelation(s, n, c.target);
    r.treaties = r.treaties.filter((t) => t !== c.treaty);
    if (c.treaty === 'nonAggression') { memory(s).brokenPact[relationKey(n, c.target)] = s.tick; addReputation(ctx, n, -5); }
    shiftOpinion(ctx, n, c.target, c.treaty === 'nonAggression' ? -18 : -8);
    notify(ctx, [c.target], { type: 'treatyBroken', severity: 'warning', title: `${N.The(n)} ${N.verb(n, 'disdice', 'disdicono')}: ${TREATY_NAME[c.treaty]}`, data: { nation: n, treaty: c.treaty } });
    notify(ctx, [n], { type: 'treatyBroken', severity: 'info', title: `Disdetto ${N.con(c.target)}: ${TREATY_NAME[c.treaty]}`, data: { nation: c.target, treaty: c.treaty } });
    return OK;
  },
  createCoalition(ctx, n, c) {
    const s = ctx.state, name = (c.name ?? '').replace(/\s+/g, ' ').trim(), N = new Names(ctx);
    if (name.length < 3 || name.length > 32) return fail('Il nome della coalizione deve avere da 3 a 32 caratteri.');
    if (coalitionOf(s, n)) return fail('Fai già parte di una coalizione.');
    if (Object.values(s.coalitions).some((x) => x.name.toLowerCase() === name.toLowerCase())) return fail('Esiste già una coalizione con questo nome.');
    const id = ctx.nextId('c'), used = new Set(Object.values(s.coalitions).map((x) => x.color));
    s.coalitions[id] = { id, name, leader: n, members: [n], color: COLORS.find((x) => !used.has(x)) ?? COLORS[s.nextId % COLORS.length]! };
    memory(s).day.coalitions.push({ name, nation: n, joined: true, founded: true });
    ctx.emit({ type: 'coalitionFormed', audience: [], severity: isHuman(s, n) ? 'good' : 'info', title: `Nasce la coalizione «${name}»`, body: `La ${N.verb(n, 'guida', 'guidano')} ${N.the(n)}.`, data: { nation: n, coalition: id } });
    return OK;
  },
  leaveCoalition(ctx, n) {
    if (!coalitionOf(ctx.state, n)) return fail('Non fai parte di alcuna coalizione.');
    leaveCoalition(ctx, n);
    return OK;
  },
  kickFromCoalition(ctx, n, c) {
    const co = coalitionOf(ctx.state, n);
    if (!co) return fail('Non fai parte di alcuna coalizione.');
    if (co.leader !== n) return fail('Solo chi guida la coalizione può espellere un membro.');
    if (c.target === n || !co.members.includes(c.target)) return fail('Il Paese indicato non è tra i membri.');
    leaveCoalition(ctx, c.target, true);
    return OK;
  },
  sendMessage(ctx, n, c) {
    const s = ctx.state, text = (c.text ?? '').trim();
    if (c.to === n || !s.nations[c.to]?.alive) return fail('Destinatario non valido.');
    if (!text) return fail('Il messaggio è vuoto.');
    if (text.length > 500) return fail('Il messaggio supera i 500 caratteri.');
    pushMessage(ctx, n, c.to, text);
    if (!isHuman(s, c.to)) queueReply(ctx, n, c.to, text);
    return OK;
  },
  markMessagesRead(ctx, n, c) {
    for (const m of ctx.state.messages) if (m.to === n && m.from === c.from) m.read = true;
    return OK;
  },
};

/* ───────────── Avanzamento ───────────── */
function answerProposals(ctx: Ctx): void {
  const s = ctx.state;
  for (const id of Object.keys(s.proposals)) {
    const p = s.proposals[id];
    if (!p) continue;
    if (s.tick >= p.expiresTick) {
      delete s.proposals[id];
      notify(ctx, [p.from], { type: 'treatyBroken', severity: 'info', title: `Proposta scaduta: ${nameOf(ctx, p.to)} non ha risposto` });
      continue;
    }
    if (isHuman(s, p.to) || s.tick - p.tick < 20) continue; // le cancellerie si prendono il loro tempo
    const v = evaluateProposal(ctx, p);
    const r = ctx.dispatch(p.to, { type: 'respond', proposalId: p.id, accept: v.accept });
    if (isHuman(s, p.from)) pushMessage(ctx, p.to, p.from, v.accept && !r.ok ? r.error : v.text);
  }
}
function runDeals(ctx: Ctx): void {
  const s = ctx.state, N = new Names(ctx);
  for (const id of Object.keys(s.tradeDeals)) {
    const d = s.tradeDeals[id]!, A = s.nations[d.a]!, B = s.nations[d.b]!;
    const bad = !canAfford(A.resources, d.terms.give) ? d.a : !canAfford(B.resources, d.terms.get) ? d.b : null;
    if (bad) {
      delete s.tradeDeals[id];
      const other = bad === d.a ? d.b : d.a;
      shiftOpinion(ctx, bad, other, -6);
      notify(ctx, [d.a, d.b], { type: 'treatyBroken', severity: 'warning', title: `Scambio interrotto tra ${N.the(d.a)} e ${N.the(d.b)}`, body: `${N.The(bad)} non ${N.verb(bad, 'ha', 'hanno')} consegnato quanto pattuito.`, data: { nation: other } });
      continue;
    }
    for (const r of RESOURCE_IDS) {
      const g = d.terms.give[r] ?? 0, t = d.terms.get[r] ?? 0;
      A.resources[r] += t - g; B.resources[r] += g - t;
    }
    if (s.tick >= d.endTick) { delete s.tradeDeals[id]; shiftOpinion(ctx, d.a, d.b, 3); notify(ctx, [d.a, d.b], { type: 'treatySigned', severity: 'info', title: `Scambio concluso tra ${N.the(d.a)} e ${N.the(d.b)}` }); }
  }
}
function driftOpinions(ctx: Ctx): void {
  const s = ctx.state, m = memory(s);
  for (const k of Object.keys(s.relations)) {
    const r = s.relations[k] as Relation, [a, b] = k.split('|') as [NationId, NationId];
    if (r.war) continue;
    const goal = clamp(affinity(a, b) + r.treaties.length * 6 + (areAllied(s, a, b) ? 30 : 0) + Math.min(0, (m.reputation[a] ?? 0) + (m.reputation[b] ?? 0)) * 0.3, -95, 95);
    r.opinion = Math.round((r.opinion + (goal - r.opinion) * 0.04) * 10) / 10;
    if (!r.treaties.length && Math.abs(r.opinion) < 1 && Math.abs(goal) < 1) delete s.relations[k];
  }
  for (const n of Object.keys(m.reputation)) { const v = m.reputation[n]! * 0.96; if (Math.abs(v) < 0.5) delete m.reputation[n]; else m.reputation[n] = Math.round(v * 100) / 100; }
  for (const k of Object.keys(m.brokenPact)) if (s.tick - m.brokenPact[k]! > days(3)) delete m.brokenPact[k];
}
/** Intesa tra alleati: un comune nemico avvicina, le guerre contro amici allontanano. */
function warOpinions(ctx: Ctx): void {
  const s = ctx.state;
  for (const n in s.nations) {
    if (!s.nations[n]!.alive) continue;
    const foes = foesOf(s, n);
    for (const f of foes) for (const x of foesOf(s, f)) if (x > n && !isAtWar(s, x, n) && getRelation(s, x, n).opinion < 60) shiftOpinion(ctx, x, n, 1.5);
  }
}
export function sampleStrength(ctx: Ctx): void {
  const m = memory(ctx.state).strength;
  for (const n in ctx.state.nations) m[n] = ctx.state.nations[n]!.alive ? Math.round(militaryStrength(ctx.state, n)) : 0;
}
export const diplomacySystem: EngineSystem = {
  id: 'diplomacy',
  hourly(ctx) {
    const s = ctx.state, m = memory(s);
    if (s.tick % 180 === 0 || s.tick === 30) sampleStrength(ctx);
    answerProposals(ctx);
    if (m.replies.some((r) => r.tick <= s.tick)) {
      const due = m.replies.filter((r) => r.tick <= s.tick);
      m.replies = m.replies.filter((r) => r.tick > s.tick);
      for (const r of due) if (s.nations[r.from]?.alive) pushMessage(ctx, r.from, r.to, r.text);
    }
  },
  daily(ctx) { runDeals(ctx); warOpinions(ctx); driftOpinions(ctx); },
  onProvinceCaptured(ctx, _p, from, to) {
    const m = memory(ctx.state), k = relationKey(from, to), w = m.warScore[k];
    if (w) w[to] = (w[to] ?? 0) + 1;
    if (m.wars[k]) m.wars[k]!.moved = ctx.state.tick;
  },
  onNationDefeated(ctx, n) {
    const s = ctx.state, m = memory(s);
    leaveCoalition(ctx, n, true);
    for (const id in s.proposals) if (s.proposals[id]!.from === n || s.proposals[id]!.to === n) delete s.proposals[id];
    for (const id in s.tradeDeals) if (s.tradeDeals[id]!.a === n || s.tradeDeals[id]!.b === n) delete s.tradeDeals[id];
    for (const map of [s.relations, m.warScore, m.wars, m.joinedFor, m.brokenPact] as Record<string, unknown>[]) for (const k of Object.keys(map)) if (k.split('|').includes(n)) delete map[k];
    m.replies = m.replies.filter((r) => r.from !== n && r.to !== n);
    invalidateWars(s);
  },
};
