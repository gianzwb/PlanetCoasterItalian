import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SaveGame } from '@gd/shared';
import { createMiniWorld } from '@gd/shared/testing';
import { GameEngine, SCHEMA } from '@gd/engine';

// senza IndexedDB il modulo ripiega sulla memoria: stesso percorso della navigazione privata
vi.mock('../../src/game/store.ts', () => ({ useGame: { getState: () => ({ toast: () => {} }) } }));
const { OLD_SAVE, SAVE_SCHEMA, deleteSave, listSaves, readSave, writeSave } = await import('../../src/game/saves.ts');
const engine = GameEngine.create(createMiniWorld(), { nationId: 'AAA', difficulty: 'normal', seed: 3 });
const make = (id: string, savedAt: number): SaveGame => engine.save({ id, name: id, auto: false, savedAt });
const old = (id: string, savedAt: number): SaveGame => { const s = make(id, savedAt); return { ...s, schema: 1, state: { ...s.state, schema: 1 } }; };

describe('salvataggi del client', () => {
  beforeEach(async () => { for (const m of await listSaves()) await deleteSave(m.id); });
  it('la versione attesa coincide con quella del motore', () => { expect(SAVE_SCHEMA).toBe(SCHEMA); });
  it('partite della versione precedente: elencate in fondo, segnalate, rifiutate con garbo, eliminabili', async () => {
    await writeSave(make('nuova', 10)); await writeSave(old('vecchia', 99)); await writeSave(make('recente', 20));
    expect((await listSaves()).map((m) => [m.id, m.compatible])).toEqual([['recente', true], ['nuova', true], ['vecchia', false]]);
    await expect(readSave('vecchia')).rejects.toThrow(OLD_SAVE);
    expect((await readSave('nuova'))!.state).toEqual(engine.state); expect(await readSave('assente')).toBeNull();
    await deleteSave('vecchia'); expect(await listSaves()).toHaveLength(2);
  });
});
