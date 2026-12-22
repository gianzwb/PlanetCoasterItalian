// Sistemi economici e motore militare veri, insieme.
import { describe, expect, it } from 'vitest';
import { RESOURCE_IDS, TICKS_PER_DAY } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine } from '../../src/index.ts';

const world = createMiniWorld();
const start = (seed: number) => { const e = GameEngine.create(world, { nationId: 'AAA', difficulty: 'normal', seed }); e.state.settings.victoryGoal = 1e6; return e; };
describe('integrazione con il motore militare', () => {
  it('stessa partita dopo salvataggio e ricarica, con IA, guerre e mercato attivi', () => {
    for (const seed of [1, 2, 3]) {
      const a = start(seed); a.step(TICKS_PER_DAY * 5 + 137); a.dispatch('DDD', { type: 'declareWar', target: 'EEE' }); a.step(211);
      const b = GameEngine.load(world, JSON.parse(JSON.stringify(a.save({ id: 'x', name: 'x', auto: false, savedAt: 0 }))));
      for (let d = 0; d < 4; d++) { a.step(TICKS_PER_DAY); b.step(TICKS_PER_DAY); expect(JSON.stringify(b.state) === JSON.stringify(a.state), `seme ${seed}, giorno ${d}`).toBe(true); }
    }
  });
  it('30 giorni: l’IA produce, costruisce, ricerca e non fallisce', () => {
    const e = start(8); e.step(TICKS_PER_DAY * 30);
    for (const n of Object.values(e.state.nations)) if (n.alive) {
      for (const r of RESOURCE_IDS) expect(Number.isFinite(n.resources[r]) && n.resources[r] >= 0).toBe(true);
      if (!n.human) { expect(n.techs.length).toBeGreaterThan(15); expect(n.shortages).not.toContain('money'); }
    }
    expect(e.state.news).toHaveLength(20);
  });
});
