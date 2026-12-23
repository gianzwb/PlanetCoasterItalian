import { useEffect, useMemo, useState } from 'react';
import { TARGET_CLASSES, UNITS, haversineKm, unitCost, unitStats, type ArmyView, type ResourceBundle, type Stance, type TargetClass } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { useGame, type MapMode } from '../../game/store.ts';
import { focusOn } from '../lib/camera.ts';
import { LEVEL, STANCE, TARGET, clock, dec1, num, pct, plural, stamp } from '../lib/format.ts';
import { attitudeOf, useAttitude, useLayout, useMyArmies } from '../lib/hooks.ts';
import { unitLevelOf } from '../lib/rules.ts';
import { ask } from '../lib/ui.ts';
import { CategorySymbol, Icon, type IconName } from '../components/Icon.tsx';
import { Bar, Btn, Cost, Flag, H, IconBtn, NationTag, Row, Segmented, Stepper, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { AttitudeTag, armyStatus } from './shared.tsx';

export function ArmyPanel() {
  const list = useGame(useShallow((s) => s.selectedArmyIds.map((id) => s.armies[id]).filter((a): a is ArmyView => !!a))), me = useGame((s) => s.playerNationId);
  if (!list.length) return null;
  const mine = list.filter((a) => a.owner === me);
  return mine.length ? <Own list={mine} /> : <Foreign a={list[0]!} />;
}
type Act = { id: string; label: string; icon: IconName; on?: boolean; off?: string | false; run(): void; tone?: 'danger' };
export function orderActions(list: ArmyView[]): { move: boolean; patrol: boolean; stop: boolean; back: boolean } {
  return { move: list.length > 0, patrol: list.length > 0 && list.every((a) => a.domain !== 'land'), stop: list.some((a) => a.motion || a.order.kind !== 'idle'), back: list.some((a) => a.domain === 'air' && a.airborne) };
}
function Orders({ list, split, onSplit }: { list: ArmyView[]; split: boolean; onSplit(): void }) {
  const mode = useGame((s) => s.mapMode), cmd = useGame((s) => s.command), setMode = useGame((s) => s.setMapMode), all = useMyArmies(), ids = list.map((a) => a.id), can = orderActions(list), a = list[0]!;
  const toggle = (m: MapMode) => () => { if (split) onSplit(); setMode(mode === m ? 'select' : m); };
  // con una sola armata, «Unisci» prende le compagne ferme nello stesso posto
  const near = useMemo(() => all.filter((x) => x.domain === a.domain && !x.motion && !x.inBattle && (ids.includes(x.id) || (!!a.provinceId && x.provinceId === a.provinceId && haversineKm(x.pos, a.pos) < 60))), [all, a, ids.join()]);
  const group = list.length > 1 ? ids : near.map((x) => x.id);
  const acts: Act[] = [
    { id: 'move', label: 'Muovi', icon: 'move', on: mode === 'move', run: toggle('move') }, { id: 'attack', label: 'Attacca', icon: 'attack', on: mode === 'attack', run: toggle('attack'), tone: 'danger' },
    ...(can.patrol ? [{ id: 'patrol', label: 'Pattuglia', icon: 'patrol' as const, on: mode === 'patrol', run: toggle('patrol') }] : []),
    { id: 'stop', label: 'Ferma', icon: 'stop', off: !can.stop && 'Già ferma', run: () => void cmd({ type: 'stop', armyIds: ids }) },
    ...(a.domain === 'air' ? [{ id: 'back', label: 'Rientra', icon: 'returnBase' as const, off: !can.back && 'Già alla base', run: () => void cmd({ type: 'returnToBase', armyIds: ids }) }] : []),
    ...(list.length === 1 ? [{ id: 'split', label: 'Dividi', icon: 'split' as const, on: split && mode === 'select', off: a.size < 2 && 'Serve più di una unità', run: () => { if (mode !== 'select') setMode('select'); onSplit(); } }] : []),
    { id: 'merge', label: 'Unisci', icon: 'merge', off: group.length < 2 && 'Nessun’altra armata ferma qui', run: () => void cmd({ type: 'merge', armyIds: group }).then((r) => { if (r.ok) { const s = useGame.getState(), left = group.filter((x) => s.armies[x]); if (left.length) s.selectArmies([left[0]!]); } }) },
  ];
  return (
    <div className="grid flex-none border-b border-line bg-ink/40" style={{ gridTemplateColumns: `repeat(${acts.length}, minmax(0, 1fr))` }} role="toolbar" aria-label="Ordini">
      {acts.map((x) => <button key={x.id} type="button" data-testid={`order-${x.id}`} aria-pressed={x.on} disabled={!!x.off} title={x.off || x.label} onClick={() => { x.run(); }} className={cx('flex min-h-13 flex-col items-center justify-center gap-1 border-r border-line/60 last:border-0 disabled:opacity-35', x.on ? (x.tone ? 'bg-hostile text-white' : 'bg-amber text-[#1b1303]') : x.tone ? 'text-hostile2 hover:bg-white/5' : 'text-text hover:bg-white/5')}><Icon name={x.icon} size={20} /><span className="cond text-[0.92rem] font-semibold leading-none">{x.label}</span></button>)}
    </div>
  );
}
const speedOf = (a: ArmyView): number => (a.motion?.speed ?? (a.units.length ? Math.min(...a.units.map((u) => unitStats(u.type, u.level).speed)) : 0));
function Own({ list }: { list: ArmyView[] }) {
  const layout = useLayout(), color = useGame((s) => s.nationById[s.playerNationId ?? '']?.color), iso = useGame((s) => s.nationById[s.playerNationId ?? '']?.iso2), mode = useGame((s) => s.mapMode), start = useGame((s) => s.startDate), tick = useGame((s) => s.tick), cmd = useGame((s) => s.command), me = useGame((s) => s.me);
  const a = list[0]!, one = list.length === 1, [split, setSplit] = useState(false), [name, setName] = useState<string | null>(null);
  const place = useGame((s) => (a.provinceId ? s.provinceById[a.provinceId]?.cityName : undefined)), base = useGame((s) => (a.base?.provinceId ? s.provinceById[a.base.provinceId]?.cityName : a.base?.carrierId ? s.armies[a.base.carrierId]?.name : undefined));
  useEffect(() => { setSplit(false); setName(null); }, [a.id]);
  const ordering = useGame((s) => s.mapMode !== 'select');
  useEffect(() => { if (ordering) setSplit(false); }, [ordering]); // anche quando l'ordine parte da tastiera
  const upgrade = useMemo(() => { const total: ResourceBundle = {}; let n = 0; for (const u of a.units) { const to = unitLevelOf(me, u.type); if (to <= u.level) continue; n += u.count; const c = unitCost(u.type, to); for (const k in c) if (k !== 'manpower') total[k as 'money'] = (total[k as 'money'] ?? 0) + Math.round(c[k as 'money']! * 0.3 * (to - u.level) * u.count); } return n ? total : null; }, [a.units, me]);
  // durante un ordine su telefono la mappa deve restare libera
  if (mode !== 'select' && layout !== 'desktop') return null;
  const st = armyStatus(a), stances = new Set(list.map((x) => x.stance)), size = list.reduce((n, x) => n + x.size, 0), hp = list.reduce((n, x) => n + x.hp * x.size, 0) / Math.max(1, size);
  const disband = async () => { if (await ask({ title: `Sciogliere ${a.name}?`, body: `${plural(a.size, 'unità verrà eliminata', 'unità verranno eliminate')} in modo definitivo.`, confirm: 'Sciogli', danger: true })) void cmd({ type: 'disband', armyId: a.id }); };
  return (
    <Panel label={one ? `armata ${a.id}` : 'selezione multipla'} side="right" sheet="peek" accent={color} lead={<Flag iso2={iso} w={32} />} onClose={() => useGame.getState().clearSelection()} bodyClass="pb-3"
      title={name !== null ? <form onSubmit={(e) => { e.preventDefault(); if (name.trim()) void cmd({ type: 'renameArmy', armyId: a.id, name: name.trim() }); setName(null); }}><input autoFocus className="field min-h-8! font-cond text-lg" maxLength={40} value={name} onChange={(e) => setName(e.target.value)} onBlur={() => setName(null)} aria-label="Nuovo nome" /></form> : one ? a.name : `${list.length} armate selezionate`}
      sub={name === null && (one ? <span><span className={st.tone}>{st.text}</span>{a.motion ? <> · arrivo {a.motion.arrivalTick - tick < 720 ? clock(start, a.motion.arrivalTick) : stamp(start, a.motion.arrivalTick)}</> : place ? ` · ${place}` : a.domain === 'sea' ? ' · in mare aperto' : ''}</span> : `${plural(size, 'unità', 'unità')} in totale`)}
      actions={one && <>{name === null && <IconBtn icon="rename" label="Rinomina" size={17} onClick={() => setName(a.name)} />}<IconBtn icon="target" label="Centra sulla mappa" onClick={() => focusOn(a.pos, 6)} /></>}
      tabs={<Orders list={list} split={split} onSplit={() => setSplit(!split)} />}>
      {one ? (split ? <Split a={a} done={() => setSplit(false)} /> : <>
        <div className="grid grid-cols-4 divide-x divide-line/70 border-b border-line/70 text-center">
          {([['heart', pct(a.hp * 100), 'Efficienza'], ['unit', num(a.size), 'Unità'], ['speed', `${num(speedOf(a))}`, 'km/h'], a.domain === 'air' ? ['range', num(a.autonomy), 'Raggio km'] : ['range', a.range ? num(a.range) : 'Contatto', a.range ? 'Gittata km' : 'Tiro']] as const).map(([, v, l]) => <div key={l} className="px-1 py-1.5"><div className="num text-[1.15rem] leading-none">{v}</div><div className="mt-1 text-[0.78rem] leading-none text-dim">{l}</div></div>)}
        </div>
        <Stacks a={a} />
        <div className="px-3">
          {a.inBattle && <BattleInfo a={a} />}
          <H>Atteggiamento</H><Stances value={stances.size === 1 ? a.stance : null} ids={[a.id]} />
          {base && <Row label="Base" className="mt-2"><span className="font-sans font-medium">{base}</span></Row>}
          {a.embarked && <p className="mt-2 text-ally">Truppe imbarcate: vulnerabili alle navi finché non sbarcano.</p>}
          <Power a={a} />
          <div className="mt-3 grid grid-cols-2 gap-2">
            <Btn icon="upgrade" disabled={!upgrade || !!a.motion || a.inBattle} title={!upgrade ? 'Unità già al livello più recente' : a.motion ? 'L’armata deve essere ferma in una base' : undefined} onClick={() => void cmd({ type: 'upgradeUnits', armyId: a.id })}>Ammoderna</Btn><Btn icon="disband" className="text-hostile2!" onClick={() => void disband()}>Sciogli</Btn>
          </div>
          {upgrade && <div className="mt-1.5 flex items-center gap-2 text-dim">Ammodernamento: <Cost cost={upgrade} stock={me?.resources} /></div>}
        </div>
      </>) : <div className="px-3">
        <ul className="-mx-3 divide-y divide-line/60">{list.map((x) => <li key={x.id} className="flex items-center gap-2.5 py-1.5 pl-3 pr-1">{x.leadUnit && <UnitImg type={x.leadUnit} className="w-14 border border-line" />}<button type="button" className="min-w-0 flex-1 text-left hover:text-amber2" onClick={() => { useGame.getState().selectArmies([x.id]); }}><span className="block truncate font-medium">{x.name}</span><span className={cx('text-[0.84rem]', armyStatus(x).tone)}>{armyStatus(x).text}</span></button><span className="num text-lg">{x.size}</span><Bar value={x.hp} tone="auto" className="w-10" /><IconBtn icon="close" size={15} label={`Togli ${x.name} dalla selezione`} onClick={() => useGame.getState().selectArmies(list.filter((y) => y.id !== x.id).map((y) => y.id))} /></li>)}</ul>
        <Row label="Efficienza media">{pct(hp * 100)}</Row><H>Atteggiamento</H><Stances value={stances.size === 1 ? a.stance : null} ids={list.map((x) => x.id)} />
      </div>}
    </Panel>
  );
}
function Stances({ value, ids }: { value: Stance | null; ids: string[] }) {
  const cmd = useGame((s) => s.command);
  return <><Segmented label="Atteggiamento" value={value ?? ('' as Stance)} onChange={(stance) => void cmd({ type: 'stance', armyIds: ids, stance })} options={(Object.keys(STANCE) as Stance[]).map((s) => ({ id: s, label: STANCE[s].name, title: STANCE[s].hint }))} /><p className="mt-1 text-[0.84rem] text-dim">{value ? STANCE[value].hint : 'Le armate selezionate hanno atteggiamenti diversi.'}</p></>;
}
export function Stacks({ a }: { a: ArmyView }) {
  const open = useGame((s) => s.openPanel), doc = useGame((s) => s.me?.doctrine ?? 'western'), mine = useGame((s) => s.playerNationId === a.owner);
  return <ul className="divide-y divide-line/60 border-b border-line/60">{a.units.map((u) => { const s = unitStats(u.type, u.level), d = UNITS[u.type], hp = u.hp / Math.max(1, u.count * s.hp);
    return <li key={u.id}><button type="button" onClick={() => { open('units', `type:${u.type}`); }} className="row-hit flex w-full items-center gap-2.5 px-3 py-1.5 text-left"><UnitImg type={u.type} className="w-19 border border-line" /><span className="min-w-0 flex-1"><span className="cond block truncate text-[1.1rem] font-semibold leading-tight">{d.name}</span><span className="flex items-center gap-1.5 text-[0.84rem] text-dim"><CategorySymbol category={d.category} width={18} /><span className="truncate">{mine ? s.model[doc] : `Livello ${LEVEL[u.level]}`}</span></span><span className="mt-1 flex items-center gap-2"><Bar value={hp} tone="auto" className="flex-1" label="Punti ferita" /><span className="num w-20 text-right text-[0.88rem] leading-none text-dim">{num(u.hp)}/{num(u.count * s.hp)}</span></span></span><span className="flex w-9 flex-none flex-col items-end leading-none"><span className="num text-2xl leading-none">{u.count}</span><span className="num mt-1 text-[0.86rem] text-amber2">liv. {LEVEL[u.level]}</span></span></button></li>; })}</ul>;
}
function Power({ a }: { a: ArmyView }) {
  const rows = useMemo(() => TARGET_CLASSES.map((c) => { let at = 0, df = 0; for (const u of a.units) { const s = unitStats(u.type, u.level), k = u.hp / s.hp; at += (s.attack[c] ?? 0) * k; df += (s.defense[c] ?? 0) * k; } return [c, at, df] as [TargetClass, number, number]; }).filter(([, x, y]) => x + y > 0), [a.units]);
  if (!rows.length) return null;
  const top = Math.max(...rows.flatMap(([, x, y]) => [x, y]));
  return <><H right={<span className="flex gap-3 text-[0.82rem] text-dim"><span className="flex items-center gap-1"><i className="size-2 bg-hostile" />Attacco</span><span className="flex items-center gap-1"><i className="size-2 bg-ally" />Difesa</span></span>}>Danno all’ora contro</H>
    <div className="grid grid-cols-[5.6rem_1fr_2.6rem_1fr_2.6rem] items-center gap-x-2 gap-y-1">{rows.map(([c, x, y]) => <div key={c} className="contents"><span className="text-dim">{TARGET[c]}</span><Bar value={x / top} tone="hostile" className="h-1" /><span className="num">{dec1(x)}</span><Bar value={y / top} tone="ally" className="h-1" /><span className="num">{dec1(y)}</span></div>)}</div></>;
}
function Split({ a, done }: { a: ArmyView; done(): void }) {
  const cmd = useGame((s) => s.command), [take, setTake] = useState<Record<string, number>>({}), n = Object.values(take).reduce((x, y) => x + y, 0), ok = n > 0 && n < a.size;
  return <div className="px-3"><p className="py-2 text-dim">Scegli le unità da staccare in una nuova armata.</p>
    <ul className="-mx-3 divide-y divide-line/60 border-y border-line/60">{a.units.map((u) => <li key={u.id} className="flex items-center gap-2.5 px-3 py-1.5"><UnitImg type={u.type} className="w-14 border border-line" /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{UNITS[u.type].name}</span><span className="text-[0.84rem] text-dim">{u.count} disponibili, liv. {LEVEL[u.level]}</span></span><Stepper label={`Quantità di ${UNITS[u.type].name}`} value={take[u.id] ?? 0} max={u.count} onChange={(v) => setTake({ ...take, [u.id]: v })} /></li>)}</ul>
    <div className="mt-3 flex gap-2"><Btn className="flex-1" onClick={done}>Annulla</Btn><Btn variant="primary" icon="split" className="flex-1" disabled={!ok} onClick={() => void cmd({ type: 'split', armyId: a.id, take: Object.entries(take).filter(([, c]) => c > 0).map(([stackId, count]) => ({ stackId, count })) }).then((r) => { if (r.ok) done(); })}>{n ? `Stacca ${n}` : 'Dividi'}</Btn></div></div>;
}
function BattleInfo({ a }: { a: ArmyView }) {
  const b = useGame((s) => s.battles.find((x) => x.attackers.includes(a.id) || x.defenders.includes(a.id))), armies = useGame((s) => s.armies), query = useGame((s) => s.query), [odds, setOdds] = useState<{ win: number; mine: number; foe: number } | null>(null);
  const foes = b ? (b.attackers.includes(a.id) ? b.defenders : b.attackers) : [], foe = foes.map((id) => armies[id]).find((x) => x);
  useEffect(() => { let on = true; const f = () => { if (foe) void query({ type: 'previewBattle', armyIds: [a.id], targetId: foe.id }).then((r) => { if (on && r.ok) setOdds({ win: r.winChance, mine: r.attackerLoss, foe: r.defenderLoss }); }); }; f(); const i = setInterval(f, 3000); return () => { on = false; clearInterval(i); }; }, [a.id, foe?.id, query]);
  if (!b) return null;
  return <><H>Battaglia</H><div className="border border-hostile/50 bg-hostile/10 p-2">{foe && <div className="flex items-center gap-2"><span className="text-dim">Avversario</span><NationTag id={foe.owner} /><span className="num ml-auto">{foe.size || '?'} unità</span></div>}{odds && <><div className="mt-2 flex justify-between"><span className="text-dim">Probabilità di vittoria</span><span className="num text-lg">{pct(odds.win * 100)}</span></div><Bar value={odds.win} tone="auto" className="mt-0.5" /><div className="mt-1.5 flex justify-between text-[0.84rem] text-dim"><span>Perdite previste: tue {pct(odds.mine * 100)}</span><span>nemiche {pct(odds.foe * 100)}</span></div></>}</div></>;
}
function Foreign({ a }: { a: ArmyView }) {
  const n = useGame((s) => s.nationById[a.owner]), att = useAttitude(a.owner), place = useGame((s) => (a.provinceId ? s.provinceById[a.provinceId]?.cityName : undefined)), st = armyStatus(a), cmd = useGame((s) => s.command);
  const all = useMyArmies(), near = useMemo(() => all.filter((x) => !x.inBattle && x.size).map((x) => ({ x, km: haversineKm(x.pos, a.pos) })).sort((p, q) => p.km - q.km).slice(0, 3), [all, a.pos]);
  const attack = async (id: string) => {
    const s = useGame.getState();
    if (attitudeOf(s, a.owner) !== 'war') { if (!(await ask({ title: `Dichiarare guerra? ${n?.name ?? ''}`, body: 'Attaccare quest’armata significa entrare in guerra. Gli accordi in vigore decadono.', confirm: 'Dichiara guerra', danger: true }))) return; if (!(await cmd({ type: 'declareWar', target: a.owner })).ok) return; }
    void cmd({ type: 'attack', armyIds: [id], target: { armyId: a.id } });
  };
  return (
    <Panel label={`armata ${a.id}`} side="right" sheet="half" accent={att === 'war' ? 'var(--color-hostile)' : n?.color} lead={<Flag iso2={n?.iso2} w={32} />} onClose={() => useGame.getState().clearSelection()} title={a.intel === 'full' ? a.name : 'Contatto radar'} sub={<><span className={st.tone}>{st.text}</span>{place && ` · ${place}`}</>} bodyClass="pb-4" actions={<IconBtn icon="target" label="Centra sulla mappa" onClick={() => focusOn(a.pos, 6)} />}>
      <div className="px-3"><Row label="Nazione"><span className="flex items-center gap-2 font-sans font-medium"><NationTag id={a.owner} /><AttitudeTag a={att} /></span></Row><Row label="Consistenza">{a.size ? plural(a.size, 'unità', 'unità') : 'Sconosciuta'}</Row>{a.intel === 'full' && <Row label="Efficienza"><span className="flex items-center gap-2"><Bar value={a.hp} tone="auto" className="w-24" />{pct(a.hp * 100)}</span></Row>}</div>
      {a.intel === 'full' ? <Stacks a={a} /> : <p className="px-3 py-3 text-dim">Il radar segnala la presenza ma non la composizione. Avvicina un’unità da ricognizione per identificarla.</p>}
      {near.length > 0 && att !== 'coalition' && <div className="px-3"><H>Le tue forze più vicine</H><ul className="-mx-3">{near.map(({ x, km }) => <li key={x.id} className="flex items-center gap-2.5 px-3 py-1">{x.leadUnit && <UnitImg type={x.leadUnit} className="w-12 border border-line" />}<span className="min-w-0 flex-1"><span className="block truncate font-medium">{x.name}</span><span className="num text-dim">{num(km)} km, {x.size} unità</span></span><Btn icon="attack" className="text-hostile2!" onClick={() => void attack(x.id)}>Attacca</Btn></li>)}</ul></div>}
    </Panel>
  );
}
