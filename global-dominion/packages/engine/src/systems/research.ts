import { BUILDING_EFFECTS as BE, TECHS, hours, tickToDay, type NationId, type TechId } from '@gd/shared';
import { OK, fail, type CommandHandlers, type Ctx, type EngineSystem } from '../core/context.ts';
import { canAfford, missingResources, pay, refund } from '../core/helpers.ts';
import { refreshModifiers } from './economy.ts';
import { memory, notify, num, ownedProvinces, resourceName } from './memory.ts';

/** Bonus complessivo di velocità: tecnologie, eventi e laboratori. */
export function researchSpeed(ctx: Ctx, n: NationId): number {
  let labs = 0;
  for (const id of ownedProvinces(ctx.state, n)) for (const c of ctx.world.province(id).cityIds) { const x = ctx.state.cities[c]!; labs += (x.buildings.research_lab ?? 0) * (1 - 0.6 * x.damage); }
  return Math.max(0.3, 1 + (ctx.state.nations[n]!.modifiers.researchSpeed ?? 0) + Math.min(BE.labResearchSpeedMax, labs * BE.labResearchSpeed));
}
export const researchDuration = (ctx: Ctx, n: NationId, id: TechId): number => Math.max(1, hours(TECHS[id]!.hours / researchSpeed(ctx, n)));

/** Verifica escluse le risorse; `null` = ricercabile. */
export function researchError(ctx: Ctx, n: NationId, id: TechId): string | null {
  const nat = ctx.state.nations[n]!, t = TECHS[id];
  if (!t) return 'Ricerca sconosciuta.';
  if (nat.techs.includes(id)) return `${t.name}: già completata.`;
  if (nat.research.some((r) => r.techId === id)) return `${t.name}: ricerca già in corso.`;
  const miss = t.requires.filter((r) => !nat.techs.includes(r));
  if (miss.length) return `${t.name}: serve prima ${miss.map((m) => TECHS[m]?.name ?? m).join(', ')}.`;
  const day = tickToDay(ctx.state.tick);
  if (day < t.minDay) return `${t.name}: disponibile dal giorno ${t.minDay}.`;
  if (nat.research.length >= nat.researchSlots) return 'Tutte le squadre di ricerca sono già impegnate.';
  return null;
}
export const researchCommands: CommandHandlers = {
  research(ctx, n, c) {
    const err = researchError(ctx, n, c.techId);
    if (err) return fail(err);
    const nat = ctx.state.nations[n]!, t = TECHS[c.techId]!;
    if (!canAfford(nat.resources, t.cost)) {
      return fail(`Risorse insufficienti: servono ancora ${missingResources(nat.resources, t.cost).map((k) => `${num(Math.ceil(t.cost[k]! - nat.resources[k]))} ${resourceName(k)}`).join(', ')}.`);
    }
    pay(nat.resources, t.cost);
    nat.research.push({ techId: t.id, startTick: ctx.state.tick, endTick: ctx.state.tick + researchDuration(ctx, n, t.id) });
    return OK;
  },
  cancelResearch(ctx, n, c) {
    const nat = ctx.state.nations[n]!, j = nat.research.find((r) => r.techId === c.techId);
    if (!j) return fail('Questa ricerca non è in corso.');
    refund(nat.resources, TECHS[j.techId]!.cost, 0.9 * Math.max(0, (j.endTick - ctx.state.tick) / Math.max(1, j.endTick - j.startTick)));
    nat.research = nat.research.filter((r) => r !== j);
    return OK;
  },
};
export function grantTech(ctx: Ctx, n: NationId, id: TechId): void {
  const nat = ctx.state.nations[n]!, t = TECHS[id]!;
  nat.research = nat.research.filter((r) => r.techId !== id);
  if (nat.techs.includes(id)) return;
  nat.techs.push(id);
  refreshModifiers(ctx, n);
  memory(ctx.state).day.research.push({ nation: n, tech: id });
  notify(ctx, [n], { type: 'researchCompleted', severity: 'good', title: `Ricerca completata: ${t.name}`, body: t.description, data: { tech: id } });
}
export const researchSystem: EngineSystem = {
  id: 'research',
  tick(ctx) {
    const s = ctx.state;
    for (const n in s.nations) {
      const nat = s.nations[n]!;
      if (nat.alive && nat.research.length) for (const j of nat.research) if (s.tick >= j.endTick) grantTech(ctx, n, j.techId);
    }
  },
};
