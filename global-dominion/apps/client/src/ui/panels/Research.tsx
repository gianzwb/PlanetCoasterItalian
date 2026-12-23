import { useMemo, useState } from 'react';
import { RESOURCE_IDS, TECHS, UNITS, type NationState, type TechBranch, type TechDef } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { BRANCH, LEVEL, duration, ticksLeft } from '../lib/format.ts';
import { useLayout, useLive, useMyProvinces } from '../lib/hooks.ts';
import { missingTechs, researchSpeed, techStatus, type TechStatus } from '../lib/rules.ts';
import { ask } from '../lib/ui.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Bar, Btn, Cost, IconBtn, Tabs, UnitImg, cx } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';

/** Una riga per tipo di unità o linea economica; le colonne sono i livelli. */
interface Line { key: string; name: string; techs: TechDef[] }
const LINES: Record<TechBranch, Line[]> = { infantry: [], armor: [], support: [], air: [], navy: [], economy: [] };
const ECO_ICON: Record<string, IconName> = { tax: 'money', agriculture: 'food', oil: 'oil', metallurgy: 'materials', semiconductors: 'electronics', rare_earths: 'rareEarths', logistics: 'army', construction: 'construction', assembly: 'industry', research: 'research_lab', storage: 'saves', cohesion: 'morale', conscription: 'manpower', trade: 'tradeAgreement', administration: 'capital' };
{
  const by = new Map<string, Line>();
  for (const t of Object.values(TECHS)) { const [, k = ''] = t.id.split(':'), key = `${t.branch}/${k}`; let l = by.get(key); if (!l) { l = { key: k, name: t.unit ? UNITS[t.unit.type].name : t.name, techs: [] }; by.set(key, l); LINES[t.branch].push(l); } l.techs.push(t); }
}
const EFFECT: Record<string, string> = { money: 'entrate', food: 'cibo', oil: 'petrolio', materials: 'materiali', electronics: 'elettronica', rareEarths: 'terre rare', manpower: 'manodopera', buildSpeed: 'velocità dei cantieri', productionSpeed: 'velocità di produzione', researchSpeed: 'velocità di ricerca', upkeep: 'mantenimento', storage: 'capienza depositi', tradeFee: 'commissioni di borsa', tradeBonus: 'resa degli accordi commerciali', occupiedOutput: 'resa dei territori occupati', uprising: 'rischio di rivolte', combat: 'efficacia in combattimento' };
export const effectText = (k: string, v: number): string => (k === 'morale' ? `${v > 0 ? '+' : '−'}${Math.abs(v)} punti morale` : k === 'researchSlots' ? `+${v} squadra di ricerca` : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 100)}% ${EFFECT[k] ?? k}`);
const STATUS: Record<TechStatus, { label: string; cls: string }> = {
  done: { label: 'Completata', cls: 'border-good/50 bg-good/15 text-good' }, active: { label: 'In corso', cls: 'border-amber2 bg-amber text-[#1b1303]' }, ready: { label: 'Disponibile', cls: 'border-amber/60 bg-raise2 text-text' },
  day: { label: 'In attesa', cls: 'border-line bg-raise/50 text-dim' }, locked: { label: 'Bloccata', cls: 'border-line/60 bg-transparent text-faint' },
};
export function ResearchPanel() {
  const side = useLayout() === 'side', me = useGame((s) => s.me), arg = useGame((s) => s.panelArg), tick = useGame((s) => Math.floor(s.tick / 30) * 30), cmd = useGame((s) => s.command), close = () => useGame.getState().openPanel(null);
  const [sel, setSel] = useState<string | null>(arg && TECHS[arg] ? arg : null), [branch, setBranch] = useState<TechBranch>((arg && TECHS[arg]?.branch) || 'infantry');
  const provinces = useMyProvinces(), labs = useMemo(() => provinces.reduce((n, p) => n + (p.buildings?.research_lab ?? 0), 0), [provinces]);
  if (!me) return null;
  const free = me.researchSlots - me.research.length, tech = sel ? TECHS[sel] : undefined, cols = Math.max(...LINES[branch].map((l) => l.techs.length));
  return (
    <Panel label="Ricerca" title="Ricerca" icon="research" width={720} sheet="full" onClose={close} sub={free > 0 ? `${free === 1 ? 'Una squadra libera' : `${free} squadre libere`}` : 'Tutte le squadre al lavoro'} bodyClass="px-2 pb-3 sm:px-3"
      tabs={<div className={cx('flex-none', side && 'grid grid-cols-2 [&>*]:h-12')}><Slots me={me} onPick={(id) => { setSel(id); setBranch(TECHS[id]!.branch); }} /><Tabs<TechBranch> value={branch} onChange={(b) => { setBranch(b); setSel(null); }} tabs={(Object.keys(BRANCH) as TechBranch[]).map((b) => ({ id: b, label: BRANCH[b] }))} /></div>}
      detail={tech && <Detail t={tech} me={me} tick={tick} hours={tech.hours / researchSpeed(me, labs)} onPick={(id) => { setSel(id); setBranch(TECHS[id]!.branch); }} onStart={() => void cmd({ type: 'research', techId: tech.id })} />}>
      <div role="table" aria-label={`Ricerche: ${BRANCH[branch]}`}>
        {LINES[branch].map((l) => (
          <div key={l.key} role="row" className="flex items-stretch gap-2 border-b border-line/60 py-1.5">
            <div role="rowheader" className="flex w-24 flex-none flex-col justify-center gap-0.5 sm:w-48 sm:flex-row sm:items-center sm:justify-start sm:gap-2">
              {l.techs[0]!.unit ? <UnitImg type={l.techs[0]!.unit.type} className="w-14 border border-line sm:w-16" /> : <span className="grid h-9 w-14 flex-none place-items-center border border-line bg-ink sm:h-10 sm:w-16"><Icon name={ECO_ICON[l.key] ?? 'research'} size={22} className="text-dim" /></span>}
              <span className="cond line-clamp-2 min-w-0 text-[0.92rem] font-semibold leading-tight sm:text-[1.05rem]">{l.techs[0]!.unit ? l.name : ''}{!l.techs[0]!.unit && l.techs[0]!.name}</span>
            </div>
            <div className="grid flex-1 gap-1" style={{ gridTemplateColumns: `repeat(${cols}, minmax(0, 1fr))` }}>
              {l.techs.map((t) => { const st = techStatus(me, t, tick), on = sel === t.id;
                return <button key={t.id} type="button" role="cell" data-testid={`research-${t.id}`} aria-pressed={on} aria-label={`${t.name}: ${STATUS[st].label}`} onClick={() => { setSel(on ? null : t.id); }} className={cx('flex min-h-11 flex-col items-center justify-center border px-0.5 leading-none', STATUS[st].cls, on && 'outline-2 -outline-offset-1 outline-amber2')}>
                  <span className="num text-[1.15rem] leading-none">{LEVEL[t.unit?.level ?? Number(t.id.split(':')[2])]}</span>
                  <span className="mt-1 flex items-center text-[0.76rem]">{st === 'done' ? <Icon name="check" size={13} /> : st === 'locked' ? <Icon name="lock" size={12} /> : st === 'day' ? <span className="whitespace-nowrap">g. {t.minDay}</span> : st === 'active' ? <Icon name="clock" size={13} /> : <span className="whitespace-nowrap">{duration(t.hours / researchSpeed(me, labs)).replace(' min', "'")}</span>}</span>
                </button>; })}
            </div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap gap-x-4 gap-y-1 pt-3 text-[0.82rem] text-dim">{(['ready', 'active', 'done', 'day', 'locked'] as TechStatus[]).map((s) => <span key={s} className="flex items-center gap-1.5"><i className={cx('size-3 border', STATUS[s].cls)} />{s === 'day' ? 'Dal giorno indicato' : STATUS[s].label}</span>)}</div>
    </Panel>
  );
}
function Slots({ me, onPick }: { me: NationState; onPick(id: string): void }) {
  const now = useLive(500), cmd = useGame((s) => s.command);
  return <div className="grid flex-none gap-px border-b border-line bg-line/60" style={{ gridTemplateColumns: `repeat(${me.researchSlots}, minmax(0, 1fr))` }}>{Array.from({ length: me.researchSlots }, (_, i) => { const r = me.research[i], t = r && TECHS[r.techId];
    return r && t ? <div key={r.techId} className="flex items-center gap-1 bg-panel pl-3"><button type="button" onClick={() => { onPick(r.techId); }} className="min-w-0 flex-1 py-2 text-left"><span className="flex justify-between gap-2"><span className="truncate font-medium">{t.name}</span><span className="num flex-none text-dim">{ticksLeft(r.endTick, now)}</span></span><Bar value={(now - r.startTick) / Math.max(1, r.endTick - r.startTick)} className="mt-1.5" label="Avanzamento ricerca" /></button><IconBtn icon="close" size={15} label={`Interrompi ${t.name}`} onClick={() => void ask({ title: 'Interrompere la ricerca?', body: `${t.name}: recuperi il 90% delle risorse per la parte non svolta.`, confirm: 'Interrompi', cancel: 'Continua', danger: true }).then((ok) => { if (ok) void cmd({ type: 'cancelResearch', techId: r.techId }); })} /></div>
      : <div key={`free${i}`} className="flex min-h-12 items-center gap-2 bg-panel px-3 text-dim"><Icon name="plus" size={16} />Squadra libera</div>; })}</div>;
}
function Detail({ t, me, tick, hours, onStart, onPick }: { t: TechDef; me: NationState; tick: number; hours: number; onStart(): void; onPick(id: string): void }) {
  const side = useLayout() === 'side', st = techStatus(me, t, tick), broke = RESOURCE_IDS.some((r) => (t.cost[r] ?? 0) > me.resources[r]), full = me.research.length >= me.researchSlots, miss = missingTechs(me, t), missIds = t.requires.filter((r) => !me.techs.includes(r));
  const why = st === 'done' ? 'Completata' : st === 'active' ? 'Ricerca in corso' : st === 'locked' ? null : st === 'day' ? `Disponibile dal giorno ${t.minDay}` : full ? 'Nessuna squadra libera' : broke ? 'Mancano risorse' : null;
  return (
    <div className={cx('flex flex-col gap-2', !side && 'sm:flex-row sm:items-end')}>
      <div className="min-w-0 flex-1"><div className="flex items-baseline gap-2"><h3 className="text-[1.2rem] leading-tight">{t.name}</h3>{t.unit && <button type="button" className="cond font-semibold text-ally hover:underline" onClick={() => { useGame.getState().openPanel('units', `type:${t.unit!.type}`); }}>Scheda</button>}</div>
        <p className={cx('mt-0.5 leading-snug text-dim', !side && 'line-clamp-3')}>{t.description}</p>
        {t.effects && <p className="mt-0.5 text-good">{Object.entries(t.effects).map(([k, v]) => effectText(k, v)).join(' · ')}</p>}
        {miss.length > 0 && <p className="mt-0.5 text-dim">Richiede: {miss.map((m, i) => <button key={m} type="button" className="mr-2 text-amber2 hover:underline" onClick={() => { onPick(missIds[i]!); }}>{m}</button>)}</p>}
        {st !== 'done' && <div className="mt-1.5 flex flex-wrap items-center gap-x-4 gap-y-1"><Cost cost={t.cost} stock={me.resources} /><span className="num inline-flex items-center gap-1 text-dim"><Icon name="clock" size={14} />{duration(hours)}</span></div>}
      </div>
      {st === 'locked' ? null : why ? <span className="cond flex min-h-9 flex-none items-center justify-center text-[1.02rem] font-semibold text-dim sm:w-44">{why}</span> : <Btn data-testid="research-start" variant="primary" icon="research" className={cx('flex-none', side ? 'sticky bottom-0' : 'sm:w-44')} onClick={onStart}>Avvia ricerca</Btn>}
    </div>
  );
}
