import { memo } from 'react';
import { UNITS, type ArmyView } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { ticksLeft } from '../lib/format.ts';
import { useLive, type Attitude } from '../lib/hooks.ts';
import { PHASE, placeOf } from '../lib/orders.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Bar, Flag, UnitImg, cx } from '../components/kit.tsx';

const ATT: Record<Attitude, [string, string]> = { me: ['Tuo', 'text-good'], war: ['In guerra', 'text-hostile2'], coalition: ['Coalizione', 'text-ally'], ally: ['Amico', 'text-ally'], neutral: ['Neutrale', 'text-dim'] };
export const AttitudeTag = ({ a }: { a: Attitude }) => (a === 'me' ? null : <span className={cx('cond text-[0.98rem] font-semibold', ATT[a][1])}>{ATT[a][0]}</span>);
export function armyStatus(a: ArmyView): { text: string; tone: string } {
  if (a.inBattle) return { text: 'In combattimento', tone: 'text-hostile2' };
  if (a.intel === 'stale') return { text: 'Non aggiornata', tone: 'text-dim' };
  const k = a.order.kind;
  if (a.route?.status === 'blocked') return { text: 'Rotta bloccata', tone: 'text-hostile2' };
  if (a.motion || a.airborne) {
    const hostile = k === 'attackArmy' || k === 'attackProvince' || k === 'strike';
    return { text: hostile ? 'In attacco' : k === 'return' ? 'In rientro' : k === 'retreat' ? 'In ritirata' : k === 'join' ? 'Va a unirsi' : k === 'patrol' ? 'In pattuglia' : a.route?.status === 'active' ? 'In rotta' : a.embarked ? 'In navigazione' : a.domain === 'air' ? 'In volo' : 'In movimento', tone: hostile || k === 'retreat' ? 'text-hostile2' : k === 'patrol' ? 'text-ally' : 'text-amber2' };
  }
  if (k === 'defend') return { text: 'In difesa', tone: 'text-good' };
  if (k === 'patrol') return { text: 'In pattuglia', tone: 'text-ally' };
  if (a.route?.status === 'paused') return { text: 'Rotta in pausa', tone: 'text-dim' };
  if (a.air && a.air.phase !== 'ready') return { text: PHASE[a.air.phase], tone: 'text-amber2' };
  return { text: a.domain === 'air' ? 'Alla base' : 'Ferma', tone: 'text-dim' };
}
export const Eta = ({ tick }: { tick: number }) => <>{ticksLeft(tick, useLive(1000))}</>;
/** Riga compatta di un'armata: usata in provincia, elenco dell'esercito, schieramenti. */
export const ArmyRow = memo(function ArmyRow({ a, where }: { a: ArmyView; where?: boolean }) {
  const iso = useGame((s) => s.nationById[a.owner]?.iso2), mine = useGame((s) => s.playerNationId === a.owner), city = useGame((s) => (where ? placeOf(s, a.pos, a.provinceId) : undefined)), st = armyStatus(a);
  return (
    <li><button type="button" onClick={() => { if (where) focusOn(a.pos, 6); useGame.getState().selectArmies([a.id]); }} className={cx('row-hit flex min-h-11 w-full items-center gap-2.5 px-3 py-1.5 text-left', a.intel === 'stale' && 'opacity-70')}>
      {a.leadUnit ? <UnitImg type={a.leadUnit} className="w-14 border border-line" /> : <span className="grid h-[2.2rem] w-14 flex-none place-items-center border border-line bg-ink"><Icon name="radar" size={20} className="text-dim" /></span>}
      <span className="min-w-0 flex-1"><span className="flex items-center gap-1.5">{!mine && <Flag iso2={iso} w={18} />}<span className="truncate font-medium">{a.name || (a.intel === 'stale' ? 'Ultimo avvistamento' : 'Contatto radar')}</span></span>
        <span className="flex items-center gap-1.5 text-[0.84rem] text-dim">{a.leadUnit && <CategorySymbol category={UNITS[a.leadUnit].category} width={18} />}<span className={cx('truncate', st.tone)}>{st.text}</span>{city && <span className="truncate">· {city}</span>}{a.motion && mine && <span className="num whitespace-nowrap">· <Eta tick={a.motion.arrivalTick} /></span>}</span></span>
      <span className="flex w-12 flex-none flex-col items-end gap-1"><span className="num text-lg leading-none">{a.size || '?'}</span>{a.intel === 'full' && <Bar value={a.hp} tone="auto" className="w-full" label="Efficienza" />}</span>
    </button></li>
  );
});
