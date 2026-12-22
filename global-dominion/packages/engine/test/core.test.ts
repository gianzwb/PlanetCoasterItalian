import { describe, expect, it } from 'vitest';
import { createMiniWorld } from '@gd/shared/testing';
import type { HostMessage } from '@gd/shared';
import { GameEngine, GameSession, WorldIndex } from '../src/index.ts';

describe('nucleo del motore', () => {
  it('è deterministico a parità di seme', () => {
    const run = () => { const e = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed: 7 }); e.step(1500); return JSON.stringify(e.state); };
    expect(run()).toBe(run());
  });
  it('salva e ricarica senza alterare la simulazione', () => {
    const w = createMiniWorld();
    const a = GameEngine.create(w, { nationId: 'AAA', difficulty: 'normal', seed: 3 });
    a.step(800);
    const b = GameEngine.load(w, JSON.parse(JSON.stringify(a.save({ id: 'x', name: 'x', auto: false, savedAt: 0 }))));
    a.step(800); b.step(800);
    expect(JSON.stringify(b.state)).toBe(JSON.stringify(a.state));
  });
  it('nearestNode trova il nodo giusto anche oltre l’antimeridiano', () => {
    const w = createMiniWorld();
    w.nav.nodes.push({ id: w.nav.nodes.length, pos: [179, 0], kind: 'sea' });
    expect(new WorldIndex(w).nearestNode([-179, 0], ['sea'])!.pos).toEqual([179, 0]);
  });
  it('la sessione avanza col tempo reale e si ferma in pausa', () => {
    let now = 0; const out: HostMessage[] = [];
    const s = new GameSession({ world: createMiniWorld(), send: (m) => out.push(m), now: () => now });
    s.handle({ t: 'new', options: { nationId: 'AAA', difficulty: 'normal' } });
    for (let i = 0; i < 20; i++) { now += 100; s.pump(); }
    expect(s.engine!.state.tick).toBe(0);
    s.handle({ t: 'speed', speed: 8 });
    for (let i = 0; i < 20; i++) { now += 100; s.pump(); }
    expect(s.engine!.state.tick).toBe(32); // 2 s × 2 tick/s × 8
    expect(out.some((m) => m.t === 'view' && m.view.full)).toBe(true);
  });
});
