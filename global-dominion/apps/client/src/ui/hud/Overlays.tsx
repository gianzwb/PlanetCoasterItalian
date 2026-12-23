import { useEffect, useRef, useState } from 'react';
import { type GameEvent } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { onGameEvents, useGame, type Toast } from '../../game/store.ts';
import { confirmPendingOrder } from '../../game/interaction.ts';
import { mapApi } from '../../map/mapApi.ts';
import { focusOn } from '../lib/camera.ts';
import { clock, duration, num, stamp } from '../lib/format.ts';
import { useLayout } from '../lib/hooks.ts';
import { visible } from '../lib/notes.ts';
import { cityOf, notify } from '../lib/notify.ts';
import { useUi } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Btn, Flag, cx } from '../components/kit.tsx';
import { FuelLine } from '../panels/Air.tsx';
import { groupArmies, useNearby } from '../panels/Army.tsx';
import { MapStyleButton } from './MapLook.tsx';

const MODE = { move: { icon: 'move', text: 'Tocca la destinazione' }, attack: { icon: 'attack', text: 'Tocca il bersaglio: armata, città o provincia' }, patrol: { icon: 'patrol', text: 'Tocca il centro della zona da pattugliare' }, group: { icon: 'merge', text: 'Tocca la tua armata a cui unirti' } } as const;
/** Fascia della modalità ordine, con i dati del percorso in anteprima. L'editor di rotte ha il proprio pannello. */
export function OrderBanner() {
  const { mode, preview, start } = useGame(useShallow((s) => ({ mode: s.mapMode, preview: s.preview, start: s.startDate })));
  if (mode === 'select' || mode === 'route') return null;
  const m = MODE[mode];
  return (
    <div role="status" data-testid="order-banner" className={cx('plate a-fade pointer-events-auto mx-auto flex max-w-full items-center gap-2.5 border-t-2 pl-3', mode === 'attack' ? 'border-t-hostile' : 'border-t-amber')}>
      <Icon name={m.icon} size={20} className={mode === 'attack' ? 'text-hostile2' : 'text-amber2'} />
      <div className="min-w-0 py-1.5"><div className="cond text-[1.1rem] font-semibold leading-tight">{m.text}</div>
        {preview && !preview.confirm && (preview.ok ? <><div className="num truncate text-[0.98rem] leading-tight text-dim"><span className="text-text">{num(preview.km)} km</span> · {duration(preview.hours)} · arrivo {preview.hours < 24 ? clock(start, preview.arrivalTick) : stamp(start, preview.arrivalTick)}{preview.embarks && ' · per mare'}</div>{preview.fuel && <FuelLine fuel={preview.fuel} />}{preview.warning && <div className="max-w-96 leading-tight text-amber2">{preview.warning}</div>}</> : <div className="max-w-96 leading-tight text-hostile2">{preview.error ?? 'Destinazione non raggiungibile'}</div>)}
        {mode === 'group' && <GroupHere />}
      </div>
      <button type="button" data-testid="order-cancel" className="cond ml-1 flex min-h-11 flex-none items-center gap-1 self-stretch border-l border-line px-3 text-[1.02rem] font-semibold text-dim hover:text-text" onClick={() => { useGame.getState().setMapMode('select'); }}><Icon name="close" size={16} />Annulla</button>
    </div>
  );
}
/** Scorciatoia: unisce subito le compagne ferme nello stesso posto. */
function GroupHere() {
  const a = useGame((s) => (s.selectedArmyIds.length === 1 ? s.armies[s.selectedArmyIds[0]!] : undefined)), near = useNearby(a);
  if (!a) return null;
  return near.length ? <button type="button" data-testid="group-here" onClick={() => { useGame.getState().setMapMode('select'); groupArmies([a.id, ...near.map((x) => x.id)]); }} className="cond min-h-8 font-semibold text-amber2 hover:underline pointer-coarse:min-h-11">{near.length === 1 ? 'Unisci l’armata qui presente' : `Unisci le ${near.length} armate qui presenti`}</button>
    : <div className="leading-tight text-dim">Se è lontana, la raggiunge e poi si unisce.</div>;
}
/** L'ordine in sospeso chiede una decisione: entra in guerra, oppure parte con un avviso (es. poco carburante). */
export function WarConfirm() {
  const p = useGame((s) => s.preview), foe = useGame((s) => (s.preview?.willDeclareWarOn ? s.nationById[s.preview.willDeclareWarOn] : undefined)), ok = useRef<HTMLButtonElement>(null), on = !!foe || !!p?.confirm;
  const allies = useGame((s) => { const c = foe && s.nations[foe.id]?.coalitionId; return c ? (s.coalitions[c]?.members.filter((x) => x !== foe.id).map((x) => s.nationById[x]?.name ?? x).join(', ') ?? '') : ''; });
  useEffect(() => { if (on) ok.current?.focus(); }, [on]);
  if (!p || !on) return null;
  const short = !!p.fuel && (p.fuel.needed > p.fuel.available || p.fuel.left <= 0);
  return (
    <div className="a-fade pointer-events-auto absolute inset-0 z-50 grid place-items-center bg-black/55 p-4" onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); void confirmPendingOrder(false); } }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="war-t" className={cx('plate a-up w-full max-w-sm border-t-2', foe ? 'border-t-hostile' : 'border-t-amber')}>
        <div className="flex gap-3 p-4">{foe ? <Flag iso2={foe.iso2} w={52} className="mt-0.5" /> : <Icon name="alert" size={30} className="text-amber2" />}<div className="min-w-0">
          <h2 id="war-t" className="text-xl leading-tight">{foe ? `Dichiarare guerra? ${foe.name}` : short ? 'Autonomia insufficiente' : 'Partire comunque?'}</h2>
          {foe && <p className="mt-1.5 text-dim">{p.attack ? 'Questo attacco' : 'Questo percorso'} richiede di entrare in guerra. Gli accordi in vigore decadono e la tua reputazione cala.</p>}
          {allies && <p className="mt-1.5 text-hostile2">Entreranno in guerra anche: {allies}.</p>}
          {p.warning && <p className={cx('mt-1.5 leading-snug', foe ? 'text-amber2' : 'text-dim')} data-testid="order-warning">{p.warning}</p>}{p.fuel && (p.warning || !foe) && <FuelLine fuel={p.fuel} />}</div></div>
        <div className="flex gap-2 border-t border-line p-3"><Btn data-testid="war-cancel" className="flex-1" onClick={() => void confirmPendingOrder(false)}>Annulla ordine</Btn><button ref={ok} type="button" data-testid="war-confirm" className={cx('btn flex-1', foe ? 'btn-danger' : 'btn-primary')} onClick={() => void confirmPendingOrder(true)}>{foe ? 'Dichiara guerra' : 'Parti comunque'}</button></div>
      </div>
    </div>
  );
}

const ICON: Record<GameEvent['severity'], IconName> = { info: 'info', good: 'check', warning: 'alert', danger: 'war' };
const TONE: Record<GameEvent['severity'], string> = { info: 'border-l-ally', good: 'border-l-good', warning: 'border-l-amber', danger: 'border-l-hostile' };
const INK: Record<GameEvent['severity'], string> = { info: 'text-ally', good: 'text-good', warning: 'text-amber2', danger: 'text-hostile2' };
const QUIET = new Set<GameEvent['type']>(['newspaper', 'enemySpotted', 'artilleryFired', 'gameOver']);
function shouldToast(e: GameEvent, me: string): boolean {
  const lvl = useUi.getState().prefs.notify, mine = e.audience.includes(me);
  if (lvl === 'none' || QUIET.has(e.type)) return false;
  if (e.severity === 'danger') return true;
  return mine && (lvl === 'all' || e.severity === 'warning');
}
/** Collega gli eventi di gioco a notifiche e pausa automatica. Da montare una sola volta. */
export function useEventNotifications(): void {
  useEffect(() => onGameEvents((events) => {
    const s = useGame.getState(), me = s.playerNationId ?? '', p = useUi.getState().prefs;
    notify(events.filter((e) => shouldToast(e, me)));
    if (p.pauseOnDanger && s.speed > 1 && events.some((e) => (e.type === 'warDeclared' && e.data?.target === me) || (e.type === 'provinceLost' && e.audience.includes(me)))) s.setSpeed(0);
  }), []);
}
function ToastItem({ t, compact }: { t: Toast; compact: boolean }) {
  const dismiss = useGame((s) => s.dismissToast), [hold, setHold] = useState(false);
  useEffect(() => { if (hold) return; const i = setTimeout(() => dismiss(t.id), t.severity === 'danger' ? 9000 : 5000); return () => clearTimeout(i); }, [t.id, t.severity, hold, dismiss]);
  const go = () => { const c = cityOf(t.id), s = useGame.getState(); if (t.pos) focusOn(t.pos, c ? 6.5 : 5.5); if (c && s.mapMode === 'select' && s.cityById[c]) s.selectCity(c); dismiss(t.id); };
  return (
    <div data-testid="toast" className={cx('plate a-right pointer-events-auto flex w-full items-start border-l-[3px]', TONE[t.severity])} onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}>
      <button type="button" onClick={go} className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left" title={t.pos ? 'Mostra sulla mappa' : undefined}>
        <Icon name={ICON[t.severity]} size={17} className={cx('mt-px', INK[t.severity])} />
        <span className="min-w-0"><span className={cx('block font-medium leading-snug', compact && 'line-clamp-2')}>{t.title}</span>{t.body && !compact && <span className="mt-0.5 line-clamp-2 block leading-snug text-dim">{t.body}</span>}</span>
      </button>
      <button type="button" aria-label="Chiudi notifica" onClick={() => dismiss(t.id)} className="grid size-9 flex-none place-items-center text-faint hover:text-text pointer-coarse:size-11"><Icon name="close" size={14} /></button>
    </div>
  );
}
export function Toasts() {
  const toasts = useGame((s) => s.toasts), layout = useLayout(), sheet = layout === 'sheet', full = useUi((s) => s.sheetFull);
  return <div aria-live="polite" className={cx('pointer-events-none flex flex-col gap-1.5', sheet ? 'w-full' : 'w-80')}>{visible(toasts, sheet && full ? 1 : layout === 'desktop' ? 3 : 2).map((t) => <ToastItem key={t.id} t={t} compact={sheet} />)}</div>;
}
export function goCapital(): void { const s = useGame.getState(), c = s.me && s.provinceById[s.me.capitalProvinceId]; if (!c) return; focusOn(c.center, 5.5); const city = c.cityIds.find((id) => s.cityById[id]?.isCapital) ?? c.cityIds[0]; if (city) s.selectCity(city); else s.selectProvince(c.id); }
/** Zoom e ritorno alla capitale. */
export function MapControls() {
  const cap = useGame((s) => !!s.me);
  const B = ({ icon, label, f }: { icon: IconName; label: string; f(): void }) => <button type="button" aria-label={label} title={label} onClick={() => { f(); }} className="grid size-10 place-items-center border-b border-line text-dim last:border-0 hover:bg-white/5 hover:text-text pointer-coarse:size-11"><Icon name={icon} size={18} /></button>;
  return <div className="plate pointer-events-auto flex flex-col"><B icon="plus" label="Avvicina" f={() => mapApi.zoomBy(1)} /><B icon="minus" label="Allontana" f={() => mapApi.zoomBy(-1)} />{cap && <B icon="capital" label="Vai alla capitale (C)" f={goCapital} />}<MapStyleButton /></div>;
}
