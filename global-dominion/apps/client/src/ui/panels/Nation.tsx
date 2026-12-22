import { useEffect, useMemo, useRef, useState } from 'react';
import { RESOURCE_IDS, tickToDay, type NationId, type Proposal, type ResourceBundle, type ResourceId, type TreatyType } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { useGame } from '../../game/store.ts';
import { mapApi } from '../../map/mapApi.ts';
import { CONTINENT, RESOURCE, TIER, TREATY, compact, duration, gdp, num, pct, signed, stamp } from '../lib/format.ts';
import { relationWith, useAttitude, useLive } from '../lib/hooks.ts';
import { ask, sfx } from '../lib/ui.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Btn, Empty, Flag, H, IconBtn, NationTag, ResIcon, Row, Segmented, Tabs, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { AttitudeTag } from './shared.tsx';

export function NationPanel() {
  const arg = useGame((s) => s.panelArg), me = useGame((s) => s.playerNationId), id = arg ?? me;
  return !id ? null : id === me ? <Own id={id} /> : <Foreign key={id} id={id} />;
}
const close = () => useGame.getState().openPanel(null);
function Own({ id }: { id: NationId }) {
  const n = useGame((s) => s.nationById[id]), me = useGame((s) => s.me), pub = useGame((s) => s.nations[id]), wars = useGame(useShallow((s) => Object.entries(s.relations).filter(([k, r]) => r.war && k.split('|').includes(id)).map(([k]) => k.split('|').find((x) => x !== id)!)));
  if (!n || !me) return null;
  return (
    <Panel label="Nazione" title={n.name} accent={n.color} lead={<Flag iso2={n.iso2} w={36} />} sub={`${TIER[n.tier].name} · ${CONTINENT[n.continent]}`} width={420} onClose={close} actions={<IconBtn icon="target" label="Inquadra la nazione" onClick={() => mapApi.fitBounds(n.bbox)} />}>
      <Row label="Punti vittoria">{num(me.victoryPoints)}</Row><Row label="Province controllate">{num(pub?.provinceCount ?? 0)}</Row><Row label="Forza militare">{pub?.militaryRank ? `${pub.militaryRank}° al mondo` : 'Non valutata'}</Row>
      <Row label="Morale medio"><span className="flex items-center gap-2"><Bar value={me.morale / 100} tone="auto" className="w-24" />{pct(me.morale)}</span></Row>
      {wars.length > 0 && <Row label="In guerra con"><span className="flex flex-wrap justify-end gap-x-3 font-sans font-medium">{wars.map((w) => <NationTag key={w} id={w} />)}</span></Row>}
      <H>Bilancio al giorno</H>
      <table className="w-full border-collapse"><thead><tr className="border-b border-line text-right text-[0.82rem] text-dim"><th className="py-1 text-left font-normal">Risorsa</th><th className="font-normal">Entrate</th><th className="font-normal">Uscite</th><th className="font-normal">Saldo</th></tr></thead>
        <tbody>{RESOURCE_IDS.map((r) => { const net = me.income[r] - me.expenses[r]; return <tr key={r} className="border-b border-line/60 text-right"><td className="py-1 text-left"><span className="inline-flex items-center gap-2"><ResIcon r={r} size={16} />{RESOURCE[r].name}{me.shortages.includes(r) && <span className="text-hostile2">esaurita</span>}</span></td><td className="num">{num(me.income[r])}</td><td className="num">{num(me.expenses[r])}</td><td className={cx('num', net < 0 ? 'text-hostile2' : 'text-good')}>{signed(net, num)}</td></tr>; })}</tbody></table>
      <H>Campagna</H><Row label="Province conquistate">{num(me.stats.provincesCaptured)}</Row><Row label="Province perse">{num(me.stats.provincesLost)}</Row><Row label="Unità nemiche distrutte">{num(me.stats.unitsKilled)}</Row><Row label="Unità perse">{num(me.stats.unitsLost)}</Row>
    </Panel>
  );
}
/** Barra divergente −100 … +100. */
export function Opinion({ v, className }: { v: number; className?: string }) {
  const w = Math.min(50, Math.abs(v) / 2);
  return <span className={cx('inline-flex items-center gap-2', className)}><span className="relative h-1.5 w-20 bg-ink ring-1 ring-line" aria-hidden><i className={cx('absolute inset-y-0', v < 0 ? 'bg-hostile' : 'bg-good')} style={v < 0 ? { right: '50%', width: `${w}%` } : { left: '50%', width: `${w}%` }} /><i className="absolute -inset-y-0.5 left-1/2 w-px bg-dim" /></span><span className={cx('num w-9 text-right', v < -5 ? 'text-hostile2' : v > 5 ? 'text-good' : 'text-dim')}>{signed(v, String)}</span></span>;
}
type Tab = 'rel' | 'trade' | 'chat';
function Foreign({ id }: { id: NationId }) {
  const n = useGame((s) => s.nationById[id]), pub = useGame((s) => s.nations[id]), me = useGame((s) => s.playerNationId), rel = useGame((s) => relationWith(s.relations, s.playerNationId, id)), att = useAttitude(id), start = useGame((s) => s.startDate);
  const unread = useGame((s) => s.messages.reduce((k, m) => k + (m.from === id && !m.read ? 1 : 0), 0)), coalition = useGame((s) => (pub?.coalitionId ? s.coalitions[pub.coalitionId]?.name : undefined)), [tab, setTab] = useState<Tab>(unread ? 'chat' : 'rel');
  if (!n || !me) return null;
  return (
    <Panel label="Diplomazia" title={n.name} accent={att === 'war' ? 'var(--color-hostile)' : n.color} lead={<Flag iso2={n.iso2} w={36} />} width={420} sheet="full" onClose={close} onBack={() => useGame.getState().openPanel('diplomacy')} bodyClass={tab === 'chat' ? 'flex flex-col' : 'px-3 pb-4'}
      sub={<><AttitudeTag a={att} /> · {TIER[n.tier].name}</>} actions={<IconBtn icon="target" label="Inquadra la nazione" onClick={() => mapApi.fitBounds(n.bbox)} />} tabs={<Tabs<Tab> value={tab} onChange={setTab} tabs={[{ id: 'rel', label: 'Relazioni' }, { id: 'trade', label: 'Scambi' }, { id: 'chat', label: 'Messaggi', badge: unread }]} />}>
      {pub && !pub.alive && <p className="mt-2 border-l-2 border-line2 px-2 text-dim">Questa nazione è stata sconfitta.</p>}
      {tab === 'rel' && <>
        <Row label="Opinione su di te"><Opinion v={rel.opinion} /></Row>{rel.war && <Row label="In guerra dal">{stamp(start, rel.sinceTick)}</Row>}
        <Row label="Coalizione"><span className="font-sans font-medium">{coalition ?? 'Nessuna'}</span></Row><Row label="Forza militare">{pub?.militaryRank ? `${pub.militaryRank}° al mondo` : 'Sconosciuta'}</Row>
        <Row label="Province / punti vittoria">{num(pub?.provinceCount ?? n.provinceIds.length)} / {num(pub?.victoryPoints ?? 0)}</Row><Row label="Popolazione">{compact(n.population)}</Row><Row label="PIL">{gdp(n.gdp)}</Row>
        <Actions id={id} name={n.name} war={rel.war} treaties={rel.treaties} alive={pub?.alive ?? true} />
      </>}
      {tab === 'trade' && <Trade id={id} war={rel.war} />}{tab === 'chat' && <Chat id={id} />}
    </Panel>
  );
}
function Actions({ id, name, war, treaties, alive }: { id: NationId; name: string; war: boolean; treaties: TreatyType[]; alive: boolean }) {
  const cmd = useGame((s) => s.command), sent = useGame(useShallow((s) => s.proposals.filter((p) => p.to === id))), incoming = useGame(useShallow((s) => s.proposals.filter((p) => p.from === id))), coal = useGame((s) => { const c = s.nations[s.playerNationId ?? '']?.coalitionId; return c ? s.coalitions[c] : undefined; }), theirs = useGame((s) => s.nations[id]?.coalitionId ?? null), me = useGame((s) => s.playerNationId);
  const waiting = (k: Proposal['kind'], t?: TreatyType) => sent.some((p) => p.kind === k && p.treaty === t);
  if (!alive) return null;
  if (war) return <><H>Azioni</H>{incoming.map((p) => <ProposalCard key={p.id} p={p} />)}<Btn icon="peace" variant="primary" className="w-full" disabled={waiting('peace')} onClick={() => void cmd({ type: 'propose', to: id, kind: 'peace' })}>{waiting('peace') ? 'Proposta di pace inviata' : 'Proponi la pace'}</Btn><p className="mt-1.5 text-dim">Con la pace ognuno conserva le province che controlla e si firma un patto di non aggressione.</p></>;
  return <>
    {incoming.length > 0 && <><H>Proposte ricevute</H>{incoming.map((p) => <ProposalCard key={p.id} p={p} />)}</>}
    <H>Trattati</H>
    <ul className="divide-y divide-line/60 border-y border-line/60">{(Object.keys(TREATY) as TreatyType[]).map((t) => { const on = treaties.includes(t), w = waiting('treaty', t); return <li key={t} className="flex items-center gap-2.5 py-2"><Icon name={t} size={22} className={on ? 'text-good' : 'text-faint'} /><span className="min-w-0 flex-1"><span className="block font-medium leading-tight">{TREATY[t].name}{on && <span className="text-good"> in vigore</span>}</span><span className="text-[0.84rem] leading-tight text-dim">{TREATY[t].hint}</span></span>
      {on ? <Btn onClick={() => void ask({ title: 'Disdire il trattato?', body: `${TREATY[t].name} con ${name}. Il gesto peggiora i rapporti.`, confirm: 'Disdici', danger: true }).then((ok) => { if (ok) void cmd({ type: 'cancelTreaty', target: id, treaty: t }); })}>Disdici</Btn> : <Btn disabled={w} onClick={() => void cmd({ type: 'propose', to: id, kind: 'treaty', treaty: t })}>{w ? 'Inviata' : 'Proponi'}</Btn>}</li>; })}</ul>
    <H>Azioni</H>
    <div className="flex flex-col gap-2">
      {coal && coal.leader === me && !theirs && <Btn icon="coalition" disabled={waiting('coalition')} onClick={() => void cmd({ type: 'propose', to: id, kind: 'coalition' })}>{waiting('coalition') ? 'Invito inviato' : `Invita in «${coal.name}»`}</Btn>}
      <Btn icon="war" variant="danger" onClick={() => void ask({ title: `Dichiarare guerra? ${name}`, body: `${treaties.length ? 'Tutti i trattati decadono e la tua reputazione cala con tutte le nazioni.' : 'La tua reputazione calerà presso i loro amici.'} ${theirs ? 'La loro coalizione entrerà in guerra contro di te.' : ''}`.trim(), confirm: 'Dichiara guerra', danger: true }).then((ok) => { if (ok) { sfx('war'); void cmd({ type: 'declareWar', target: id }); } })}>Dichiara guerra</Btn>
    </div>
  </>;
}
const bundle = (b: ResourceBundle) => <span className="inline-flex flex-wrap gap-x-3">{RESOURCE_IDS.filter((r) => b[r]).map((r) => <span key={r} className="num inline-flex items-center gap-1"><ResIcon r={r} size={15} />{num(b[r]!)} <span className="font-sans font-normal text-dim">{RESOURCE[r].name.toLowerCase()}</span></span>)}{!RESOURCE_IDS.some((r) => b[r]) && <span className="text-dim">nulla</span>}</span>;
export function ProposalCard({ p, who }: { p: Proposal; who?: boolean }) {
  const cmd = useGame((s) => s.command), me = useGame((s) => s.playerNationId), now = useLive(5000), mine = p.from === me, coal = useGame((s) => (p.coalitionId ? s.coalitions[p.coalitionId]?.name : undefined));
  const title = p.kind === 'peace' ? 'Trattato di pace' : p.kind === 'coalition' ? `Invito nella coalizione${coal ? ` «${coal}»` : ''}` : p.kind === 'trade' ? 'Scambio commerciale' : TREATY[p.treaty!].name;
  return (
    <div className="mb-2 border border-line bg-raise p-2.5">
      <div className="flex items-start justify-between gap-2"><div className="min-w-0">{who && <NationTag id={mine ? p.to : p.from} className="mb-0.5" />}<div className="cond text-[1.1rem] font-semibold leading-tight">{title}</div></div><span className="num flex-none text-dim">scade tra {duration((p.expiresTick - now) / 30)}</span></div>
      {p.message && <p className="mt-1 leading-snug text-dim">{p.message}</p>}
      {p.trade && <div className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5"><span className="text-dim">{mine ? 'Dai' : 'Ricevi'}</span>{bundle(p.trade.give)}<span className="text-dim">{mine ? 'Ricevi' : 'Dai'}</span>{bundle(p.trade.get)}<span className="text-dim">Durata</span><span className="num">{p.trade.days} giorni, quantità al giorno</span></div>}
      {!mine && <div className="mt-2 flex gap-2"><Btn className="flex-1" onClick={() => void cmd({ type: 'respond', proposalId: p.id, accept: false })}>Rifiuta</Btn><Btn variant="primary" className="flex-1" sound={p.kind === 'peace' ? 'peace' : 'click'} onClick={() => void cmd({ type: 'respond', proposalId: p.id, accept: true })}>Accetta</Btn></div>}
    </div>
  );
}
type Line = { r: ResourceId; n: number };
function Side({ title, lines, set, stock }: { title: string; lines: Line[]; set(l: Line[]): void; stock?: ResourceBundle }) {
  return <div><H right={lines.length < 3 && <button type="button" className="cond font-semibold text-amber2 hover:underline" onClick={() => { sfx(); set([...lines, { r: RESOURCE_IDS.find((r) => !lines.some((l) => l.r === r))!, n: 0 }]); }}>Aggiungi</button>}>{title}</H>
    {lines.map((l, i) => <div key={i} className="mb-1.5 flex items-center gap-2"><ResIcon r={l.r} size={20} /><select aria-label="Risorsa" className="field flex-1" value={l.r} onChange={(e) => set(lines.map((x, j) => (j === i ? { ...x, r: e.target.value as ResourceId } : x)))}>{RESOURCE_IDS.map((r) => <option key={r} value={r} disabled={r !== l.r && lines.some((x) => x.r === r)}>{RESOURCE[r].name}{stock ? ` (hai ${compact(stock[r] ?? 0)})` : ''}</option>)}</select><input aria-label="Quantità al giorno" className="field num w-24! text-right text-lg" inputMode="numeric" value={l.n || ''} placeholder="0" onChange={(e) => set(lines.map((x, j) => (j === i ? { ...x, n: Math.min(1_000_000, Number(e.target.value.replace(/\D/g, '')) || 0) } : x)))} />{lines.length > 1 && <IconBtn icon="close" size={15} label="Togli" onClick={() => set(lines.filter((_, j) => j !== i))} />}</div>)}</div>;
}
function Trade({ id, war }: { id: NationId; war: boolean }) {
  const cmd = useGame((s) => s.command), res = useGame((s) => s.me?.resources), day = useGame((s) => tickToDay(s.tick)), deals = useGame(useShallow((s) => s.tradeDeals.filter((d) => d.a === id || d.b === id))), sent = useGame((s) => s.proposals.some((p) => p.to === id && p.kind === 'trade')), [give, setGive] = useState<Line[]>([{ r: 'money', n: 500 }]), [get, setGet] = useState<Line[]>([{ r: 'oil', n: 200 }]), [days, setDays] = useState(7);
  const toB = (l: Line[]) => Object.fromEntries(l.filter((x) => x.n > 0).map((x) => [x.r, x.n])) as ResourceBundle, ok = give.some((x) => x.n > 0) || get.some((x) => x.n > 0);
  if (war) return <Empty icon="war">Nessuno scambio possibile durante la guerra.</Empty>;
  return <>
    {deals.length > 0 && <><H>Accordi attivi</H>{deals.map((d) => { const out = d.a !== id; return <div key={d.id} className="mb-2 border border-line bg-raise p-2.5"><div className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5"><span className="text-dim">Dai</span>{bundle(out ? d.terms.give : d.terms.get)}<span className="text-dim">Ricevi</span>{bundle(out ? d.terms.get : d.terms.give)}<span className="text-dim">Fine</span><span className="num">giorno {tickToDay(d.endTick)} (tra {tickToDay(d.endTick) - day} g)</span></div></div>; })}</>}
    <Side title="Offri ogni giorno" lines={give} set={setGive} stock={res} /><Side title="Chiedi ogni giorno" lines={get} set={setGet} />
    <H>Durata in giorni</H><Segmented label="Durata" value={days} onChange={setDays} options={[3, 7, 14, 30].map((d) => ({ id: d, label: d }))} />
    <Btn variant="primary" icon="tradeAgreement" className="mt-4 w-full" disabled={!ok || sent} onClick={() => void cmd({ type: 'propose', to: id, kind: 'trade', trade: { give: toB(give), get: toB(get), days } })}>{sent ? 'In attesa di risposta' : 'Proponi lo scambio'}</Btn>
    <p className="mt-1.5 text-dim">La risposta arriva tra i messaggi, di solito entro poche ore di gioco.</p>
  </>;
}
function Chat({ id }: { id: NationId }) {
  const all = useGame((s) => s.messages), me = useGame((s) => s.playerNationId), start = useGame((s) => s.startDate), cmd = useGame((s) => s.command), list = useMemo(() => all.filter((m) => m.from === id || m.to === id), [all, id]), [text, setText] = useState(''), end = useRef<HTMLDivElement>(null), unread = list.some((m) => m.from === id && !m.read);
  useEffect(() => { if (unread) void cmd({ type: 'markMessagesRead', from: id }); }, [unread, id, cmd]);
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [list.length]);
  return <>
    <div className="scroll flex min-h-0 flex-1 flex-col gap-2 px-3 py-3">{list.length ? list.map((m) => <div key={m.id} className={cx('max-w-[85%] px-2.5 py-1.5', m.from === me ? 'self-end bg-amber/20' : 'self-start border border-line bg-raise')}><p className="whitespace-pre-wrap break-words leading-snug select-text">{m.text}</p><div className="num mt-0.5 text-[0.82rem] text-dim">{stamp(start, m.tick)}</div></div>) : <Empty icon="message">Nessun messaggio. Scrivi per aprire il dialogo.</Empty>}<div ref={end} /></div>
    <form className="flex flex-none gap-2 border-t border-line bg-raise/50 p-2" onSubmit={(e) => { e.preventDefault(); if (!text.trim()) return; sfx(); void cmd({ type: 'sendMessage', to: id, text: text.trim() }); setText(''); }}><input className="field flex-1" maxLength={400} value={text} onChange={(e) => setText(e.target.value)} placeholder="Scrivi un messaggio" aria-label="Messaggio" /><button type="submit" className="btn btn-primary" disabled={!text.trim()}>Invia</button></form>
  </>;
}
