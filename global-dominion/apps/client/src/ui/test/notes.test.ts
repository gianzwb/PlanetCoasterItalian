import { describe, expect, it } from 'vitest';
import type { GameEvent } from '@gd/shared';
import { merge, noteOf, visible, type Note } from '../lib/notes.ts';

let id = 0;
const ev = (type: GameEvent['type'], severity: GameEvent['severity'], provinceId: string, title: string = type): GameEvent => ({ id: ++id, tick: 0, type, severity, audience: ['ITA'], title, provinceId, ...(type === 'marketTrade' ? { data: { side: 'loot' } } : {}) });
const run = (es: [GameEvent, string][]): Note[] => es.reduce<Note[]>((acc, [e, c]) => {
  let n = noteOf(e, c), out = acc;
  for (const o of acc) { const m = merge(o, n); if (m === 'drop') return out; if (m) { out = out.filter((x) => x !== o); n = m; } }
  return [...out, n];
}, []);
const titles = (es: [GameEvent, string][]) => run(es).map((n) => n.title);

describe('notifiche', () => {
  it('nello stesso luogo resta la più importante', () => {
    const S = 'Salisburgo';
    expect(titles([[ev('armyDestroyed', 'good', 'A'), S], [ev('battleEnded', 'good', 'A'), S], [ev('marketTrade', 'good', 'A'), S], [ev('provinceCaptured', 'good', 'A', 'Salisburgo conquistata'), S], [ev('armyArrived', 'info', 'A'), S]])).toEqual(['Salisburgo conquistata']);
  });
  it('riunisce lo stesso evento in luoghi diversi', () => {
    const r = run([[ev('provinceCaptured', 'good', 'A'), 'Salisburgo'], [ev('provinceCaptured', 'good', 'B'), 'Linz'], [ev('provinceCaptured', 'good', 'C'), 'Graz']]);
    expect(r).toHaveLength(1);
    expect(r[0]).toMatchObject({ title: '3 province conquistate', body: 'Salisburgo, Linz, Graz.' });
  });
  it('una buona notizia non nasconde mai un allarme', () => {
    expect(titles([[ev('provinceLost', 'danger', 'A', 'Lubiana è caduta'), 'Lubiana'], [ev('armyDestroyed', 'good', 'A'), 'Lubiana']])).toEqual(['Lubiana è caduta']);
    expect(titles([[ev('provinceCaptured', 'good', 'A'), 'Lubiana'], [ev('battleStarted', 'danger', 'A', 'Sotto attacco'), 'Lubiana']])).toEqual(['Sotto attacco']);
  });
  it('con poco spazio mostra prima gli allarmi', () => {
    expect(visible([{ id: 1, severity: 'danger', title: 'a' }, { id: 2, severity: 'good', title: 'b' }, { id: 3, severity: 'good', title: 'c' }], 2).map((x) => x.id)).toEqual([1, 3]);
  });
});
