import { useMemo, useState } from 'react';
import { BUILDINGS, BUILDING_IDS, TARGET_CLASSES, UNITS, UNIT_TYPE_IDS, unitCost, unitStats, unitTechId, type Doctrine, type Terrain, type UnitCategory, type UnitTypeId } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { CATEGORY, LEVEL, TARGET, TERRAIN, dec1, duration, num, plural } from '../lib/format.ts';
import { useMyArmies } from '../lib/hooks.ts';
import { minutes } from '../lib/orders.ts';
import { unitLevelOf } from '../lib/rules.ts';
import { CategorySymbol, Icon } from '../components/Icon.tsx';
import { Btn, Cost, Empty, H, Segmented, Tabs, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { ArmyRow } from './shared.tsx';

const close = () => { const s = useGame.getState(); if (s.selectedArmyIds.length || s.selectedProvinceId || s.selectedCityId) s.clearSelection(); else s.openPanel(null); };
let lastTab: 'armies' | 'catalog' = 'armies';
export function UnitsPanel() {
  const arg = useGame((s) => s.panelArg), type = arg?.startsWith('type:') ? (arg.slice(5) as UnitTypeId) : null, [tab, setTab] = useState(lastTab), armies = useMyArmies();
  if (type && UNITS[type]) return <Sheet key={type} t={type} />;
  return (
    <Panel label="Esercito" title="Esercito" icon="army" width={420} sheet="full" onClose={close} onBack={() => useGame.getState().openPanel('more')} sub={`${plural(armies.length, 'armata', 'armate')}, ${plural(armies.reduce((n, a) => n + a.size, 0), 'unità', 'unità')}`} bodyClass="pb-3"
      tabs={<Tabs value={tab} onChange={(t) => { lastTab = t; setTab(t); }} tabs={[{ id: 'armies', label: 'Armate' }, { id: 'catalog', label: 'Schede unità' }]} />}>
      {tab === 'armies' ? <Armies /> : <Catalog />}
    </Panel>
  );
}
function Armies() {
  const all = useMyArmies(), [f, setF] = useState<'all' | 'land' | 'air' | 'sea'>('all'), [sort, setSort] = useState<'state' | 'size'>('state');
  const rank = (a: (typeof all)[number]) => (a.inBattle ? 0 : a.motion ? 1 : a.order.kind === 'patrol' ? 2 : 3);
  const list = useMemo(() => all.filter((a) => f === 'all' || a.domain === f).sort((a, b) => (sort === 'state' ? rank(a) - rank(b) : 0) || b.size - a.size || a.name.localeCompare(b.name, 'it')), [all, f, sort]);
  return <>
    <div className="sticky top-0 z-10 flex gap-2 border-b border-line bg-panel p-2"><Segmented className="flex-1" label="Dominio" value={f} onChange={setF} options={[{ id: 'all', label: 'Tutte' }, { id: 'land', label: 'Terra' }, { id: 'air', label: 'Aria' }, { id: 'sea', label: 'Mare' }]} /><select className="field w-32!" aria-label="Ordine" value={sort} onChange={(e) => setSort(e.target.value as 'state')}><option value="state">Per stato</option><option value="size">Per dimensione</option></select></div>
    {list.length ? <ul className="divide-y divide-line/60">{list.slice(0, 120).map((a) => <ArmyRow key={a.id} a={a} where />)}</ul> : <Empty icon="army">Nessuna armata. Mobilita le prime unità da una città con un ufficio reclutamento.</Empty>}
    {list.length > 120 && <p className="px-3 py-2 text-dim">Mostrate le prime 120 armate su {list.length}.</p>}
  </>;
}
const CATS = Object.keys(CATEGORY) as UnitCategory[];
function Catalog() {
  const me = useGame((s) => s.me), open = useGame((s) => s.openPanel);
  return <>{CATS.map((c) => <section key={c}><h3 className="flex items-center gap-2 border-b border-line bg-raise/60 px-3 py-1.5 text-[1.05rem]"><CategorySymbol category={c} width={22} className="text-dim" />{CATEGORY[c]}</h3>
    <ul className="divide-y divide-line/60">{UNIT_TYPE_IDS.filter((t) => UNITS[t].category === c).map((t) => { const lv = unitLevelOf(me, t); return <li key={t}><button type="button" onClick={() => open('units', `type:${t}`)} className="row-hit flex w-full items-center gap-3 px-3 py-1.5 text-left"><UnitImg type={t} className={cx('w-20 border border-line', !lv && 'opacity-60 grayscale-[0.6]')} /><span className="min-w-0 flex-1"><span className="cond block truncate text-[1.12rem] font-semibold leading-tight">{UNITS[t].name}</span><span className="block truncate text-[0.84rem] text-dim">{unitStats(t, Math.max(1, lv)).model[me?.doctrine ?? 'western']}</span></span><span className={cx('num flex-none', lv ? 'text-amber2' : 'text-faint')}>{lv ? `liv. ${LEVEL[lv]}` : 'da ricercare'}</span></button></li>; })}</ul></section>)}</>;
}
const DOCTRINE: Record<Doctrine, string> = { western: 'Occidentale', european: 'Europea', eastern: 'Orientale' };
const km = (v: number, zero = '–') => (v ? `${num(v)} km` : zero);
function Sheet({ t }: { t: UnitTypeId }) {
  const me = useGame((s) => s.me), mine = unitLevelOf(me, t), u = UNITS[t], [lv, setLv] = useState(Math.max(1, mine)), s = unitStats(t, lv), prev = lv > 1 ? unitStats(t, lv - 1) : null, doc = me?.doctrine ?? 'western';
  const back = () => { const g = useGame.getState(); g.openPanel(g.selectedArmyIds.length ? 'army' : g.selectedCityId ? 'city' : g.selectedProvinceId ? 'province' : 'units'); };
  const top = Math.max(1, ...u.levels.flatMap((l) => [...Object.values(l.attack), ...Object.values(l.defense)] as number[]));
  const tm = Object.entries(u.terrainMod).filter(([k, v]) => v !== undefined && v !== 1 && k in TERRAIN) as [Terrain, number][];
  const stat = (label: string, v: string, up?: boolean) => <div className="flex min-h-7 items-center justify-between gap-2 border-b border-line/60 py-0.5"><span className="text-dim">{label}</span><span className={cx('num text-[1.02rem]', up && 'text-good')}>{v}</span></div>;
  const better = (k: 'hp' | 'speed' | 'range' | 'sight' | 'radar' | 'autonomy') => !!prev && s[k] > prev[k];
  return (
    <Panel label={`Scheda ${u.name}`} title={u.name} width={460} sheet="full" onClose={close} onBack={back} lead={<CategorySymbol category={u.category} width={30} className="text-amber2" />} sub={CATEGORY[u.category]} bodyClass="pb-4"
      tabs={<Tabs value={String(lv)} onChange={(v) => setLv(Number(v))} tabs={u.levels.map((l) => ({ id: String(l.level), label: `Livello ${LEVEL[l.level]}`, icon: me?.techs.includes(unitTechId(t, l.level)) ? 'check' as const : undefined }))} />}
      footer={lv > mine && me && <Btn icon="research" className="w-full" onClick={() => useGame.getState().openPanel('research', unitTechId(t, lv))}>Vai alla ricerca</Btn>}>
      <div className="relative"><UnitImg type={t} className="h-40 w-full max-[479px]:h-36" /><div className="absolute inset-x-0 bottom-0 flex items-end justify-between bg-gradient-to-t from-panel/95 to-transparent px-3 pb-1.5 pt-6"><span className="cond text-[1.25rem] font-semibold leading-tight">{s.model[doc]}</span>{s.stealth && <span className="text-ally">Bassa visibilità radar</span>}</div></div>
      <div className="px-3">
        <p className="pt-2.5 leading-snug text-dim">{u.description}</p>
        <div className="mt-2 grid grid-cols-2 gap-x-5">{stat('Punti ferita', num(s.hp), better('hp'))}{!s.air && stat('Velocità', `${num(s.speed)} km/h`, better('speed'))}{stat('Gittata', km(s.range, 'Contatto'), better('range'))}{stat(u.domain === 'air' ? 'Raggio operativo' : 'Autonomia', km(s.autonomy), better('autonomy'))}{stat('Avvistamento', km(s.sight), better('sight'))}{stat('Radar', km(s.radar, 'Assente'), better('radar'))}</div>
        {s.air && <><H>Volo</H><div className="grid grid-cols-2 gap-px bg-line/60 ring-1 ring-line/60">{([['Velocità di crociera', s.air.cruise, 'Quella normale di trasferimento', prev?.air?.cruise], ['Velocità massima', s.air.max, 'Solo per brevi tratti, consuma di più', prev?.air?.max]] as const).map(([l, v, h, old], i) => <div key={l} className="bg-raise px-2.5 py-2"><div className="text-dim">{l}</div><div className={cx('num text-[1.5rem] leading-tight', i === 0 && 'text-amber2')}>{num(v)} <span className="text-[1rem] text-dim">km/h</span>{old !== undefined && v > old && <span className="ml-1 text-[0.95rem] text-good">+{num(v - old)}</span>}</div><div className="text-[0.82rem] leading-tight text-dim">{h}</div></div>)}</div>
          <div className="mt-1 grid grid-cols-2 gap-x-5">{stat('Con il pieno', km(s.air.rangeKm), !!prev?.air && s.air.rangeKm > prev.air.rangeKm)}{stat('Consumo all’ora', `${dec1(s.air.oilPerHour)} petrolio`)}{stat('Rifornimento', minutes(s.air.refuelMinutes))}{stat('Preparazione', minutes(s.air.prepMinutes))}</div></>}
        {(s.detectsStealth || u.carrierCapable || u.carrierSlots) && <ul className="mt-2 text-dim">{s.detectsStealth && <li className="flex items-center gap-1.5"><Icon name="radar" size={15} />Individua mezzi a bassa visibilità</li>}{u.carrierCapable && <li className="flex items-center gap-1.5"><Icon name="ship" size={15} />Può operare da portaerei</li>}{!!u.carrierSlots && <li className="flex items-center gap-1.5"><Icon name="ship" size={15} />Imbarca fino a {u.carrierSlots} velivoli</li>}</ul>}
        <H>Danno all’ora per unità</H>
        <table className="w-full"><thead><tr className="text-left text-[0.82rem] text-dim"><th className="w-24 font-normal">Bersaglio</th><th className="font-normal">Attacco</th><th className="font-normal">Difesa</th></tr></thead><tbody>{TARGET_CLASSES.map((c) => { const a = s.attack[c] ?? 0, d = s.defense[c] ?? 0; return a + d > 0 && <tr key={c}><td className="py-0.5 text-dim">{TARGET[c]}</td>{([[a, 'bg-hostile'], [d, 'bg-ally']] as const).map(([v, bg]) => <td key={bg} className="py-0.5 pr-3"><span className="flex items-center gap-2"><span className="h-1.5 flex-1 bg-ink"><i className={cx('block h-full', bg)} style={{ width: `${(v / top) * 100}%` }} /></span><span className="num w-7 text-right">{v ? dec1(v) : '–'}</span></span></td>)}</tr>; })}</tbody></table>
        {tm.length > 0 && <><H>Rendimento sul terreno</H><div className="flex flex-wrap gap-1.5">{tm.map(([k, v]) => <span key={k} className="inline-flex items-center gap-1.5 border border-line bg-raise px-2 py-0.5">{TERRAIN[k]}<span className={cx('num', v > 1 ? 'text-good' : 'text-hostile2')}>{v > 1 ? '+' : '−'}{Math.round(Math.abs(v - 1) * 100)}%</span></span>)}</div></>}
        <H>Produzione</H>
        <div className="grid grid-cols-[auto_1fr] items-center gap-x-4 gap-y-1"><span className="text-dim">Costo</span><Cost cost={unitCost(t, lv)} stock={me?.resources} /><span className="text-dim">Al giorno</span><Cost cost={u.upkeep} /><span className="text-dim">Tempo</span><span className="num">{duration(u.buildHours)}</span><span className="text-dim">Richiede</span><span>{BUILDING_IDS.filter((b) => u.requires[b]).map((b) => `${BUILDINGS[b].name} ${LEVEL[u.requires[b]!]}`).join(', ')}{u.coastalOnly && ', città costiera'}</span></div>
        <H>Modelli per dottrina</H>
        <div>{(Object.keys(DOCTRINE) as Doctrine[]).map((d) => <div key={d} className={cx('flex justify-between gap-3 border-b border-line/60 py-1', d === doc && 'text-amber2')}><span className={d === doc ? '' : 'text-dim'}>{DOCTRINE[d]}</span><span className="text-right">{s.model[d]}</span></div>)}</div>
      </div>
    </Panel>
  );
}
