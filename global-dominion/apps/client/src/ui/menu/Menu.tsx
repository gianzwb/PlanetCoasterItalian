import { focusBox } from '../lib/camera.ts';
import { useEffect, useMemo, useState } from 'react';
import type { Continent, Difficulty, NationId, NationStatic, NationTier, SaveMeta } from '@gd/shared';
import { listSaves } from '../../game/saves.ts';
import { useGame } from '../../game/store.ts';
import * as map from '../../map/mapApi.ts';
import { CONTINENT, DIFFICULTY, TIER, compact, fold, gdp, num, plural, usable } from '../lib/format.ts';
import { useLayout } from '../lib/hooks.ts';
import { useUi } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Btn, Empty, Flag, IconBtn, SearchField, Segmented, cx } from '../components/kit.tsx';
import { VirtualList } from '../components/VirtualList.tsx';
import { HelpPanel, SavesPanel, SettingsPanel, openSave } from '../panels/System.tsx';

// L'API del menu arriva dal modulo mappa; finché non c'è, l'elenco funziona da solo.
const api = map as unknown as { onMenuNationPick?: (cb: (id: NationId) => void) => () => void; highlightNation?: (id: NationId | null) => void };

export const Wordmark = ({ small }: { small?: boolean }) => (
  <div className={cx('cond font-bold uppercase leading-[0.86] tracking-[0.01em] text-[#f1efe6]', small ? 'text-[2.6rem]' : 'text-[3.6rem] sm:text-[4.6rem]')} style={{ textShadow: '0 2px 0 rgb(0 0 0 / 0.55), 0 8px 30px rgb(0 0 0 / 0.5)' }}>
    <span className="block">Global</span><span className="block text-amber2">Dominion</span>
  </div>
);
export function LoadScreen() {
  const error = useGame((s) => s.error), boot = useGame((s) => s.boot);
  return (
    <div className="absolute inset-0 z-40 grid place-items-center bg-[radial-gradient(90%_70%_at_50%_40%,#1c262b,#0b0f11)] p-6">
      <div className="w-full max-w-sm"><Wordmark />
        {error ? <div className="mt-6 border-l-2 border-hostile pl-3"><p className="font-medium">La mappa non si è caricata.</p><p className="mt-1 text-dim">{error}</p><Btn variant="primary" className="mt-3" onClick={() => { useGame.setState({ error: null }); void boot(); }}>Riprova</Btn></div>
          : <div className="mt-6" role="status"><div className="h-1 overflow-hidden bg-raise2"><i className="block h-full w-1/3 bg-amber" style={{ animation: 'sweep 1.4s ease-in-out infinite', marginLeft: '-33%' }} /></div><p className="mt-2.5 text-dim">Caricamento della mappa del mondo</p></div>}
      </div>
    </div>
  );
}
export function Preparing() {
  const n = useGame((s) => s.world), slow = useSlow(12_000), error = useGame((s) => s.error);
  return <div className="a-fade absolute inset-0 z-40 grid place-items-center bg-ink/80"><div className="plate w-72 p-4 text-center" role="status"><p className="cond text-[1.3rem] font-semibold">Preparazione della partita</p><p className="mt-1 text-dim">{error ?? (slow ? 'Ci vuole più del previsto.' : `${n?.nations.length ?? ''} nazioni si schierano`)}</p><div className="mt-3 h-1 overflow-hidden bg-ink"><i className="block h-full w-1/3 bg-amber" style={{ animation: 'sweep 1.4s ease-in-out infinite', marginLeft: '-33%' }} /></div>{(error || slow) && <Btn className="mt-3" onClick={() => { useStart.setBusy?.(false); }}>Torna al menu</Btn>}</div></div>;
}
const useSlow = (ms: number) => { const [s, set] = useState(false); useEffect(() => { const t = setTimeout(() => set(true), ms); return () => clearTimeout(t); }, [ms]); return s; };
/** Riferimento all'interruttore dello schermo di preparazione, impostato da MenuRoot. */
const useStart: { setBusy?: (b: boolean) => void } = {};

export function MenuRoot() {
  const menu = useUi((s) => s.menu), [busy, setBusy] = useState(false);
  useEffect(() => { useStart.setBusy = setBusy; return () => { useStart.setBusy = undefined; }; }, []);
  return <>
    {menu === 'title' && <Title onBusy={setBusy} />}{menu === 'nations' && <Nations onStart={() => setBusy(true)} />}
    {(menu === 'saves' || menu === 'settings' || menu === 'help') && <div className="pointer-events-none absolute inset-0" style={{ paddingTop: 'calc(var(--sat) + 0.75rem)', paddingBottom: 'var(--sab)', paddingLeft: 'var(--sal)', paddingRight: 'var(--sar)' }}><div className="relative h-full">{menu === 'saves' ? <SavesPanel /> : menu === 'settings' ? <SettingsPanel /> : <HelpPanel />}</div></div>}
    {busy && <Preparing />}
  </>;
}
function Title({ onBusy }: { onBusy(b: boolean): void }) {
  const setMenu = useUi((s) => s.setMenu), [saves, setSaves] = useState<SaveMeta[]>([]), last = saves.find(usable), by = useGame((s) => s.nationById), layout = useLayout();
  useEffect(() => { let on = true; listSaves().then((l) => { if (on) setSaves(l); }, () => {}); return () => { on = false; }; }, []);
  const n = last && by[last.nationId];
  const Item = ({ id, icon, label, sub, onClick, main }: { id: string; icon: IconName; label: string; sub?: string; onClick(): void; main?: boolean }) => <button type="button" data-testid={`menu-${id}`} onClick={onClick} className={cx('group flex min-h-13 w-full items-center gap-3.5 border-b border-line/70 px-4 text-left last:border-0', main ? 'bg-amber text-[#1b1303] hover:bg-amber2' : 'hover:bg-white/5')}><Icon name={icon} size={22} className={main ? '' : 'text-amber2'} /><span className="min-w-0 flex-1"><span className="cond block text-[1.32rem] font-semibold leading-tight">{label}</span>{sub && <span className={cx('block truncate text-[0.84rem] leading-tight', main ? 'opacity-80' : 'text-dim')}>{sub}</span>}</span></button>;
  return (
    <div className={cx('pointer-events-none absolute inset-0 flex', layout === 'sheet' ? 'flex-col justify-between bg-[linear-gradient(180deg,rgb(9_13_15/0.78),transparent_42%,rgb(9_13_15/0.6))] p-4' : 'flex-col justify-center bg-[linear-gradient(90deg,rgb(9_13_15/0.88),rgb(9_13_15/0.55)_34%,transparent_62%)] px-[max(2rem,5vw)]')} style={{ paddingTop: 'calc(var(--sat) + 1.25rem)', paddingBottom: 'calc(var(--sab) + 1rem)' }}>
      <div className={cx(layout === 'side' && 'flex items-center gap-10')}>
        <div className={cx('flex-none', layout === 'desktop' && 'mb-7')}><Wordmark small={layout === 'side'} /><p className="mt-3 max-w-72 leading-snug text-[#c9d0d0]">Guida una nazione reale. Economia, diplomazia e guerra su una mappa del mondo che non si ferma.</p></div>
        {layout === 'side' && <div className="w-80"><Items /></div>}
      </div>
      {layout !== 'side' && <div className={cx(layout === 'desktop' ? 'w-84' : 'w-full')}><Items /></div>}
    </div>
  );
  function Items() {
    return <nav className="plate pointer-events-auto" aria-label="Menu iniziale">
      {last && <Item id="continue" main icon="play" label="Continua" sub={`${n?.name ?? 'Partita'}, giorno ${last.day}`} onClick={() => { onBusy(true); void openSave(last.id).then(() => setTimeout(() => { if (useGame.getState().toasts.length && useGame.getState().phase !== 'playing') onBusy(false); }, 200)); }} />}
      <Item id="new" main={!last} icon="war" label="Nuova partita" onClick={() => setMenu('nations')} />{saves.length > 0 && <Item id="load" icon="saves" label="Carica" onClick={() => setMenu('saves')} />}<Item id="settings" icon="settings" label="Impostazioni" onClick={() => setMenu('settings')} /><Item id="help" icon="help" label="Guida" onClick={() => setMenu('help')} />
    </nav>;
  }
}

let memo: { q: string; cont: Continent | 'all'; tier: NationTier | 0; diff: Difficulty; sel: NationId | null } = { q: '', cont: 'all', tier: 0, diff: 'normal', sel: null };
function Nations({ onStart }: { onStart(): void }) {
  const world = useGame((s) => s.world), by = useGame((s) => s.nationById), newGame = useGame((s) => s.newGame), setMenu = useUi((s) => s.setMenu), layout = useLayout(), [st, setSt] = useState(memo), upd = (p: Partial<typeof memo>) => setSt((s) => { memo = { ...s, ...p }; return memo; });
  const list = useMemo(() => { const k = fold(st.q.trim()); return (world?.nations ?? []).filter((n) => (st.cont === 'all' || n.continent === st.cont) && (!st.tier || n.tier === st.tier) && (!k || fold(n.name).includes(k) || fold(n.nameEn).includes(k))).sort((a, b) => a.tier - b.tier || b.gdp - a.gdp); }, [world, st.q, st.cont, st.tier]);
  const sel = st.sel ? by[st.sel] : undefined, pick = (id: NationId) => { const n = useGame.getState().nationById[id]; upd({ sel: id }); if (n) focusBox(n.bbox); };
  useEffect(() => api.onMenuNationPick?.(pick), []);
  useEffect(() => { api.highlightNation?.(st.sel); }, [st.sel]);
  useEffect(() => () => api.highlightNation?.(null), []);
  const start = () => { if (!sel) return; onStart(); newGame({ nationId: sel.id, difficulty: st.diff }); };
  const sheet = layout === 'sheet';
  return (
    <div className="pointer-events-none absolute inset-0 flex" style={{ paddingTop: 'var(--sat)', paddingLeft: 'var(--sal)', paddingRight: 'var(--sar)' }}>
      <section aria-label="Scelta della nazione" data-cover={sheet ? 'bottom' : 'left'} className={cx('plate pointer-events-auto absolute flex flex-col', sheet ? 'a-up inset-x-0 bottom-0 h-[68%] border-x-0' : 'a-left bottom-0 left-0 top-0 border-y-0 border-l-0', layout === 'desktop' ? 'w-[27rem]' : layout === 'side' ? 'w-[min(22rem,50vw)]' : '')}>
        <header className="flex min-h-12 flex-none items-center gap-1 border-b border-line bg-raise/60 pr-3"><IconBtn icon="back" label="Torna al menu" onClick={() => setMenu('title')} /><h1 className="flex-1 text-[1.35rem]">Scegli la nazione</h1><span className="num text-dim">{num(list.length)}</span></header>
        <div className="flex-none border-b border-line p-2"><SearchField testid="nation-search" value={st.q} onChange={(q) => upd({ q })} placeholder="Cerca per nome" /><div className="mt-2 flex gap-2"><select className="field flex-1" aria-label="Continente" value={st.cont} onChange={(e) => upd({ cont: e.target.value as Continent })}><option value="all">Tutti i continenti</option>{(Object.keys(CONTINENT) as Continent[]).map((c) => <option key={c} value={c}>{CONTINENT[c]}</option>)}</select><select className="field flex-1" aria-label="Rango" value={st.tier} onChange={(e) => upd({ tier: Number(e.target.value) as NationTier })}><option value={0}>Tutti i ranghi</option>{([1, 2, 3, 4, 5] as NationTier[]).map((t) => <option key={t} value={t}>{TIER[t].name}</option>)}</select></div></div>
        <div className="scroll min-h-0 flex-1">{list.length ? <VirtualList items={list} height={50} keyOf={(n) => n.id} render={(n) => <Row n={n} on={n.id === st.sel} onPick={pick} />} /> : <Empty icon="search">Nessuna nazione corrisponde ai criteri.</Empty>}</div>
        {sel && sheet && <Brief n={sel} diff={st.diff} setDiff={(diff) => upd({ diff })} start={start} compact />}
      </section>
      {sel && layout === 'desktop' && <div data-cover="right" className="plate a-up pointer-events-auto absolute right-6 bottom-12 w-[27rem] border-t-2" style={{ borderTopColor: sel.color }}><Brief n={sel} diff={st.diff} setDiff={(diff) => upd({ diff })} start={start} /></div>}
      {sel && layout === 'side' && <div data-cover="bottom" className="plate a-up pointer-events-auto absolute bottom-3 right-3 w-[calc(100%-min(22rem,50vw)-1.5rem)] max-w-md"><Brief n={sel} diff={st.diff} setDiff={(diff) => upd({ diff })} start={start} compact /></div>}
      {!sel && !sheet && <p className="plate absolute bottom-12 right-6 px-3 py-2 text-dim">Scegli dall’elenco o tocca una nazione sulla mappa.</p>}
    </div>
  );
}
const Dots = ({ n }: { n: number }) => <span className="inline-flex gap-0.5" aria-hidden>{[1, 2, 3, 4, 5].map((i) => <i key={i} className={cx('h-2 w-1.5', i <= n ? (n >= 4 ? 'bg-hostile' : n === 3 ? 'bg-amber' : 'bg-good') : 'bg-line2/60')} />)}</span>;
function Row({ n, on, onPick }: { n: NationStatic; on: boolean; onPick(id: NationId): void }) {
  return <button type="button" data-testid={`nation-row-${n.id}`} aria-pressed={on} onClick={() => onPick(n.id)} className={cx('row-hit flex h-full w-full items-center gap-3 border-b border-line/60 px-3 text-left', on && 'bg-raise2 shadow-[inset_3px_0_0_var(--color-amber)]')}><Flag iso2={n.iso2} w={34} /><span className="min-w-0 flex-1"><span className="block truncate font-medium">{n.name}</span><span className="block truncate text-[0.84rem] text-dim">{TIER[n.tier].name}, {plural(n.provinceIds.length, 'provincia', 'province')}</span></span><span className="flex flex-none flex-col items-end gap-1 text-[0.84rem] text-dim"><Dots n={TIER[n.tier].level} />{TIER[n.tier].start}</span></button>;
}
function Brief({ n, diff, setDiff, start, compact: c }: { n: NationStatic; diff: Difficulty; setDiff(d: Difficulty): void; start(): void; compact?: boolean }) {
  const cap = useGame((s) => s.provinceById[n.capitalProvinceId]?.cityName), facts: [string, string][] = [['Popolazione', compact(n.population)], ['PIL', gdp(n.gdp)], ['Province', num(n.provinceIds.length)], ['Capitale', cap ?? '–']];
  return (
    <div className={cx('flex-none', c ? 'border-t-2 border-line2 bg-raise p-2.5' : 'p-4')}>
      <div className="flex items-center gap-3"><Flag iso2={n.iso2} w={c ? 36 : 64} /><div className="min-w-0 flex-1"><h2 className={cx('truncate leading-tight', c ? 'text-[1.25rem]' : 'text-[1.7rem]')}>{n.name}</h2><p className="flex items-center gap-2 text-dim"><Dots n={TIER[n.tier].level} />Partenza {TIER[n.tier].start.toLowerCase()}</p></div></div>
      <dl className={cx('grid gap-x-3 gap-y-1.5', c ? 'mt-2 grid-cols-4' : 'mt-3 grid-cols-4 border-y border-line/70 py-2.5')}>{facts.map(([k, v]) => <div key={k} className="min-w-0"><dt className="text-[0.8rem] leading-tight text-dim">{k}</dt><dd className="num truncate text-[1.05rem] leading-tight" title={v}>{v}</dd></div>)}</dl>
      <Segmented<Difficulty> className={c ? 'mt-2' : 'mt-3'} label="Difficoltà" value={diff} onChange={setDiff} options={(Object.keys(DIFFICULTY) as Difficulty[]).map((d) => ({ id: d, label: DIFFICULTY[d].name, title: DIFFICULTY[d].hint }))} />{!c && <p className="mt-1.5 text-dim">{DIFFICULTY[diff].hint}</p>}
      <Btn data-testid="nation-start" variant="primary" className={cx('w-full text-[1.15rem]!', c ? 'mt-2' : 'mt-3')} onClick={start}>Inizia con {n.name}</Btn>
    </div>
  );
}
