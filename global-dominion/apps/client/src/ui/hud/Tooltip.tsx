// Suggerimento sotto il puntatore (solo desktop): legge store.hover, non intercetta mai il mouse.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { TICKS_PER_HOUR, UNITS, type ArmyView } from '@gd/shared';
import { useGame, type HoverTarget } from '../../game/store.ts';
import { CITY_TIER, TERRAIN, compact, duration, pct, plural } from '../lib/format.ts';
import { attitudeOf, type Attitude } from '../lib/hooks.ts';
import { PHASE, loitering, orderText, placeOf, routeText } from '../lib/orders.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Flag, cx } from '../components/kit.tsx';
import { AttitudeTag } from '../panels/shared.tsx';
import { agoText } from '../panels/site.tsx';

/** Attesa prima della comparsa: le province, che coprono tutta la mappa, aspettano di più. */
const WAIT = { city: 180, army: 180, province: 480 }, SWAP = 60, GAP = 16;
export function Tooltip() {
  const [shown, setShown] = useState<HoverTarget | null>(null), box = useRef<HTMLDivElement>(null), at = useRef<[number, number]>([0, 0]), open = useRef(false);
  // lo spostamento non passa da React: solo il cambio di bersaglio ridisegna
  const place = () => {
    const el = box.current; if (!el) return;
    const [x, y] = at.current, w = el.offsetWidth, h = el.offsetHeight;
    const left = x + GAP + w > innerWidth - 8 ? x - GAP - w : x + GAP, top = y + GAP + h > innerHeight - 64 ? y - GAP - h : y + GAP;
    el.style.transform = `translate(${Math.round(Math.max(8, left))}px, ${Math.round(Math.max(8, top))}px)`;
  };
  useEffect(() => {
    let timer = 0, key = '';
    const f = (h: HoverTarget | null) => {
      const k = h ? `${h.kind}:${h.id}` : '';
      if (h) at.current = [h.x, h.y];
      if (k === key) { if (h) place(); return; }
      key = k; clearTimeout(timer);
      // breve tolleranza: fra due bersagli vicini il riquadro cambia contenuto senza sparire
      timer = window.setTimeout(() => { open.current = !!h; setShown(h); }, open.current ? SWAP : h ? WAIT[h.kind] : 0);
    };
    f(useGame.getState().hover);
    const un = useGame.subscribe((s, p) => { if (s.hover !== p.hover) f(s.hover); });
    return () => { clearTimeout(timer); un(); };
  }, []);
  useLayoutEffect(place);
  if (!shown) return null;
  return <div ref={box} role="tooltip" data-testid="tooltip" className="plate pointer-events-none absolute left-0 top-0 z-30 w-max max-w-64 px-2.5 py-2 leading-snug">{shown.kind === 'city' ? <City id={shown.id} /> : shown.kind === 'province' ? <Province id={shown.id} /> : <Army id={shown.id} />}</div>;
}
const useAtt = (owner: string | undefined): Attitude => useGame((s) => (owner ? attitudeOf(s, owner) : 'neutral'));
function Head({ icon, name, tone, tag }: { icon: IconName; name: string; tone: string; tag: string }) {
  return <div className="flex items-center gap-1.5"><Icon name={icon} size={16} className={tone} /><span className="cond min-w-0 flex-1 truncate text-[1.1rem] font-semibold leading-tight">{name}</span><span className={cx('cond ml-2 flex-none text-[0.88rem] font-semibold', tone)}>{tag}</span></div>;
}
function Owner({ id }: { id: string }) {
  const n = useGame((s) => s.nationById[id]), a = useAtt(id);
  return <div className="mt-0.5 flex items-center gap-1.5"><Flag iso2={n?.iso2} w={16} /><span className="truncate">{n?.name}</span><AttitudeTag a={a} /></div>;
}
const Dim = ({ children }: { children: ReactNode }) => <div className="text-dim">{children}</div>;
function City({ id }: { id: string }) {
  const c = useGame((s) => s.cityById[id]), p = useGame((s) => (c ? s.provinceById[c.provinceId] : undefined)), owner = useGame((s) => (c ? s.provinces[c.provinceId]?.owner : undefined));
  if (!c) return null;
  return <><Head icon={c.isCapital ? 'capital' : 'city'} name={c.name} tone="text-amber2" tag="Città" />{owner && <Owner id={owner} />}<Dim>{c.isCapital ? `Capitale, ${CITY_TIER[c.tier].toLowerCase()}` : CITY_TIER[c.tier]}, {compact(c.population)} abitanti</Dim>{p && <Dim>Provincia: {p.name}</Dim>}</>;
}
function Province({ id }: { id: string }) {
  const st = useGame((s) => s.provinceById[id]), p = useGame((s) => s.provinces[id]), now = useGame((s) => s.tick);
  if (!st || !p) return null;
  return <><Head icon={st.cityIds.length ? 'province' : 'rural'} name={st.name} tone="text-ally" tag={st.cityIds.length ? 'Provincia' : 'Rurale'} /><Owner id={p.owner} /><Dim>{TERRAIN[st.terrain]}, {st.cityIds.length ? plural(st.cityIds.length, 'città', 'città') : 'nessuna città'}</Dim>
    {!p.visible && <Dim>{p.seenTick < 0 ? 'Nessuna osservazione' : `Ultima osservazione: ${agoText(now - p.seenTick)}`}</Dim>}</>;
}
/** Composizione in breve: i tre tipi più numerosi. */
const units = (a: ArmyView): string => { const by = new Map<string, number>(); for (const u of a.units) by.set(UNITS[u.type].name, (by.get(UNITS[u.type].name) ?? 0) + u.count); const l = [...by].sort((x, y) => y[1] - x[1]); return l.slice(0, 3).map(([n, k]) => `${k} ${n.toLowerCase()}`).join(', ') + (l.length > 3 ? ' e altro' : ''); };
function Army({ id }: { id: string }) {
  const a = useGame((s) => s.armies[id]), me = useGame((s) => s.playerNationId), now = useGame((s) => s.tick), order = useGame((s) => (s.armies[id] ? orderText(s, s.armies[id]!, s.tick) : '')), where = useGame((s) => (s.armies[id] ? placeOf(s, s.armies[id]!.pos, s.armies[id]!.provinceId) : undefined));
  if (!a) return null;
  if (a.intel === 'stale') return <><Head icon="eyeOff" name="Ultimo avvistamento" tone="text-dim" tag={agoText(now - a.seenTick)} /><Owner id={a.owner} /><Dim>{a.leadUnit ? UNITS[a.leadUnit].name : 'Contatto radar'}{a.size ? `, circa ${plural(a.size, 'unità', 'unità')}` : ''}</Dim><div className="text-amber2">Dato non aggiornato</div></>;
  const icon: IconName = a.domain === 'air' ? 'airport' : a.domain === 'sea' ? 'ship' : 'army';
  if (a.owner !== me) return <><Head icon={icon} name={a.intel === 'full' ? a.name : 'Contatto radar'} tone="text-dim" tag="" /><Owner id={a.owner} />{a.intel === 'full' ? <><Dim>{units(a)}</Dim><Dim>Efficienza {pct(a.hp * 100)}</Dim></> : <Dim>{a.size ? `Circa ${plural(a.size, 'unità', 'unità')}, composizione` : 'Composizione'} sconosciuta</Dim>}{a.inBattle && <div className="text-hostile2">In combattimento</div>}</>;
  const left = a.motion && !loitering(a) ? (a.motion.arrivalTick - now) / TICKS_PER_HOUR : 0;
  return <><Head icon={icon} name={a.name} tone="text-good" tag={plural(a.size, 'unità', 'unità')} /><Dim>{units(a)}</Dim>
    <div className={cx('mt-0.5', a.inBattle && 'text-hostile2')}>{a.inBattle ? 'In combattimento' : a.order.kind === 'idle' && !a.route && !a.motion ? `Ferma${where ? `, ${where}` : ''}` : order}{left > 0 && <span className="num text-dim">, arrivo tra {duration(left)}</span>}</div>
    {a.route && <div className={a.route.status === 'blocked' ? 'text-hostile2' : 'text-dim'}>{routeText(a.route)}{a.route.status === 'paused' ? ', in pausa' : a.route.status === 'blocked' ? `, bloccata: ${a.route.reason ?? 'nessun percorso'}` : ''}</div>}
    {a.air ? <div className="flex items-center gap-1.5 text-dim"><Icon name="fuel" size={14} />{PHASE[a.air.phase]}, carburante <span className={cx('num', a.air.fuel < 0.25 ? 'text-hostile2' : 'text-text')}>{pct(a.air.fuel * 100)}</span></div> : <Dim>Efficienza {pct(a.hp * 100)}</Dim>}</>;
}
