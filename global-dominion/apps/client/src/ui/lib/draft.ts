import { closeRouteEditor } from '../../game/interaction.ts';
import { useGame } from '../../game/store.ts';
import { ask } from './ui.ts';

/** Chiude l'editor di rotte; chiede conferma se si perderebbero almeno due tappe. false = si resta. */
export async function leaveDraft(): Promise<boolean> {
  const d = useGame.getState().draft;
  if (!d) return true;
  if (d.points.length - d.next >= 2 && !(await ask({ title: 'Abbandonare la rotta?', body: d.editing ? 'Le modifiche non applicate andranno perse. L’armata continua sulla rotta attuale.' : 'Le tappe scelte andranno perse. Per ritrovarle salva la rotta.', confirm: 'Abbandona', cancel: 'Continua', danger: true }))) return false;
  closeRouteEditor();
  return true;
}
