import { useMemo } from 'react';
import { useGame, type PanelId } from '../../game/store.ts';
import { leaveDraft } from '../lib/draft.ts';
import { isIdle, useLayout, useMyCities } from '../lib/hooks.ts';
import { Icon, type IconName } from '../components/Icon.tsx';
import { Badge, cx } from '../components/kit.tsx';

const ITEMS: { id: PanelId; label: string; icon: IconName }[] = [
  { id: 'diplomacy', label: 'Diplomazia', icon: 'diplomacy' }, { id: 'market', label: 'Borsa', icon: 'market' }, { id: 'cities', label: 'Città', icon: 'cities' }, { id: 'research', label: 'Ricerca', icon: 'research' }, { id: 'more', label: 'Altro', icon: 'more' },
];
/** Pannelli raggiunti da «Altro»: la voce resta evidenziata. */
const UNDER_MORE: PanelId[] = ['more', 'units', 'routes', 'news', 'coalition', 'ranking', 'events', 'saves', 'settings', 'help'];
export function BottomBar() {
  const layout = useLayout(), panel = useGame((s) => s.panel), arg = useGame((s) => s.panelArg), me = useGame((s) => s.playerNationId);
  const mail = useGame((s) => s.messages.reduce((n, m) => n + (m.to === s.playerNationId && !m.read ? 1 : 0), 0) + s.proposals.reduce((n, p) => n + (p.to === s.playerNationId ? 1 : 0), 0));
  const freeSlots = useGame((s) => (s.me ? Math.max(0, s.me.researchSlots - s.me.research.length) : 0));
  const mine = useMyCities(), idle = useMemo(() => mine.filter((x) => isIdle(x.c)).length, [mine]);
  const badge: Partial<Record<PanelId, number>> = { diplomacy: mail, cities: idle, research: freeSlots };
  const open = async (id: PanelId) => { if (!(await leaveDraft())) return; const s = useGame.getState(); if (s.panel === id) s.openPanel(null); else { s.clearSelection(); s.openPanel(id); } };
  return (
    <nav aria-label="Menu principale" data-cover="bottom" className={cx('pointer-events-auto relative z-20 flex flex-none', layout === 'desktop' ? 'bar mx-auto border border-b-0 border-line shadow-[0_0_0_1px_rgb(0_0_0/0.45),0_-6px_22px_rgb(0_0_0/0.35)]' : 'bar border-t border-line')} style={{ paddingBottom: 'var(--sab)', paddingLeft: layout === 'desktop' ? 0 : 'var(--sal)', paddingRight: layout === 'desktop' ? 0 : 'var(--sar)' }}>
      {ITEMS.map((it) => {
        const on = it.id === 'more' ? !!panel && UNDER_MORE.includes(panel) : panel === it.id || (it.id === 'cities' && panel === 'city') || (it.id === 'diplomacy' && panel === 'nation' && !!arg && arg !== me), n = badge[it.id] ?? 0;
        const badgeOf = (cls: string) => <Badge n={n} tone={it.id === 'diplomacy' ? 'hostile' : 'amber'} className={cls} />;
        return (
          <button key={it.id} type="button" data-testid={`nav-${it.id}`} aria-current={on ? 'page' : undefined} onClick={() => void open(it.id)}
            className={cx('relative flex flex-1 items-center justify-center gap-1.5 border-r border-line/60 last:border-0', layout === 'desktop' ? 'h-12 w-34 px-3' : layout === 'side' ? 'h-11 px-2' : 'h-14 flex-col gap-1! px-0.5', on ? 'bg-raise2 text-amber2 shadow-[inset_0_2px_0_var(--color-amber)]' : 'text-dim hover:text-text')}>
            <span className="relative"><Icon name={it.icon} size={layout === 'sheet' ? 22 : 20} />{n > 0 && layout === 'sheet' && badgeOf('absolute -right-3 -top-1.5')}</span>
            <span className={cx('cond font-semibold leading-none', layout === 'sheet' ? 'text-[0.92rem]' : 'text-[1.06rem]')}>{it.label}</span>{n > 0 && layout !== 'sheet' && badgeOf('-mr-1')}
          </button>
        );
      })}
    </nav>
  );
}
