import { useEffect, useRef, useState, type ReactNode } from 'react';
/** Elenco a righe di altezza fissa dentro il contenitore «.scroll» più vicino: disegna solo le righe visibili. */
export function VirtualList<T>({ items, height, render, keyOf, className }: { items: T[]; height: number; render(t: T, i: number): ReactNode; keyOf(t: T): string; className?: string }) {
  const ref = useRef<HTMLUListElement>(null), [win, setWin] = useState<[number, number]>([0, 24]);
  useEffect(() => {
    const el = ref.current, box = el?.closest<HTMLElement>('.scroll');
    if (!el || !box) return;
    let raf = 0;
    const f = () => { raf = 0; const top = box.getBoundingClientRect().top - el.getBoundingClientRect().top; const a = Math.max(0, Math.floor(top / height) - 5), b = Math.ceil((top + box.clientHeight) / height) + 5; setWin((w) => (w[0] === a && w[1] === b ? w : [a, b])); };
    const g = () => { if (!raf) raf = requestAnimationFrame(f); };
    f(); box.addEventListener('scroll', g, { passive: true }); const ro = new ResizeObserver(g); ro.observe(box);
    return () => { box.removeEventListener('scroll', g); ro.disconnect(); cancelAnimationFrame(raf); };
  }, [height, items.length]);
  const a = Math.min(win[0], items.length), b = Math.min(win[1], items.length);
  return <ul ref={ref} className={className} style={{ height: items.length * height, position: 'relative' }}>{items.slice(a, b).map((t, i) => <li key={keyOf(t)} style={{ position: 'absolute', left: 0, right: 0, top: (a + i) * height, height }}>{render(t, a + i)}</li>)}</ul>;
}
