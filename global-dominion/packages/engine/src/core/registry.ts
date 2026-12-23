import { militaryCommands, militaryQueries, militarySystems } from '../military/index.ts';
import { economyCommands, economySystems } from '../systems/index.ts';
import type { CommandHandlers, EngineSystem, QueryHandlers } from './context.ts';
export const SYSTEMS: readonly EngineSystem[] = [...economySystems, ...militarySystems];
export const COMMANDS: CommandHandlers = { ...economyCommands, ...militaryCommands };
export const QUERIES: QueryHandlers = { ...militaryQueries };
