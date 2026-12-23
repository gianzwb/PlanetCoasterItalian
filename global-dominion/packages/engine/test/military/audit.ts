import { haversineKm } from '@gd/shared';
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
    if (a.airborne || a.battleId) continue;
    if (a.node !== null && haversineKm(e.world.nodes[a.node]!.pos, a.pos) > 0.5) bad.push(`${a.id} lontana dal proprio nodo`);
    if (a.domain === 'land' && !a.embarked && !a.movement && !a.provinceId) bad.push(`${a.id} a terra fuori da ogni provincia`);
    if (a.domain === 'land' && !a.embarked && a.node === null && a.provinceId && a.movement?.legs[0]?.mode !== 'port') { const p = e.world.provinceAt(a.pos); if (p && p !== a.provinceId) bad.push(`${a.id} in ${p} ma registrata in ${a.provinceId}`); }
    if (a.route && (!a.route.points.length || a.route.next < 0 || (a.domain !== 'air' && a.route.next >= a.route.points.length))) bad.push(`${a.id} rotta incoerente`);
  }
  for (const b of Object.values(s.battles)) if (!b.ranged) for (const id of [...b.attackers, ...b.defenders]) if (s.armies[id]?.battleId !== b.id) bad.push(`${b.id} partecipante ${id} incoerente`);
  return bad;
}
