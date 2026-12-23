import { createRoot } from 'react-dom/client';
import 'maplibre-gl/dist/maplibre-gl.css';
import './styles/index.css';
import { App } from './app/App.tsx';
import { useGame } from './game/store.ts';

declare global { interface Window { __gd?: typeof useGame } }
window.__gd = useGame; // aggancio per test e2e e diagnosi
if (import.meta.env.VITE_PACKED) await (await import('./app/packed.ts')).installPackedAssets();
createRoot(document.getElementById('root')!).render(<App />);
