import { memo } from 'react';
import { UNITS, type ArmyView } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { mapApi } from '../../map/mapApi.ts';
import { ticksLeft } from '../lib/format.ts';
import { useLive, type Attitude } from '../lib/hooks.ts';
import { sfx } from '../lib/ui.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Bar, Flag, UnitImg, cx } from '../components/kit.tsx';

const ATT: Record<Attitude, [string, string]> = { me: ['Tuo', 'text-good'], war: ['In guerra', 'text-hostile2'], coalition: ['Coalizione', 'text-ally'], ally: ['Amico', 'text-ally'], neutral: ['Neutrale', 'text-dim'] };
export const AttitudeTag = ({ a }: { a: Attitude }) => (a === 'me' ? null : <span className={cx('cond text-[0.98rem] font-semibold', ATT[a][1])}>{ATT[a][0]}</span>);
export function armyStatus(a: ArmyView): { text: string; tone: string } {
  if (a.inBattle) return { text: 'In combattimento', tone: 'text-hostile2' };
  if (a.motion) return { text: a.order.kind === 'attackArmy' || a.order.kind === 'attackProvince' || a.order.kind === 'strike' ? 'In attacco' : a.order.kind === 'return' ? 'In rientro' : a.embarked ? 'In navigazione' : 'In movimento', tone: a.order.kind.startsWith('attack') || a.order.kind === 'strike' ? 'text-hostile2' : 'text-amber2' };
  if (a.order.kind === 'patrol') return { text: 'In pattugliamento', tone: 'text-ally' };
  return { text: a.domain === 'air' && !a.airborne ? 'Alla base' : 'Ferma', tone: 'text-dim' };
}
export const Eta = ({ tick }: { tick: number }) => <>{ticksLeft(tick, useLive(1000))}</>;
/** Riga compatta di un'armata: usata in provincia, elenco dell'esercito, schieramenti. */
export const ArmyRow = memo(function ArmyRow({ a, where }: { a: ArmyView; where?: boolean }) {
  const iso = useGame((s) => s.nationById[a.owner]?.iso2), mine = useGame((s) => s.playerNationId === a.owner), city = useGame((s) => (where && a.provinceId ? s.provinceById[a.provinceId]?.cityName : undefined)), st = armyStatus(a);
  return (
    <li><button type="button" onClick={() => { sfx(); if (where) mapApi.flyTo(a.pos, 6); useGame.getState().selectArmies([a.id]); }} className="row-hit flex w-full items-center gap-2.5 px-3 py-1.5 text-left">
      {a.leadUnit ? <UnitImg type={a.leadUnit} className="w-14 border border-line" /> : <span className="grid h-[2.2rem] w-14 flex-none place-items-center border border-line bg-ink"><Icon name="radar" size={20} className="text-dim" /></span>}
      <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5">{!mine && <Flag iso2={iso} w={18} />}<span className="truncate font-medium">{a.name || 'Contatto radar'}</span></span>
        <span className="flex items-center gap-1.5 text-[0.84rem] text-dim">{a.leadUnit && <CategorySymbol category={UNITS[a.leadUnit].category} width={18} />}<span className={cx('truncate', st.tone)}>{st.text}</span>{city && <span className="truncate">· {city}</span>}{a.motion && mine && <span className="num whitespace-nowrap">· <Eta tick={a.motion.arrivalTick} /></span>}</span></span>
      <span className="flex w-12 flex-none flex-col items-end gap-1"><span className="num text-lg leading-none">{a.size || '?'}</span>{a.intel === 'full' && <Bar value={a.hp} tone="auto" className="w-full" label="Efficienza" />}</span>
    </button></li>
  );
});
