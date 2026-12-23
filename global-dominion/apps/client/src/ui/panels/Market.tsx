import { useEffect, useMemo, useRef, useState } from 'react';
import { TRADABLE_IDS, type MarketState, type TradableId } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { RESOURCE, dec1, dec2, num } from '../lib/format.ts';
import { Btn, Range, ResIcon, Row, Segmented, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';

const E = 0.3; // 1 − elasticità della borsa: gli ordini grandi muovono il prezzo
/** Totale esatto di un ordine: integrale della curva prezzo ∝ scorta^−0,7. */
function orderValue(m: MarketState, r: TradableId, n: number, side: 'buy' | 'sell'): number {
  const s = m.stock[r], a = m.prices[r] * s ** 0.7;
  return side === 'buy' ? (a * (s ** E - Math.max(1, s - n) ** E)) / E : (a * ((s + n) ** E - s ** E)) / E;
}
const change = (m: MarketState, r: TradableId): number => { const h = m.history[r], prev = h[h.length - 1] ?? m.prices[r]; return prev ? (m.prices[r] / prev - 1) * 100 : 0; };
export function MarketPanel() {
  const m = useGame((s) => s.market), me = useGame((s) => s.me), cmd = useGame((s) => s.command), [r, setR] = useState<TradableId>('oil'), [side, setSide] = useState<'buy' | 'sell'>('buy'), [amount, setAmount] = useState(0);
  useEffect(() => { setAmount(0); }, [r, side]);
  if (!m || !me) return null;
  const fee = Math.max(0.01, 0.04 + (me.modifiers.tradeFee ?? 0)), stock = Math.floor(me.resources[r]), money = me.resources.money, room = Math.max(0, Math.floor(me.capacity[r] - me.resources[r]));
  const max = side === 'sell' ? stock : maxBuy(m, r, money, fee, room), n = Math.min(amount, max), gross = orderValue(m, r, n, side), total = side === 'buy' ? gross * (1 + fee) : gross * (1 - fee), avg = n ? gross / n : m.prices[r], step = max > 2000 ? 50 : max > 200 ? 10 : 1;
  return (
    <Panel label="Borsa" title="Borsa mondiale" icon="market" width={400} sheet="full" onClose={() => useGame.getState().openPanel(null)} sub={`Commissione ${dec1(fee * 100)}%`} bodyClass="pb-4">
      <ul className="divide-y divide-line/70 border-b border-line">{TRADABLE_IDS.map((k) => { const d = change(m, k); return (
        <li key={k}><button type="button" data-testid={`market-row-${k}`} aria-pressed={k === r} onClick={() => { setR(k); }} className={cx('row-hit flex w-full items-center gap-3 px-3 py-2 text-left', k === r && 'bg-raise2 shadow-[inset_3px_0_0_var(--color-amber)]')}>
          <ResIcon r={k} size={22} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{RESOURCE[k].name}</span><span className="num text-[0.88rem] text-dim">Hai {num(me.resources[k])}</span></span>
          <Spark data={[...m.history[k], m.prices[k]]} /><span className="w-16 text-right"><span className="num block text-[1.12rem] leading-tight">{dec2(m.prices[k])}</span><span className={cx('num text-[0.88rem]', d > 0.05 ? 'text-good' : d < -0.05 ? 'text-hostile2' : 'text-dim')}>{d > 0.05 ? '▲' : d < -0.05 ? '▼' : ''} {dec1(Math.abs(d))}%</span></span>
        </button></li>); })}</ul>
      <div className="px-3">
        <div className="flex items-baseline justify-between pt-3"><h3 className="flex items-center gap-2 text-[1.2rem]"><ResIcon r={r} size={20} />{RESOURCE[r].name}</h3><span className="text-dim">Prezzo, ultimi 30 giorni</span></div>
        <PriceChart data={[...m.history[r], m.prices[r]]} />
        <Segmented className="mt-2" label="Operazione" testid="market-tab" value={side} onChange={setSide} options={[{ id: 'buy', label: 'Compra' }, { id: 'sell', label: 'Vendi' }]} />
        <div className="mt-2 flex items-center gap-3"><Range label="Quantità" max={Math.max(1, max)} step={step} value={n} disabled={max <= 0} onChange={setAmount} /><input data-testid="market-amount" className="field num w-24! flex-none text-right text-lg" inputMode="numeric" aria-label="Quantità" value={n || ''} placeholder="0" onChange={(e) => setAmount(Math.min(max, Number(e.target.value.replace(/\D/g, '')) || 0))} /></div>
        <div className="flex gap-1.5">{[0.25, 0.5, 1].map((f) => <button key={f} type="button" onClick={() => { setAmount(Math.floor(max * f)); }} className="cond min-h-8 flex-1 border border-line text-dim hover:text-text pointer-coarse:min-h-10">{f === 1 ? 'Massimo' : `${f * 100}%`}</button>)}</div>
        <div className="mt-2"><Row label="Prezzo medio">{dec2(avg)}</Row><Row label={side === 'buy' ? 'Spesa totale' : 'Ricavo netto'}><span className="inline-flex items-center gap-1.5 text-xl"><ResIcon r="money" size={17} />{num(total)}</span></Row></div>
        {max <= 0 && <p className="mt-1.5 text-dim">{side === 'sell' ? 'Non hai scorte da vendere.' : room < 1 ? 'Deposito pieno: non c’è spazio per altri acquisti.' : 'Denaro insufficiente per comprare.'}</p>}
        <Btn data-testid={`market-${side}`} variant="primary" className="mt-3 w-full" disabled={n <= 0} onClick={() => void cmd({ type: side === 'buy' ? 'marketBuy' : 'marketSell', resource: r, amount: n }).then((x) => { if (x.ok) setAmount(0); })}>{n > 0 ? `${side === 'buy' ? 'Compra' : 'Vendi'} ${num(n)}` : 'Scegli la quantità'}</Btn>
      </div>
    </Panel>
  );
}
/** Quantità massima acquistabile con il denaro e lo spazio disponibili (bisezione sulla curva). */
function maxBuy(m: MarketState, r: TradableId, money: number, fee: number, room: number): number {
  let lo = 0, hi = Math.min(room, Math.floor(m.stock[r] * 0.8));
  if (orderValue(m, r, hi, 'buy') * (1 + fee) <= money) return hi;
  while (hi - lo > 1) { const k = (lo + hi) >> 1; if (orderValue(m, r, k, 'buy') * (1 + fee) <= money) lo = k; else hi = k; }
  return lo;
}
const path = (d: number[], w: number, h: number, pad = 2): { line: string; x(i: number): number; y(v: number): number; min: number; max: number } => {
  const lo = Math.min(...d), hi = Math.max(...d), span = hi - lo || hi * 0.1 || 1, x = (i: number) => (d.length < 2 ? w / 2 : (i / (d.length - 1)) * w), y = (v: number) => pad + (1 - (v - lo) / span) * (h - pad * 2);
  return { line: d.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(v).toFixed(1)}`).join(''), x, y, min: lo, max: hi };
};
function Spark({ data }: { data: number[] }) {
  const p = useMemo(() => path(data, 64, 24), [data.join()]);
  return <svg width={64} height={24} className="flex-none text-dim" aria-hidden><path d={p.line} fill="none" stroke="currentColor" strokeWidth={1.6} strokeLinejoin="round" /></svg>;
}
function PriceChart({ data }: { data: number[] }) {
  const box = useRef<HTMLDivElement>(null), [w, setW] = useState(360), [at, setAt] = useState<number | null>(null), H = 96;
  useEffect(() => { const el = box.current; if (!el) return; const ro = new ResizeObserver(() => setW(el.clientWidth - 44)); ro.observe(el); return () => ro.disconnect(); }, []);
  const p = path(data, w, H, 8), i = at ?? data.length - 1, v = data[i]!, ago = data.length - 1 - i;
  const hit = (e: React.PointerEvent) => { const r = e.currentTarget.getBoundingClientRect(); setAt(Math.max(0, Math.min(data.length - 1, Math.round(((e.clientX - r.left) / w) * (data.length - 1))))); };
  return (
    <div ref={box} className="relative mt-1">
      <svg width="100%" height={H + 18} role="img" aria-label={`Prezzo: minimo ${dec2(p.min)}, massimo ${dec2(p.max)}, attuale ${dec2(data[data.length - 1]!)}`} onPointerMove={hit} onPointerDown={hit} onPointerLeave={() => setAt(null)}>
        {[p.max, p.min].map((g, k) => <g key={k}><line x1={0} x2={w} y1={p.y(g)} y2={p.y(g)} stroke="var(--color-line)" /><text x={w + 6} y={p.y(g) + 4} className="num" fontSize={13} fill="var(--color-dim)">{dec2(g)}</text></g>)}
        <path d={`${p.line}L${w} ${H}L0 ${H}Z`} fill="var(--color-amber)" opacity={0.1} /><path d={p.line} fill="none" stroke="var(--color-amber)" strokeWidth={2} strokeLinejoin="round" />
        {at !== null && <line x1={p.x(i)} x2={p.x(i)} y1={0} y2={H} stroke="var(--color-line2)" />}<circle cx={p.x(i)} cy={p.y(v)} r={4} fill="var(--color-amber2)" stroke="var(--color-panel)" strokeWidth={2} />
        <text x={0} y={H + 14} fontSize={12} fill="var(--color-dim)">{data.length > 1 ? `${data.length - 1} g fa` : ''}</text><text x={w} y={H + 14} fontSize={12} textAnchor="end" fill="var(--color-dim)">oggi</text>
      </svg>
      {at !== null && <div className="plate num pointer-events-none absolute -top-1 px-1.5 py-0.5 text-[0.95rem]" style={{ left: Math.min(w - 90, Math.max(0, p.x(i) - 40)) }}>{dec2(v)} <span className="text-dim">{ago ? `${ago} g fa` : 'oggi'}</span></div>}
    </div>
  );
}
