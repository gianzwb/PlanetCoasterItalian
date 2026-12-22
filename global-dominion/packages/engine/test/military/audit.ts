import type { GameEngine } from '../../src/index.ts';

/** Invarianti che devono valere sempre. */
export function audit(e: GameEngine): string[] {
  const bad: string[] = [], s = e.state;
  for (const a of Object.values(s.armies)) {
    if (!a.units.length) bad.push(`${a.id} vuota`);
    if (!a.pos.every(Number.isFinite) || Math.abs(a.pos[1]) > 90) bad.push(`${a.id} posizione ${a.pos}`);
    for (const u of a.units) if (!(u.hp > 0) || !(u.count > 0)) bad.push(`${a.id} unità ${u.type} ${u.count} ${u.hp}`);
    if (!s.nations[a.owner]?.alive) bad.push(`${a.id} di nazione estinta`);
    if (a.battleId && !s.battles[a.battleId]) bad.push(`${a.id} battaglia fantasma`);
    if (a.movement && !a.battleId && a.movement.arrivalTick < s.tick) bad.push(`${a.id} in ritardo`);
    if (a.airborne && !a.movement && a.order.kind !== 'patrol') bad.push(`${a.id} sospesa in volo`);
    if (!a.airborne && !a.movement && a.node === null && !(a as { at?: unknown }).at && !a.base?.carrierId) bad.push(`${a.id} senza posizione sul grafo`);
  }
  for (const b of Object.values(s.battles)) if (!b.ranged) for (const id of [...b.attackers, ...b.defenders]) if (s.armies[id]?.battleId !== b.id) bad.push(`${b.id} partecipante ${id} incoerente`);
  return bad;
}
