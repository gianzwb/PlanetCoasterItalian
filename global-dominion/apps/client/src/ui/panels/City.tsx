import { useMemo, useState } from 'react';
import { RESOURCE_IDS, UNITS, UNIT_TYPE_IDS, haversineKm, unitCost, unitStats, type CityStatic, type CityView, type ProvinceStatic, type ProvinceView, type UnitCategory } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { CATEGORY, CITY_TIER, LEVEL, compact, duration, num, pct } from '../lib/format.ts';
import { useAttitude } from '../lib/hooks.ts';
import { hasPort, produceBlock, produceHours, unitLevelOf } from '../lib/rules.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Bar, Btn, Cost, Flag, H, IconBtn, NationTag, Row, Tabs, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { Airfield } from './Air.tsx';
import { ArmyRow, AttitudeTag } from './shared.tsx';
import { Build, BuildingList, JobLine, Jobs, KindBadge, KindTag, More, SeenNote } from './site.tsx';

type Tab = 'info' | 'build' | 'units';
let lastTab: Tab = 'info';
type Ctx = { city: CityStatic; view: CityView | undefined; st: ProvinceStatic; p: ProvinceView };
/** Scheda della città: produzione, edifici urbani, guarnigione. Il territorio è nella scheda della provincia. */
export function CityPanel() {
  const id = useGame((s) => s.selectedCityId ?? (s.panel === 'city' ? s.panelArg : null));
  const city = useGame((s) => (id ? s.cityById[id] : undefined)), view = useGame((s) => (id ? s.cities[id] : undefined)), st = useGame((s) => (city ? s.provinceById[city.provinceId] : undefined)), p = useGame((s) => (city ? s.provinces[city.provinceId] : undefined));
  const owner = useGame((s) => (p ? s.nationById[p.owner] : undefined)), me = useGame((s) => s.playerNationId), [tab, setTabState] = useState<Tab>(lastTab);
  if (!city || !st || !p) return null;
  const mine = p.owner === me, t: Tab = mine ? tab : 'info', setTab = (x: Tab) => { lastTab = x; setTabState(x); }, ctx: Ctx = { city, view, st, p };
  return (
    <Panel label={`Città ${city.name}`} title={city.name} accent={owner?.color} side="right" lead={<KindBadge kind="city" capital={city.isCapital} />} onClose={() => useGame.getState().clearSelection()}
      sub={<span className="flex items-center gap-1.5"><KindTag kind="city" /><span className="truncate">{city.isCapital ? 'Capitale, ' : ''}{city.isCapital ? CITY_TIER[city.tier].toLowerCase() : CITY_TIER[city.tier]}</span><Flag iso2={owner?.iso2} w={16} /><span className="truncate">{owner?.name}</span></span>}
      actions={<IconBtn icon="target" label="Centra sulla mappa" onClick={() => focusOn(city.pos, 7)} />}
      tabs={mine && <Tabs<Tab> value={t} onChange={setTab} tabs={[{ id: 'info', label: 'Panoramica' }, { id: 'build', label: 'Costruisci' }, { id: 'units', label: 'Mobilita' }]} />}>
      {t === 'info' && <Overview {...ctx} mine={mine} goBuild={() => setTab('build')} goUnits={() => setTab('units')} />}
      {t === 'build' && <Build st={st} p={p} city={city} view={view} go={() => setTab('info')} />}
      {t === 'units' && view && <Mobilize {...ctx} view={view} go={() => setTab('info')} />}
    </Panel>
  );
}
function Overview({ city, view, st, p, mine, goBuild, goUnits }: Ctx & { mine: boolean; goBuild(): void; goUnits(): void }) {
  const airfield = mine && !!view && (!!view.buildings.air_base || (city.isMain && st.hasAirport));
  // guarnigione: le armate a ridosso della città; i velivoli di stanza sono già nell'elenco dell'aeroporto
  const armies = useGame((s) => s.armies), here = useMemo(() => Object.values(armies).filter((a) => a.provinceId === p.id && !(airfield && a.base?.provinceId === p.id) && haversineKm(a.pos, city.pos) < 12 + Math.sqrt(city.areaKm2 / Math.PI)), [armies, p.id, city, airfield]), att = useAttitude(p.owner);
  const port = hasPort(st, city), base = view?.buildings.air_base ?? 0, naval = view?.buildings.naval_base ?? 0, known = p.visible;
  const infra = [port && (naval ? `Porto con base navale\u00a0${LEVEL[naval]}` : 'Porto'), base > 0 && `Base\u00a0aerea\u00a0${LEVEL[base]}`, city.isMain && st.hasAirport && 'Aeroporto\u00a0civile'].filter((x): x is string => !!x);
  return <>
    <SeenNote p={p} />
    {!mine && <Row label="Controllo"><span className="flex items-center gap-2 font-sans font-medium"><NationTag id={p.owner} /><AttitudeTag a={att} /></span></Row>}
    <Row label="Provincia"><button type="button" data-testid="city-province" onClick={() => useGame.getState().selectProvince(st.id)} className="-my-1.5 inline-flex min-h-9 items-center gap-1.5 font-sans font-medium text-ally hover:underline pointer-coarse:min-h-11"><Icon name="province" size={17} />{st.name}<Icon name="forward" size={13} /></button></Row>
    <Row label="Popolazione">{compact(city.population)}</Row>
    <Row label="Area urbana">{city.areaKm2 ? `${num(city.areaKm2)} km²` : '–'}</Row>
    <Row label="Importanza strategica"><span className="inline-flex items-center gap-1"><Icon name="star" size={14} className="text-amber" />{city.victoryPoints} {city.victoryPoints === 1 ? 'punto' : 'punti'}</span></Row>
    <Row label="Collegamenti"><span className="font-sans font-medium">{infra.length ? infra.join(', ') : 'Solo strade'}</span></Row>
    {city.isMain && <Row label="Ruolo"><span className="font-sans font-medium">Centro amministrativo</span></Row>}
    {mine && <Row label="Morale"><span className="flex items-center gap-2"><Bar value={p.morale / 100} tone="auto" className="w-24" label="Morale" />{pct(p.morale)}</span></Row>}
    {mine && view && <Jobs site={{ cityId: city.id }} construction={view.construction} city={view} />}
    {mine && view && !view.production && <p className="mt-3 flex items-center justify-between gap-3 border border-line bg-raise px-2.5 py-1"><span className="text-dim">Nessuna produzione in corso</span><More onClick={goUnits}>Mobilita</More></p>}
    <H right={mine && <More onClick={goBuild}>Costruisci</More>}>Edifici urbani</H>
    <BuildingList buildings={known ? view?.buildings : undefined} empty="Nessun edificio urbano." />
    {!!view?.damage && view.damage > 0.01 && <Row label="Danni agli edifici" className="mt-2"><span className="flex items-center gap-2 text-hostile2"><Bar value={view.damage} tone="hostile" className="w-20" label="Danni" />{pct(view.damage * 100)}</span></Row>}
    {airfield && <Airfield st={st} />}
    <H>{mine ? 'Armate in città' : 'Forze avvistate in città'}</H>
    {here.length ? <ul className="-mx-3">{here.map((a) => <ArmyRow key={a.id} a={a} />)}</ul> : <p className="text-dim">{mine ? 'Nessuna guarnigione.' : p.visible ? 'Nessuna unità in vista.' : 'Città fuori dal raggio di osservazione.'}</p>}
    {!mine && <div className="mt-4"><Btn icon="diplomacy" className="w-full" onClick={() => useGame.getState().openPanel('nation', p.owner)}>Apri diplomazia</Btn></div>}
  </>;
}
const CATS: UnitCategory[] = ['infantry', 'armor', 'support', 'helicopter', 'aircraft', 'drone', 'ship', 'submarine'];
function Mobilize({ city, view, st, p, go }: Ctx & { view: CityView; go(): void }) {
  const me = useGame((s) => s.me), cmd = useGame((s) => s.command), openPanel = useGame((s) => s.openPanel), [cat, setCat] = useState<UnitCategory | 'all'>('all');
  const rows = useMemo(() => UNIT_TYPE_IDS.filter((t) => hasPort(st, city) || UNITS[t].domain !== 'sea').map((t) => ({ t, block: produceBlock(me, st, p, city, view, t), order: UNIT_TYPE_IDS.indexOf(t) })).sort((a, b) => Number(!!a.block) - Number(!!b.block) || a.order - b.order), [me?.techs, st, city, view.buildings, p.morale]);
  const cats = CATS.filter((c) => rows.some((r) => UNITS[r.t].category === c)), shown = cat === 'all' ? rows : rows.filter((r) => UNITS[r.t].category === cat), queued = view.queue?.length ?? 0, busy = !!view.production || queued > 0, full = queued >= 5;
  return <>
    <JobLine job={view.production} name={view.production ? UNITS[view.production.unit].name : ''} more={queued} go={go} />
    <div className="noscroll sticky top-0 z-10 -mx-3 flex gap-1 border-b border-line bg-panel px-3 py-2" role="group" aria-label="Filtra per categoria">
      {(['all', ...cats] as const).map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => { setCat(c); }} className={cx('cond flex min-h-8 flex-none items-center gap-1.5 border px-2 text-[0.98rem] font-semibold pointer-coarse:min-h-11', cat === c ? 'border-amber bg-amber/15 text-amber2' : 'border-line text-dim hover:text-text')}>{c !== 'all' && <CategorySymbol category={c} width={20} />}{c === 'all' ? 'Tutte' : CATEGORY[c]}</button>)}
    </div>
    <ul className="-mx-3 divide-y divide-line/70">{shown.map(({ t, block }) => {
      const u = UNITS[t], lv = Math.max(1, unitLevelOf(me, t)), cost = unitCost(t, lv), broke = !!me && RESOURCE_IDS.some((r) => (cost[r] ?? 0) > me.resources[r]), model = me ? unitStats(t, lv).model[me.doctrine] : u.name;
      return <li key={t} className={cx('flex gap-2.5 px-3 py-2', block && 'opacity-75')}>
        <button type="button" aria-label={`Scheda di ${u.name}`} onClick={() => { openPanel('units', `type:${t}`); }} className="relative flex-none self-start border border-line hover:border-line2"><UnitImg type={t} className={cx('w-24', block && 'grayscale-[0.5]')} /><CategorySymbol category={u.category} width={18} className="absolute bottom-0.5 left-0.5 bg-ink/75 text-dim" /></button>
        <div className="min-w-0 flex-1"><div className="cond truncate text-[1.1rem] font-semibold leading-tight">{u.name}</div><div className="truncate text-[0.82rem] leading-tight text-dim">{model !== u.name ? model : CATEGORY[u.category]} · liv. {LEVEL[lv]}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5"><Cost cost={cost} stock={me?.resources} className="gap-x-2!" /><span className="num inline-flex items-center gap-1 text-dim"><Icon name="clock" size={14} />{duration(produceHours(me, view, t))}</span></div></div>
        <div className="flex w-20 flex-none flex-col items-stretch justify-center">{block
          ? block === 'Da ricercare' ? <button type="button" className="cond min-h-9 text-center font-semibold leading-tight text-ally hover:underline pointer-coarse:min-h-11" onClick={() => { openPanel('research', `unit:${t}:1`); }}>Da ricercare</button> : <span className="text-center text-[0.82rem] leading-tight text-dim">{block}</span>
          : <Btn data-testid={`produce-${t}`} variant={broke && !busy ? 'default' : 'primary'} disabled={full || (broke && !busy)} className="px-1!" onClick={() => void cmd({ type: 'produce', cityId: city.id, unit: t })}>{full ? 'Coda piena' : busy ? 'Accoda' : broke ? 'Mancano risorse' : 'Mobilita'}</Btn>}</div>
      </li>;
    })}</ul>
  </>;
}
