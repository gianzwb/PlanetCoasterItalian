import { flagUrl } from '../../app/packed.ts';
import { memo, useEffect, useRef, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { RESOURCE_IDS, type NationId, type ResourceBundle, type ResourceId, type UnitTypeId } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { RESOURCE, asset, compact, num } from '../lib/format.ts';
import { useUi } from '../lib/ui.ts';
import { Icon, type IconName } from './Icon.tsx';

export const cx = (...a: (string | false | null | undefined)[]): string => a.filter(Boolean).join(' ');

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: 'default' | 'primary' | 'danger' | 'ghost'; icon?: IconName };
export function Btn({ variant = 'default', icon, className, children, ...p }: BtnProps) {
  return (
    <button type="button" className={cx('btn', variant !== 'default' && `btn-${variant}`, className)} {...p}>
      {icon && <Icon name={icon} size={17} />}{children}
    </button>
  );
}
export function IconBtn({ icon, label, className, onClick, size = 19, active, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName; label: string; size?: number; active?: boolean }) {
  return <button type="button" aria-label={label} title={label} aria-pressed={active} className={cx('icon-btn', active && 'text-amber2!', className)} onClick={(e) => { onClick?.(e); }} {...p}><Icon name={icon} size={size} /></button>;
}
export const Flag = memo(function Flag({ iso2, w = 24, className }: { iso2: string | undefined; w?: number; className?: string }) {
  return iso2 ? <img src={flagUrl(iso2)} alt="" width={w} height={(w * 3) / 4} draggable={false} loading="lazy" className={cx('flex-none border border-black/60 object-cover', className)} style={{ width: w, height: (w * 3) / 4 }} /> : null;
});
export function NationTag({ id, w = 20, link = true, className }: { id: NationId; w?: number; link?: boolean; className?: string }) {
  const n = useGame((s) => s.nationById[id]);
  if (!n) return null;
  const body = <><Flag iso2={n.iso2} w={w} /><span className="truncate">{n.name}</span></>;
  return link
    ? <button type="button" className={cx('inline-flex min-w-0 items-center gap-1.5 text-left hover:text-amber2', className)} onClick={() => { useGame.getState().openPanel('nation', id); }}>{body}</button>
    : <span className={cx('inline-flex min-w-0 items-center gap-1.5', className)}>{body}</span>;
}
export const UnitImg = memo(function UnitImg({ type, className }: { type: UnitTypeId; className?: string }) {
  return <img src={asset(`units/cards/${type}.webp`)} alt="" draggable={false} loading="lazy" className={cx('unit-stage aspect-[8/5] object-contain', className)} />;
});
/** Costo: in rosso ciò che manca. */
export function Cost({ cost, stock, className }: { cost: ResourceBundle; stock?: ResourceBundle | null; className?: string }) {
  return (
    <span className={cx('flex flex-wrap items-center gap-x-2.5 gap-y-0.5', className)}>
      {RESOURCE_IDS.filter((r) => cost[r]).map((r) => {
        const short = !!stock && (stock[r] ?? 0) < cost[r]!;
        return <span key={r} className={cx('num inline-flex items-center gap-1 text-[0.95rem]', short ? 'text-hostile2' : 'text-text')} title={`${RESOURCE[r].name}${short ? ': non bastano' : ''}`}><ResIcon r={r} size={15} />{compact(cost[r]!)}</span>;
      })}
    </span>
  );
}
export const ResIcon = ({ r, size = 17 }: { r: ResourceId; size?: number }) => <span style={{ color: RESOURCE[r].color, display: 'inline-flex' }}><Icon name={r} size={size} /></span>;

export function Bar({ value, tone = 'amber', className, label }: { value: number; tone?: 'amber' | 'good' | 'hostile' | 'ally' | 'auto' | 'dim'; className?: string; label?: string }) {
  const v = Math.max(0, Math.min(1, value)), t = tone === 'auto' ? (v > 0.6 ? 'good' : v > 0.3 ? 'amber' : 'hostile') : tone;
  const bg = { amber: 'bg-amber', good: 'bg-good', hostile: 'bg-hostile', ally: 'bg-ally', dim: 'bg-line2' }[t];
  return <div role="progressbar" aria-label={label} aria-valuenow={Math.round(v * 100)} aria-valuemin={0} aria-valuemax={100} className={cx('h-1.5 overflow-hidden bg-ink ring-1 ring-line', className)}><div className={cx('h-full', bg)} style={{ width: `${v * 100}%` }} /></div>;
}
export function Tabs<T extends string>({ tabs, value, onChange, className }: { tabs: { id: NoInfer<T>; label: string; badge?: number; icon?: IconName }[]; value: T; onChange(v: NoInfer<T>): void; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { const box = ref.current, el = box?.querySelector<HTMLElement>('[aria-selected=true]'); if (box && el && box.scrollWidth > box.clientWidth) box.scrollTo({ left: el.offsetLeft - box.clientWidth / 2 + el.clientWidth / 2 }); }, [value]);
  return (
    <div ref={ref} role="tablist" className={cx('noscroll relative flex flex-none border-b border-line bg-ink/40', className)}>
      {tabs.map((t) => (
        <button key={t.id} type="button" role="tab" aria-selected={value === t.id} onClick={() => { onChange(t.id); }}
          className={cx('cond relative flex min-h-10 flex-1 items-center justify-center gap-1.5 whitespace-nowrap px-3 text-[1.02rem] font-semibold pointer-coarse:min-h-11', value === t.id ? 'bg-raise text-text shadow-[inset_0_2px_0_var(--color-amber)]' : 'text-dim hover:text-text')}>
          {t.icon && <Icon name={t.icon} size={16} />}{t.label}{!!t.badge && <Badge n={t.badge} />}
        </button>
      ))}
    </div>
  );
}
export const Badge = ({ n, tone = 'amber', className }: { n: number; tone?: 'amber' | 'hostile'; className?: string }) => <span className={cx('num inline-flex h-4 min-w-4 items-center justify-center rounded-full px-1 text-[0.78rem] leading-none', tone === 'amber' ? 'bg-amber text-[#1b1303]' : 'bg-hostile text-white', className)}>{n > 99 ? '99+' : n}</span>;

/** Riga dato: etichetta a sinistra, valore a destra. */
export function Row({ label, children, className }: { label: ReactNode; children: ReactNode; className?: string }) {
  return <div className={cx('flex min-h-7 items-center justify-between gap-3 border-b border-line/60 py-1 last:border-0', className)}><span className="text-dim">{label}</span><span className="num text-right text-[1.02rem]">{children}</span></div>;
}
export const H = ({ children, right, className }: { children: ReactNode; right?: ReactNode; className?: string }) => <div className={cx('flex items-end justify-between gap-2 pb-1 pt-3', className)}><h3 className="text-[1.08rem] leading-none text-text">{children}</h3>{right}</div>;
export const Empty = ({ icon = 'info', children }: { icon?: IconName; children: ReactNode }) => <div className="flex flex-col items-center gap-2 px-6 py-10 text-center text-dim"><Icon name={icon} size={28} className="text-line2" /><p className="max-w-72">{children}</p></div>;

export function Segmented<T extends string | number>({ options, value, onChange, label, className, testid }: { testid?: string; options: { id: NoInfer<T>; label: ReactNode; title?: string }[]; value: T; onChange(v: NoInfer<T>): void; label: string; className?: string }) {
  return (
    <div role="radiogroup" aria-label={label} className={cx('flex border border-line2 bg-ink', className)}>
      {options.map((o) => <button key={String(o.id)} type="button" role="radio" data-testid={testid && `${testid}-${o.id}`} aria-checked={value === o.id} title={o.title} onClick={() => { onChange(o.id); }} className={cx('cond min-h-9 flex-1 px-2 text-[0.98rem] font-semibold leading-tight pointer-coarse:min-h-11', value === o.id ? 'bg-amber text-[#1b1303]' : 'text-dim hover:bg-white/5 hover:text-text')}>{o.label}</button>)}
    </div>
  );
}
export function Stepper({ value, min = 0, max, onChange, label }: { value: number; min?: number; max: number; onChange(v: number): void; label: string }) {
  return (
    <div className="flex flex-none items-center border border-line2 bg-ink" role="group" aria-label={label}>
      <button type="button" aria-label="Diminuisci" disabled={value <= min} onClick={() => { onChange(value - 1); }} className="grid size-9 place-items-center text-dim hover:text-text disabled:opacity-30 pointer-coarse:size-11"><Icon name="minus" size={16} /></button>
      <span className="num min-w-8 text-center text-lg">{num(value)}</span>
      <button type="button" aria-label="Aumenta" disabled={value >= max} onClick={() => { onChange(value + 1); }} className="grid size-9 place-items-center text-dim hover:text-text disabled:opacity-30 pointer-coarse:size-11"><Icon name="plus" size={16} /></button>
    </div>
  );
}
export function Range({ value, max, min = 0, step = 1, onChange, label, disabled }: { value: number; min?: number; max: number; step?: number; onChange(v: number): void; label: string; disabled?: boolean }) {
  const f = max > min ? ((value - min) / (max - min)) * 100 : 0;
  return <input type="range" aria-label={label} min={min} max={max} step={step} value={value} disabled={disabled} onChange={(e) => onChange(Number(e.target.value))} style={{ '--fill': `${f}%` } as React.CSSProperties} />;
}
export function SearchField({ value, onChange, placeholder, testid }: { testid?: string; value: string; onChange(v: string): void; placeholder: string }) {
  return <label className="relative block flex-1"><Icon name="search" size={16} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-faint" /><input data-testid={testid} className="field pl-8!" type="search" value={value} onChange={(e) => onChange(e.target.value)} placeholder={placeholder} aria-label={placeholder} /></label>;
}

/** Finestra modale: solo per conferme che contano. */
export function DialogHost() {
  const d = useUi((s) => s.dialog), ref = useRef<HTMLButtonElement>(null);
  useEffect(() => { if (d) ref.current?.focus(); }, [d]);
  if (!d) return null;
  return (
    <div className="a-fade absolute inset-0 z-50 grid place-items-center bg-black/55 p-4" onClick={() => d.resolve(false)} onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); d.resolve(false); } }}>
      <div role="alertdialog" aria-modal="true" aria-labelledby="dlg-t" aria-describedby="dlg-b" className={cx('plate a-up w-full max-w-sm border-t-2', d.danger ? 'border-t-hostile' : 'border-t-amber')} onClick={(e) => e.stopPropagation()}>
        <div className="p-4"><h2 id="dlg-t" className="text-xl leading-tight">{d.title}</h2><p id="dlg-b" className="mt-2 whitespace-pre-line text-dim">{d.body}</p></div>
        <div className="flex gap-2 border-t border-line p-3"><Btn data-testid="dialog-cancel" className="flex-1" onClick={() => d.resolve(false)}>{d.cancel ?? 'Annulla'}</Btn><button ref={ref} type="button" data-testid="dialog-ok" className={cx('btn flex-1', d.danger ? 'btn-danger' : 'btn-primary')} onClick={() => { d.resolve(true); }}>{d.confirm}</button></div>
      </div>
    </div>
  );
}
