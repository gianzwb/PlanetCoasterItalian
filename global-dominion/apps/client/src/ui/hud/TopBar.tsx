import { memo, useState } from 'react';
import { RESOURCE_IDS, SPEEDS, tickToDay, type GameSpeed, type ResourceId } from '@gd/shared';
import { useShallow } from 'zustand/react/shallow';
import { useGame } from '../../game/store.ts';
import { RESOURCE, clock, compact, dateShort, num, signed } from '../lib/format.ts';
import { useLayout, useLive, useNation, useRoomy } from '../lib/hooks.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Flag, ResIcon, cx } from '../components/kit.tsx';

/** Ultima velocità diversa da zero, per riprendere dopo la pausa. */
let lastSpeed: GameSpeed = 1;
const speedText = (x: number): string => `${String(x).replace('.', ',')}×`;
export function setSpeed(s: GameSpeed): void { if (s) lastSpeed = s; useGame.getState().setSpeed(s); }
export function togglePause(): void { const s = useGame.getState().speed; if (s) lastSpeed = s; setSpeed(s ? 0 : lastSpeed); }

const Resource = memo(function Resource({ r, open, onOpen, inline }: { r: ResourceId; open: boolean; onOpen(r: ResourceId | null): void; inline: boolean }) {
  const v = useGame(useShallow((s) => { const m = s.me; return m ? { stock: Math.trunc(m.resources[r]), net: Math.round(m.income[r] - m.expenses[r]), short: m.shortages.includes(r), full: m.capacity[r] > 0 && m.resources[r] >= m.capacity[r] * 0.995 } : { stock: 0, net: 0, short: false, full: false }; }));
  const net = <span className={cx('num leading-none', inline ? 'text-[0.85rem]' : 'text-[0.82rem]', v.short || v.net < 0 ? 'text-hostile2' : v.net > 0 ? 'text-good' : 'text-faint')}>{signed(v.net)}</span>;
  return (
    <button type="button" aria-expanded={open} aria-label={`${RESOURCE[r].name}: ${num(v.stock)}, ${signed(v.net, num)} al giorno${v.short ? ', in esaurimento' : ''}`} title={RESOURCE[r].name} onClick={() => { onOpen(open ? null : r); }}
      className={cx('row-hit flex h-full flex-none items-center gap-1.5 border-r border-line/70 text-left', inline ? 'px-2.5' : 'min-w-[5.1rem] max-w-32 flex-1! px-2.5', open && 'bg-white/8', v.short && 'bg-hostile/20')}>
      <ResIcon r={r} size={inline ? 16 : 20} />
      {inline ? <><span className="num text-[1.02rem] leading-none">{compact(v.stock)}</span>{net}</>
        : <span className="flex flex-col gap-0.5"><span className={cx('num text-[1.08rem] leading-none', v.full && 'text-amber2')}>{compact(v.stock)}</span>{net}</span>}
    </button>
  );
});
function ResourceDetail({ r, onClose }: { r: ResourceId; onClose(): void }) {
  const me = useGame((s) => s.me);
  if (!me) return null;
  const stock = me.resources[r], inc = me.income[r], exp = me.expenses[r], net = inc - exp, cap = me.capacity[r], short = me.shortages.includes(r);
  const eta = net < 0 && stock > 0 ? `Scorte esaurite tra ${num(Math.max(1, Math.floor(stock / -net)))} giorni a questo ritmo.` : net > 0 && cap > stock ? `Deposito pieno tra ${num(Math.ceil((cap - stock) / net))} giorni.` : null;
  const L = ({ k, v, c }: { k: string; v: string; c?: string }) => <div className="flex justify-between gap-6 py-0.5"><span className="text-dim">{k}</span><span className={cx('num text-[1.05rem]', c)}>{v}</span></div>;
  return (
    <div className="plate a-fade pointer-events-auto w-64 p-3" role="dialog" aria-label={`Dettaglio ${RESOURCE[r].name}`}>
      <div className="mb-1.5 flex items-center gap-2"><ResIcon r={r} size={20} /><h2 className="flex-1 text-lg leading-none">{RESOURCE[r].name}</h2><button type="button" aria-label="Chiudi" className="-m-1 p-1 text-dim hover:text-text" onClick={onClose}><Icon name="close" size={16} /></button></div>
      <L k="Scorta" v={num(stock)} />{cap > 0 && <><L k="Capienza" v={num(cap)} /><Bar value={stock / cap} tone={short ? 'hostile' : 'amber'} className="my-1" label="Riempimento deposito" /></>}
      <L k="Entrate al giorno" v={signed(inc, num)} c="text-good" /><L k="Uscite al giorno" v={signed(-exp, num)} c="text-hostile2" />
      <div className="mt-1 border-t border-line pt-1"><L k="Saldo" v={signed(net, num)} c={net < 0 ? 'text-hostile2' : 'text-good'} /></div>
      {(short || eta) && <p className={cx('mt-1.5 leading-snug', short || net < 0 ? 'text-hostile2' : 'text-dim')}>{short ? 'Risorsa esaurita: efficienza e morale calano finché manca. ' : ''}{eta}</p>}
    </div>
  );
}
function Clock({ compact: c }: { compact?: boolean }) {
  const start = useGame((s) => s.startDate), t = useLive(250);
  return c
    ? <div className="min-w-0 leading-none"><div className="num truncate text-[1.02rem] leading-none">{clock(start, t)}<span className="ml-1.5 text-dim">Giorno {tickToDay(t)}</span></div><div className="mt-0.5 truncate text-[0.78rem] leading-tight text-dim">{dateShort(start, t)}</div></div>
    : <div className="w-[8.2rem] px-3 text-right"><div className="num text-[1.12rem] leading-none">{clock(start, t)}<span className="ml-2 text-dim">Giorno {tickToDay(t)}</span></div><div className="mt-1 text-[0.8rem] leading-none text-dim">{dateShort(start, t)}</div></div>;
}
function Victory({ small }: { small?: boolean }) {
  const v = useGame(useShallow((s) => ({ vp: s.me?.victoryPoints ?? 0, goal: s.settings?.victoryGoal ?? 0 })));
  return (
    <button type="button" onClick={() => { useGame.getState().openPanel('ranking'); }} aria-label={`Punti vittoria: ${v.vp} su ${v.goal}`} title="Punti vittoria" className={cx('row-hit flex h-full flex-none items-center gap-1.5', small ? 'px-1.5' : 'border-l border-line/70 px-3')}>
      <Icon name="star" size={15} className="text-amber" />
      <span className="flex flex-col gap-1"><span className="num text-[1.02rem] leading-none">{num(v.vp)}<span className="text-[0.82rem] text-dim">/{num(v.goal)}</span></span>{!small && <Bar value={v.goal ? v.vp / v.goal : 0} className="h-1 w-16" label="Progresso verso la vittoria" />}</span>
    </button>
  );
}
function Speed({ small }: { small?: boolean }) {
  const speed = useGame((s) => s.speed), [open, setOpen] = useState(false), shown = speed || lastSpeed;
  const pause = <button type="button" data-testid="speed-0" aria-label={speed ? 'Pausa' : 'Riprendi'} title={speed ? 'Pausa (spazio)' : 'Riprendi (spazio)'} onClick={togglePause} className={cx('grid h-full flex-none place-items-center', small ? 'w-11' : 'w-10', speed ? 'text-dim hover:text-text' : 'bg-amber text-[#1b1303]')}><Icon name={speed ? 'pause' : 'play'} size={18} /></button>;
  if (!small) return (
    <div className="flex h-full flex-none border-l border-line/70" role="group" aria-label="Velocità del tempo">{pause}
      {SPEEDS.filter((x) => x > 0).map((x) => <button key={x} type="button" data-testid={`speed-${x}`} aria-pressed={speed === x} aria-label={`Velocità ${speedText(x)}`} onClick={() => setSpeed(x)} className={cx('num h-full min-w-9 px-1 border-l border-line/50 text-[1.05rem]', speed === x ? 'bg-raise2 text-amber2 shadow-[inset_0_-2px_0_var(--color-amber)]' : 'text-dim hover:text-text')}>{speedText(x)}</button>)}
    </div>
  );
  return (
    <div className="relative flex h-full flex-none border-l border-line/70">{pause}
      <button type="button" data-testid="speed-menu" aria-expanded={open} aria-label={`Velocità ${speedText(shown)}, cambia`} onClick={() => { setOpen(!open); }} className={cx('num w-11 border-l border-line/50 text-[1.1rem]', speed ? 'text-amber2' : 'text-dim')}>{speedText(shown)}</button>
      {open && <div className="plate a-fade absolute right-0 top-full z-30 flex" role="group" aria-label="Velocità del tempo">{SPEEDS.filter((x) => x > 0).map((x) => <button key={x} type="button" data-testid={`speed-${x}`} aria-pressed={speed === x} onClick={() => { setSpeed(x); setOpen(false); }} className={cx('num size-12 border-l border-line/60 text-[1.15rem] first:border-0', speed === x ? 'bg-raise2 text-amber2' : 'text-text')}>{speedText(x)}</button>)}</div>}
    </div>
  );
}
export function TopBar() {
  const layout = useLayout(), roomy = useRoomy(), id = useGame((s) => s.playerNationId), nation = useNation(id), [res, setRes] = useState<ResourceId | null>(null);
  const flag = (w: number, name: boolean) => (
    <button type="button" onClick={() => { useGame.getState().openPanel('nation', id); }} aria-label={`${nation?.name ?? 'Nazione'}: apri la scheda della nazione`} className={cx('row-hit flex h-full flex-none items-center gap-2.5 border-r border-line/70 pl-3', name ? 'pr-3' : 'pr-2.5')}>
      <Flag iso2={nation?.iso2} w={w} />{name && <span className="cond max-w-44 truncate text-[1.22rem] font-semibold leading-none">{nation?.name}</span>}
    </button>
  );
  const resources = (inline: boolean) => <div className="noscroll flex h-full min-w-0 flex-1" role="group" aria-label="Risorse">{RESOURCE_IDS.map((r) => <Resource key={r} r={r} open={res === r} onOpen={setRes} inline={inline} />)}</div>;
  return (
    <div data-cover="top" className="pointer-events-none relative z-20 flex-none" style={{ paddingLeft: 'var(--sal)', paddingRight: 'var(--sar)', paddingTop: 'var(--sat)' }}>
      <div className="bar absolute inset-0 border-b border-line shadow-[0_1px_0_rgb(0_0_0/0.6),0_6px_18px_rgb(0_0_0/0.35)]" aria-hidden />
      {layout === 'desktop' ? (
        <div className="pointer-events-auto relative flex h-13 items-stretch">{flag(34, roomy)}{resources(false)}<div className="flex items-center"><Clock /></div><Victory small={!roomy} /><Speed small={!roomy} /></div>
      ) : layout === 'side' ? (
        <div className="pointer-events-auto relative flex h-11 items-stretch">{flag(28, false)}{resources(true)}<div className="flex items-center border-l border-line/70 px-2.5"><Clock compact /></div><Victory small /><Speed small /></div>
      ) : (
        <div className="pointer-events-auto relative"><div className="flex h-11 items-stretch border-b border-line/70">{flag(30, false)}<div className="flex min-w-0 flex-1 items-center pl-2.5"><Clock compact /></div><Victory small /><Speed small /></div><div className="flex h-9">{resources(true)}</div></div>
      )}
      {res && <div className={cx('absolute top-full z-30 mt-1.5', layout === 'desktop' ? 'left-3' : 'left-1/2 -translate-x-1/2')}><ResourceDetail r={res} onClose={() => setRes(null)} /></div>}
    </div>
  );
}
