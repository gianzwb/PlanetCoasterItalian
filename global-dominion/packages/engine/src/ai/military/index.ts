// IA militare: ogni nazione non umana ragiona a intervalli sfalsati e agisce solo tramite comandi.
import { UNITS, haversineKm, type NationId, type ProvinceId, type UnitTypeId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../../core/context.ts';
import { coalitionOf, getRelation, unitLevel } from '../../core/helpers.ts';
import { airAutonomy, condition, firesAtSurface, friends, isAlive, atWar, hasAirfield, maxRange, memory, newEpoch, statOf, strengthCache, unitCount, type ArmyX, type MilMemory } from '../../military/armies.ts';
import { airReady, basePos, baseRoom, canStrike, inFerryRange, onStation } from '../../military/air.ts';
import { envAt, forecast } from '../../military/combat.ts';
import { afloat } from '../../military/movement.ts';
import { edgeKm, pointOnEdge } from '../../military/statics.ts';
import { detects } from '../../military/vision.ts';
import { hostilePower, snapshot, type Snapshot } from './snapshot.ts';

const WAR_PERIOD = 60, PEACE_PERIOD = 300;
/** Si ragiona a gruppi ogni pochi tick: la fotografia del mondo si paga una volta sola. */
const THINK_STEP = 3;
const MAX_STACK = 12;
/** Sosta nelle province appena conquistate (tick). */
const CONSOLIDATE = 720;
/** Raggio d'azione oltremare per fascia (km). */
const OVERSEAS = [0, 12000, 6000, 3000, 1500, 700];

interface Mind {
  ctx: Ctx; s: Snapshot; n: NationId; ni: number; tier: number; mem: MilMemory; foes: NationId[];
  land: ArmyX[]; air: ArmyX[]; sea: ArmyX[]; pow: Map<ArmyX, number>;
  /** Province proprie (indici). */
  own: number[];
  orders: number; // ordini ancora disponibili in questo turno di pensiero
}
const idle = (a: ArmyX): boolean => !a.movement && !a.battleId;
/** Ferma o in pattuglia: può ricevere un nuovo compito. */
const spare = (a: ArmyX): boolean => !a.battleId && (!a.movement || a.order.kind === 'patrol');
const provId = (m: Mind, i: number): ProvinceId => m.s.st.provs[i]!.id;
const provOf = (m: Mind, a: ArmyX): number => (a.provinceId ? m.s.st.provIdx.get(a.provinceId)! : -1);
const isFoe = (m: Mind, p: number): boolean => atWar(m.ctx, m.n, m.s.st.nationIds[m.s.owner[p]!]!);
const isMine = (m: Mind, p: number): boolean => m.s.owner[p] === m.ni;

function go(m: Mind, armies: ArmyX[], p: number, attack = false): boolean {
  m.orders--;
  return m.ctx.dispatch(m.n, { type: attack ? 'attack' : 'move', armyIds: armies.map((a) => a.id), target: { provinceId: provId(m, p) } }).ok;
}
function think(ctx: Ctx, s: Snapshot, ni: number): void {
  const n = s.st.nationIds[ni]!, foes: NationId[] = [];
  for (const x of s.st.nationIds) if (x !== n && ctx.state.nations[x]!.alive && atWar(ctx, n, x)) foes.push(x);
  const m: Mind = { ctx, s, n, ni, tier: ctx.world.nation(n).tier, mem: memory(ctx.state, n), foes, land: [], air: [], sea: [], pow: new Map(), own: [], orders: 14 };
  for (let i = s.byNation[ni]!; i !== -1; i = s.nextNation[i]!) {
    const a = s.armies[i]!;
    if (!isAlive(ctx, a)) continue;
    m.pow.set(a, s.power[i]!);
    (a.domain === 'land' ? m.land : a.domain === 'air' ? m.air : m.sea).push(a);
  }
  for (let p = 0; p < s.owner.length; p++) if (s.owner[p] === ni) m.own.push(p);
  if (!m.own.length) return;
  tidy(m);
  if (foes.length) wage(m); else peace(m);
  m.mem.wantUnits = shopping(m);
  if (!m.mem.warTargets || ctx.state.tick - (m.mem.scoutTick ?? -9999) >= 700) { m.mem.warTargets = ambitions(m); m.mem.scoutTick = ctx.state.tick; }
}

/* ───────────── Ordine interno ───────────── */
/** Riunisce le piccole armate ferme nella stessa provincia: se sono in città diverse si raggiungono marciando. */
function tidy(m: Mind): void {
  const at = new Map<number, ArmyX[]>();
  for (const a of m.land) {
    const p = provOf(m, a);
    if (p < 0 || !idle(a) || a.embarked || (a.order.kind === 'defend' && a.node === null) || a.units.some((u) => u.type === 'special_forces')) continue;
    const l = at.get(p);
    if (l) l.push(a); else at.set(p, [a]);
  }
  for (const l of at.values()) {
    if (l.length < 2) continue;
    // ci si raccoglie al centro amministrativo, dove si decide il controllo della provincia
    l.sort((a, b) => Number(b.node !== null) - Number(a.node !== null) || unitCount(a) - unitCount(b));
    const pick = [l[0]!];
    let k = unitCount(l[0]!);
    for (const a of l.slice(1)) { const c = unitCount(a); if (k + c > MAX_STACK) break; pick.push(a); k += c; }
    if (pick.length < 2 || !m.ctx.dispatch(m.n, { type: 'merge', armyIds: pick.map((a) => a.id) }).ok) continue;
    let sum = 0;
    for (const a of pick) sum += m.pow.get(a) ?? 0;
    m.pow.set(pick[0]!, sum);
    m.land = m.land.filter((a) => a === pick[0] || !pick.includes(a));
  }
}
/** Provincia amica più vicina dove rientrare. */
function homeOf(m: Mind, a: ArmyX): number {
  let best = -1, bd = Infinity;
  for (const p of m.own) { const d = haversineKm(a.pos, m.s.st.provs[p]!.center); if (d < bd) { bd = d; best = p; } }
  return best;
}
/** Ha senso restare presso un alleato solo se combatte un nostro nemico. */
function useful(m: Mind, p: number): boolean {
  const o = m.s.st.nationIds[m.s.owner[p]!]!;
  return friends(m.ctx, m.n, o) && m.foes.some((f) => atWar(m.ctx, o, f));
}
/** Truppe rimaste in terra altrui o in mare dopo la fine delle ostilità: si torna a casa. */
function comeHome(m: Mind): void {
  for (const a of m.land) {
    if (!idle(a) || m.orders <= 0) continue;
    const p = provOf(m, a);
    if (!a.embarked && p >= 0 && (isMine(m, p) || isFoe(m, p) || useful(m, p))) continue;
    if (a.embarked && a.node !== null && m.ctx.world.nodes[a.node]!.kind === 'port' && p >= 0 && isMine(m, p)) { go(m, [a], p); continue; }
    const h = homeOf(m, a);
    if (h >= 0) go(m, [a], h);
  }
}
function peace(m: Mind): void {
  m.mem.plan = null;
  comeHome(m);
  for (const a of m.air) if (a.airborne && a.order.kind === 'patrol') m.ctx.dispatch(m.n, { type: 'returnToBase', armyIds: [a.id] });
  for (const a of m.sea) {
    if (!spare(a) || m.orders <= 0) continue;
    const port = !a.movement && a.node !== null && m.ctx.world.nodes[a.node]!.kind === 'port';
    if (!port) { m.orders--; m.ctx.dispatch(m.n, { type: 'returnToBase', armyIds: [a.id] }); } else if (m.ctx.rng() < 0.04) { // crociera di addestramento
      const e = m.ctx.world.adjacency[a.node!]!.find((x) => x.mode === 'sea');
      if (e) { m.orders--; m.ctx.dispatch(m.n, { type: 'move', armyIds: [a.id], target: { pos: m.ctx.world.nodes[e.a === a.node ? e.b : e.a]!.pos } }); }
    }
  }
  // confini esposti verso vicini ostili: un presidio ciascuno
  const exposed: { p: number; w: number }[] = [];
  for (const p of m.own) {
    let w = 0;
    for (const q of m.s.st.provAdj[p]!) if (!isMine(m, q)) { const o = getRelation(m.ctx.state, m.n, m.s.st.nationIds[m.s.owner[q]!]!).opinion; if (o < -25) w += -o; }
    if (w > 0) exposed.push({ p, w });
  }
  if (exposed.length) garrison(m, exposed.sort((a, b) => b.w - a.w).map((x) => x.p));
}
/** Sposta riserve interne nelle province indicate che non hanno truppe. */
function garrison(m: Mind, spots: number[]): void {
  const cap = m.s.st.provIdx.get(m.ctx.state.nations[m.n]!.capitalProvinceId), wanted = new Set(spots);
  const here = new Map<number, number>();
  for (const a of m.land) { const p = a.movement?.destination.provinceId ? m.s.st.provIdx.get(a.movement.destination.provinceId)! : provOf(m, a); here.set(p, (here.get(p) ?? 0) + 1); }
  let moved = 0;
  for (const p of spots) {
    if (here.get(p) || moved >= 2 || m.orders <= 0) continue;
    let best: ArmyX | null = null, bd = 2500;
    for (const a of m.land) {
      if (!idle(a) || a.embarked) continue;
      const q = provOf(m, a);
      if (q < 0 || !isMine(m, q) || (q === cap && (here.get(q) ?? 0) < 2) || (wanted.has(q) && (here.get(q) ?? 0) < 2)) continue;
      const d = haversineKm(a.pos, m.s.st.provs[p]!.center);
      if (d < bd) { bd = d; best = a; }
    }
    if (best && go(m, [best], p)) { here.set(p, 1); moved++; }
  }
}

/* ───────────── Guerra ───────────── */
interface Front { target: number; from: number[]; def: number; value: number }
function wage(m: Mind): void {
  const { ctx, s } = m, st = s.st, cap = st.provIdx.get(ctx.state.nations[m.n]!.capitalProvinceId) ?? -1;
  retreats(m);
  comeHome(m);
  const threat = new Map<number, number>(), fronts = new Map<number, Front>();
  const stage: number[] = []; // province di partenza: proprie o alleate dove siamo schierati
  const seen = new Set<number>(m.own);
  for (const a of m.land) { const p = provOf(m, a); if (p >= 0 && !seen.has(p) && friends(ctx, m.n, st.nationIds[s.owner[p]!]!)) { seen.add(p); stage.push(p); } }
  for (const p of [...m.own, ...stage]) for (const q of st.provAdj[p]!) {
    if (!isFoe(m, q)) continue;
    let f = fronts.get(q);
    if (!f) {
      const pr = st.provs[q]!, b = ctx.state.provinces[pr.id]!.buildings.bunker ?? 0;
      f = { target: q, from: [], def: hostilePower(ctx, s, q, m.n) * (1.15 + 0.2 * b + (pr.cityTier >= 2 ? 0.15 : 0)), value: 2 + pr.victoryPoints + (pr.isCapital ? 12 : 0) + pr.cityTier * 2 };
      fronts.set(q, f);
    }
    f.from.push(p);
    threat.set(p, (threat.get(p) ?? 0) + f.def);
  }
  // forze disponibili per provincia e già in marcia verso ogni destinazione
  const local = new Map<number, ArmyX[]>(), inbound = new Map<number, number>();
  for (const a of m.land) {
    const dest = a.movement?.destination.provinceId;
    if (dest) { const d = st.provIdx.get(dest)!; inbound.set(d, (inbound.get(d) ?? 0) + m.pow.get(a)!); continue; }
    if (!idle(a) || a.embarked || condition(a) < 0.45) continue;
    const p = provOf(m, a);
    if (p < 0) continue;
    // dopo una conquista si consolida: presidio, riordino e rifornimenti prima di riprendere l'avanzata
    const taken = ctx.state.provinces[provId(m, p)]!.capturedTick;
    if (taken >= 0 && ctx.state.tick - taken < CONSOLIDATE) continue;
    const l = local.get(p);
    if (l) l.push(a); else local.set(p, [a]);
  }
  const force = (p: number) => (local.get(p) ?? []).reduce((x, a) => x + m.pow.get(a)!, 0);
  const bold = { aggressive: 1.15, balanced: 1.35, trader: 1.5, defensive: 1.6 }[ctx.state.nations[m.n]!.personality];

  // 1. offensive: prima gli obiettivi ricchi e poco difesi
  const list = [...fronts.values()].sort((a, b) => b.value / (b.def + 40) - a.value / (a.def + 40) || a.target - b.target);
  for (const f of list) {
    if (m.orders <= 4) break;
    const need = f.def * bold + 8, coming = inbound.get(f.target) ?? 0;
    if (coming >= need) continue;
    const force_: ArmyX[] = [];
    let sum = coming;
    const pool = f.from.flatMap((p) => {
      const l = local.get(p) ?? [], rest = (threat.get(p) ?? 0) - f.def;
      // non sguarnire una provincia minacciata da altre direzioni, né la capitale
      let keep = Math.min(rest * 0.6, force(p) * 0.5) + (p === cap && l.length > 0 ? Math.min(30, force(p) * 0.3) : 0);
      return [...l].sort((a, b) => m.pow.get(a)! - m.pow.get(b)!).filter((a) => { if (keep > 0) { keep -= m.pow.get(a)!; return false; } return true; });
    }).filter((a) => a.units.some((u) => UNITS[u.type].category !== 'support'));
    pool.sort((a, b) => (f.def > 0 ? m.pow.get(b)! - m.pow.get(a)! : m.pow.get(a)! - m.pow.get(b)!));
    for (const a of pool) { if (sum >= need) break; force_.push(a); sum += m.pow.get(a)!; }
    if (!force_.length || sum < need) continue;
    if (go(m, force_, f.target)) for (const a of force_) for (const [p, l] of local) local.set(p, l.filter((x) => x !== a));
  }
  // 2. artiglieria di supporto: batte le città confinanti
  for (const [p, l] of local) for (const a of l) {
    if (m.orders <= 3 || !a.units.every((u) => UNITS[u.type].category === 'support') || !a.units.some((u) => firesAtSurface(u.type))) continue;
    const f = list.find((x) => x.def > 0 && x.from.includes(p));
    if (f && (a.order.kind === 'idle' || a.order.kind === 'defend')) go(m, [a], f.target, true);
  }
  // 3. riserve verso il fronte
  if (fronts.size) {
    const want = [...threat.keys()].filter((p) => isMine(m, p) || stage.includes(p)).map((p) => {
      let best = 0;
      for (const f of list) if (f.from.includes(p)) best = Math.max(best, f.value / (f.def + 60));
      const have = force(p) + (inbound.get(p) ?? 0);
      return { p, w: Math.max(0, threat.get(p)! * 1.3 - have) / 60 + best * 20 + (p === cap ? 3 : 0) + (have === 0 ? 1.5 : 0) };
    });
    for (const [p, l] of [...local]) {
      if (threat.has(p)) continue;
      for (const a of l) {
        if (m.orders <= 2) break;
        if (p === cap && l.length < 2) continue; // la capitale resta presidiata
        let best = -1, bs = 0;
        for (const x of want) { const v = x.w / (1 + haversineKm(a.pos, st.provs[x.p]!.center) / 700); if (v > bs) { bs = v; best = x.p; } }
        if (best >= 0 && go(m, [a], best)) { const x = want.find((y) => y.p === best)!; x.w = Math.max(0.2, x.w - m.pow.get(a)! / 60); }
      }
    }
    m.mem.plan = fronts.size && m.tier > 2 ? null : m.mem.plan ?? null;
  }
  dig(m, local, list);
  // 4. oltremare
  if (!fronts.size || (m.tier <= 2 && m.mem.plan)) invade(m, local);
  if (m.sea.length) navy(m, [...fronts.keys()]);
  if (m.air.length) airWar(m, list);
}
/** Chi resta davanti al nemico si trincera: uno al centro, gli altri ai varchi di confine sulle strade che portano da lui. */
function dig(m: Mind, local: Map<number, ArmyX[]>, fronts: Front[]): void {
  let digs = 8;
  for (const f of fronts) {
    if (f.def <= 0) continue;
    for (const p of f.from) {
      const l = isMine(m, p) ? (local.get(p) ?? []).filter((a) => idle(a) && a.units.some((u) => UNITS[u.type].category !== 'support')) : [];
      let centre = l.some((a) => a.order.kind === 'defend' && a.node !== null);
      for (const a of l) {
        if (digs <= 0) return;
        if (a.order.kind !== 'idle') continue;
        const post = centre && m.orders > 1 ? borderPost(m, p, f.target) : null;
        if (post) m.orders--;
        if (!m.ctx.dispatch(m.n, { type: 'defend', armyIds: [a.id], ...(post ? { target: { pos: post } } : {}) }).ok) continue;
        digs--;
        if (a.node !== null && !a.movement) centre = true;
      }
    }
  }
}
const posts = new WeakMap<object, Map<number, [number, number] | null>>();
/** Ultimo punto in casa nostra della strada fra due centri confinanti: spesso un ponte o un passo. Dato statico. */
function borderPost(m: Mind, p: number, q: number): [number, number] | null {
  const { st } = m.s, world = m.ctx.world;
  let c = posts.get(st);
  if (!c) posts.set(st, (c = new Map()));
  const key = p * st.provs.length + q, hit = c.get(key);
  if (hit !== undefined) return hit;
  const a = st.provs[p]!, b = st.provs[q]!, e = world.adjacency[a.landNode]!.find((x) => x.mode === 'land' && (x.a === b.landNode || x.b === b.landNode));
  let out: [number, number] | null = null;
  if (e && world.data.grid) {
    const back = e.a !== a.landNode, total = edgeKm(e);
    for (let km = 4; km < total; km += 4) { const x = pointOnEdge(st, e, back ? total - km : km).pos; if (world.provinceAt(x) !== a.id) break; if (km >= 15) out = [Math.round(x[0] * 1e4) / 1e4, Math.round(x[1] * 1e4) / 1e4]; }
  }
  c.set(key, out);
  return out;
}
/** Si sgancia dalle battaglie perse. */
function retreats(m: Mind): void {
  const { ctx } = m, done = new Set<string>();
  for (const a of [...m.land, ...m.sea]) {
    const b = a.battleId ? ctx.state.battles[a.battleId] : undefined;
    if (!b || done.has(b.id) || m.orders <= 0) continue;
    done.add(b.id);
    const get = (ids: string[]) => ids.map((id) => ctx.state.armies[id]).filter((x): x is ArmyX => !!x), att = get(b.attackers), def = get(b.defenders);
    if (!att.length || !def.length) continue;
    const mineAttack = b.attackers.includes(a.id), f = forecast(ctx, att, def, envAt(ctx, def[0]!), 40);
    const losing = mineAttack ? !f.attackerWins && f.attackerLoss > f.defenderLoss + 0.25 : f.attackerWins && f.attackerLoss < 0.45;
    if (!losing) continue;
    const p = provOf(m, a);
    if (!mineAttack && p >= 0 && ctx.state.nations[m.n]!.capitalProvinceId === provId(m, p)) continue; // la capitale si difende fino all'ultimo
    for (const x of mineAttack ? att : def) {
      if (x.owner !== m.n || m.orders <= 0) continue;
      if (x.domain === 'sea') { m.orders--; ctx.dispatch(m.n, { type: 'returnToBase', armyIds: [x.id] }); continue; }
      let best = -1, bd = 1500;
      for (const q of m.own) { if (q === p || hostilePower(ctx, m.s, q, m.n) > 0) continue; const d = haversineKm(x.pos, m.s.st.provs[q]!.center) + (m.s.byProv[q] !== -1 ? -80 : 0); if (d < bd) { bd = d; best = q; } }
      if (best >= 0) go(m, [x], best);
    }
  }
}

/* ───────────── Invasioni dal mare ───────────── */
function invade(m: Mind, local: Map<number, ArmyX[]>): void {
  const { ctx, s } = m, st = s.st, tick = ctx.state.tick;
  let plan = m.mem.plan ?? null;
  const dead = plan && (!isFoe(m, st.provIdx.get(plan.target)!) || !isMine(m, st.provIdx.get(plan.port)!));
  if (plan && dead) plan = m.mem.plan = null;
  if (!plan) {
    const ports = m.own.filter((p) => st.provs[p]!.portNode !== undefined);
    if (!ports.length) return;
    let bs = 0, target = -1, port = -1;
    const mine = [...local.values()].flat().reduce((x, a) => x + m.pow.get(a)!, 0);
    for (let q = 0; q < s.owner.length; q++) {
      const pr = st.provs[q]!;
      if (pr.portNode === undefined || !isFoe(m, q)) continue;
      const def = hostilePower(ctx, s, q, m.n);
      if (def * 1.7 > mine) continue;
      let d = OVERSEAS[m.tier]!, near = -1;
      for (const p of ports) { const k = haversineKm(st.provs[p]!.center, pr.center); if (k < d) { d = k; near = p; } }
      if (near < 0) continue;
      const v = (3 + pr.victoryPoints + pr.cityTier * 2) / (def + 60) / (1 + d / 1500);
      if (v > bs) { bs = v; target = q; port = near; }
    }
    if (target < 0) return;
    plan = m.mem.plan = { target: provId(m, target), port: provId(m, port), since: tick, stage: 'gather', need: Math.round(hostilePower(ctx, s, target, m.n) * 1.7 + 70) };
  }
  const tp = st.provIdx.get(plan.target)!, pp = st.provIdx.get(plan.port)!;
  if (plan.stage === 'sail') {
    if (!m.land.some((a) => a.movement?.destination.provinceId === plan!.target) || tick - plan.since > 720 * 12) m.mem.plan = null;
    return;
  }
  const ready = (local.get(pp) ?? []).filter((a) => idle(a)), have = ready.reduce((x, a) => x + m.pow.get(a)!, 0);
  const late = tick - plan.since > 720 * 4;
  if (have >= plan.need || (late && have >= plan.need * 0.6 && have > hostilePower(ctx, s, tp, m.n) * 1.2)) {
    // la flotta apre la strada, poi salpano le truppe
    const fleet = m.sea.filter((a) => !a.battleId && condition(a) > 0.5 && (idle(a) || a.order.kind === 'move'));
    if (fleet.length) { m.orders--; ctx.dispatch(m.n, { type: 'attack', armyIds: fleet.slice(0, 3).map((a) => a.id), target: { provinceId: plan.target } }); }
    if (go(m, ready, tp)) { plan.stage = 'sail'; plan.since = tick; } else m.mem.plan = null;
    return;
  }
  if (late) { m.mem.plan = null; return; }
  let coming = have;
  for (const a of m.land) if (a.movement?.destination.provinceId === plan.port) coming += m.pow.get(a)!;
  const cap = st.provIdx.get(ctx.state.nations[m.n]!.capitalProvinceId), pool = [...local].filter(([p]) => p !== pp).flatMap(([p, l]) => (p === cap ? l.slice(1) : l));
  pool.sort((a, b) => haversineKm(a.pos, st.provs[pp]!.center) - haversineKm(b.pos, st.provs[pp]!.center));
  for (const a of pool) { if (coming >= plan.need * 1.15 || m.orders <= 2) break; if (go(m, [a], pp)) coming += m.pow.get(a)!; }
}

/* ───────────── Marina ───────────── */
function navy(m: Mind, front: number[]): void {
  const { ctx, s } = m, st = s.st, enemies: ArmyX[] = [];
  for (const f of m.foes) for (let i = s.byNation[st.nationIdx.get(f)!]!; i !== -1; i = s.nextNation[i]!) { const a = s.armies[i]!; if (isAlive(ctx, a) && afloat(a)) enemies.push(a); }
  for (const a of m.sea) {
    if (!spare(a) || m.orders <= 1) continue;
    const port = !a.movement && a.node !== null && ctx.world.nodes[a.node]!.kind === 'port';
    if (condition(a) < 0.55) { if (!port) { m.orders--; ctx.dispatch(m.n, { type: 'returnToBase', armyIds: [a.id] }); } continue; }
    if (a.units.every((u) => u.type === 'transport_ship')) continue;
    const mine = m.pow.get(a)!, reach = Math.min(OVERSEAS[m.tier]!, 3500);
    // 1. caccia alle navi e ai convogli avvistati
    let prey: ArmyX | null = null, bv = 0;
    for (const e of enemies) {
      const d = haversineKm(a.pos, e.pos);
      if (d > Math.min(reach, 1600)) continue;
      const p = powerAfloat(e);
      if (p > mine * 0.95) continue;
      const v = (p + (e.domain === 'land' ? 120 : 20)) / (1 + d / 400);
      if (v > bv) { bv = v; prey = e; }
    }
    if (prey && detects(ctx, m.n, prey)) { m.orders--; if (ctx.dispatch(m.n, { type: 'attack', armyIds: [a.id], target: { armyId: prey.id } }).ok) continue; }
    if ((a.order.kind === 'attackProvince' || a.order.kind === 'patrol') && ctx.rng() < 0.85) continue; // continua il bombardamento o il blocco
    // 2. bombardamento costiero dove serve, altrimenti blocco di un porto nemico
    const range = maxRange(a);
    let goal = -1, gv = 0;
    for (let q = 0; q < s.owner.length; q++) {
      const pr = st.provs[q]!;
      if (pr.portNode === undefined || !isFoe(m, q)) continue;
      const d = haversineKm(a.pos, pr.center);
      if (d > reach) continue;
      const v = (1 + pr.cityTier + (front.includes(q) ? 5 : 0) + (m.mem.plan?.target === pr.id ? 6 : 0)) / (1 + d / 800);
      if (v > gv) { gv = v; goal = q; }
    }
    if (goal < 0) continue;
    m.orders--;
    if (range < 60 || !ctx.dispatch(m.n, { type: 'attack', armyIds: [a.id], target: { provinceId: provId(m, goal) } }).ok) {
      const pn = ctx.world.nodes[st.provs[goal]!.portNode!]!;
      ctx.dispatch(m.n, { type: 'patrol', armyIds: [a.id], pos: pn.pos });
    }
  }
}
const powerAfloat = (a: ArmyX): number => (a.domain === 'land' ? 5 * unitCount(a) : a.units.reduce((x, u) => x + u.count * ((statOf(u).attack.ship ?? 0) + (statOf(u).attack.sub ?? 0) + statOf(u).hp / 8), 0) * 3);

/* ───────────── Aviazione ───────────── */
function airWar(m: Mind, fronts: Front[]): void {
  const { ctx, s } = m, st = s.st;
  const targets: { p: number; v: number }[] = [];
  const battles = new Set<number>();
  for (const a of m.land) if (a.battleId) { const b = ctx.state.battles[a.battleId]; if (b?.provinceId) battles.add(st.provIdx.get(b.provinceId)!); }
  for (const f of fronts) if (f.def > 0) targets.push({ p: f.target, v: f.value + f.def / 20 + (battles.has(f.target) ? 30 : 0) });
  for (const p of battles) if (!targets.some((t) => t.p === p) && isFoe(m, p)) targets.push({ p, v: 40 });
  // invasori sul nostro suolo
  const invaders: ArmyX[] = [];
  for (const p of m.own) for (let i = s.byProv[p]!; i !== -1; i = s.nextProv[i]!) { const a = s.armies[i]!; if (atWar(ctx, m.n, a.owner) && isAlive(ctx, a)) invaders.push(a); }
  targets.sort((a, b) => b.v - a.v);
  let budget = 6, rebases = 2;
  for (const a of m.air) {
    if (budget <= 0) break;
    if (a.airborne) {
      if (onStation(a) && condition(a) < 0.55) ctx.dispatch(m.n, { type: 'returnToBase', armyIds: [a.id] });
      continue;
    }
    const base = basePos(ctx, a), range = airAutonomy(a);
    if (!base) { rebase(m, a, null); continue; }
    if (airReady(ctx, a) !== null || a.nextFireTick > ctx.state.tick || condition(a) < 0.55) continue;
    const escort = a.units.some((u) => u.type === 'fighter' || u.type === 'awacs' || u.type === 'recon_drone' || u.type === 'maritime_patrol'), near = (pos: [number, number]) => haversineKm(base, pos) <= range;
    if (!escort && canStrike(a)) {
      const inv = invaders.find((x) => isAlive(ctx, x) && near(x.pos) && detects(ctx, m.n, x));
      if (inv && ctx.dispatch(m.n, { type: 'attack', armyIds: [a.id], target: { armyId: inv.id } }).ok) { budget--; continue; }
      const t = targets.find((x) => near(st.provs[x.p]!.center)) ?? null;
      if (t && ctx.rng() < 0.75) { budget--; t.v *= 0.7; ctx.dispatch(m.n, { type: 'attack', armyIds: [a.id], target: { provinceId: provId(m, t.p) } }); continue; }
      if (a.units.some((u) => (statOf(u).attack.building ?? 0) >= 10)) { // bombardieri: industrie nemiche
        let best = -1, bv = 0;
        for (let q = 0; q < s.owner.length; q++) if (isFoe(m, q) && near(st.provs[q]!.center)) { const pv = ctx.state.provinces[provId(m, q)]!, v = (1 + (pv.buildings.industry ?? 0) + st.provs[q]!.cityTier) * (1 - pv.buildingDamage); if (v > bv) { bv = v; best = q; } }
        if (best >= 0) { budget--; ctx.dispatch(m.n, { type: 'attack', armyIds: [a.id], target: { provinceId: provId(m, best) } }); continue; }
      }
    }
    const watch = [...battles].map((p) => st.provs[p]!.center).concat(fronts.slice(0, 6).map((f) => st.provs[f.from[0]!]!.center)).find(near);
    if (watch && a.units.some((u) => (statOf(u).attack.plane ?? 0) >= 5 || statOf(u).radar >= 200)) { if (ctx.rng() < 0.5) { budget--; ctx.dispatch(m.n, { type: 'patrol', armyIds: [a.id], pos: watch }); } continue; }
    if (!a.base?.carrierId && rebases > 0 && !targets.some((x) => near(st.provs[x.p]!.center)) && (fronts.length || m.tier <= 2)) { if (rebase(m, a, fronts[0] ? st.provs[fronts[0].target]!.center : nearestFoe(m, base))) rebases--; }
  }
}
function nearestFoe(m: Mind, pos: [number, number]): [number, number] | null {
  let best: [number, number] | null = null, bd = OVERSEAS[m.tier]!;
  for (let q = 0; q < m.s.owner.length; q++) if (isFoe(m, q)) { const c = m.s.st.provs[q]!.center, d = haversineKm(pos, c); if (d < bd) { bd = d; best = c; } }
  return best;
}
/** Avvicina gli aerei al fronte, uno scalo alla volta. */
function rebase(m: Mind, a: ArmyX, goal: [number, number] | null): boolean {
  let best = -1, bd = goal ? haversineKm(a.pos, goal) - 200 : Infinity;
  for (const p of m.own) {
    const c = m.s.st.provs[p]!.center;
    if (!hasAirfield(m.ctx, provId(m, p)) || !inFerryRange(a, c)) continue;
    const d = haversineKm(goal ?? a.pos, c) + (goal && haversineKm(goal, c) < 120 ? 400 : 0); // non troppo a ridosso del nemico
    if (d < bd && baseRoom(m.ctx, a, provId(m, p))) { bd = d; best = p; }
  }
  return best >= 0 && go(m, [a], best);
}

/* ───────────── Indicazioni per l'IA economica e diplomatica ───────────── */
const DOCTRINE: [UnitTypeId, number][] = [
  ['infantry', 0.24], ['mbt', 0.13], ['mech_infantry', 0.1], ['ifv', 0.08], ['spaag', 0.06], ['sp_artillery', 0.06], ['towed_artillery', 0.04], ['tank_destroyer', 0.04], ['sam', 0.03], ['recon_vehicle', 0.03], ['mlrs', 0.02],
  ['multirole', 0.09], ['fighter', 0.05], ['attack_aircraft', 0.05], ['attack_heli', 0.05], ['gunship_heli', 0.02], ['combat_drone', 0.02], ['stealth_fighter', 0.02], ['strategic_bomber', 0.01], ['awacs', 0.005], ['mobile_radar', 0.01], ['special_forces', 0.01],
];
const NAVAL: [UnitTypeId, number][] = [['frigate', 0.05], ['destroyer', 0.04], ['corvette', 0.03], ['attack_submarine', 0.03], ['cruiser', 0.01], ['naval_infantry', 0.03], ['transport_ship', 0.01], ['asw_heli', 0.01], ['maritime_patrol', 0.01], ['missile_submarine', 0.005]];
/** Le unità di cui l'esercito ha più bisogno, in ordine. */
function shopping(m: Mind): UnitTypeId[] {
  const { ctx } = m, have = new Map<UnitTypeId, number>();
  let total = 6;
  for (const a of [...m.land, ...m.air, ...m.sea]) for (const u of a.units) { have.set(u.type, (have.get(u.type) ?? 0) + u.count); total += u.count; }
  let enemyAir = 0, enemySub = 0, enemyArmor = 0, enemyAll = 1;
  for (const f of m.foes) for (let i = m.s.byNation[m.s.st.nationIdx.get(f)!]!; i !== -1; i = m.s.nextNation[i]!) for (const u of m.s.armies[i]!.units) {
    const c = UNITS[u.type]; enemyAll += u.count;
    if (c.domain === 'air') enemyAir += u.count; else if (c.category === 'submarine') enemySub += u.count; else if (c.category === 'armor') enemyArmor += u.count;
  }
  const coast = m.own.some((p) => m.s.st.provs[p]!.portNode !== undefined), boost = (t: UnitTypeId): number => {
    if (!m.foes.length) return 1;
    if (t === 'spaag' || t === 'sam' || t === 'fighter') return 1 + (2.5 * enemyAir) / enemyAll;
    if (t === 'frigate' || t === 'asw_heli') return 1 + (3 * enemySub) / enemyAll;
    if (t === 'tank_destroyer' || t === 'attack_heli') return 1 + (2 * enemyArmor) / enemyAll;
    return UNITS[t].domain === 'land' ? 1.25 : 0.8;
  };
  const list = [...DOCTRINE, ...(coast ? NAVAL : [])].filter(([t]) => unitLevel(ctx.state, m.n, t) > 0).map(([t, w]) => ({ t, d: w * boost(t) * total - (have.get(t) ?? 0) }));
  list.sort((a, b) => b.d - a.d);
  const out = list.slice(0, 6).map((x) => x.t);
  return out.length ? out : ['infantry'];
}
/** Possibili bersagli di guerra, dal più conveniente: li valuta l'IA diplomatica. */
function ambitions(m: Mind): { id: NationId; score: number }[] {
  const { ctx, s } = m, near = new Map<number, number>(), power = strengthCache(ctx.state), mine = power.get(m.n) ?? 0;
  for (const p of m.own) for (const q of s.st.provAdj[p]!) if (!isMine(m, q)) near.set(s.owner[q]!, 1);
  if (m.tier <= 3 && m.sea.length) { // vicini d'oltremare
    const ports = m.own.filter((p) => s.st.provs[p]!.portNode !== undefined).slice(0, 6), reach = OVERSEAS[m.tier]! / 3;
    if (ports.length) for (let q = 0; q < s.owner.length; q++) if (s.st.provs[q]!.portNode !== undefined && !near.has(s.owner[q]!) && !isMine(m, q) && ports.some((p) => haversineKm(s.st.provs[p]!.center, s.st.provs[q]!.center) < reach)) near.set(s.owner[q]!, 0.6);
  }
  const out: { id: NationId; score: number }[] = [];
  for (const [i, access] of near) {
    const t = s.st.nationIds[i]!;
    if (friends(ctx, m.n, t) || atWar(ctx, m.n, t)) continue;
    let theirs = power.get(t) ?? 0;
    for (const ally of coalitionOf(ctx.state, t)?.members ?? []) if (ally !== t) theirs += (power.get(ally) ?? 0) * 0.6;
    const ratio = mine / (theirs + 20), op = getRelation(ctx.state, m.n, t).opinion;
    const score = Math.min(1, Math.max(0, (ratio - 0.9) / 2)) * access * Math.min(1, Math.max(0.1, 0.6 - op / 120));
    if (score > 0.02) out.push({ id: t, score: Math.round(score * 100) / 100 });
  }
  return out.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, 3);
}

export const militaryAi: EngineSystem = {
  id: 'military-ai',
  tick(ctx) {
    const t = ctx.state.tick;
    if (t % THINK_STEP !== 0) return;
    newEpoch(ctx);
    let s: Snapshot | null = null;
    const ids = ctx.world.data.nations;
    for (let i = 0; i < ids.length; i++) {
      const slot = t + i * 11 * THINK_STEP;
      if (slot % WAR_PERIOD !== 0) continue;
      const nat = ctx.state.nations[ids[i]!.id]!;
      if (!nat.alive || nat.human) continue;
      if (slot % PEACE_PERIOD !== 0 && !anyWar(ctx, nat.id)) continue;
      s ??= snapshot(ctx);
      think(ctx, s, i);
    }
  },
};
function anyWar(ctx: Ctx, n: NationId): boolean {
  for (const x of ctx.world.data.nations) if (x.id !== n && atWar(ctx, n, x.id)) return true;
  return false;
}
