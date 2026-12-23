import { create } from 'zustand';

export type NotifyLevel = 'all' | 'important' | 'none';
export interface Prefs { scale: number; reduceMotion: boolean; pauseOnDanger: boolean; notify: NotifyLevel; tutorial: boolean; /** Legenda della mappa strategica aperta. */ legend: boolean }
const KEY = 'gd.ui';
const defaults: Prefs = { scale: 1, reduceMotion: false, pauseOnDanger: true, notify: 'all', tutorial: true, legend: true };
function load(): Prefs { try { return { ...defaults, ...(JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Prefs>) }; } catch { return defaults; } }
export interface Dialog { title: string; body: string; confirm: string; cancel?: string; danger?: boolean; resolve(ok: boolean): void }
interface UiStore {
  /** Il foglio del telefono occupa tutta l'altezza: le notifiche si spostano. */
  sheetFull: boolean;
  prefs: Prefs; dialog: Dialog | null; menu: 'title' | 'nations' | 'saves' | 'settings' | 'help';
  setPrefs(p: Partial<Prefs>): void; setDialog(d: Dialog | null): void; setMenu(m: UiStore['menu']): void;
}
export function applyPrefs(p: Prefs): void { document.documentElement.style.fontSize = `${16 * p.scale}px`; document.documentElement.classList.toggle('reduce-motion', p.reduceMotion); }
export const useUi = create<UiStore>()((set, get) => ({
  sheetFull: false, prefs: load(), dialog: null, menu: 'title',
  setPrefs: (p) => { const prefs = { ...get().prefs, ...p }; try { localStorage.setItem(KEY, JSON.stringify(prefs)); } catch { /* archiviazione non disponibile */ } applyPrefs(prefs); set({ prefs }); },
  setDialog: (dialog) => set({ dialog }), setMenu: (menu) => set({ menu }),
}));
/** Conferma modale interna (mai window.confirm). */
export const ask = (d: Omit<Dialog, 'resolve'>): Promise<boolean> => new Promise((resolve) => useUi.getState().setDialog({ ...d, resolve: (ok) => { useUi.getState().setDialog(null); resolve(ok); } }));
