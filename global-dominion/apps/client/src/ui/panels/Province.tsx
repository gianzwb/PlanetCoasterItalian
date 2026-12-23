import { memo, useMemo, useState } from 'react';
import { BUILDINGS, RESOURCE_IDS, UNITS, type CityId, type ProvinceStatic, type ProvinceView } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { CITY_TIER, RESOURCE, TERRAIN, compact, num, pct, plural, signed, ticksLeft } from '../lib/format.ts';
import { isIdle, useAttitude, useLive } from '../lib/hooks.ts';
import { hasAirfield } from '../lib/rules.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Btn, Flag, H, IconBtn, NationTag, ResIcon, Row, Tabs, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { Airfield } from './Air.tsx';
import { ArmyRow, AttitudeTag } from './shared.tsx';
import { Build, BuildingList, Jobs, KindBadge, KindTag, More, SeenNote } from './site.tsx';

type Tab = 'info' | 'build';
let lastTab: Tab = 'info';
/** Scheda della provincia: territorio, risorse, edifici territoriali e le sue città. La produzione è nelle città. */
export function ProvincePanel() {
  const id = useGame((s) => s.selectedProvinceId ?? (s.panel === 'province' ? s.panelArg : null));
  const st = useGame((s) => (id ? s.provinceById[id] : undefined)), p = useGame((s) => (id ? s.provinces[id] : undefined)), owner = useGame((s) => (p ? s.nationById[p.owner] : undefined)), me = useGame((s) => s.playerNationId);
  const [tab, setTabState] = useState<Tab>(lastTab);
  if (!st || !p) return null;
  const mine = p.owner === me, t: Tab = mine ? tab : 'info', setTab = (x: Tab) => { lastTab = x; setTabState(x); }, rural = !st.cityIds.length;
  return (
    <Panel label={`Provincia ${st.name}`} title={st.name} accent={owner?.color} side="right" lead={<KindBadge kind="province" rural={rural} />} onClose={() => useGame.getState().clearSelection()}
      sub={<span className="flex items-center gap-1.5"><KindTag kind="province" rural={rural} /><span className="truncate">{TERRAIN[st.terrain]}</span><Flag iso2={owner?.iso2} w={16} /><span className="truncate">{owner?.name}</span></span>}
      actions={<IconBtn icon="target" label="Centra sulla mappa" onClick={() => focusOn(st.label, 6)} />}
      tabs={mine && <Tabs<Tab> value={t} onChange={setTab} tabs={[{ id: 'info', label: 'Panoramica' }, { id: 'build', label: 'Costruisci' }]} />}>
      {t === 'info' ? <Overview st={st} p={p} mine={mine} goBuild={() => setTab('build')} /> : <>
        <Build st={st} p={p} go={() => setTab('info')} />
        {!rural && <p className="mt-3 leading-snug text-dim">Basi, uffici di reclutamento, ospedali e laboratori si costruiscono nelle città.</p>}
      </>}
    </Panel>
  );
}
function Overview({ st, p, mine, goBuild }: { st: ProvinceStatic; p: ProvinceView; mine: boolean; goBuild(): void }) {
  const air = useGame((s) => mine && hasAirfield(st, s.cities)), armies = useGame((s) => s.armies), att = useAttitude(p.owner), historic = st.nationId !== p.owner;
  const here = useMemo(() => Object.values(armies).filter((a) => a.provinceId === p.id && !(air && a.base?.provinceId === p.id)), [armies, p.id, air]);
  return <>
    <SeenNote p={p} />
    {!mine && <Row label="Controllo"><span className="flex items-center gap-2 font-sans font-medium"><NationTag id={p.owner} /><AttitudeTag a={att} /></span></Row>}
    {historic && <Row label="Territorio storico"><span className="font-sans font-medium"><NationTag id={st.nationId} /></span></Row>}
    <Row label="Superficie">{num(st.area)} km²</Row>
    <Row label="Popolazione">{compact(st.population)}</Row>
    {p.visible && <Row label="Morale"><span className="flex items-center gap-2"><Bar value={p.morale / 100} tone="auto" className="w-24" label="Morale" />{pct(p.morale)}</span></Row>}
    <Row label="Punti vittoria"><span className="inline-flex items-center gap-1"><Icon name="star" size={14} className="text-amber" />{st.victoryPoints}</span></Row>
    <Row label="Risorsa principale"><span className="inline-flex items-center gap-1.5 font-sans font-medium"><ResIcon r={st.resource} size={16} />{RESOURCE[st.resource].name}</span></Row>
    <Row label={st.cityIds.length ? 'Centro amministrativo' : 'Località principale'}><span className="font-sans font-medium">{st.cityName}</span></Row>
    {st.strategic && <Row label="Posizione strategica"><span className="font-sans font-medium">{st.strategic}</span></Row>}
    {mine && p.morale < 35 && <p className="mt-2 border-l-2 border-hostile bg-hostile/10 px-2 py-1.5 leading-snug text-hostile2">Morale basso: la produzione cala e può scoppiare una rivolta. Lascia una guarnigione.</p>}
    <H>{st.cityIds.length ? `Città (${st.cityIds.length})` : 'Città'}</H>
    {st.cityIds.length ? <ul className="-mx-3 divide-y divide-line/60 border-y border-line/60">{st.cityIds.map((c) => <CityLine key={c} id={c} mine={mine} />)}</ul>
      : <p className="leading-snug text-dim">Nessuna città: qui non si producono unità. Per conquistarla basta occupare {st.cityName}.</p>}
    {mine && p.output && <><H>Risorse al giorno</H><div className="grid grid-cols-4 border-l border-t border-line/60">{RESOURCE_IDS.filter((r) => p.output![r]).map((r) => <div key={r} className={cx('flex items-center gap-1.5 border-b border-r border-line/60 px-2 py-1.5', r === st.resource && 'bg-raise2')} title={RESOURCE[r].name}><ResIcon r={r} size={17} /><span className="num text-[1.02rem]">{signed(p.output![r]!)}</span></div>)}</div></>}
    {mine && <Jobs site={{ provinceId: p.id }} construction={p.construction} />}
    <H right={mine && <More onClick={goBuild}>Costruisci</More>}>Edifici nel territorio</H>
    <BuildingList buildings={p.visible ? p.buildings : undefined} empty="Nessuna industria, infrastruttura o fortificazione." />
    {!!p.buildingDamage && p.buildingDamage > 0.01 && <Row label="Danni alle strutture" className="mt-2"><span className="flex items-center gap-2 text-hostile2"><Bar value={p.buildingDamage} tone="hostile" className="w-20" label="Danni" />{pct(p.buildingDamage * 100)}</span></Row>}
    {air && <Airfield st={st} />}
    <H>{mine ? 'Forze presenti' : 'Forze avvistate'}</H>
    {here.length ? <ul className="-mx-3">{here.map((a) => <ArmyRow key={a.id} a={a} />)}</ul> : <p className="text-dim">{mine ? 'Nessuna guarnigione.' : p.visible ? 'Nessuna unità in vista.' : 'Provincia fuori dal raggio di osservazione.'}</p>}
    {st.adjacent.length > 0 && <Neighbours st={st} />}
    {!mine && <div className="mt-4"><Btn icon="diplomacy" className="w-full" onClick={() => useGame.getState().openPanel('nation', p.owner)}>Apri diplomazia</Btn></div>}
  </>;
}
/** Città della provincia con ciò che sta facendo. */
const CityLine = memo(function CityLine({ id, mine }: { id: CityId; mine: boolean }) {
  const st = useGame((s) => s.cityById[id]), c = useGame((s) => s.cities[id]), now = useLive(1000);
  if (!st) return null;
  const job = c?.production ?? c?.construction, text = c?.production ? UNITS[c.production.unit].name : c?.construction ? BUILDINGS[c.construction.building].name : null;
  return (
    <li><button type="button" data-testid={`city-${id}`} onClick={() => useGame.getState().selectCity(id)} className="row-hit flex min-h-12 w-full items-center gap-2.5 px-3 py-1.5 text-left">
      <Icon name={st.isCapital ? 'capital' : 'city'} size={20} className="text-amber2" />
      <span className="min-w-0 flex-1"><span className="block truncate font-medium">{st.name}</span><span className="block truncate text-[0.84rem] text-dim">{CITY_TIER[st.tier]}, {compact(st.population)} abitanti</span></span>
      {mine && <span className={cx('max-w-[45%] text-right text-[0.84rem] leading-tight', job ? 'text-text' : c && isIdle(c) ? 'text-amber2' : 'text-dim')}>{job ? <><span className="block truncate">{text}</span><span className="num text-dim">{ticksLeft(job.endTick, now)}{!!c?.queue?.length && `, ${c.queue.length} in coda`}</span></> : c && isIdle(c) ? 'Ferma' : 'Nessun lavoro'}</span>}
      <Icon name="forward" size={15} className="text-faint" />
    </button></li>
  );
});
function Neighbours({ st }: { st: ProvinceStatic }) {
  const by = useGame((s) => s.provinceById), owners = useGame((s) => s.provinces), nations = useGame((s) => s.nationById), [open, setOpen] = useState(false);
  return <><button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="mt-3 flex min-h-9 w-full items-center gap-2 border-t border-line/60 text-left text-dim hover:text-text pointer-coarse:min-h-11"><Icon name={open ? 'up' : 'down'} size={15} />{plural(st.adjacent.length, 'provincia confinante', 'province confinanti')}</button>
    {open && <div className="flex flex-wrap gap-1.5">{st.adjacent.map((id) => <button key={id} type="button" onClick={() => { const q = by[id]; if (q) { focusOn(q.label, 6); useGame.getState().selectProvince(id); } }} className="inline-flex min-h-8 items-center gap-1.5 border border-line bg-raise px-2 hover:border-line2 pointer-coarse:min-h-11"><Flag iso2={nations[owners[id]?.owner ?? '']?.iso2} w={16} />{by[id]?.name}</button>)}</div>}</>;
}
