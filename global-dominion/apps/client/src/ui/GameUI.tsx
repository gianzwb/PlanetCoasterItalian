// Di competenza dell'agente UI/UX. Mantenere l'esportazione GameUI: tutta l'interfaccia sopra la mappa, menu compreso.
import { useGame } from '../game/store.ts';
export function GameUI() {
  const phase = useGame((s) => s.phase);
  const error = useGame((s) => s.error);
  return <div className="absolute left-4 top-4 text-white">{error ?? phase}</div>;
}
