// Di competenza dell'agente Backend/Economia. Mantenere queste esportazioni.
import type { CommandHandlers, Ctx, EngineSystem } from '../core/context.ts';
import type { NationId, ProvinceId, ResourceBundle } from '@gd/shared';

export const economySystems: EngineSystem[] = [];
export const economyCommands: CommandHandlers = {};

/** Produzione giornaliera di una provincia (per la vista). */
export function provinceOutput(_ctx: Ctx, _province: ProvinceId): ResourceBundle { return {}; }
/** Dichiara guerra con tutte le conseguenze diplomatiche. Usata anche dal movimento militare. */
export function declareWar(_ctx: Ctx, _attacker: NationId, _target: NationId): void { throw new Error('declareWar: non implementata'); }
