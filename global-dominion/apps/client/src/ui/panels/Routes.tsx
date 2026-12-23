import { useGame } from '../../game/store.ts';
import { openRouteEditor } from '../../game/interaction.ts';
import { plural } from '../lib/format.ts';
import { ask } from '../lib/ui.ts';
import { Empty, IconBtn } from '../components/kit.tsx';
import { Panel } from '../components/Panel.tsx';

/** Rotte salvate: si applicano alle armate selezionate, si rinominano, si eliminano. */
export function RoutesPanel() {
  const routes = useGame((s) => s.savedRoutes), ids = useGame((s) => s.selectedArmyIds), cmd = useGame((s) => s.command);
  return (
    <Panel label="Rotte salvate" title="Rotte salvate" icon="route" width={400} sheet="full" onClose={() => useGame.getState().openPanel(null)} onBack={() => useGame.getState().openPanel(ids.length ? 'army' : 'more')} bodyClass="pb-3" sub={plural(routes.length, 'rotta', 'rotte')}>
      {routes.length ? <ul className="divide-y divide-line/60">{routes.map((r) => <li key={r.id} className="flex items-center gap-2 px-3 py-1.5"><button type="button" disabled={!ids.length} onClick={() => openRouteEditor(ids, r)} className="min-h-11 min-w-0 flex-1 text-left"><span className="block truncate font-medium">{r.name}</span><span className="text-dim">{plural(r.points.length, 'tappa', 'tappe')}{r.loop ? ', a ciclo' : ''}</span></button><IconBtn icon="trash" label={`Elimina ${r.name}`} onClick={() => void ask({ title: 'Eliminare la rotta?', body: `«${r.name}» non potrà essere recuperata.`, confirm: 'Elimina', danger: true }).then((ok) => { if (ok) void cmd({ type: 'deleteRoute', routeId: r.id }); })} /></li>)}</ul> : <Empty icon="route">Nessuna rotta salvata. Seleziona un’armata, premi «Crea rotta» e salvala.</Empty>}
    </Panel>
  );
}
