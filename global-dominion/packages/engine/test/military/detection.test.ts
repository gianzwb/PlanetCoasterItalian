import { describe, expect, it } from 'vitest';
import { haversineKm, type LngLat } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { editRelation, militaryView, type GameEngine } from '../../src/index.ts';
import { detects } from '../../src/military/vision.ts';
import { game, ok, paint, put, putAtSea, war } from './util.ts';

const view = (e: GameEngine, id: string, n = 'AAA') => militaryView(e.ctx, n).armies.find((a) => a.id === id);
const bare = (e: GameEngine) => { for (const p of Object.values(e.state.provinces)) p.buildings = {}; for (const c of Object.values(e.state.cities)) c.buildings = {}; };
const open = (t: 'plains' | 'forest' | 'jungle' = 'plains') => { const e = game({ world: paint(createMiniWorld(), t) }); bare(e); war(e, 'AAA', 'BBB'); return e; };
/** Aperta campagna, lontano da ogni città. */
const WILD: LngLat = [4.2, 45.1];

describe('rilevamento', () => {
  it('un nemico nel mio territorio resta ignoto finché un sensore non lo raggiunge', () => {
    const e = open(), foe = put(e, 'BBB', 'AAA-03', [['infantry', 3]]);
    foe.pos = [...WILD]; foe.node = null;
    expect(view(e, foe.id)).toBeUndefined();
    const own = put(e, 'AAA', 'AAA-03', [['recon_vehicle', 1]]);
    own.pos = [2.6, 45.9]; own.node = null;
    expect(haversineKm(own.pos, foe.pos)).toBeGreaterThan(130); expect(view(e, foe.id)).toBeUndefined();
    own.pos = [4.2, 45.5];
    expect(view(e, foe.id)).toMatchObject({ intel: 'full', size: 3 });
    editRelation(e.state, 'AAA', 'BBB').war = false; own.pos = [2.6, 45.9];
    expect(view(e, foe.id)).toBeUndefined(); // in pace valgono le stesse regole
  });
  it('vicino alle città si segnala un movimento, non la composizione', () => {
    const e = open(), foe = put(e, 'BBB', 'AAA-02', [['infantry', 3]]);
    foe.pos = [3.2, 45.9]; foe.node = null;
    expect(view(e, foe.id)).toMatchObject({ intel: 'contact', size: 0, units: [], leadUnit: null });
  });
  it('bosco e giungla nascondono; gli edifici vedono solo la loro classe di bersagli', () => {
    const at = (t: 'plains' | 'forest' | 'jungle') => {
      const e = open(t), foe = put(e, 'BBB', 'AAA-03', [['infantry', 3]]), own = put(e, 'AAA', 'AAA-03', [['infantry', 1]]);
      foe.pos = [...WILD]; foe.node = null; own.pos = [4.2, 45.5]; own.node = null; // 44 km
      return view(e, foe.id)?.intel;
    };
    expect([at('plains'), at('forest'), at('jungle')]).toEqual(['full', undefined, undefined]);
    const e = open(), foe = put(e, 'BBB', 'AAA-02', [['infantry', 3]]);
    foe.pos = [3.35, 45.9]; foe.node = null;
    e.state.cities['AAA-02-c1']!.buildings.army_base = 3;
    expect(view(e, foe.id)!.intel).toBe('full');
    // il radar della base aerea vede i velivoli, non le truppe
    e.state.cities['AAA-02-c1']!.buildings = { air_base: 3 };
    foe.pos = [...WILD];
    expect(detects(e.ctx, 'AAA', foe)).toBe(0);
    const jet = put(e, 'BBB', 'BBB-01', [['fighter', 1]]);
    jet.airborne = true; jet.pos = [...WILD];
    expect(detects(e.ctx, 'AAA', jet)).toBe(1);
  });
  it('contatto perso: ultimo avvistamento fermo e datato, poi scade', () => {
    const e = open(), foe = put(e, 'BBB', 'AAA-03', [['infantry', 3]]), own = put(e, 'AAA', 'AAA-03', [['recon_vehicle', 1]]);
    foe.pos = [...WILD]; foe.node = null; own.pos = [4.2, 45.4]; own.node = null; own.stance = 'hold';
    e.step(12);
    expect(view(e, foe.id)!.intel).toBe('full');
    const t = e.state.tick; own.pos = [1, 44]; // il ricognitore se ne va
    e.step(5);
    expect(view(e, foe.id)!.intel).toBe('contact');
    e.step(25);
    const v = view(e, foe.id)!;
    expect(v).toMatchObject({ intel: 'stale', motion: null, size: 3, leadUnit: 'infantry', units: [] });
    expect(v.seenTick).toBeLessThanOrEqual(t); expect(v.pos).toEqual(WILD);
    foe.pos = [4.4, 44.9];
    expect(view(e, foe.id)!.pos).toEqual(WILD); // nessuna indicazione sulla posizione reale
    e.step(720);
    expect(view(e, foe.id)).toBeUndefined();
    expect(Object.keys(e.state.intel.AAA!.sightings)).toEqual([]);
  });
  it('se il luogo viene osservato e non c’è più nessuno l’avvistamento cade', () => {
    const e = open(), foe = put(e, 'BBB', 'AAA-03', [['infantry', 3]]), own = put(e, 'AAA', 'AAA-03', [['recon_vehicle', 1]]);
    foe.pos = [...WILD]; foe.node = null; own.pos = [4.2, 45.4]; own.node = null; own.stance = 'hold';
    e.step(12); own.pos = [1, 44]; e.step(30);
    expect(view(e, foe.id)!.intel).toBe('stale');
    foe.pos = [1, 40.4]; foe.provinceId = 'CCC-01'; own.pos = [4.2, 45.4];
    e.step(12);
    expect(view(e, foe.id)).toBeUndefined();
  });
  it('alleati e trattati condividono; le province mai osservate restano sconosciute', () => {
    const e = game(); war(e, 'AAA', 'DDD');
    e.step(20);
    const seen = e.state.intel.AAA!.seen;
    expect(seen['AAA-04']).toBeGreaterThan(0); expect(seen['DDD-05']).toBeUndefined();
    const foe = putAtSea(e, 'DDD', [11, 40], [['frigate', 1]]);
    putAtSea(e, 'CCC', [11, 40.3], [['frigate', 1]]).stance = 'hold';
    expect(view(e, foe.id)).toBeUndefined();
    editRelation(e.state, 'AAA', 'CCC').treaties.push('intelSharing');
    expect(view(e, foe.id)!.intel).toBe('full');
  });
  it('i dati delle proprie armate sono completi', () => {
    const e = game(), a = put(e, 'AAA', 'AAA-01', [['recon_vehicle', 1]]);
    ok(e.dispatch('AAA', { type: 'setRoute', armyIds: [a.id], points: [{ pos: [2, 45.5] }] }));
    expect(view(e, a.id)).toMatchObject({ intel: 'full', seenTick: e.state.tick, route: { next: 0 }, air: null, rangeLeftKm: 0 });
    expect(view(e, a.id)!.sight).toBeGreaterThan(50);
  });
});
