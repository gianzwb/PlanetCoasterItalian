import { existsSync, readFileSync } from 'node:fs';
import { loadWorld, type WorldData } from '@gd/shared';

const at = (f: string) => new URL(`../../../../apps/client/public/world/${f}`, import.meta.url);
/** I dati generati possono mancare in un ambiente minimo: in quel caso le prove sul mondo reale vengono saltate. */
export const hasRealWorld = existsSync(at('world.json')) && existsSync(at('navgrid.json'));
export const realWorld = (): Promise<WorldData> => loadWorld(async (f) => JSON.parse(readFileSync(at(f), 'utf8')) as unknown);
