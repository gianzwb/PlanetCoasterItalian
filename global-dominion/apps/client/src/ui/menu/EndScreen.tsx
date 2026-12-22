import { useState } from 'react';
import { tickToDay } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { dateLong, num, plural } from '../lib/format.ts';
import { useUi } from '../lib/ui.ts';
import { Btn, Flag, Row, cx } from '../components/kit.tsx';

export function EndScreen() {
  const o = useGame((s) => s.outcome), me = useGame((s) => s.me), nation = useGame((s) => s.nationById[s.playerNationId ?? '']), by = useGame((s) => s.nationById), start = useGame((s) => s.startDate), provinces = useGame((s) => s.nations[s.playerNationId ?? '']?.provinceCount ?? 0), [hidden, hide] = useState(false);
  if (!o || !me || hidden) return null;
  const won = o.kind === 'victory';
  return (
    <div className="a-fade pointer-events-auto absolute inset-0 z-40 grid place-items-center overflow-y-auto bg-black/65 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby="end-t" className={cx('plate a-up w-full max-w-md border-t-4', won ? 'border-t-amber' : 'border-t-hostile')}>
        <div className="flex items-center gap-4 p-5 pb-3 [@media(max-height:480px)]:py-3"><Flag iso2={nation?.iso2} w={76} /><div><h1 id="end-t" className={cx('text-[2.4rem] leading-none', won ? 'text-amber2' : 'text-hostile2')}>{won ? 'Vittoria' : 'Sconfitta'}</h1><p className="mt-1 text-dim">{nation?.name}, {dateLong(start, o.tick)}</p></div></div>
        <p className="px-5 leading-snug">{o.reason}</p>
        {o.winners.length > 0 && <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-5 pt-2 text-dim">{o.winners.length > 1 ? 'Vincitori:' : 'Vincitore:'}{o.winners.map((w) => <span key={w} className="inline-flex items-center gap-1.5 text-text"><Flag iso2={by[w]?.iso2} w={22} />{by[w]?.name}</span>)}</div>}
        <div className="px-5 py-3 sm:grid sm:grid-cols-2 sm:gap-x-6"><Row label="Durata">{plural(tickToDay(o.tick), 'giorno', 'giorni')}</Row><Row label="Punti vittoria">{num(me.victoryPoints)}</Row><Row label="Province controllate">{num(provinces)}</Row><Row label="Conquistate / perse">{num(me.stats.provincesCaptured)} / {num(me.stats.provincesLost)}</Row><Row label="Unità distrutte / perse">{num(me.stats.unitsKilled)} / {num(me.stats.unitsLost)}</Row></div>
        <div className="flex gap-2 border-t border-line p-3"><Btn className="flex-1" onClick={() => hide(true)}>Guarda la mappa</Btn><Btn variant="primary" className="flex-1" onClick={() => { useUi.getState().setMenu('title'); useGame.getState().exitToMenu(); }}>Torna al menu</Btn></div>
      </div>
    </div>
  );
}
