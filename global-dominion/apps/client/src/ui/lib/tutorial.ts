import { useEffect } from 'react';
import { create } from 'zustand';
import { useGame, type GameStore } from '../../game/store.ts';

/** Primi passi: ogni voce si spunta osservando lo stato reale del gioco, mai a mano. */
export const STEPS = [
  { id: 'capital', title: 'Seleziona la tua capitale', hint: 'Tocca la città sulla mappa, oppure la stella tra i comandi della mappa.' },
  { id: 'produce', title: 'Mobilita un’unità', hint: 'Le unità nascono nelle città. Nella scheda della città apri «Mobilita» e scegli cosa produrre.' },
  { id: 'build', title: 'Avvia un cantiere', hint: 'Basi e laboratori si costruiscono in città, industria e strade nella provincia.' },
  { id: 'research', title: 'Avvia una ricerca', hint: 'Dalla barra in basso apri Ricerca e assegna una squadra libera.' },
  { id: 'move', title: 'Sposta un’armata', hint: 'Tocca un’armata, scegli «Sposta», poi tocca un punto qualsiasi della mappa.' },
  { id: 'route', title: 'Crea una rotta a tappe', hint: 'Con un’armata scelta premi «Crea rotta», tocca le tappe in ordine e avvia.' },
  { id: 'market', title: 'Compra o vendi in Borsa', hint: 'Copri con uno scambio la risorsa che ti manca.' },
  { id: 'diplomacy', title: 'Proponi un trattato', hint: 'Apri una nazione da Diplomazia: un patto protegge un confine.' },
] as const;
export type StepId = (typeof STEPS)[number]['id'];
const KEY = 'gd.steps';
const load = (): StepId[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as StepId[]; } catch { return []; } };
export const useSteps = create<{ done: StepId[]; mark(ids: StepId[]): void; reset(): void }>()((set, get) => {
  const save = (done: StepId[]) => { try { localStorage.setItem(KEY, JSON.stringify(done)); } catch { /* archivio negato */ } set({ done }); };
  return { done: load(), mark: (ids) => { const add = ids.filter((i) => !get().done.includes(i)); if (add.length) save([...get().done, ...add]); }, reset: () => save([]) };
});
function detect(s: GameStore, p: GameStore, done: StepId[]): StepId[] {
  const out: StepId[] = [], need = (i: StepId) => !done.includes(i), me = s.playerNationId;
  if (need('capital') && s.me && (s.selectedProvinceId ?? (s.selectedCityId && s.cityById[s.selectedCityId]?.provinceId)) === s.me.capitalProvinceId) out.push('capital');
  const mine = (id: string) => s.provinces[id]?.owner === me;
  if (s.cities !== p.cities && (need('produce') || need('build'))) for (const id in s.cities) { const c = s.cities[id]!; if (!(c.production || c.construction) || !mine(c.provinceId)) continue; if (c.production) out.push('produce'); if (c.construction) out.push('build'); }
  if (s.provinces !== p.provinces && need('build') && Object.values(s.provinces).some((v) => v.owner === me && v.construction)) out.push('build');
  if (need('research') && s.me?.research.length) out.push('research');
  if (need('move') && s.armies !== p.armies) for (const id in s.armies) if (s.armies[id]!.owner === me && s.armies[id]!.motion) { out.push('move'); break; }
  if (need('route') && s.armies !== p.armies && Object.values(s.armies).some((a) => a.owner === me && a.route)) out.push('route');
  if (need('market') && s.events !== p.events && s.events.some((e) => e.type === 'marketTrade' && !!me && e.audience.includes(me))) out.push('market');
  if (need('diplomacy') && s.proposals !== p.proposals && s.proposals.some((x) => x.from === me)) out.push('diplomacy');
  return out;
}
export function useStepDetection(): void {
  useEffect(() => useGame.subscribe((s, p) => { if (s.phase !== 'playing') return; const { done, mark } = useSteps.getState(); if (done.length === STEPS.length) return; const d = detect(s, p, done); if (d.length) mark(d); }), []);
}
