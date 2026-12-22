import { memo, useMemo, useState } from 'react';
import { BUILDINGS, UNITS, type ProvinceStatic, type ProvinceView } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { mapApi } from '../../map/mapApi.ts';
import { RESOURCE, pct, plural, ticksLeft } from '../lib/format.ts';
import { isIdle, useLive, useMyProvinces } from '../lib/hooks.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Empty, ResIcon, Segmented, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { VirtualList } from '../components/VirtualList.tsx';

type Filter = 'city' | 'idle' | 'busy' | 'rural';
let last: Filter = 'city';
export function CitiesPanel() {
  const mine = useMyProvinces(), by = useGame((s) => s.provinceById), [f, setF] = useState<Filter>(last);
  const rows = useMemo(() => mine.map((p) => ({ p, st: by[p.id]! })).filter(({ st }) => st), [mine, by]);
  const list = useMemo(() => rows.filter(({ p, st }) => (f === 'city' ? st.isCity : f === 'rural' ? !st.isCity : f === 'idle' ? isIdle(p) : !!p.production || !!p.construction))
    .sort((a, b) => Number(b.st.isCapital) - Number(a.st.isCapital) || b.st.cityTier - a.st.cityTier || b.st.victoryPoints - a.st.victoryPoints || a.st.cityName.localeCompare(b.st.cityName, 'it')), [rows, f]);
  const idle = rows.filter(({ p }) => isIdle(p)).length, cities = rows.filter(({ st }) => st.isCity).length;
  return (
    <Panel label="Città" title="Città e province" icon="cities" width={420} sheet="full" onClose={() => useGame.getState().openPanel(null)} bodyClass="pb-3" sub={`${plural(cities, 'città', 'città')}, ${plural(rows.length - cities, 'provincia rurale', 'province rurali')}`}
      tabs={<div className="flex-none border-b border-line p-2"><Segmented<Filter> label="Filtro" value={f} onChange={(v) => { last = v; setF(v); }} options={[{ id: 'city', label: 'Città' }, { id: 'idle', label: idle ? `Ferme (${idle})` : 'Ferme' }, { id: 'busy', label: 'Al lavoro' }, { id: 'rural', label: 'Rurali' }]} /></div>}>
      {list.length ? <VirtualList items={list} height={62} keyOf={(x) => x.p.id} render={(x) => <CityRow {...x} />} />
        : <Empty icon="cities">{f === 'idle' ? 'Tutte le basi stanno producendo o costruendo.' : f === 'busy' ? 'Nessun lavoro in corso.' : 'Nessuna provincia in questa categoria.'}</Empty>}
    </Panel>
  );
}
const CityRow = memo(function CityRow({ p, st }: { p: ProvinceView; st: ProvinceStatic }) {
  const job = p.production ?? p.construction, now = useLive(1000);
  const open = () => { mapApi.flyTo(st.center, 6); useGame.getState().selectProvince(p.id); };
  return (
    <button type="button" onClick={open} className="row-hit flex h-full w-full items-center gap-3 border-b border-line/60 px-3 text-left">
      {p.production ? <UnitImg type={p.production.unit} className="w-14 border border-line" /> : <span className="grid h-[2.2rem] w-14 flex-none place-items-center border border-line bg-ink">{p.construction ? <Icon name={p.construction.building} size={22} className="text-amber2" /> : <Icon name={st.isCapital ? 'capital' : st.isCity ? 'cities' : 'infrastructure'} size={20} className={st.isCapital ? 'text-amber' : 'text-faint'} />}</span>}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5"><span className="truncate font-medium">{st.cityName}</span>{st.nationId !== p.owner && <span className="flex-none text-[0.82rem] text-hostile2">occupata</span>}</span>
        {job ? <><span className="flex justify-between gap-2 text-[0.84rem] text-dim"><span className="truncate">{p.production ? UNITS[p.production.unit].name : BUILDINGS[p.construction!.building].name}{!!p.queue?.length && ` +${p.queue.length}`}</span><span className="num">{ticksLeft(job.endTick, now)}</span></span><Bar value={(now - job.startTick) / Math.max(1, job.endTick - job.startTick)} className="mt-0.5 h-1" label="Avanzamento" /></>
          : <span className={cx('block truncate text-[0.84rem]', isIdle(p) ? 'text-amber2' : 'text-dim')}>{isIdle(p) ? 'Ferma: pronta a produrre' : st.isCity ? 'Nessun lavoro in corso' : st.name}</span>}
      </span>
      <span className="flex w-16 flex-none flex-col items-end gap-1"><span className="inline-flex items-center gap-1.5" title={`Risorsa principale: ${RESOURCE[st.resource].name}`}><ResIcon r={st.resource} size={15} /><span className="num text-[0.98rem] leading-none" title="Morale">{pct(p.morale)}</span></span><Bar value={p.morale / 100} tone="auto" className="h-1 w-full" label="Morale" /></span>
    </button>
  );
});
