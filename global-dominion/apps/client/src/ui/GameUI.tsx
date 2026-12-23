// Tutta l'interfaccia sopra la mappa, menu compreso. Struttura e convenzioni: docs/UI.md
import { useEffect } from 'react';
import { useGame, type PanelId } from '../game/store.ts';
import { DialogHost, IconBtn, cx } from './components/kit.tsx';
import { Icon } from './components/Icon.tsx';
import { BottomBar } from './hud/BottomBar.tsx';
import { Legend, toggleMapStyle } from './hud/MapLook.tsx';
import { Tooltip } from './hud/Tooltip.tsx';
import { MapControls, goCapital, OrderBanner, Toasts, WarConfirm, useEventNotifications } from './hud/Overlays.tsx';
import { TopBar, setSpeed, togglePause } from './hud/TopBar.tsx';
import { openRouteEditor } from '../game/interaction.ts';
import { leaveDraft } from './lib/draft.ts';
import { useLayout } from './lib/hooks.ts';
import { STEPS, useStepDetection, useSteps } from './lib/tutorial.ts';
import { applyPrefs, useUi } from './lib/ui.ts';
import { EndScreen } from './menu/EndScreen.tsx';
import { LoadScreen, MenuRoot } from './menu/Menu.tsx';
import { ArmyPanel, groupArmies, orderActions } from './panels/Army.tsx';
import { CitiesPanel } from './panels/Cities.tsx';
import { CityPanel } from './panels/City.tsx';
import { DiplomacyPanel } from './panels/Diplomacy.tsx';
import { MarketPanel } from './panels/Market.tsx';
import { NationPanel } from './panels/Nation.tsx';
import { ProvincePanel } from './panels/Province.tsx';
import { ResearchPanel } from './panels/Research.tsx';
import { RouteEditor, RoutesPanel } from './panels/Routes.tsx';
import { HelpPanel, SavesPanel, SettingsPanel } from './panels/System.tsx';
import { UnitsPanel } from './panels/Units.tsx';
import { CoalitionPanel, EventsPanel, MorePanel, NewsPanel, RankingPanel } from './panels/World.tsx';

const PANELS: Record<PanelId, () => React.ReactNode> = {
  diplomacy: DiplomacyPanel, market: MarketPanel, cities: CitiesPanel, city: CityPanel, routes: RoutesPanel, research: ResearchPanel, more: MorePanel, army: ArmyPanel, units: UnitsPanel, province: ProvincePanel, nation: NationPanel,
  news: NewsPanel, coalition: CoalitionPanel, saves: SavesPanel, settings: SettingsPanel, events: EventsPanel, ranking: RankingPanel, help: HelpPanel,
};
export function GameUI() {
  const phase = useGame((s) => s.phase);
  useEffect(() => { applyPrefs(useUi.getState().prefs); }, []);
  return (
    <div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
      {phase === 'loading' ? <div className="pointer-events-auto"><LoadScreen /></div> : phase === 'menu' ? <><MenuRoot /><MenuToasts /></> : <Playing />}
      <div className="pointer-events-auto"><DialogHost /></div>
    </div>
  );
}
const MenuToasts = () => <div className="absolute right-3 z-40 w-80 max-w-[calc(100vw-1.5rem)]" style={{ top: 'calc(var(--sat) + 0.75rem)' }}><Toasts /></div>;
function Playing() {
  const layout = useLayout(), panel = useGame((s) => s.panel), arg = useGame((s) => s.panelArg), ordering = useGame((s) => s.mapMode !== 'select' && s.mapMode !== 'route'), routing = useGame((s) => s.mapMode === 'route' && !!s.draft);
  useShortcuts(); useEventNotifications(); useStepDetection();
  // chi disegna una rotta lavora solo con l'editor: il pannello precedente torna alla fine
  const P = routing ? RouteEditor : panel ? PANELS[panel] : null, own = useGame((s) => s.selectedArmyIds.length > 0), right = routing || panel === 'province' || panel === 'city' || panel === 'army' || (panel === 'routes' && own), sheet = layout === 'sheet', full = useUi((s) => s.sheetFull);
  return (
    <div className="absolute inset-0 flex flex-col">
      <TopBar />
      <div className="relative min-h-0 flex-1" style={{ marginLeft: 'var(--sal)', marginRight: 'var(--sar)' }}>
        <div className={cx('absolute inset-x-0 top-2 z-10 flex flex-col items-center gap-2 px-2', layout === 'desktop' && 'inset-x-[25rem]!')}><OrderBanner />{sheet && !(P && full) && <Toasts />}</div>
        {/* a foglio intero in alto c'è la sua intestazione: la notifica, una sola, va in fondo */}
        {sheet && !ordering && P && full && <div className="absolute inset-x-2 bottom-2 z-20"><Toasts /></div>}
        {!sheet && <div className={cx('absolute top-3', right ? 'left-3' : 'right-3', layout === 'side' && P && 'max-w-[42vw]')}><Toasts /></div>}
        {(!(sheet && P) || ordering) && <div className={cx('absolute bottom-3 flex items-end gap-2', right && !(sheet && ordering) ? 'left-3' : 'right-3 flex-row-reverse')}><MapControls />{!(layout === 'side' && P) && <Legend />}</div>}
        {!P && <Hint />}
        {P && <div className={cx('absolute inset-0', layout === 'desktop' && 'bottom-3 top-3')}><P key={routing ? 'route' : panel === 'nation' ? arg : panel} /></div>}
      </div>
      <BottomBar />
      <Tooltip /><WarConfirm /><EndScreen />
    </div>
  );
}
/** Un solo suggerimento alla volta, a mappa libera. */
function Hint() {
  const on = useUi((s) => s.prefs.tutorial), setPrefs = useUi((s) => s.setPrefs), done = useSteps((s) => s.done), ordering = useGame((s) => s.mapMode !== 'select'), layout = useLayout(), legend = useUi((s) => s.prefs.legend), strategic = useGame((s) => s.mapStyle === 'strategic'), next = STEPS.find((s) => !done.includes(s.id));
  if (!on || !next || ordering || (strategic && legend && layout !== 'desktop')) return null; // sul telefono il posto è della legenda
  return (
    <div className="absolute bottom-3 left-3 max-w-[min(21rem,calc(100%-5rem))]"><div className="plate a-fade pointer-events-auto flex items-start border-l-[3px] border-l-amber">
      <button type="button" className="min-w-0 flex-1 py-2 pl-3 text-left" onClick={() => useGame.getState().openPanel('help')}><span className="block text-[0.82rem] leading-none text-dim">Primi passi, {STEPS.indexOf(next) + 1} di {STEPS.length}</span><span className="cond mt-1 flex items-center gap-1.5 text-[1.12rem] font-semibold leading-tight"><Icon name="target" size={16} className="text-amber2" />{next.title}</span><span className="mt-0.5 block leading-snug text-dim">{next.hint}</span></button>
      <IconBtn icon="close" size={14} label="Nascondi i primi passi" onClick={() => setPrefs({ tutorial: false })} />
    </div></div>
  );
}
function useShortcuts(): void {
  useEffect(() => {
    const f = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey || useUi.getState().dialog || (e.target as HTMLElement).closest?.('input,select,textarea')) return;
      const s = useGame.getState(), k = e.key.toLowerCase(), armies = s.selectedArmyIds.map((id) => s.armies[id]!).filter((a) => a && a.owner === s.playerNationId), ids = armies.map((a) => a.id), can = orderActions(armies);
      if (k === ' ') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur(); togglePause(); }
      else if (k === '0') setSpeed(0.5);
      else if (k >= '1' && k <= '4' && k.length === 1) setSpeed(([1, 2, 4, 8] as const)[Number(k) - 1]!);
      else if (k === 'escape') { if (s.draft) void leaveDraft(); else if (s.mapMode !== 'select') s.setMapMode('select'); else if (s.selectedArmyIds.length || s.selectedProvinceId || s.selectedCityId) s.clearSelection(); else s.openPanel(null); }
      else if (k === 'm' && can.move) s.setMapMode(s.mapMode === 'move' ? 'select' : 'move'); else if (k === 'a' && can.move) s.setMapMode(s.mapMode === 'attack' ? 'select' : 'attack');
      else if (k === 'p' && can.move) s.setMapMode(s.mapMode === 'patrol' ? 'select' : 'patrol'); else if (k === 's' && can.stop) void s.command({ type: 'stop', armyIds: ids });
      else if (k === 'd' && can.defend) void s.command({ type: 'defend', armyIds: ids }); else if (k === 't' && can.retreat) void s.command({ type: 'retreat', armyIds: ids }); else if (k === 'r' && can.move) { if (!s.draft) openRouteEditor(ids); } else if (k === 'g' && can.move) groupArmies(ids);
      else if (k === 'b' && can.back) void s.command({ type: 'returnToBase', armyIds: ids }); else if (k === 'v') toggleMapStyle();
      else if (k === 'c') { if (!s.draft) goCapital(); }
    };
    window.addEventListener('keydown', f); return () => window.removeEventListener('keydown', f);
  }, []);
}
