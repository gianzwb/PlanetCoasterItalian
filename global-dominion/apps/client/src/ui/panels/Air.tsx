// Aviazione: carburante, fasi di volo, scheda del reparto, velivoli di una base.
import { useMemo, useState } from 'react';
import { TICKS_PER_HOUR, UNITS, haversineKm, type ArmyView, type FuelInfo, type ProvinceStatic } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { duration, num, pct } from '../lib/format.ts';
import { useLive, useMyArmies } from '../lib/hooks.ts';
import { PHASE, flightSpec, minutes, oil, phaseLeft } from '../lib/orders.ts';
import { hasAirfield } from '../lib/rules.ts';
import { ask } from '../lib/ui.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Bar, Btn, H, UnitImg, cx } from '../components/kit.tsx';

const tone = (v: number) => (v > 0.5 ? 'good' : v > 0.25 ? 'amber' : 'hostile') as 'good' | 'amber' | 'hostile';
const TEXT = { good: 'text-good', amber: 'text-amber2', hostile: 'text-hostile2' };
/** Carburante previsto per una missione, prima della partenza. */
export function FuelLine({ fuel }: { fuel: FuelInfo }) {
  const short = fuel.needed > fuel.available + 1e-6 || fuel.left < 0, t = short ? 'hostile' : tone(fuel.left);
  return <div className="mt-1 flex items-center gap-2 leading-tight" data-testid="fuel-preview"><Icon name="fuel" size={16} className={TEXT[t]} />
    {short ? <span className="text-hostile2"><span className="font-medium">Autonomia insufficiente:</span> <span className="num">serve {pct(fuel.needed * 100)}, a bordo {pct(fuel.available * 100)}</span></span>
      : <span className="text-dim">Carburante: missione <span className="num text-text">{pct(fuel.needed * 100)}</span>, al ritorno <span className={cx('num', TEXT[t])}>{pct(fuel.left * 100)}</span></span>}</div>;
}
export function PhaseText({ a }: { a: ArmyView }) {
  const now = useLive(500);
  if (!a.air) return null;
  const left = phaseLeft(a, now);
  return <>{PHASE[a.air.phase]}{left !== null && left > 0 && <span className="num"> {duration(left / TICKS_PER_HOUR)}</span>}</>;
}
export function FuelGauge({ fuel, className }: { fuel: number; className?: string }) {
  const t = tone(fuel);
  return <span className={cx('flex items-center gap-1.5', className)} title={`Carburante ${pct(fuel * 100)}`}><Icon name="fuel" size={15} className={TEXT[t]} /><Bar value={fuel} tone={t} className="min-w-8 flex-1" label="Carburante" /><span className={cx('num w-10 text-right leading-none', TEXT[t])}>{pct(fuel * 100)}</span></span>;
}
/** Sezione «Volo» nella scheda di un reparto aereo proprio. */
export function Flight({ a }: { a: ArmyView }) {
  const cmd = useGame((s) => s.command), f = useMemo(() => flightSpec(a), [a.units]), air = a.air, base = useGame((s) => (a.base?.provinceId ? s.provinceById[a.base.provinceId]?.cityName : a.base?.carrierId ? s.armies[a.base.carrierId]?.name : undefined));
  if (!f) return null;
  const active = a.airborne || air?.phase === 'preparing' || air?.phase === 'takeoff', back = a.order.kind === 'return' || air?.phase === 'approach' || air?.phase === 'landing';
  const cell = (label: string, v: string, hi = false) => <div className="border-b border-r border-line/60 px-2 py-1.5"><div className="text-[0.8rem] leading-none text-dim">{label}</div><div className={cx('num mt-1 text-[1.05rem] leading-none', hi && 'text-amber2')}>{v}</div></div>;
  return <section data-testid="flight">
    <H right={base && <span className="flex items-center gap-1 text-dim"><Icon name="returnBase" size={15} />{base}</span>}>Volo</H>
    {air && <div className="border border-line bg-raise px-2.5 py-2">
      <div className="flex items-center justify-between gap-3"><span className="flex items-center gap-1.5 font-medium"><Icon name="airport" size={17} className={a.airborne ? 'text-amber2' : 'text-dim'} /><PhaseText a={a} /></span><span className="text-dim">Restano <span className="num text-text">{num(a.rangeLeftKm)} km</span></span></div>
      <FuelGauge fuel={air.fuel} className="mt-1.5" />
      {active && !back && <Btn data-testid="air-abort" icon="returnBase" className="mt-2 w-full" onClick={() => void cmd({ type: 'returnToBase', armyIds: [a.id] })}>Annulla missione</Btn>}
    </div>}
    <div className="mt-2 grid grid-cols-2 border-l border-t border-line/60 min-[360px]:grid-cols-3">
      {cell('Crociera', `${num(f.cruise)} km/h`, true)}{cell('Massima', `${num(f.max)} km/h`)}{cell('Raggio operativo', `${num(a.autonomy || f.radius)} km`)}{cell('Consumo all’ora', num(f.oilPerHour))}{cell('Rifornimento', minutes(f.refuelMinutes))}{cell('Preparazione', minutes(f.prepMinutes))}
    </div>
    <p className="mt-1 text-[0.84rem] leading-snug text-dim">Vola alla velocità di crociera; la massima serve solo per brevi tratti. In volo consuma {oil(f.oilPerHour)}.</p>
  </section>;
}
/** Velivoli di stanza in un aeroporto, con carburante, fase e trasferimento. */
export function Airfield({ st }: { st: ProvinceStatic }) {
  const all = useMyArmies(), list = useMemo(() => all.filter((a) => a.domain === 'air' && a.base?.provinceId === st.id), [all, st.id]);
  return <section data-testid="airfield"><H right={<span className="num text-dim">{list.reduce((n, a) => n + a.size, 0)} velivoli</span>}>Aeroporto</H>
    {list.length ? <ul className="-mx-3 divide-y divide-line/60 border-y border-line/60">{list.map((a) => <Based key={a.id} a={a} from={st} />)}</ul> : <p className="text-dim">Nessun velivolo di stanza.</p>}</section>;
}
function Based({ a, from }: { a: ArmyView; from: ProvinceStatic }) {
  const [open, setOpen] = useState(false);
  return <li>
    <div className="flex items-center gap-2.5 py-1.5 pl-3 pr-2">
      <button type="button" onClick={() => useGame.getState().selectArmies([a.id])} className="flex min-w-0 flex-1 items-center gap-2.5 text-left hover:text-amber2">
        {a.leadUnit && <UnitImg type={a.leadUnit} className="w-14 border border-line" />}
        <span className="min-w-0 flex-1"><span className="flex items-baseline gap-1.5"><span className="truncate font-medium">{a.name}</span><span className="num flex-none text-dim">{a.size}</span></span>
          <span className="flex items-center gap-1.5 text-[0.84rem] text-dim">{a.leadUnit && <CategorySymbol category={UNITS[a.leadUnit].category} width={16} />}<span className="truncate"><PhaseText a={a} /></span></span>
          {a.air && <FuelGauge fuel={a.air.fuel} className="mt-0.5" />}</span>
      </button>
      <Btn data-testid={`transfer-${a.id}`} className="px-2!" aria-expanded={open} disabled={a.airborne} title={a.airborne ? 'In volo: attendi il rientro' : 'Cambia base'} onClick={() => setOpen(!open)}>Trasferisci</Btn>
    </div>
    {open && !a.airborne && <Transfer a={a} from={from} done={() => setOpen(false)} />}
  </li>;
}
/** Aeroporti propri raggiungibili con un volo di sola andata, dal più vicino. */
function Transfer({ a, from, done }: { a: ArmyView; from: ProvinceStatic; done(): void }) {
  const cmd = useGame((s) => s.command), query = useGame((s) => s.query), range = flightSpec(a)?.rangeKm ?? 0;
  const [list] = useState(() => { const s = useGame.getState(); return Object.values(s.provinces).filter((p) => p.owner === s.playerNationId && p.id !== from.id && hasAirfield(s.provinceById[p.id]!, s.cities)).map((p) => ({ st: s.provinceById[p.id]!, km: haversineKm(from.center, s.provinceById[p.id]!.center) })).filter((x) => x.km <= range).sort((x, y) => x.km - y.km).slice(0, 40); });
  const go = async (id: string) => {
    const target = { provinceId: id }, p = await query({ type: 'previewMove', armyIds: [a.id], target });
    if (p.ok && p.warning && !(await ask({ title: 'Trasferire comunque?', body: p.warning, confirm: 'Trasferisci' }))) return;
    if ((await cmd({ type: 'move', armyIds: [a.id], target })).ok) done();
  };
  return <div className="border-t border-line/60 bg-ink/40 px-3 py-2">{list.length ? <><p className="mb-1 text-dim">Nuova base</p><ul className="scroll flex max-h-52 flex-col gap-px">{list.map(({ st, km }) => <li key={st.id}><button type="button" onClick={() => void go(st.id)} className="row-hit flex min-h-9 w-full items-center gap-2 px-1 text-left pointer-coarse:min-h-11"><Icon name="airport" size={15} className="text-dim" /><span className="min-w-0 flex-1 truncate font-medium">{st.cityName}</span><span className="num text-dim">{num(km)} km</span></button></li>)}</ul></> : <p className="text-dim">Nessun altro aeroporto entro {num(range)} km.</p>}</div>;
}
