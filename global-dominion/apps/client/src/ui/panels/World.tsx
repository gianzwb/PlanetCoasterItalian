import { useMemo, useState } from 'react';
import type { GameEvent, NationId, NewsArticle } from '@gd/shared';
import { useGame, type PanelId } from '../../game/store.ts';
import { writeSave } from '../../game/saves.ts';
import { focusOn } from '../lib/camera.ts';
import { dateLong, num, plural, stamp } from '../lib/format.ts';
import { useAttitude } from '../lib/hooks.ts';
import { ask, useUi } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Bar, Btn, Empty, Flag, H, IconBtn, NationTag, Row, Segmented, Tabs, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { VirtualList } from '../components/VirtualList.tsx';
import { AttitudeTag } from './shared.tsx';

const close = () => useGame.getState().openPanel(null), toMore = () => useGame.getState().openPanel('more');

/* ───────── Altro ───────── */
const MORE: { id: PanelId; label: string; hint: string; icon: IconName }[] = [
  { id: 'units', label: 'Esercito', hint: 'Armate e schede delle unità', icon: 'army' }, { id: 'routes', label: 'Rotte salvate', hint: 'Percorsi a tappe da riusare', icon: 'route' }, { id: 'nation', label: 'La tua nazione', hint: 'Bilancio, morale, guerre in corso', icon: 'capital' }, { id: 'news', label: 'Giornale', hint: 'Le notizie dal mondo, ogni giorno', icon: 'news' },
  { id: 'coalition', label: 'Coalizione', hint: 'Alleati e inviti', icon: 'coalition' }, { id: 'ranking', label: 'Classifica', hint: 'Punti vittoria e forza militare', icon: 'ranking' }, { id: 'events', label: 'Eventi', hint: 'Registro di ciò che è accaduto', icon: 'events' },
  { id: 'saves', label: 'Salvataggi', hint: 'Salva o riprendi una partita', icon: 'saves' }, { id: 'settings', label: 'Impostazioni', hint: 'Audio, mappa, interfaccia, notifiche', icon: 'settings' }, { id: 'help', label: 'Guida', hint: 'Primi passi e comandi', icon: 'help' },
];
export function MorePanel() {
  const exit = async () => {
    if (!(await ask({ title: 'Uscire dalla partita?', body: 'La partita viene salvata: la ritrovi con «Continua» nel menu iniziale.', confirm: 'Salva ed esci', cancel: 'Resta' }))) return;
    const g = useGame.getState();
    try { if (!g.outcome) { const s = await g.requestSave('All’uscita', true); await writeSave({ ...s, meta: { ...s.meta, id: 'auto-uscita', auto: true } }); } }
    catch (e) { if (!(await ask({ title: 'Salvataggio non riuscito', body: `${e instanceof Error ? e.message : ''} Uscire comunque?`.trim(), confirm: 'Esci senza salvare', cancel: 'Resta', danger: true }))) return; }
    useUi.getState().setMenu('title'); g.exitToMenu();
  };
  return <Panel label="Altro" title="Altro" icon="more" width={340} sheet="full" onClose={close} bodyClass="">
    <ul className="divide-y divide-line/60">{MORE.map((m) => <li key={m.id}><button type="button" data-testid={`nav-${m.id}`} onClick={() => useGame.getState().openPanel(m.id)} className="row-hit flex min-h-13 w-full items-center gap-3.5 px-4 py-1.5 text-left"><Icon name={m.icon} size={23} className="text-amber2" /><span className="min-w-0 flex-1"><span className="cond block text-[1.15rem] font-semibold leading-tight">{m.label}</span><span className="block truncate text-[0.84rem] text-dim">{m.hint}</span></span><Icon name="forward" size={16} className="text-faint" /></button></li>)}
      <li><button type="button" data-testid="exit-menu" onClick={() => void exit()} className="row-hit flex min-h-13 w-full items-center gap-3.5 px-4 text-left text-hostile2"><Icon name="exit" size={23} /><span className="cond text-[1.15rem] font-semibold">Esci al menu</span></button></li></ul>
  </Panel>;
}

/* ───────── Giornale ───────── */
const SECTION: Record<NewsArticle['category'], string> = { war: 'Dal fronte', diplomacy: 'Diplomazia', economy: 'Economia', science: 'Scienza e tecnica', world: 'Dal mondo' };
const PHOTO: Record<NewsArticle['category'], readonly ('mbt' | 'mlrs' | 'destroyer' | 'multirole' | 'ifv' | 'transport_ship' | 'awacs' | 'stealth_fighter')[]> = { war: ['mbt', 'mlrs', 'multirole', 'ifv', 'destroyer'], diplomacy: ['awacs'], economy: ['transport_ship'], science: ['stealth_fighter'], world: ['transport_ship'] };
export function NewsPanel() {
  const news = useGame((s) => s.news), arg = useGame((s) => s.panelArg), start = useGame((s) => s.startDate), wanted = arg ? news.findIndex((n) => n.day === Number(arg)) : -1, [at, setAt] = useState<number | null>(wanted >= 0 ? wanted : null), i = Math.min(at ?? news.length - 1, news.length - 1), issue = news[i];
  return (
    <Panel label="Giornale" title="Giornale" icon="news" width={760} sheet="full" onClose={close} onBack={toMore} bodyClass={issue ? 'paper' : ''} sub={issue ? `Edizione del giorno ${issue.day}` : undefined}
      actions={issue && <><IconBtn icon="back" label="Edizione precedente" disabled={i <= 0} className="disabled:opacity-30" onClick={() => setAt(i - 1)} /><IconBtn icon="forward" label="Edizione successiva" disabled={i >= news.length - 1} className="disabled:opacity-30" onClick={() => setAt(i + 1)} /></>}>
      {issue ? <Front key={issue.day} issue={issue} date={dateLong(start, (issue.day - 1) * 720)} /> : <Empty icon="news">La prima edizione esce alla fine del primo giorno di gioco.</Empty>}
    </Panel>
  );
}
function Front({ issue, date }: { issue: { day: number; headline: string; articles: NewsArticle[] }; date: string }) {
  const [lead, ...rest] = issue.articles, by = useGame((s) => s.provinceById);
  if (!lead) return null;
  const photo = PHOTO[lead.category][issue.day % PHOTO[lead.category].length]!;
  const go = (a: NewsArticle) => { const p = a.provinceId ? by[a.provinceId] : undefined; if (p) { focusOn(p.center, 5.5); useGame.getState().selectProvince(p.id); } };
  const Where = ({ a }: { a: NewsArticle }) => (a.provinceId && by[a.provinceId] ? <button type="button" onClick={() => go(a)} className="font-news mt-1 text-[0.95rem] italic underline decoration-black/40 underline-offset-2 hover:decoration-black">Mostra {by[a.provinceId]!.cityName} sulla mappa</button> : null);
  const Flags = ({ ids }: { ids: NationId[] }) => <span className="inline-flex gap-1">{ids.slice(0, 4).map((n) => <PaperFlag key={n} id={n} />)}</span>;
  return (
    <article className="font-news px-4 pb-8 pt-4 text-[#1d1a15] select-text sm:px-7">
      <header className="border-b-[3px] border-double border-[#1d1a15] pb-2 text-center"><div className="text-[2.1rem] font-bold leading-none sm:text-[3.1rem]">Corriere Globale</div><div className="mt-2 flex justify-between border-t border-[#1d1a15]/60 pt-1 text-[0.92rem] italic"><span>N. {issue.day}</span><span>{date}</span><span className="max-[479px]:hidden">Edizione della sera</span></div></header>
      <section className="border-b border-[#1d1a15]/60 py-4">
        <div className="text-center"><div className="mb-1.5 flex items-center justify-center gap-2 text-[0.95rem] italic">{SECTION[lead.category]}<Flags ids={lead.nations} /></div><h2 className="font-news! mx-auto max-w-[38rem] text-[1.95rem] font-bold! leading-[1.08] text-balance sm:text-[2.6rem]">{lead.title}</h2></div>
        <div className="mt-3 sm:grid sm:grid-cols-[1.25fr_1fr] sm:gap-5"><div className="overflow-hidden border border-[#1d1a15]/70 bg-[#c9bfa9]"><img src={new URL(`units/cards/${photo}.webp`, document.baseURI).href} alt="" className="mx-auto h-44 object-contain contrast-125 grayscale sm:h-52" style={{ mixBlendMode: 'multiply' }} /></div><div className="mt-3 text-[1.1rem] leading-[1.42] sm:mt-0"><p className="first-letter:float-left first-letter:mr-1.5 first-letter:text-[3.1rem] first-letter:font-bold first-letter:leading-[0.82]">{lead.body}</p><Where a={lead} /></div></div>
      </section>
      <section className="gap-6 pt-3 sm:columns-2" style={{ columnRule: '1px solid rgb(29 26 21 / 0.35)' }}>{rest.map((a, k) => <div key={k} className="mb-3 break-inside-avoid border-b border-[#1d1a15]/30 pb-3"><div className="flex items-center justify-between text-[0.9rem] italic text-[#5a5145]"><span>{SECTION[a.category]}</span><Flags ids={a.nations} /></div><h3 className="font-news! mt-0.5 text-[1.32rem] font-bold! leading-[1.15]">{a.title}</h3><p className="mt-1 text-[1.02rem] leading-[1.4]">{a.body}</p><Where a={a} /></div>)}</section>
    </article>
  );
}
function PaperFlag({ id }: { id: NationId }) { const n = useGame((s) => s.nationById[id]); return n ? <span title={n.name} className="sepia-[0.35]"><Flag iso2={n.iso2} w={20} /></span> : null; }

/* ───────── Eventi ───────── */
const SEV: Record<GameEvent['severity'], string> = { info: 'bg-ally', good: 'bg-good', warning: 'bg-amber', danger: 'bg-hostile' };
export function EventsPanel() {
  const events = useGame((s) => s.events), me = useGame((s) => s.playerNationId), start = useGame((s) => s.startDate), by = useGame((s) => s.provinceById), [f, setF] = useState<'mine' | 'war' | 'all'>('mine');
  const list = useMemo(() => events.filter((e) => f === 'all' || (f === 'mine' ? !!me && e.audience.includes(me) : e.severity === 'danger' || e.type === 'provinceCaptured' || e.type === 'peaceSigned')).reverse(), [events, f, me]);
  const go = (e: GameEvent) => { const g = useGame.getState(), city = typeof e.data?.cityId === 'string' ? g.cityById[e.data.cityId] : undefined; if (city) { focusOn(city.pos, 6.5); g.selectCity(city.id); return; } const pos = e.pos ?? (e.provinceId ? by[e.provinceId]?.center : undefined); if (e.type === 'newspaper') useGame.getState().openPanel('news'); else if ((e.type === 'messageReceived' || e.type === 'proposalReceived') && e.data?.from) useGame.getState().openPanel('nation', String(e.data.from)); else if (e.type === 'researchCompleted') useGame.getState().openPanel('research'); else if (pos) focusOn(pos, 5.5); };
  return (
    <Panel label="Eventi" title="Eventi" icon="events" width={420} sheet="full" onClose={close} onBack={toMore} bodyClass="pb-3" tabs={<div className="flex-none border-b border-line p-2"><Segmented label="Filtro" value={f} onChange={setF} options={[{ id: 'mine', label: 'La tua nazione' }, { id: 'war', label: 'Guerre' }, { id: 'all', label: 'Tutti' }]} /></div>}>
      {list.length ? <ul className="divide-y divide-line/60">{list.slice(0, 120).map((e) => <li key={e.id}><button type="button" onClick={() => go(e)} className="row-hit flex w-full gap-3 px-3 py-2 text-left"><i className={cx('mt-1.5 h-4 w-1 flex-none', SEV[e.severity])} /><span className="min-w-0 flex-1"><span className="block font-medium leading-snug">{e.title}</span>{e.body && <span className="line-clamp-2 block leading-snug text-dim">{e.body}</span>}</span><span className="num flex-none text-[0.88rem] text-dim">{stamp(start, e.tick)}</span></button></li>)}</ul> : <Empty icon="events">Ancora nessun evento da segnalare.</Empty>}
    </Panel>
  );
}

/* ───────── Classifica ───────── */
export function RankingPanel() {
  const world = useGame((s) => s.world), nations = useGame((s) => s.nations), coalitions = useGame((s) => s.coalitions), me = useGame((s) => s.playerNationId), goal = useGame((s) => s.settings?.victoryGoal ?? 1), [tab, setTab] = useState<'nations' | 'coalitions'>('nations');
  const list = useMemo(() => (world?.nations ?? []).map((n) => ({ n, p: nations[n.id] })).filter((x) => x.p?.alive).sort((a, b) => b.p!.victoryPoints - a.p!.victoryPoints || a.n.tier - b.n.tier), [world, nations]);
  const groups = useMemo(() => Object.values(coalitions).map((c) => ({ c, vp: c.members.reduce((n, m) => n + (nations[m]?.victoryPoints ?? 0), 0) })).sort((a, b) => b.vp - a.vp), [coalitions, nations]), max = Math.max(1, list[0]?.p?.victoryPoints ?? 1), mine = list.findIndex((x) => x.n.id === me);
  return (
    <Panel label="Classifica" title="Classifica" icon="ranking" width={420} sheet="full" onClose={close} onBack={toMore} bodyClass="pb-3" sub={`Traguardo ${num(goal)} punti, coalizioni ${num(goal * 1.3)}`}
      tabs={<><Tabs value={tab} onChange={setTab} tabs={[{ id: 'nations', label: 'Nazioni' }, { id: 'coalitions', label: 'Coalizioni' }]} />{tab === 'nations' && mine >= 0 && <div className="flex-none border-b-2 border-line2 bg-amber/12"><RankRow i={mine} id={me!} max={max} /></div>}</>}>
      {tab === 'nations' ? <VirtualList items={list} height={46} keyOf={(x) => x.n.id} render={(x, i) => <RankRow i={i} id={x.n.id} max={max} />} />
        : groups.length ? <ul className="divide-y divide-line/60">{groups.map(({ c, vp }, i) => <li key={c.id} className={cx('px-3 py-2', me && c.members.includes(me) && 'bg-amber/12')}><div className="flex items-center gap-3"><span className="num w-6 text-right text-dim">{i + 1}</span><i className="h-5 w-1.5" style={{ background: c.color }} /><span className="min-w-0 flex-1 truncate font-medium">{c.name}</span><span className="num text-lg">{num(vp)}</span></div><div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 pl-9 text-dim">{c.members.map((m) => <NationTag key={m} id={m} />)}</div></li>)}</ul> : <Empty icon="coalition">Nessuna coalizione è ancora nata.</Empty>}
    </Panel>
  );
}
function RankRow({ i, id, max }: { i: number; id: NationId; max: number }) {
  const n = useGame((s) => s.nationById[id]), p = useGame((s) => s.nations[id]), att = useAttitude(id);
  return <button type="button" onClick={() => useGame.getState().openPanel('nation', id)} className="row-hit flex h-[46px] w-full items-center gap-3 border-b border-line/60 px-3 text-left"><span className="num w-7 text-right text-dim">{i + 1}</span><Flag iso2={n?.iso2} w={28} /><span className="min-w-0 flex-1"><span className="flex items-center gap-2"><span className="truncate font-medium">{n?.name}</span>{att !== 'neutral' && <AttitudeTag a={att} />}</span><span className="block text-[0.82rem] leading-tight text-dim">{plural(p?.provinceCount ?? 0, 'provincia', 'province')}{p?.militaryRank ? `, forza ${p.militaryRank}°` : ''}</span></span><Bar value={(p?.victoryPoints ?? 0) / max} className="w-16" label="Punti vittoria" /><span className="num w-11 text-right text-[1.08rem]">{num(p?.victoryPoints ?? 0)}</span></button>;
}

/* ───────── Coalizione ───────── */
export function CoalitionPanel() {
  const me = useGame((s) => s.playerNationId)!, id = useGame((s) => s.nations[s.playerNationId ?? '']?.coalitionId ?? null), all = useGame((s) => s.coalitions), nations = useGame((s) => s.nations), rel = useGame((s) => s.proposals), goal = useGame((s) => s.settings?.victoryGoal ?? 1), cmd = useGame((s) => s.command), [name, setName] = useState('');
  const c = id ? all[id] : undefined, invites = rel.filter((p) => p.kind === 'coalition' && p.to === me), others = Object.values(all).filter((x) => x.id !== id), vp = c?.members.reduce((n, m) => n + (nations[m]?.victoryPoints ?? 0), 0) ?? 0;
  return (
    <Panel label="Coalizione" title={c?.name ?? 'Coalizione'} icon="coalition" accent={c?.color} width={420} sheet="full" onClose={close} onBack={toMore} sub={c ? `${plural(c.members.length, 'membro', 'membri')} su 5` : undefined}>
      {c ? <>
        <Row label="Punti vittoria comuni">{num(vp)} / {num(goal * 1.3)}</Row><Bar value={vp / (goal * 1.3)} className="my-1" label="Progresso verso la vittoria" />
        <H>Membri</H><ul className="divide-y divide-line/60 border-y border-line/60">{c.members.map((m) => <li key={m} className="flex min-h-11 items-center gap-2"><NationTag id={m} w={28} className="flex-1 font-medium" />{m === c.leader && <span className="text-amber2">guida</span>}<span className="num text-dim">{num(nations[m]?.victoryPoints ?? 0)} pt</span>{c.leader === me && m !== me && <IconBtn icon="close" size={15} label="Espelli" onClick={() => void ask({ title: 'Espellere il membro?', body: 'La nazione perderà la protezione della coalizione.', confirm: 'Espelli', danger: true }).then((ok) => { if (ok) void cmd({ type: 'kickFromCoalition', target: m }); })} />}</li>)}</ul>
        <p className="mt-2 text-dim">I membri si difendono a vicenda, condividono ciò che vedono e possono attraversare i rispettivi territori.{c.leader === me && ' Per invitare una nazione apri la sua scheda in Diplomazia.'}</p>
        <Btn icon="exit" className="mt-3 w-full text-hostile2!" onClick={() => void ask({ title: 'Lasciare la coalizione?', body: 'Perdi subito la protezione degli alleati.', confirm: 'Lascia', danger: true }).then((ok) => { if (ok) void cmd({ type: 'leaveCoalition' }); })}>Lascia la coalizione</Btn>
      </> : <>
        <p className="pt-3 leading-snug text-dim">Una coalizione unisce fino a 5 nazioni: difesa comune, informazioni condivise e vittoria di squadra a {num(goal * 1.3)} punti.</p>
        {invites.length > 0 && <><H>Inviti ricevuti</H>{invites.map((p) => <div key={p.id} className="mb-2 flex items-center gap-2 border border-line bg-raise p-2"><NationTag id={p.from} className="flex-1" /><Btn onClick={() => void cmd({ type: 'respond', proposalId: p.id, accept: false })}>Rifiuta</Btn><Btn variant="primary" onClick={() => void cmd({ type: 'respond', proposalId: p.id, accept: true })}>Accetta</Btn></div>)}</>}
        <H>Fonda una coalizione</H><form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); if (name.trim().length > 2) void cmd({ type: 'createCoalition', name: name.trim() }); }}><input className="field flex-1" maxLength={32} value={name} onChange={(e) => setName(e.target.value)} placeholder="Nome della coalizione" aria-label="Nome della coalizione" /><button type="submit" className="btn btn-primary" disabled={name.trim().length < 3}>Fonda</button></form>
      </>}
      {others.length > 0 && <><H>Altre coalizioni</H>{others.map((o) => <div key={o.id} className="border-b border-line/60 py-2"><div className="flex items-center gap-2 font-medium"><i className="h-4 w-1.5" style={{ background: o.color }} />{o.name}</div><div className="mt-1 flex flex-wrap gap-x-3 gap-y-1 text-dim">{o.members.map((m) => <NationTag key={m} id={m} />)}</div></div>)}</>}
    </Panel>
  );
}
