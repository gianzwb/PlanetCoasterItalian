// Editor di rotte (mapMode 'route') e rotte salvate. Le azioni sono in game/interaction.ts.
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import type { PathInfo, RoutePoint, SavedRoute } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { useGame, type RouteDraft } from '../../game/store.ts';
import { closeRouteEditor, openRouteEditor, removeWaypoint, reorderWaypoint, saveDraft, selectWaypoint, setDraftLoop, setDraftName, startDraft } from '../../game/interaction.ts';
import { focusBox, focusOn } from '../lib/camera.ts';
import { leaveDraft } from '../lib/draft.ts';
import { duration, num, plural } from '../lib/format.ts';
import { useLayout } from '../lib/hooks.ts';
import { pointName } from '../lib/orders.ts';
import { ask } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Btn, Empty, Flag, IconBtn, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';
import { FuelLine } from './Air.tsx';

const ROW = 3.25; // altezza di una riga in rem: serve anche al trascinamento
type Mode = 'points' | 'save' | 'load';
export function RouteEditor() {
  const d = useGame((s) => s.draft), layout = useLayout(), [mode, setMode] = useState<Mode>('points'), [busy, setBusy] = useState(false);
  const armies = useGame(useShallow((s) => (s.draft?.armyIds ?? []).flatMap((id) => (s.armies[id] ? [s.armies[id]!] : [])))), color = useGame((s) => s.nationById[s.playerNationId ?? '']?.color), iso = useGame((s) => s.nationById[s.playerNationId ?? '']?.iso2);
  const gone = !!d && !armies.length;
  useEffect(() => { if (gone) closeRouteEditor(); }, [gone]); // armata distrutta mentre si disegna
  useEffect(() => {
    const f = (e: globalThis.KeyboardEvent) => { const s = useGame.getState().draft; if ((e.key === 'Delete' || e.key === 'Backspace') && s && s.selected !== null && !(e.target as HTMLElement).closest('input,textarea,select')) { e.preventDefault(); removeWaypoint(s.selected); } };
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f);
  }, []);
  if (!d || gone) return null;
  const todo = d.points.length - d.next, pv = d.preview, bad = !!pv && !pv.ok, ready = todo > 0 && !bad && !busy;
  const start = async (paused: boolean) => { setBusy(true); await startDraft(paused); setBusy(false); };
  return (
    <Panel label="Editor di rotte" side="right" sheet="peek" peek="20rem" accent={color} lead={<Flag iso2={iso} w={32} />} onClose={() => void leaveDraft()} bodyClass="px-3 pb-2"
      title={d.name || (d.editing ? 'Modifica rotta' : 'Nuova rotta')} sub={armies.length === 1 ? armies[0]!.name : `${armies.length} armate`}
      tabs={<div className="grid flex-none grid-cols-4 border-b border-line bg-ink/40" role="toolbar" aria-label="Strumenti della rotta">
        <Tool icon="loop" label="Ciclo" on={d.loop} testid="route-loop" title="Alla fine ricomincia dalla prima tappa" run={() => setDraftLoop(!d.loop)} />
        <Tool icon="saves" label="Salva" on={mode === 'save'} off={!d.points.length} testid="route-save" title="Salva la rotta per riusarla" run={() => setMode(mode === 'save' ? 'points' : 'save')} />
        <Tool icon="route" label="Carica" on={mode === 'load'} testid="route-load" title="Usa una rotta salvata" run={() => setMode(mode === 'load' ? 'points' : 'load')} />
        <Tool icon="target" label="Inquadra" off={!d.points.length} testid="route-fit" title="Mostra tutta la rotta" run={() => fit([...armies.slice(0, 1).map((a) => a.pos), ...d.points.map((p) => p.pos)])} />
      </div>}
      footer={<>
        <Totals d={d} />
        <div className="mt-2 flex gap-2">{layout !== 'side' && <Btn data-testid="route-cancel" className="flex-1" onClick={() => void leaveDraft()}>Annulla</Btn>}
          {!d.editing && <Btn data-testid="route-start-paused" icon="pause" className="flex-1" disabled={!ready} title="Assegna la rotta senza partire" onClick={() => void start(true)}>In pausa</Btn>}
          <Btn data-testid="route-start" icon={d.editing ? 'check' : 'play'} variant="primary" className="flex-[1.4]" disabled={!ready} onClick={() => void start(false)}>{d.editing ? 'Applica' : 'Avvia rotta'}</Btn></div>
      </>}>
      {mode === 'save' ? <SaveForm d={d} done={() => setMode('points')} /> : mode === 'load' ? <LoadList d={d} done={() => setMode('points')} /> : <Points d={d} />}
    </Panel>
  );
}
const fit = (pts: [number, number][]) => {
  // con tratti a cavallo dell'antimeridiano si inquadra il centro della prima tappa
  const x = pts.map((p) => p[0]), y = pts.map((p) => p[1]), b: [number, number, number, number] = [Math.min(...x), Math.min(...y), Math.max(...x), Math.max(...y)];
  if (b[2] - b[0] > 180) focusOn(pts[0]!, 3); else focusBox(b);
};
function Tool({ icon, label, on, off, run, testid, title }: { icon: IconName; label: string; on?: boolean; off?: boolean; run(): void; testid: string; title: string }) {
  return <button type="button" data-testid={testid} aria-pressed={on} disabled={off} title={title} onClick={run} className={cx('flex min-h-11 items-center justify-center gap-1.5 border-r border-line/60 last:border-0 disabled:opacity-35', on ? 'bg-amber/15 text-amber2 shadow-[inset_0_2px_0_var(--color-amber)]' : 'text-text hover:bg-white/5')}><Icon name={icon} size={17} /><span className="cond text-[0.98rem] font-semibold leading-none">{label}</span></button>;
}
function Totals({ d }: { d: RouteDraft }) {
  const p = d.preview, todo = d.points.length - d.next;
  if (!todo) return <p className="px-1 text-dim">{d.editing ? 'Aggiungi almeno una tappa ancora da raggiungere.' : 'Nessuna tappa.'}</p>;
  if (!p) return <p className="px-1 text-dim">Calcolo del percorso…</p>;
  return <div className="px-1" data-testid="route-totals">
    {p.ok ? <div className="flex items-baseline justify-between gap-3"><span className="text-dim">{d.loop ? 'Un giro' : 'Totale'}, {plural(todo, 'tappa', 'tappe')}</span><span className="num text-[1.1rem]">{num(p.km)} km <span className="text-dim">in</span> {duration(p.hours)}</span></div>
      : <p role="alert" className="flex items-start gap-1.5 leading-snug text-hostile2"><Icon name="alert" size={16} className="mt-px" />{p.error ?? 'Percorso non possibile.'}</p>}
    {p.fuel && <FuelLine fuel={p.fuel} />}
    {p.legs.filter((l) => l.warning).slice(0, 1).map((l) => <p key="w" className="mt-1 leading-snug text-amber2">{l.warning}</p>)}
  </div>;
}
/** Tappe: trascinando la maniglia o con le frecce si riordinano; quelle già raggiunte sono bloccate. */
function Points({ d }: { d: RouteDraft }) {
  const [drag, setDrag] = useState<{ from: number; dy: number } | null>(null), y0 = useRef(0), list = useRef<HTMLOListElement>(null), n = d.points.length;
  const step = () => { const li = list.current?.querySelector('li'); return li ? li.getBoundingClientRect().height : 52; };
  const target = drag ? Math.max(d.next, Math.min(n - 1, drag.from + Math.round(drag.dy / step()))) : -1;
  const down = (i: number) => (e: PointerEvent) => { if (e.button) return; e.preventDefault(); y0.current = e.clientY; e.currentTarget.setPointerCapture(e.pointerId); setDrag({ from: i, dy: 0 }); };
  const move = (e: PointerEvent) => { if (drag) setDrag({ ...drag, dy: e.clientY - y0.current }); };
  const up = () => { if (drag && target !== drag.from) reorderWaypoint(drag.from, target); setDrag(null); };
  const key = (i: number) => (e: KeyboardEvent) => { const t = e.key === 'ArrowUp' ? i - 1 : e.key === 'ArrowDown' ? i + 1 : -1; if (t >= d.next && t < n) { e.preventDefault(); e.stopPropagation(); reorderWaypoint(i, t); } };
  const extra = d.preview?.legs[n - d.next]; // a ciclo: ritorno alla prima tappa
  // l'ultima tappa aggiunta deve restare visibile nel foglio basso
  const count = useRef(n);
  useEffect(() => { if (n > count.current) list.current?.querySelector(`[data-i="${d.selected ?? n - 1}"]`)?.scrollIntoView({ block: 'nearest' }); count.current = n; }, [n, d.selected]);
  if (!n) return <div className="py-4 text-center text-dim"><Icon name="route" size={26} className="mx-auto mb-1.5 text-line2" /><p className="font-medium text-text">Tocca la mappa per aggiungere la prima tappa</p><p className="mt-0.5 leading-snug">Tocca una città per farne una tappa. Le tappe si spostano trascinandole.</p></div>;
  return <>
    <ol ref={list} className="-mx-3 divide-y divide-line/60" aria-label="Tappe">{d.points.map((p, i) => {
      const shift = !drag ? 0 : i === drag.from ? drag.dy : i > drag.from && i <= target ? -step() : i < drag.from && i >= target ? step() : 0;
      return <PointRow key={`${i}-${p.pos.join()}`} p={p} i={i} n={n} next={d.next} on={d.selected === i} leg={d.preview?.legs[i - d.next]} style={{ height: `${ROW}rem`, transform: shift ? `translateY(${shift}px)` : undefined, zIndex: drag?.from === i ? 2 : undefined }} lifted={drag?.from === i}
        grip={{ onPointerDown: down(i), onPointerMove: move, onPointerUp: up, onPointerCancel: () => setDrag(null), onKeyDown: key(i) }} />;
    })}</ol>
    {d.loop && extra && <p className="flex items-center gap-2 border-t border-line/60 py-1.5 text-dim"><Icon name="loop" size={16} />Ritorno alla prima tappa: <span className="num">{num(extra.km)} km, {duration(extra.hours)}</span></p>}
    {d.selected !== null ? <p className="flex items-center justify-between gap-2 border-t border-line/60 pt-1 text-dim">Le nuove tappe entrano dopo la {d.selected + 1}.<button type="button" onClick={() => selectWaypoint(null)} className="cond min-h-9 font-semibold text-amber2 hover:underline pointer-coarse:min-h-11">Aggiungi in coda</button></p> : n < 2 && <p className="border-t border-line/60 pt-1.5 leading-snug text-dim">Tocca ancora la mappa per le tappe successive.</p>}
  </>;
}
function PointRow({ p, i, n, next, on, leg, style, lifted, grip }: { p: RoutePoint; i: number; n: number; next: number; on: boolean; leg: PathInfo | undefined; style: React.CSSProperties; lifted: boolean; grip: React.HTMLAttributes<HTMLButtonElement> }) {
  const name = useGame(useShallow((s) => pointName(s, p))), done = i < next, err = leg && !leg.ok;
  return (
    <li data-i={i} data-testid={`waypoint-${i}`} style={style} className={cx('relative flex items-center pr-0.5', !lifted && 'transition-transform duration-100', lifted ? 'bg-raise2 shadow-lg' : on ? 'bg-amber/12' : '')}>
      {done ? <span className="w-8 flex-none" /> : <button type="button" aria-label={`Riordina la tappa ${i + 1}: trascina o usa le frecce`} className="grid h-full w-8 flex-none cursor-grab touch-none place-items-center text-faint hover:text-text active:cursor-grabbing" {...grip}><Icon name="grip" size={17} /></button>}
      <button type="button" aria-pressed={on} disabled={done} onClick={() => selectWaypoint(on ? null : i)} className="flex h-full min-w-0 flex-1 items-center gap-2 text-left">
        <span className={cx('num grid size-6 flex-none place-items-center rounded-full border text-[0.95rem] leading-none', done ? 'border-good/60 text-good' : on ? 'border-amber bg-amber text-[#1b1303]' : 'border-line2 bg-ink text-text')}>{done ? <Icon name="check" size={13} /> : i + 1}</span>
        <span className="min-w-0 flex-1"><span className={cx('block truncate font-medium leading-tight', done && 'text-dim')}>{name.name}</span>
          <span className={cx('num block truncate text-[0.86rem] font-medium leading-tight', err ? 'text-hostile2' : 'text-dim')}>{done ? 'Raggiunta' : err ? leg.error ?? 'Non raggiungibile' : leg ? `${num(leg.km)} km, ${duration(leg.hours)}` : name.at ?? ''}{!done && !err && leg && name.at && <span className="hidden sm:inline"> · {name.at}</span>}</span></span>
      </button>
      {!done && <>
        <IconBtn icon="up" size={15} label={`Anticipa la tappa ${i + 1}`} disabled={i <= next} className="disabled:opacity-25" onClick={() => reorderWaypoint(i, i - 1)} /><IconBtn icon="down" size={15} label={`Posticipa la tappa ${i + 1}`} disabled={i >= n - 1} className="disabled:opacity-25" onClick={() => reorderWaypoint(i, i + 1)} />
        <IconBtn icon="close" size={15} label={`Elimina la tappa ${i + 1}`} onClick={() => removeWaypoint(i)} /></>}
    </li>
  );
}
function SaveForm({ d, done }: { d: RouteDraft; done(): void }) {
  const routes = useGame((s) => s.savedRoutes), [name, setName] = useState(d.name || `Rotta ${routes.length + 1}`), same = routes.find((r) => r.name.toLowerCase() === name.trim().toLowerCase());

  return <form className="pb-3 pt-2" onSubmit={(e) => { e.preventDefault(); if (name.trim()) void saveDraft(name.trim(), same?.id).then((ok) => { if (ok) done(); }); }}>
    <label className="block"><span className="mb-1 block text-dim">Nome della rotta</span><input autoFocus className="field" data-testid="route-name" onFocus={(e) => { const el = e.target; setTimeout(() => { const b = el.closest('.scroll'); if (b) b.scrollTop = 0; }, 0); }} maxLength={40} value={name} onChange={(e) => { setName(e.target.value); setDraftName(e.target.value); }} /></label>
    {same && <p className="mt-1.5 text-amber2">Esiste già: verrà aggiornata.</p>}
    <div className="mt-2 flex gap-2"><Btn className="flex-1" onClick={done}>Indietro</Btn><button type="submit" data-testid="route-save-ok" className="btn btn-primary flex-1" disabled={!name.trim()}>{same ? 'Aggiorna' : 'Salva rotta'}</button></div></form>;
}
function LoadList({ d, done }: { d: RouteDraft; done(): void }) {
  const routes = useGame((s) => s.savedRoutes);
  const load = async (r: SavedRoute) => { if (d.points.length > d.next && !(await ask({ title: 'Sostituire le tappe?', body: `Le tappe disegnate lasciano il posto a «${r.name}».`, confirm: 'Sostituisci' }))) return; openRouteEditor(d.armyIds, r); done(); };
  return routes.length ? <ul className="-mx-3 divide-y divide-line/60">{routes.map((r) => <li key={r.id}><button type="button" data-testid={`route-use-${r.id}`} onClick={() => void load(r)} className="row-hit flex min-h-12 w-full items-center gap-3 px-3 text-left"><Icon name={r.loop ? 'loop' : 'route'} size={18} className="text-dim" /><span className="min-w-0 flex-1 truncate font-medium">{r.name}</span><span className="num text-dim">{plural(r.points.length, 'tappa', 'tappe')}</span></button></li>)}</ul>
    : <p className="py-4 text-center text-dim">Nessuna rotta salvata.</p>;
}

/** Rotte salvate: si applicano alle armate selezionate, si rinominano, si eliminano. */
export function RoutesPanel() {
  const routes = useGame((s) => s.savedRoutes), ids = useGame(useShallow((s) => s.selectedArmyIds.filter((id) => s.armies[id]?.owner === s.playerNationId)));
  return (
    <Panel label="Rotte salvate" title="Rotte salvate" icon="route" width={400} sheet="full" side={ids.length ? 'right' : 'left'} onClose={() => (ids.length ? useGame.getState().clearSelection() : useGame.getState().openPanel(null))} onBack={() => useGame.getState().openPanel(ids.length ? 'army' : 'more')} bodyClass="pb-3" sub={routes.length ? plural(routes.length, 'rotta', 'rotte') : undefined}>
      {!routes.length ? <Empty icon="route">Nessuna rotta salvata. Seleziona un’armata, premi «Crea rotta», tocca le tappe sulla mappa e poi «Salva».</Empty> : <>
        {!ids.length && <p className="border-b border-line/60 px-3 py-2 leading-snug text-dim">Per usare una rotta seleziona prima una o più armate sulla mappa.</p>}
        <ul className="divide-y divide-line/60">{routes.map((r) => <SavedRow key={r.id} r={r} ids={ids} />)}</ul></>}
    </Panel>
  );
}
function SavedRow({ r, ids }: { r: SavedRoute; ids: string[] }) {
  const cmd = useGame((s) => s.command), path = useGame((s) => r.points.slice(0, 6).map((p) => pointName(s, p).name).join(', ') + (r.points.length > 6 ? ` e altre ${r.points.length - 6}` : '')), [name, setName] = useState<string | null>(null);
  const rename = () => { const n = name?.trim(); setName(null); if (n && n !== r.name) void cmd({ type: 'saveRoute', routeId: r.id, name: n, points: r.points, loop: r.loop }); };
  const drop = async () => { if (await ask({ title: 'Eliminare la rotta?', body: `«${r.name}» non potrà essere recuperata. Le armate che la seguono continuano.`, confirm: 'Elimina', danger: true })) void cmd({ type: 'deleteRoute', routeId: r.id }); };
  return (
    <li className="py-1.5 pl-3 pr-1" data-testid={`route-${r.id}`}>
      <div className="flex items-center gap-1"><Icon name={r.loop ? 'loop' : 'route'} size={18} className="mr-1.5 text-amber2" />
        {name !== null ? <form className="min-w-0 flex-1" onSubmit={(e) => { e.preventDefault(); rename(); }}><input autoFocus className="field" maxLength={40} aria-label="Nuovo nome" value={name} onChange={(e) => setName(e.target.value)} onBlur={rename} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); setName(null); } }} /></form>
          : <button type="button" onClick={() => fit(r.points.map((p) => p.pos))} title="Mostra sulla mappa" className="min-h-9 min-w-0 flex-1 text-left hover:text-amber2 pointer-coarse:min-h-11"><span className="block truncate font-medium">{r.name}</span></button>}
        <IconBtn icon="rename" size={16} label={`Rinomina ${r.name}`} onClick={() => setName(r.name)} /><IconBtn icon="trash" size={16} label={`Elimina ${r.name}`} onClick={() => void drop()} /></div>
      <div className="flex items-start gap-3 pb-1 pl-6.5 pr-2"><span className="min-w-0 flex-1 text-[0.84rem] leading-snug text-dim">{plural(r.points.length, 'tappa', 'tappe')}{r.loop && ', a ciclo'}: {path}</span>{ids.length > 0 && <Btn variant="primary" data-testid={`route-apply-${r.id}`} onClick={() => openRouteEditor(ids, r)}>Usa</Btn>}</div>
    </li>
  );
}
