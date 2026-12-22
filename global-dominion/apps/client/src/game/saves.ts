// Di competenza dell'agente Backend. Stesse firme; implementazione reale su IndexedDB + server opzionale.
import type { SaveGame, SaveMeta } from '@gd/shared';
export async function listSaves(): Promise<SaveMeta[]> { return []; }
export async function readSave(_id: string): Promise<SaveGame | null> { return null; }
export async function writeSave(_s: SaveGame): Promise<void> { throw new Error('writeSave: non implementata'); }
export async function deleteSave(_id: string): Promise<void> {}
/** Avvia il salvataggio automatico (a ogni nuovo giorno di gioco e quando la scheda viene nascosta). */
export function startAutosave(): () => void { return () => {}; }
