// Di competenza del team leader: strato delle unità (canvas sopra MapLibre).
import type { Map as MlMap } from 'maplibre-gl';
import type { ArmyId } from '@gd/shared';
export interface UnitLayer { hitTest(x: number, y: number): ArmyId[]; destroy(): void }
export function attachUnitLayer(_map: MlMap, _container: HTMLElement): UnitLayer { return { hitTest: () => [], destroy() {} }; }
