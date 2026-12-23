import type { CommandHandlers, EngineSystem } from '../core/context.ts';
import { diplomacyCommands, diplomacySystem } from './diplomacy.ts';
import { economySystem } from './economy.ts';
import { eventsSystem } from './events.ts';
import { initWorld } from './init.ts';
import { marketCommands, marketSystem } from './market.ts';
import { invalidateOwners } from './memory.ts';
import { newsSystem } from './news.ts';
import { productionCommands, productionSystem } from './production.ts';
import { researchCommands, researchSystem } from './research.ts';
import { societySystem } from './society.ts';
import { economyAi } from '../ai/economy/index.ts';

/** Prepara la partita e tiene aggiornati gli indici derivati: deve restare il primo. */
const setupSystem: EngineSystem = {
  id: 'setup',
  init: initWorld,
  onProvinceCaptured: (ctx) => invalidateOwners(ctx.state),
};
export const economySystems: EngineSystem[] = [
  setupSystem, productionSystem, researchSystem, economySystem, marketSystem, diplomacySystem, societySystem, eventsSystem, economyAi, newsSystem,
];
export const economyCommands: CommandHandlers = { ...productionCommands, ...researchCommands, ...marketCommands, ...diplomacyCommands };

export { provinceOutput } from './economy.ts';
export { declareWar } from './diplomacy.ts';
