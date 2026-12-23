import { useEffect, useState } from 'react';
import { type GameEvent } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { onGameEvents, useGame, type Toast } from '../../game/store.ts';
import { confirmPendingOrder } from '../../game/interaction.ts';
import { mapApi } from '../../map/mapApi.ts';
import { focusOn } from '../lib/camera.ts';
import { clock, duration, num, stamp } from '../lib/format.ts';
import { useLayout } from '../lib/hooks.ts';
import { visible } from '../lib/notes.ts';
import { notify } from '../lib/notify.ts';
import { useUi } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Btn, Flag, cx } from '../components/kit.tsx';

const MODE = { move: { icon: 'move', text: 'Tocca la destinazione' }, attack: { icon: 'attack', text: 'Tocca il bersaglio: armata, città o provincia' }, patrol: { icon: 'patrol', text: 'Tocca la zona da pattugliare' }, group: { icon: 'merge', text: 'Tocca l’armata a cui unirsi' }, route: { icon: 'route', text: 'Tocca la mappa per aggiungere tappe' } } as const;
/** Fascia della modalità ordine, con i dati del percorso in anteprima. */
export function OrderBanner() {
  const { mode, preview, start } = useGame(useShallow((s) => ({ mode: s.mapMode, preview: s.preview, start: s.startDate })));
  if (mode === 'select') return null;
  const m = MODE[mode];
  return (
    <div role="status" className={cx('plate a-fade pointer-events-auto mx-auto flex max-w-full items-center gap-2.5 border-t-2 pl-3', mode === 'attack' ? 'border-t-hostile' : 'border-t-amber')}>
      <Icon name={m.icon} size={20} className={mode === 'attack' ? 'text-hostile2' : 'text-amber2'} />
      <div className="min-w-0 py-1.5"><div className="cond truncate text-[1.1rem] font-semibold leading-tight">{m.text}</div>
        {preview && (preview.ok ? <div className="num truncate text-[0.98rem] leading-tight text-dim"><span className="text-text">{num(preview.km)} km</span> · {duration(preview.hours)} · arrivo {preview.hours < 24 ? clock(start, preview.arrivalTick) : stamp(start, preview.arrivalTick)}</div> : <div className="truncate leading-tight text-hostile2">{preview.error ?? 'Destinazione non raggiungibile'}</div>)}
      </div>
      <button type="button" className="cond ml-1 flex min-h-11 items-center gap-1 self-stretch border-l border-line px-3 text-[1.02rem] font-semibold text-dim hover:text-text" onClick={() => { useGame.getState().setMapMode('select'); }}><Icon name="close" size={16} />Annulla</button>
    </div>
  );
}
/** L'ordine in sospeso entra in territorio altrui: serve una dichiarazione di guerra. */
export function WarConfirm() {
  const foe = useGame((s) => (s.preview?.willDeclareWarOn ? s.nationById[s.preview.willDeclareWarOn] : undefined)), attack = useGame((s) => !!s.preview?.attack);
  const allies = useGame((s) => { const c = foe && s.nations[foe.id]?.coalitionId; return c ? (s.coalitions[c]?.members.filter((x) => x !== foe.id).map((x) => s.nationById[x]?.name ?? x).join(', ') ?? '') : ''; });
  if (!foe) return null;
  return (
    <div className="a-fade pointer-events-auto absolute inset-0 z-50 grid place-items-center bg-black/55 p-4">
      <div role="alertdialog" aria-modal="true" aria-labelledby="war-t" className="plate a-up w-full max-w-sm border-t-2 border-t-hostile">
        <div className="flex gap-3 p-4"><Flag iso2={foe.iso2} w={52} className="mt-0.5" /><div><h2 id="war-t" className="text-xl leading-tight">Dichiarare guerra? {foe.name}</h2><p className="mt-1.5 text-dim">{attack ? 'Questo attacco' : 'Questo percorso'} richiede di entrare in guerra. Gli accordi in vigore decadono e la tua reputazione cala.</p>{allies && <p className="mt-1.5 text-hostile2">Entreranno in guerra anche: {allies}.</p>}</div></div>
        <div className="flex gap-2 border-t border-line p-3"><Btn data-testid="war-cancel" className="flex-1" onClick={() => void confirmPendingOrder(false)}>Annulla ordine</Btn><Btn data-testid="war-confirm" variant="danger" className="flex-1" onClick={() => void confirmPendingOrder(true)}>Dichiara guerra</Btn></div>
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
  const go = () => { if (t.pos) { focusOn(t.pos, 5.5); } dismiss(t.id); };
  return (
    <div data-testid="toast" className={cx('plate a-right pointer-events-auto flex w-full items-start border-l-[3px]', TONE[t.severity])} onPointerEnter={() => setHold(true)} onPointerLeave={() => setHold(false)}>
      <button type="button" onClick={go} className="flex min-w-0 flex-1 items-start gap-2 px-2.5 py-2 text-left" title={t.pos ? 'Mostra sulla mappa' : undefined}>
        <Icon name={ICON[t.severity]} size={17} className={cx('mt-px', INK[t.severity])} />
        <span className="min-w-0"><span className={cx('block font-medium leading-snug', compact && 'line-clamp-2')}>{t.title}</span>{t.body && !compact && <span className="mt-0.5 line-clamp-2 block leading-snug text-dim">{t.body}</span>}</span>
      </button>
      <button type="button" aria-label="Chiudi notifica" onClick={() => dismiss(t.id)} className="grid size-9 flex-none place-items-center text-faint hover:text-text"><Icon name="close" size={14} /></button>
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
  return <div className="plate pointer-events-auto flex flex-col"><B icon="plus" label="Avvicina" f={() => mapApi.zoomBy(1)} /><B icon="minus" label="Allontana" f={() => mapApi.zoomBy(-1)} />{cap && <B icon="capital" label="Vai alla capitale" f={goCapital} />}</div>;
}
