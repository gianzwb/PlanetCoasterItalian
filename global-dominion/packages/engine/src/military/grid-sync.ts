import type { Army } from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { runtime } from './armies.ts';

/** Elenco delle armate e griglia aggiornati: ricostruiti solo se il tick è cambiato o qualcosa si è mosso. */
export function syncGrid(ctx: Ctx): readonly Army[] {
  const r = runtime(ctx);
  if (r.dirty || r.gridTick !== ctx.state.tick) { r.list ??= Object.values(ctx.state.armies); r.grid.build(r.list); r.gridTick = ctx.state.tick; r.dirty = false; }
  return r.grid.items;
}
