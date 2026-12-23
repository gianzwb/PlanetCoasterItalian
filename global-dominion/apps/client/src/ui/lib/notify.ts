import type { GameEvent } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { merge, noteOf, type Note } from './notes.ts';

const live = new Map<number, Note>();
/** Città a cui si riferisce una notifica, per aprirne la scheda. */
export const cityOf = (toast: number): string | undefined => live.get(toast)?.cityId;
/** Mostra gli eventi, combinandoli tra loro e con le notifiche ancora a schermo. */
export function notify(events: GameEvent[]): void {
  const s0 = useGame.getState(), alive = new Set(s0.toasts.map((t) => t.id)), gone: number[] = [];
  for (const id of live.keys()) if (!alive.has(id)) live.delete(id);
  let slots: { id: number | null; note: Note }[] = [...live].map(([id, note]) => ({ id, note }));
  for (const e of events) {
    let n = noteOf(e, (typeof e.data?.cityId === 'string' ? s0.cityById[e.data.cityId]?.name : undefined) ?? (e.provinceId ? s0.provinceById[e.provinceId]?.cityName : undefined)), drop = false;
    for (const s of [...slots]) {
      const m = merge(s.note, n);
      if (m === 'drop') { drop = true; break; }
      if (m) { if (s.id !== null) gone.push(s.id); slots = slots.filter((x) => x !== s); n = m; }
    }
    if (!drop) slots.push({ id: null, note: n });
  }
  for (const id of gone) { s0.dismissToast(id); live.delete(id); }
  for (const { note: n } of slots.filter((s) => s.id === null).slice(-4)) {
    s0.toast({ severity: n.severity, title: n.title, body: n.body, pos: n.pos });
    const last = useGame.getState().toasts.at(-1); if (last) live.set(last.id, n);
  }
}
