// Fotografia strategica del mondo, costruita al più una volta per tick quando almeno una nazione ragiona.
import type { NationId } from '@gd/shared';
import type { Ctx } from '../../core/context.ts';
import { armyPower, atWar, type ArmyX } from '../../military/armies.ts';
import { syncGrid } from '../../military/grid-sync.ts';
import { afloat } from '../../military/movement.ts';
import { statics, type Statics } from '../../military/statics.ts';

export interface Snapshot {
  st: Statics;
  armies: readonly ArmyX[];
  power: Float64Array;
  prov: Int32Array; // provincia di ogni armata terrestre a terra, -1 altrimenti
  /** Liste concatenate: armate per nazione e truppe a terra per provincia. */
  byNation: Int32Array; nextNation: Int32Array;
  byProv: Int32Array; nextProv: Int32Array;
  owner: Int32Array; // proprietario di ogni provincia (indice nazione)
}
export function snapshot(ctx: Ctx): Snapshot {
  const st = statics(ctx.world), armies = syncGrid(ctx) as readonly ArmyX[], n = armies.length, P = st.provs.length;
  const s: Snapshot = {
    st, armies, power: new Float64Array(n), prov: new Int32Array(n).fill(-1), byNation: new Int32Array(st.nationIds.length).fill(-1), nextNation: new Int32Array(n),
    byProv: new Int32Array(P).fill(-1), nextProv: new Int32Array(n), owner: new Int32Array(P),
  };
  for (let i = 0; i < P; i++) s.owner[i] = st.nationIdx.get(ctx.state.provinces[st.provs[i]!.id]!.owner)!;
  for (let i = n - 1; i >= 0; i--) {
    const a = armies[i]!, o = st.nationIdx.get(a.owner)!;
    s.power[i] = armyPower(a);
    s.nextNation[i] = s.byNation[o]!; s.byNation[o] = i;
    if (a.domain === 'land' && a.provinceId && !afloat(a)) { const p = st.provIdx.get(a.provinceId)!; s.prov[i] = p; s.nextProv[i] = s.byProv[p]!; s.byProv[p] = i; }
  }
  return s;
}
/** Potenza terrestre nella provincia ostile a `n`. */
export function hostilePower(ctx: Ctx, s: Snapshot, p: number, n: NationId): number {
  let v = 0;
  for (let i = s.byProv[p]!; i !== -1; i = s.nextProv[i]!) if (atWar(ctx, n, s.armies[i]!.owner)) v += s.power[i]!;
  return v;
}
