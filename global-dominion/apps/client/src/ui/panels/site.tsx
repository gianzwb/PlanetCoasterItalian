// Parti comuni alle schede di città e provincia: osservazione, edifici, cantieri.
import type { ReactNode } from 'react';
import { BUILDINGS, BUILDING_IDS, RESOURCE_IDS, TICKS_PER_HOUR, UNITS, type BuildSite, type BuildingId, type CityStatic, type CityView, type ProvinceStatic, type ProvinceView } from '@gd/shared';
import { useGame } from '../../game/store.ts';
import { LEVEL, duration, num, plural, ticksLeft } from '../lib/format.ts';
import { useLive } from '../lib/hooks.ts';
import { buildBlock, buildHours, siteBuildings } from '../lib/rules.ts';
import { ask } from '../lib/ui.ts';
import { Icon } from '../components/Icon.tsx';
import { Bar, Btn, Cost, H, IconBtn, UnitImg, cx } from '../components/kit.tsx';

/** Etichetta fissa che distingue a colpo d'occhio una città da una provincia. */
export const KindTag = ({ kind, rural }: { kind: 'city' | 'province'; rural?: boolean }) => (
  <span className={cx('cond inline-flex h-[1.15rem] flex-none items-center gap-1 border px-1.5 text-[0.86rem] font-semibold leading-none', kind === 'city' ? 'border-amber/70 bg-amber/15 text-amber2' : 'border-ally/60 bg-ally/12 text-ally')}>{kind === 'city' ? 'Città' : rural ? 'Provincia rurale' : 'Provincia'}</span>
);
/** Emblema nell'intestazione: quadrato con palazzi per la città, sagoma di territorio per la provincia. */
export const KindBadge = ({ kind, capital, rural }: { kind: 'city' | 'province'; capital?: boolean; rural?: boolean }) => (
  <span className={cx('grid size-9 flex-none place-items-center border', kind === 'city' ? 'border-amber/60 bg-amber/10 text-amber2' : 'border-ally/50 bg-ally/10 text-ally')}><Icon name={kind === 'province' ? (rural ? 'rural' : 'province') : capital ? 'capital' : 'city'} size={22} /></span>
);
export const agoText = (ticks: number): string => { const h = Math.floor(ticks / TICKS_PER_HOUR); return h < 1 ? 'meno di un’ora fa' : h < 48 ? plural(h, 'ora fa', 'ore fa') : plural(Math.floor(h / 24), 'giorno fa', 'giorni fa'); };
/** Avviso di osservazione mancante o vecchia; nulla se il territorio è sotto osservazione. */
export function SeenNote({ p }: { p: ProvinceView }) {
  const now = useGame((s) => s.tick);
  if (p.visible) return null;
  return <p className="mt-2 flex items-start gap-2 border-l-2 border-line2 bg-ink/50 px-2 py-1.5 leading-snug text-dim"><Icon name="eyeOff" size={17} className="mt-px" /><span>{p.seenTick < 0
    ? <><span className="font-medium text-text">Nessuna osservazione.</span> Truppe ed edifici sono sconosciuti: avvicina una ricognizione.</>
    : <><span className="font-medium text-text">Ultima osservazione: {agoText(now - p.seenTick)}.</span> Truppe ed edifici possono essere cambiati.</>}</span></p>;
}
export const BuildingList = ({ buildings, empty }: { buildings: ProvinceView['buildings']; empty: string }) => {
  const built = BUILDING_IDS.filter((b) => buildings?.[b]);
  return built.length ? <ul className="flex flex-wrap gap-1.5">{built.map((b) => <li key={b} className="flex items-center gap-1.5 border border-line bg-raise px-2 py-1" title={BUILDINGS[b].effects[buildings![b]! - 1]}><Icon name={b} size={18} className="text-dim" /><span>{BUILDINGS[b].name}</span><span className="num text-amber2">{LEVEL[buildings![b]!]}</span></li>)}</ul>
    : <p className="text-dim">{buildings ? empty : 'Nessuna informazione.'}</p>;
};
export const More = ({ onClick, children }: { onClick(): void; children: ReactNode }) => <button type="button" onClick={onClick} className="cond -my-2 min-h-8 font-semibold text-amber2 hover:underline pointer-coarse:min-h-11">{children}</button>;

type Job = { startTick: number; endTick: number };
const share = (j: Job, now: number) => (now - j.startTick) / Math.max(1, j.endTick - j.startTick);
const stopJob = async (what: string, f: () => void) => { if (await ask({ title: `Annullare ${what}?`, body: 'Recuperi il 90% delle risorse per la parte non ancora completata.', confirm: 'Annulla lavoro', cancel: 'Continua' })) f(); };
/** Cantiere e produzione in corso, con coda e annullamento. */
export function Jobs({ site, construction: c, city }: { site: BuildSite; construction: ProvinceView['construction']; city?: CityView }) {
  const now = useLive(500), cmd = useGame((s) => s.command), j = city?.production, id = city?.id ?? '';
  if (!c && !j && !city?.queue?.length) return null;
  return <>
    <H>In corso</H>
    <ul className="flex flex-col gap-px bg-line/60 ring-1 ring-line/60">
      {j && <li className="flex items-center gap-2.5 bg-panel py-1 pl-2"><UnitImg type={j.unit} className="w-12 border border-line" /><div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><span className="truncate font-medium">{UNITS[j.unit].name}</span><span className="num text-dim">{ticksLeft(j.endTick, now)}</span></div><Bar value={share(j, now)} className="mt-1" label="Avanzamento produzione" /></div><IconBtn icon="close" label="Annulla produzione" size={16} onClick={() => void stopJob('la produzione', () => void cmd({ type: 'cancelProduction', cityId: id, index: 0 }))} /></li>}
      {city?.queue?.map((u, i) => <li key={i} className="flex items-center gap-2.5 bg-panel py-0.5 pl-2"><UnitImg type={u} className="w-12 border border-line opacity-80" /><span className="min-w-0 flex-1 truncate text-dim">{UNITS[u].name}</span><span className="num text-dim">{i + 1}° in coda</span><IconBtn icon="close" label={`Togli ${UNITS[u].name} dalla coda`} size={16} onClick={() => void cmd({ type: 'cancelProduction', cityId: id, index: i + 1 })} /></li>)}
      {c && <li className="flex items-center gap-2.5 bg-panel py-1 pl-2"><Icon name={c.building} size={26} className="mx-2.5 text-amber2" /><div className="min-w-0 flex-1"><div className="flex justify-between gap-2"><span className="truncate font-medium">{BUILDINGS[c.building].name} {LEVEL[c.level]}</span><span className="num text-dim">{ticksLeft(c.endTick, now)}</span></div><Bar value={share(c, now)} className="mt-1" label="Avanzamento cantiere" /></div><IconBtn icon="close" label="Annulla cantiere" size={16} onClick={() => void stopJob('il cantiere', () => void cmd({ type: 'cancelBuild', site }))} /></li>}
    </ul>
  </>;
}
/** Una riga sola in cima all'elenco: cosa è in corso qui, con rimando alla panoramica. */
export function JobLine({ job, name, more = 0, go }: { job: Job | null | undefined; name: string; more?: number; go(): void }) {
  const now = useLive(500);
  if (!job) return null;
  return <button type="button" onClick={go} title="Vedi e annulla i lavori in corso" className="row-hit -mx-3 block w-[calc(100%+1.5rem)] border-b border-line bg-ink/40 px-3 py-2 text-left"><span className="flex justify-between gap-3"><span className="truncate"><span className="text-dim">In corso: </span><span className="font-medium">{name}</span>{more > 0 && <span className="text-dim"> e {num(more)} in coda</span>}</span><span className="num text-dim">{ticksLeft(job.endTick, now)}</span></span><Bar value={share(job, now)} className="mt-1 h-1" label="Avanzamento" /></button>;
}
/** Elenco degli edifici costruibili in una città (`city`) o nel territorio della provincia. */
export function Build({ st, p, city, view, go }: { st: ProvinceStatic; p: ProvinceView; city?: CityStatic; view?: CityView; go(): void }) {
  const me = useGame((s) => s.me), cmd = useGame((s) => s.command), works: Pick<ProvinceView, 'buildings' | 'construction'> = (city ? view : p) ?? {}, c = works.construction, site: BuildSite = city ? { cityId: city.id } : { provinceId: p.id };
  return <>
    <JobLine job={c} name={c ? `${BUILDINGS[c.building].name} ${LEVEL[c.level]}` : ''} go={go} />
    <ul className="-mx-3 divide-y divide-line/70">{siteBuildings(st, city ?? null).map((b: BuildingId) => {
      const d = BUILDINGS[b], lv = works.buildings?.[b] ?? 0, next = lv + 1, max = lv >= d.maxLevel, block = buildBlock(works, b), cost = max ? null : d.cost(next), broke = cost && me ? RESOURCE_IDS.some((r) => (cost[r] ?? 0) > me.resources[r]) : false;
      return <li key={b} className="flex gap-3 px-3 py-2.5">
        <div className="flex w-11 flex-none flex-col items-center gap-1.5 pt-0.5"><Icon name={b} size={30} className={lv ? 'text-amber2' : 'text-faint'} /><span className="flex gap-0.5" role="img" aria-label={`Livello ${lv} di ${d.maxLevel}`}>{Array.from({ length: d.maxLevel }, (_, i) => <i key={i} className={cx('h-1.5 w-1.5', i < lv ? 'bg-amber' : 'bg-line2/60')} />)}</span></div>
        <div className="min-w-0 flex-1"><div className="cond text-[1.12rem] font-semibold leading-tight">{d.name}{lv > 0 && <span className="text-dim"> {LEVEL[lv]}</span>}</div>
          <p className="mt-0.5 text-[0.84rem] leading-snug text-dim">{max ? d.effects[lv - 1] : <><span className="text-text">Livello {LEVEL[next]}:</span> {d.effects[next - 1]}</>}</p>
          {cost && <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1"><Cost cost={cost} stock={me?.resources} /><span className="num inline-flex items-center gap-1 text-dim"><Icon name="clock" size={14} />{duration(buildHours(me, p, b, next))}</span></div>}
        </div>
        <div className="flex w-22 flex-none flex-col items-stretch justify-center">{max ? <span className="text-center text-[0.84rem] text-dim">Livello massimo</span> : block ? <span className="text-center text-[0.84rem] leading-tight text-dim">{block}</span> : <Btn data-testid={`build-${b}`} variant={broke ? 'default' : 'primary'} disabled={broke} onClick={() => void cmd({ type: 'build', site, building: b })}>{broke ? 'Mancano risorse' : lv ? 'Potenzia' : 'Costruisci'}</Btn>}</div>
      </li>;
    })}</ul>
  </>;
}
