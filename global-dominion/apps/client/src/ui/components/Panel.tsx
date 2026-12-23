import { useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { useLayout } from '../lib/hooks.ts';
import { useUi } from '../lib/ui.ts';
import { Icon, type IconName } from './Icon.tsx';
import { cx } from './kit.tsx';

export interface PanelProps {
  title: ReactNode; sub?: ReactNode; icon?: IconName; lead?: ReactNode; actions?: ReactNode; onClose(): void; onBack?(): void;
  /** Lato d'aggancio su desktop. */
  side?: 'left' | 'right'; width?: number;
  /** Colore della nazione o dello stato, sul bordo superiore. */
  accent?: string;
  /** Altezza iniziale del foglio su telefono: metà schermo, tutto, o quanto basta al contenuto essenziale. */
  sheet?: 'half' | 'full' | 'peek';
  /** Altezza del foglio compatto, se diversa da quella predefinita. */
  peek?: string;
  tabs?: ReactNode; footer?: ReactNode;
  /** Dettaglio della voce scelta: a lato nei telefoni in orizzontale, altrimenti in fondo. */
  detail?: ReactNode; children: ReactNode; label: string; bodyClass?: string;
}
type Snap = 'peek' | 'half' | 'full';
export function Panel(p: PanelProps) {
  const layout = useLayout(), [snap, setSnap] = useState<Snap>(p.sheet ?? 'half'), [drag, setDrag] = useState(0), start = useRef<{ y: number; t: number } | null>(null), box = useRef<HTMLElement>(null);
  useEffect(() => { setSnap(p.sheet ?? 'half'); }, [p.label, p.sheet]);
  const close = () => { p.onClose(); };
  const down = (e: PointerEvent) => { if (layout !== 'sheet' || (e.target as HTMLElement).closest('button,input')) return; start.current = { y: e.clientY, t: performance.now() }; e.currentTarget.setPointerCapture(e.pointerId); };
  const move = (e: PointerEvent) => { if (start.current) setDrag(e.clientY - start.current.y); };
  const up = (e: PointerEvent) => {
    const s = start.current; if (!s) return; start.current = null; setDrag(0);
    const dy = e.clientY - s.y, fast = Math.abs(dy) / Math.max(1, performance.now() - s.t) > 0.5;
    if (Math.abs(dy) < 8) { setSnap((x) => (x === 'full' ? p.sheet === 'peek' ? 'peek' : 'half' : 'full')); return; }
    if (dy < -60 || (fast && dy < 0)) setSnap((x) => (x === 'peek' ? 'half' : 'full'));
    else if (dy > 60 || (fast && dy > 0)) { if (snap === 'full') setSnap('half'); else if (snap === 'half' && p.sheet === 'peek') setSnap('peek'); else close(); }
  };
  const isSheet = layout === 'sheet', full = isSheet && snap === 'full';
  useEffect(() => { useUi.setState({ sheetFull: full }); return () => useUi.setState({ sheetFull: false }); }, [full]);
  // il foglio occupa lo spazio tra barra superiore e inferiore: la mappa resta visibile sopra
  const h = { peek: p.peek ?? '15.5rem', half: '54%', full: '100%' }[snap];
  const style: React.CSSProperties = isSheet ? { height: `calc(${h} - ${drag}px)`, maxHeight: '100%' } : layout === 'side' ? { width: (p.width ?? 0) >= 700 ? '100%' : 'min(24rem, 54vw)' } : { width: `${(p.width ?? 392) / 16}rem`, maxWidth: 'calc(100vw - 1.5rem)' };
  return (
    <section ref={box} aria-label={p.label} data-testid="panel" data-panel={p.label} data-cover={isSheet ? 'bottom' : p.side ?? 'left'}
      className={cx('plate pointer-events-auto absolute flex flex-col', isSheet ? 'a-up inset-x-0 bottom-0 border-x-0 border-b-0' : p.side === 'right' ? 'a-right right-0 max-h-full border-r-0' : 'a-left left-0 max-h-full border-l-0', !isSheet && 'top-0', isSheet && !drag && 'transition-[height] duration-150')} style={{ ...style, borderTop: `2px solid ${p.accent ?? 'var(--color-line2)'}` }}>
      <header className={cx('relative flex min-h-12 flex-none items-center gap-2 border-b border-line bg-raise/60 pl-3 pr-1', isSheet && 'touch-none pt-2')} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { start.current = null; setDrag(0); }}>
        {isSheet && <span className="absolute left-1/2 top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-line2" aria-hidden />}
        {p.onBack && <button type="button" className="icon-btn -ml-2" aria-label="Indietro" onClick={() => { p.onBack!(); }}><Icon name="back" /></button>}
        {p.lead ?? (p.icon && <Icon name={p.icon} size={20} className="text-dim" />)}
        <div className="min-w-0 flex-1 py-1"><h2 className="truncate text-[1.25rem] leading-tight">{p.title}</h2>{p.sub && <div className="truncate text-[0.82rem] leading-tight text-dim">{p.sub}</div>}</div>
        {p.actions}
        <button type="button" data-testid="panel-close" className="icon-btn" aria-label="Chiudi pannello" title="Chiudi (Esc)" onClick={close}><Icon name="close" /></button>
      </header>
      {p.tabs}
      <div className="flex min-h-0 flex-1"><div className={cx('scroll min-h-0 min-w-0 flex-1', p.bodyClass ?? 'px-3 pb-4')}>{p.children}</div>{p.detail && layout === 'side' && <aside className="scroll w-64 flex-none border-l border-line bg-raise/50 p-2.5">{p.detail}</aside>}</div>
      {p.detail && layout !== 'side' && <footer className="flex-none border-t border-line bg-raise/50 p-2.5">{p.detail}</footer>}
      {p.footer && <footer className="flex-none border-t border-line bg-raise/50 p-2">{p.footer}</footer>}
    </section>
  );
}
