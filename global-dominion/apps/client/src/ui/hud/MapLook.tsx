// Aspetto della mappa: politica (colori nazionali) o strategica (colori per rapporto col giocatore).
import { useGame, type StrategicColors } from '../../game/store.ts';
import { useLayout } from '../lib/hooks.ts';
import { useUi } from '../lib/ui.ts';
import { Icon } from '../components/Icon.tsx';
import { cx } from '../components/kit.tsx';
import { UNSEEN_SHADE, mix } from '../../map/strategic.ts';

export type ColorKey = Exclude<keyof StrategicColors, 'ownNational'>;
export const LOOK: { key: ColorKey; name: string; hint: string }[] = [
  { key: 'own', name: 'Il tuo territorio', hint: 'Province che controlli' }, { key: 'ally', name: 'Alleati', hint: 'Coalizione e accordi militari' }, { key: 'neutral', name: 'Neutrali', hint: 'Nazioni con cui sei in pace' },
  { key: 'enemy', name: 'Nemici', hint: 'Nazioni in guerra con te' }, { key: 'unknown', name: 'Più scuro: mai osservato', hint: 'Il colore del rapporto, scurito finché non osservi il territorio' }, { key: 'uncontrolled', name: 'Senza controllo', hint: 'Territorio di nessuna nazione attiva' },
];
export function useOwnColor(): string { return useGame((s) => (s.strategicColors.ownNational ? s.nationById[s.playerNationId ?? '']?.color ?? s.strategicColors.own : s.strategicColors.own)); }
export function toggleMapStyle(): void { const s = useGame.getState(); s.setMapStyle(s.mapStyle === 'strategic' ? 'political' : 'strategic'); }
export function MapStyleButton() {
  const on = useGame((s) => s.mapStyle === 'strategic'), label = on ? 'Mappa strategica: passa a quella politica (V)' : 'Mappa politica: passa a quella strategica (V)';
  return <button type="button" data-testid="map-style" aria-pressed={on} aria-label={label} title={label} onClick={toggleMapStyle} className={cx('grid size-10 place-items-center border-b border-line last:border-0 pointer-coarse:size-11', on ? 'bg-amber text-[#1b1303]' : 'text-dim hover:bg-white/5 hover:text-text')}><Icon name="layers" size={19} /></button>;
}
export function Legend() {
  const on = useGame((s) => s.mapStyle === 'strategic'), colors = useGame((s) => s.strategicColors), own = useOwnColor(), layout = useLayout(), open = useUi((s) => s.prefs.legend), setPrefs = useUi((s) => s.setPrefs);
  if (!on) return null;
  const [a, b, c] = ([colors.ally, colors.neutral, colors.enemy] as const).map((x) => mix(x, colors.unknown, UNSEEN_SHADE)), unseen = `linear-gradient(90deg, ${a} 33%, ${b} 33% 66%, ${c} 66%)`;
  return <div data-testid="map-legend" className="plate a-fade pointer-events-auto">
    <button type="button" aria-expanded={open} onClick={() => setPrefs({ legend: !open })} className="flex min-h-9 w-full items-center gap-2 px-2.5 text-left pointer-coarse:min-h-11"><span className="cond flex-1 font-semibold">Mappa strategica</span><Icon name={open ? 'down' : 'up'} size={14} className="text-dim" /></button>
    {open && <ul className={cx('grid gap-x-3 gap-y-1 border-t border-line/60 px-2.5 py-2', layout === 'desktop' ? '' : 'grid-cols-2')}>{LOOK.map((l) => <li key={l.key} className="flex items-center gap-2 whitespace-nowrap leading-tight" title={l.hint}><i className="size-3.5 flex-none border border-white/35" style={{ background: l.key === 'own' ? own : l.key === 'unknown' ? unseen : colors[l.key] }} />{l.name}</li>)}</ul>}
  </div>;
}
