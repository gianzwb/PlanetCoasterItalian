import { useMemo, useState } from 'react';
import { BUILDINGS, BUILDING_IDS, RESOURCE_IDS, UNITS, UNIT_TYPE_IDS, unitCost, unitStats, type BuildingId, type ProvinceStatic, type ProvinceView, type UnitCategory } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { CATEGORY, LEVEL, RESOURCE, TERRAIN, compact, duration, pct, signed, ticksLeft } from '../lib/format.ts';
import { useAttitude, useLive } from '../lib/hooks.ts';
import { buildBlock, buildHours, produceBlock, produceHours, unitLevelOf } from '../lib/rules.ts';
import { ask } from '../lib/ui.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Bar, Btn, Cost, Flag, H, IconBtn, NationTag, ResIcon, Row, Tabs, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { ArmyRow, AttitudeTag } from './shared.tsx';

type Tab = 'info' | 'build' | 'units';
let lastTab: Tab = 'info';
export function ProvincePanel() {
  const id = useGame((s) => s.selectedProvinceId);
  const st = useGame((s) => (id ? s.provinceById[id] : undefined)), p = useGame((s) => (id ? s.provinces[id] : undefined)), owner = useGame((s) => (p ? s.nationById[p.owner] : undefined)), me = useGame((s) => s.playerNationId);
  const [tab, setTabState] = useState<Tab>(lastTab);
  if (!st || !p) return null;
  const mine = p.owner === me, t: Tab = !mine || (tab === 'units' && !st.isCity) ? 'info' : tab, setTab = (x: Tab) => { lastTab = x; setTabState(x); };
  return (
    <Panel label={st.cityName} title={st.cityName} accent={owner?.color} side="right" lead={<Flag iso2={owner?.iso2} w={32} />} onClose={() => useGame.getState().clearSelection()}
      sub={<>{st.name !== st.cityName && `${st.name} · `}{st.isCapital ? 'Capitale' : st.isCity ? ['', 'Città', 'Grande città', 'Metropoli'][st.cityTier] : 'Provincia rurale'} · {TERRAIN[st.terrain]}</>}
      actions={<IconBtn icon="target" label="Centra sulla mappa" onClick={() => focusOn(st.center, 6)} />}
      tabs={mine && <Tabs<Tab> value={t} onChange={setTab} tabs={[{ id: 'info', label: 'Panoramica' }, { id: 'build', label: 'Costruisci' }, ...(st.isCity ? [{ id: 'units' as const, label: 'Mobilita' }] : [])]} />}>
      {t === 'info' && <Overview st={st} p={p} mine={mine} goBuild={() => setTab('build')} goUnits={() => setTab('units')} />}
      {t === 'build' && <Build st={st} p={p} go={() => setTab('info')} />}
      {t === 'units' && <Mobilize st={st} p={p} go={() => setTab('info')} />}
    </Panel>
  );
}
function Overview({ st, p, mine, goBuild, goUnits }: { st: ProvinceStatic; p: ProvinceView; mine: boolean; goBuild(): void; goUnits(): void }) {
  const armies = useGame((s) => s.armies), here = useMemo(() => Object.values(armies).filter((a) => a.provinceId === p.id), [armies, p.id]), att = useAttitude(p.owner);
  const built = BUILDING_IDS.filter((b) => p.buildings?.[b]), historic = st.nationId !== p.owner;
  return <>
    {!mine && <Row label="Controllo"><span className="flex items-center gap-2 font-sans font-medium"><NationTag id={p.owner} /><AttitudeTag a={att} /></span></Row>}
    {historic && <Row label="Territorio storico"><span className="font-sans font-medium"><NationTag id={st.nationId} /></span></Row>}
    <Row label="Morale"><span className="flex items-center gap-2"><Bar value={p.morale / 100} tone="auto" className="w-24" label="Morale" />{pct(p.morale)}</span></Row>
    <Row label="Popolazione">{compact(st.population)}</Row>
    <Row label="Punti vittoria"><span className="inline-flex items-center gap-1"><Icon name="star" size={14} className="text-amber" />{st.victoryPoints}</span></Row>
    <Row label="Risorsa principale"><span className="inline-flex items-center gap-1.5 font-sans font-medium"><ResIcon r={st.resource} size={16} />{RESOURCE[st.resource].name}</span></Row>
    {st.strategic && <Row label="Posizione strategica"><span className="font-sans font-medium">{st.strategic}</span></Row>}
    {mine && p.morale < 35 && <p className="mt-2 border-l-2 border-hostile bg-hostile/10 px-2 py-1.5 leading-snug text-hostile2">Morale basso: la produzione cala e può scoppiare una rivolta. Lascia una guarnigione in città.</p>}
    {mine && p.output && <><H>Produzione al giorno</H><div className="grid grid-cols-4 border-l border-t border-line/60">{RESOURCE_IDS.filter((r) => p.output![r]).map((r) => <div key={r} className={cx('flex items-center gap-1.5 border-b border-r border-line/60 px-2 py-1.5', r === st.resource && 'bg-raise2')} title={RESOURCE[r].name}><ResIcon r={r} size={17} /><span className="num text-[1.02rem]">{signed(p.output![r]!)}</span></div>)}</div></>}
    {mine && <Jobs p={p} />}
    <H right={mine && <button type="button" onClick={() => { goBuild(); }} className="cond font-semibold text-amber2 hover:underline">Costruisci</button>}>Edifici</H>
    {p.buildings === undefined ? <p className="text-dim">Nessuna informazione: provincia non osservata.</p> : built.length ? (
      <ul className="flex flex-wrap gap-1.5">{built.map((b) => <li key={b} className="flex items-center gap-1.5 border border-line bg-raise px-2 py-1" title={BUILDINGS[b].effects[(p.buildings![b] ?? 1) - 1]}><Icon name={b} size={18} className="text-dim" /><span>{BUILDINGS[b].name}</span><span className="num text-amber2">{LEVEL[p.buildings![b]!]}</span></li>)}</ul>
    ) : <p className="text-dim">Nessun edificio militare o industriale.</p>}
    {!!p.buildingDamage && p.buildingDamage > 0.01 && <Row label="Danni alle strutture" className="mt-2"><span className="flex items-center gap-2 text-hostile2"><Bar value={p.buildingDamage} tone="hostile" className="w-20" />{pct(p.buildingDamage * 100)}</span></Row>}
    <H right={mine && st.isCity && <button type="button" onClick={() => { goUnits(); }} className="cond font-semibold text-amber2 hover:underline">Mobilita</button>}>{mine ? 'Forze presenti' : 'Forze avvistate'}</H>
    {here.length ? <ul className="-mx-3">{here.map((a) => <ArmyRow key={a.id} a={a} />)}</ul> : <p className="text-dim">{mine ? 'Nessuna guarnigione.' : p.visible ? 'Nessuna unità in vista.' : 'Provincia fuori dal raggio di osservazione.'}</p>}
    {!mine && <div className="mt-4"><Btn icon="diplomacy" className="w-full" onClick={() => useGame.getState().openPanel('nation', p.owner)}>Apri diplomazia</Btn></div>}
  </>;
}
/** Cantiere e produzione in corso, con annullamento. */
function Jobs({ p }: { p: ProvinceView }) {
  const now = useLive(500), cmd = useGame((s) => s.command), c = p.construction, j = p.production;
  if (!c && !j && !p.queue?.length) return null;
  const prog = (x: { startTick: number; endTick: number }) => (now - x.startTick) / Math.max(1, x.endTick - x.startTick);
  const stop = async (what: string, f: () => void) => { if (await ask({ title: `Annullare ${what}?`, body: 'Recuperi il 90% delle risorse per la parte non ancora completata.', confirm: 'Annulla lavoro', cancel: 'Continua' })) f(); };
  return <>
    <H>In corso</H>
    <ul className="flex flex-col gap-px bg-line/60 ring-1 ring-line/60">
      {c && <li className="flex items-center gap-2.5 bg-panel py-1 pl-2"><Icon name={c.building} size={26} className="mx-2.5 text-amber2" /><div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><span className="truncate font-medium">{BUILDINGS[c.building].name} {LEVEL[c.level]}</span><span className="num text-dim">{ticksLeft(c.endTick, now)}</span></div><Bar value={prog(c)} className="mt-1" label="Avanzamento cantiere" /></div><IconBtn icon="close" label="Annulla cantiere" size={16} onClick={() => void stop('il cantiere', () => void cmd({ type: 'cancelBuild', provinceId: p.id }))} /></li>}
      {j && <li className="flex items-center gap-2.5 bg-panel py-1 pl-2"><UnitImg type={j.unit} className="w-12 border border-line" /><div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><span className="truncate font-medium">{UNITS[j.unit].name}</span><span className="num text-dim">{ticksLeft(j.endTick, now)}</span></div><Bar value={prog(j)} className="mt-1" label="Avanzamento produzione" /></div><IconBtn icon="close" label="Annulla produzione" size={16} onClick={() => void stop('la produzione', () => void cmd({ type: 'cancelProduction', provinceId: p.id, index: 0 }))} /></li>}
      {p.queue?.map((u, i) => <li key={i} className="flex items-center gap-2.5 bg-panel py-0.5 pl-2"><UnitImg type={u} className="w-12 border border-line opacity-80" /><span className="min-w-0 flex-1 truncate text-dim">{UNITS[u].name}</span><span className="num text-dim">{i + 1}° in coda</span><IconBtn icon="close" label={`Togli ${UNITS[u].name} dalla coda`} size={16} onClick={() => void cmd({ type: 'cancelProduction', provinceId: p.id, index: i + 1 })} /></li>)}
    </ul>
  </>;
}
/** Una riga sola: cosa è in corso qui, con rimando all'elenco completo. */
function JobLine({ p, kind, go }: { p: ProvinceView; kind: 'build' | 'units'; go(): void }) {
  const now = useLive(500), j = kind === 'build' ? p.construction : p.production, more = kind === 'units' ? (p.queue?.length ?? 0) : 0;
  if (!j) return null;
  const name = kind === 'build' ? `${BUILDINGS[p.construction!.building].name} ${LEVEL[p.construction!.level]}` : UNITS[p.production!.unit].name;
  return <button type="button" onClick={go} title="Vedi e annulla i lavori in corso" className="row-hit -mx-3 block w-[calc(100%+1.5rem)] border-b border-line bg-ink/40 px-3 py-2 text-left"><span className="flex justify-between gap-3"><span className="truncate"><span className="text-dim">In corso: </span><span className="font-medium">{name}</span>{more > 0 && <span className="text-dim"> e {more} in coda</span>}</span><span className="num text-dim">{ticksLeft(j.endTick, now)}</span></span><Bar value={(now - j.startTick) / Math.max(1, j.endTick - j.startTick)} className="mt-1 h-1" label="Avanzamento" /></button>;
}
function Build({ st, p, go }: { st: ProvinceStatic; p: ProvinceView; go(): void }) {
  const me = useGame((s) => s.me), cmd = useGame((s) => s.command);
  const list = BUILDING_IDS.filter((b) => !(BUILDINGS[b].requiresCity && !st.isCity) && !(BUILDINGS[b].coastalOnly && st.portNode === undefined));
  return <>
    <JobLine p={p} kind="build" go={go} />
    <ul className="-mx-3 divide-y divide-line/70">{list.map((b) => {
      const d = BUILDINGS[b], lv = p.buildings?.[b] ?? 0, next = lv + 1, max = lv >= d.maxLevel, block = buildBlock(st, p, b), cost = max ? null : d.cost(next), broke = cost && me ? RESOURCE_IDS.some((r) => (cost[r] ?? 0) > me.resources[r]) : false;
      return <li key={b} className="flex gap-3 px-3 py-2.5">
        <div className="flex w-11 flex-none flex-col items-center gap-1.5 pt-0.5"><Icon name={b as BuildingId} size={30} className={lv ? 'text-amber2' : 'text-faint'} /><span className="flex gap-0.5" aria-label={`Livello ${lv} di ${d.maxLevel}`}>{Array.from({ length: d.maxLevel }, (_, i) => <i key={i} className={cx('h-1.5 w-1.5', i < lv ? 'bg-amber' : 'bg-line2/60')} />)}</span></div>
        <div className="min-w-0 flex-1"><div className="cond text-[1.12rem] font-semibold leading-tight">{d.name}{lv > 0 && <span className="text-dim"> {LEVEL[lv]}</span>}</div>
          <p className="mt-0.5 text-[0.84rem] leading-snug text-dim">{max ? d.effects[lv - 1] : <><span className="text-text">Livello {LEVEL[next]}:</span> {d.effects[next - 1]}</>}</p>
          {cost && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"><Cost cost={cost} stock={me?.resources} /><span className="num inline-flex items-center gap-1 text-dim"><Icon name="clock" size={14} />{duration(buildHours(me, p, b, next))}</span></div>}
        </div>
        <div className="flex w-22 flex-none flex-col items-stretch justify-center">{max ? <span className="text-center text-[0.84rem] text-dim">Livello massimo</span> : block ? <span className="text-center text-[0.84rem] leading-tight text-dim">{block}</span> : <Btn data-testid={`build-${b}`} variant={broke ? 'default' : 'primary'} disabled={broke} onClick={() => void cmd({ type: 'build', provinceId: p.id, building: b })}>{broke ? 'Mancano risorse' : lv ? 'Potenzia' : 'Costruisci'}</Btn>}</div>
      </li>;
    })}</ul>
  </>;
}
const CATS: UnitCategory[] = ['infantry', 'armor', 'support', 'helicopter', 'aircraft', 'drone', 'ship', 'submarine'];
function Mobilize({ st, p, go }: { st: ProvinceStatic; p: ProvinceView; go(): void }) {
  const me = useGame((s) => s.me), cmd = useGame((s) => s.command), openPanel = useGame((s) => s.openPanel), [cat, setCat] = useState<UnitCategory | 'all'>('all');
  const rows = useMemo(() => UNIT_TYPE_IDS.filter((t) => st.portNode !== undefined || UNITS[t].domain !== 'sea').map((t) => ({ t, block: produceBlock(me, st, p, t), order: UNIT_TYPE_IDS.indexOf(t) })).sort((a, b) => Number(!!a.block) - Number(!!b.block) || a.order - b.order), [me?.techs, st, p.buildings, p.morale]);
  const cats = CATS.filter((c) => rows.some((r) => UNITS[r.t].category === c)), shown = cat === 'all' ? rows : rows.filter((r) => UNITS[r.t].category === cat), busy = !!p.production || !!p.queue?.length, full = (p.queue?.length ?? 0) >= 5;
  return <>
    <JobLine p={p} kind="units" go={go} />
    <div className="noscroll sticky top-0 z-10 -mx-3 flex gap-1 border-b border-line bg-panel px-3 py-2" role="group" aria-label="Filtra per categoria">
      {(['all', ...cats] as const).map((c) => <button key={c} type="button" aria-pressed={cat === c} onClick={() => { setCat(c); }} className={cx('cond flex min-h-8 flex-none items-center gap-1.5 border px-2 text-[0.98rem] font-semibold pointer-coarse:min-h-10', cat === c ? 'border-amber bg-amber/15 text-amber2' : 'border-line text-dim hover:text-text')}>{c !== 'all' && <CategorySymbol category={c} width={20} />}{c === 'all' ? 'Tutte' : CATEGORY[c]}</button>)}
    </div>
    <ul className="-mx-3 divide-y divide-line/70">{shown.map(({ t, block }) => {
      const u = UNITS[t], lv = Math.max(1, unitLevelOf(me, t)), cost = unitCost(t, lv), broke = !!me && RESOURCE_IDS.some((r) => (cost[r] ?? 0) > me.resources[r]), model = me ? unitStats(t, lv).model[me.doctrine] : u.name;
      return <li key={t} className={cx('flex gap-2.5 px-3 py-2', block && 'opacity-75')}>
        <button type="button" aria-label={`Scheda di ${u.name}`} onClick={() => { openPanel('units', `type:${t}`); }} className="relative flex-none self-start border border-line hover:border-line2"><UnitImg type={t} className={cx('w-24', block && 'grayscale-[0.5]')} /><CategorySymbol category={u.category} width={18} className="absolute bottom-0.5 left-0.5 bg-ink/75 text-dim" /></button>
        <div className="min-w-0 flex-1"><div className="cond truncate text-[1.1rem] font-semibold leading-tight">{u.name}</div><div className="truncate text-[0.82rem] leading-tight text-dim">{model !== u.name ? model : CATEGORY[u.category]} · liv. {LEVEL[lv]}</div>
          <div className="mt-1 flex flex-wrap items-center gap-x-2.5"><Cost cost={cost} stock={me?.resources} className="gap-x-2!" /><span className="num inline-flex items-center gap-1 text-dim"><Icon name="clock" size={14} />{duration(produceHours(me, p, t))}</span></div></div>
        <div className="flex w-20 flex-none flex-col items-stretch justify-center">{block
          ? block === 'Da ricercare' ? <button type="button" className="cond text-center font-semibold leading-tight text-ally hover:underline" onClick={() => { openPanel('research', `unit:${t}:1`); }}>Da ricercare</button> : <span className="text-center text-[0.82rem] leading-tight text-dim">{block}</span>
          : <Btn data-testid={`produce-${t}`} variant={broke && !busy ? 'default' : 'primary'} disabled={full || (broke && !busy)} className="px-1!" onClick={() => void cmd({ type: 'produce', provinceId: p.id, unit: t })}>{full ? 'Coda piena' : busy ? 'Accoda' : broke ? 'Mancano risorse' : 'Mobilita'}</Btn>}</div>
      </li>;
    })}</ul>
  </>;
}
