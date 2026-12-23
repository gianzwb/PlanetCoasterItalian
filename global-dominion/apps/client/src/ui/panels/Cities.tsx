import { memo, useMemo, useState } from 'react';
import { BUILDINGS, UNITS } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { CITY_TIER, plural, ticksLeft } from '../lib/format.ts';
import { isIdle, useLive, useMyCities, useMyProvinces, type MyCity } from '../lib/hooks.ts';
import { hasPort } from '../lib/rules.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Empty, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { VirtualList } from '../components/VirtualList.tsx';

type Filter = 'all' | 'idle' | 'busy' | 'port' | 'air';
let last: Filter = 'all';
const EMPTY: Record<Filter, string> = { all: 'Non controlli nessuna città.', idle: 'Tutte le città con una base stanno lavorando.', busy: 'Nessuna città sta producendo o costruendo.', port: 'Nessuna città con un porto.', air: 'Nessuna città con una base aerea.' };
export function CitiesPanel() {
  const rows = useMyCities(), provinces = useMyProvinces(), by = useGame((s) => s.provinceById), [f, setF] = useState<Filter>(last);
  const test: Record<Filter, (x: MyCity) => boolean> = { all: () => true, idle: (x) => isIdle(x.c), busy: (x) => !!x.c.production || !!x.c.construction, port: (x) => hasPort(by[x.p.id], x.st), air: (x) => !!x.c.buildings.air_base };
  const list = useMemo(() => rows.filter(test[f]).sort((a, b) => Number(b.st.isCapital) - Number(a.st.isCapital) || b.st.tier - a.st.tier || b.st.victoryPoints - a.st.victoryPoints || a.st.name.localeCompare(b.st.name, 'it')), [rows, f, by]);
  const n = (k: Filter) => rows.filter(test[k]).length;
  const chips: [Filter, string][] = [['all', 'Tutte'], ['idle', 'Ferme'], ['busy', 'In produzione'], ['port', 'Con porto'], ['air', 'Con base aerea']];
  return (
    <Panel label="Città" title="Le tue città" icon="cities" width={420} sheet="full" onClose={() => useGame.getState().openPanel(null)} bodyClass="pb-3" sub={`${plural(rows.length, 'città', 'città')} in ${plural(provinces.length, 'provincia', 'province')}`}
      tabs={<div className="noscroll flex flex-none gap-1 border-b border-line p-2" role="radiogroup" aria-label="Filtro">{chips.map(([id, label]) => <button key={id} type="button" role="radio" aria-checked={f === id} data-testid={`cities-${id}`} onClick={() => { last = id; setF(id); }} className={cx('cond flex min-h-9 flex-none items-center gap-1.5 border px-2 text-[0.98rem] font-semibold pointer-coarse:min-h-11', f === id ? 'border-amber bg-amber/15 text-amber2' : 'border-line text-dim hover:text-text')}>{label}<span className="num text-[0.86rem] opacity-80">{n(id)}</span></button>)}</div>}>
      {list.length ? <VirtualList items={list} height={62} keyOf={(x) => x.c.id} render={(x) => <CityRow {...x} />} /> : <Empty icon="cities">{EMPTY[f]}</Empty>}
    </Panel>
  );
}
const CityRow = memo(function CityRow({ c, st, p }: MyCity) {
  const prov = useGame((s) => s.provinceById[p.id]), job = c.production ?? c.construction, now = useLive(1000), idle = isIdle(c);
  const open = () => { focusOn(st.pos, 7); useGame.getState().selectCity(c.id); };
  return (
    <button type="button" data-testid={`city-${c.id}`} onClick={open} className="row-hit flex h-full w-full items-center gap-3 border-b border-line/60 px-3 text-left">
      {c.production ? <UnitImg type={c.production.unit} className="w-14 border border-line" /> : <span className="grid h-[2.2rem] w-14 flex-none place-items-center border border-line bg-ink"><Icon name={c.construction ? c.construction.building : st.isCapital ? 'capital' : 'city'} size={c.construction ? 22 : 20} className={c.construction || st.isCapital ? 'text-amber2' : 'text-faint'} /></span>}
      <span className="min-w-0 flex-1">
        <span className="flex items-baseline gap-1.5"><span className="truncate font-medium">{st.name}</span>{prov && prov.nationId !== p.owner ? <span className="flex-none text-[0.82rem] text-hostile2">occupata</span> : prov && prov.name !== st.name && <span className="truncate text-[0.82rem] text-dim">{prov.name}</span>}</span>
        {job ? <><span className="flex justify-between gap-2 text-[0.84rem] text-dim"><span className="truncate">{c.production ? UNITS[c.production.unit].name : BUILDINGS[c.construction!.building].name}{!!c.queue?.length && ` +${c.queue.length}`}</span><span className="num">{ticksLeft(job.endTick, now)}</span></span><Bar value={(now - job.startTick) / Math.max(1, job.endTick - job.startTick)} className="mt-0.5 h-1" label="Avanzamento" /></>
          : <span className={cx('block truncate text-[0.84rem]', idle ? 'text-amber2' : 'text-dim')}>{idle ? 'Ferma: pronta a produrre' : `${CITY_TIER[st.tier]}, nessun lavoro in corso`}</span>}
      </span>
      <span className="flex flex-none items-center gap-1 text-dim">{prov && hasPort(prov, st) && <Icon name="anchor" size={16} title="Porto" />}{!!c.buildings.air_base && <Icon name="airport" size={16} title="Base aerea" />}{!!c.buildings.army_base && <Icon name="army_base" size={16} title="Base dell’esercito" />}</span>
    </button>
  );
});
