import { memo, useMemo, useState } from 'react';
import type { NationStatic } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { useGame } from '../../game/store.ts';
import { TIER, fold, stamp } from '../lib/format.ts';
import { attitudeOf, relationWith, useAttitude } from '../lib/hooks.ts';
import { sfx } from '../lib/ui.ts';
import { Icon } from '../components/Icon.tsx';
import { Empty, Flag, SearchField, Tabs, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { VirtualList } from '../components/VirtualList.tsx';
import { Opinion, ProposalCard } from './Nation.tsx';
import { AttitudeTag } from './shared.tsx';

type Tab = 'nations' | 'proposals' | 'messages';
type Filter = 'all' | 'war' | 'friends' | 'near';
let last: { filter: Filter; sort: 'opinion' | 'power' } = { filter: 'all', sort: 'power' };
export function DiplomacyPanel() {
  const me = useGame((s) => s.playerNationId), nIn = useGame((s) => s.proposals.reduce((n, p) => n + (p.to === s.playerNationId ? 1 : 0), 0)), mail = useGame((s) => s.messages.reduce((n, m) => n + (m.to === s.playerNationId && !m.read ? 1 : 0), 0)), [tab, setTab] = useState<Tab>(nIn ? 'proposals' : 'nations');
  if (!me) return null;
  return <Panel label="Elenco diplomatico" title="Diplomazia" icon="diplomacy" width={420} sheet="full" onClose={() => useGame.getState().openPanel(null)} bodyClass="pb-3" tabs={<Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'nations', label: 'Nazioni' }, { id: 'proposals', label: 'Proposte', badge: nIn }, { id: 'messages', label: 'Messaggi', badge: mail }]} />}>{tab === 'nations' ? <Nations /> : tab === 'proposals' ? <Proposals /> : <Inbox />}</Panel>;
}
function Nations() {
  const world = useGame((s) => s.world), rel = useGame((s) => s.relations), pubs = useGame((s) => s.nations), me = useGame((s) => s.playerNationId)!, provs = useGame((s) => s.provinceById), views = useGame((s) => s.provinces), [q, setQ] = useState(''), [f, setF] = useState(last);
  const upd = (p: Partial<typeof last>) => { last = { ...f, ...p }; setF(last); };
  const near = useMemo(() => { const s = new Set<string>(); if (f.filter === 'near') for (const v of Object.values(views)) if (v.owner === me) for (const a of provs[v.id]?.adjacent ?? []) { const o = views[a]?.owner; if (o && o !== me) s.add(o); } return s; }, [f.filter, views, provs, me]);
  const list = useMemo(() => {
    const k = fold(q.trim()), st = { playerNationId: me, relations: rel, nations: pubs };
    return (world?.nations ?? []).filter((n) => { if (n.id === me || pubs[n.id]?.alive === false || (k && !fold(n.name).includes(k))) return false; const a = f.filter === 'all' ? null : attitudeOf(st, n.id); return f.filter === 'all' || (f.filter === 'war' ? a === 'war' : f.filter === 'friends' ? a === 'ally' || a === 'coalition' || relationWith(rel, me, n.id).opinion >= 30 : near.has(n.id)); })
      .sort((a, b) => (f.sort === 'opinion' ? relationWith(rel, me, b.id).opinion - relationWith(rel, me, a.id).opinion : (pubs[a.id]?.militaryRank || 999) - (pubs[b.id]?.militaryRank || 999)) || a.tier - b.tier || b.gdp - a.gdp);
  }, [world, rel, pubs, me, q, f, near]);
  return <>
    <div className="sticky top-0 z-10 border-b border-line bg-panel px-3 py-2"><SearchField value={q} onChange={setQ} placeholder="Cerca una nazione" />
      <div className="mt-2 flex gap-2"><select className="field flex-1" aria-label="Filtro" value={f.filter} onChange={(e) => upd({ filter: e.target.value as Filter })}><option value="all">Tutte</option><option value="war">In guerra con te</option><option value="friends">Amiche</option><option value="near">Confinanti</option></select><select className="field flex-1" aria-label="Ordine" value={f.sort} onChange={(e) => upd({ sort: e.target.value as 'opinion' })}><option value="power">Per forza militare</option><option value="opinion">Per opinione</option></select></div></div>
    {list.length ? <VirtualList items={list} height={54} keyOf={(n) => n.id} render={(n) => <NationRow n={n} />} /> : <Empty icon="search">Nessuna nazione corrisponde ai criteri.</Empty>}
  </>;
}
const NationRow = memo(function NationRow({ n }: { n: NationStatic }) {
  const o = useGame((s) => relationWith(s.relations, s.playerNationId, n.id).opinion), tr = useGame(useShallow((s) => relationWith(s.relations, s.playerNationId, n.id).treaties)), att = useAttitude(n.id), rank = useGame((s) => s.nations[n.id]?.militaryRank);
  return <button type="button" onClick={() => { sfx(); useGame.getState().openPanel('nation', n.id); }} className={cx('row-hit flex h-full w-full items-center gap-3 border-b border-line/60 px-3 text-left', att === 'war' && 'bg-hostile/12')}><Flag iso2={n.iso2} w={34} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{n.name}</span><span className="flex items-center gap-2 text-[0.84rem] text-dim">{att === 'neutral' ? TIER[n.tier].name : <AttitudeTag a={att} />}{!!rank && <span className="num">{rank}°</span>}{tr.map((t) => <Icon key={t} name={t} size={15} className="text-ally" />)}</span></span><Opinion v={o} /></button>;
});
function Proposals() {
  const me = useGame((s) => s.playerNationId), all = useGame((s) => s.proposals), a = all.filter((p) => p.to === me), b = all.filter((p) => p.from === me);
  return <div className="px-3 pt-3">{a.map((p) => <ProposalCard key={p.id} p={p} who />)}{b.length > 0 && <><h3 className="pb-1.5 pt-2 text-[1.08rem]">Inviate, in attesa di risposta</h3>{b.map((p) => <ProposalCard key={p.id} p={p} who />)}</>}{!all.length && <Empty icon="diplomacy">Nessuna proposta in sospeso. Apri una nazione per proporre un trattato.</Empty>}</div>;
}
function Inbox() {
  const me = useGame((s) => s.playerNationId), msgs = useGame((s) => s.messages), by = useGame((s) => s.nationById), start = useGame((s) => s.startDate);
  const threads = useMemo(() => { const m = new Map<string, { last: (typeof msgs)[number]; unread: number }>(); for (const x of msgs) { const o = x.from === me ? x.to : x.from, t = m.get(o); m.set(o, { last: x, unread: (t?.unread ?? 0) + (x.to === me && !x.read ? 1 : 0) }); } return [...m].sort((a, b) => b[1].last.tick - a[1].last.tick); }, [msgs, me]);
  return threads.length ? <ul className="divide-y divide-line/60">{threads.map(([id, t]) => <li key={id}><button type="button" onClick={() => { sfx(); useGame.getState().openPanel('nation', id); }} className="row-hit flex w-full items-center gap-3 px-3 py-2 text-left"><Flag iso2={by[id]?.iso2} w={34} /><span className="min-w-0 flex-1"><span className="flex justify-between gap-2"><span className={cx('truncate', t.unread ? 'font-semibold' : 'font-medium')}>{by[id]?.name}</span><span className="num flex-none text-[0.86rem] text-dim">{stamp(start, t.last.tick)}</span></span><span className={cx('block truncate', t.unread ? 'text-text' : 'text-dim')}>{t.last.from === me && 'Tu: '}{t.last.text}</span></span>{t.unread > 0 && <i className="size-2 flex-none rounded-full bg-amber" aria-label="Non letto" />}</button></li>)}</ul> : <Empty icon="message">Nessun messaggio.</Empty>;
}
