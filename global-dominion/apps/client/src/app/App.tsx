import { useEffect } from 'react';
import { startGameAudio } from '../audio/index.ts';
import { startAutosave } from '../game/saves.ts';
import { useGame } from '../game/store.ts';
import { MapView } from '../map/MapView.tsx';
import { GameUI } from '../ui/GameUI.tsx';

export function App() {
  const ready = useGame((s) => s.world !== null);
  useEffect(() => {
    void useGame.getState().boot();
    const stop = [startGameAudio(), startAutosave()];
    return () => stop.forEach((f) => f());
  }, []);
  return (
    <div className="fixed inset-0 overflow-hidden select-none">
      {ready && <MapView />}
      <GameUI />
    </div>
  );
}
