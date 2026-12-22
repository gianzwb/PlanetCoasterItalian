import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import type { SaveGame, SaveMeta } from '@gd/shared';
import { SCHEMA } from '../../../packages/engine/src/core/newGame.ts';

const zip = promisify(gzip), unzip = promisify(gunzip);
export const pack = (s: SaveGame): Promise<Buffer> => zip(JSON.stringify(s), { level: 4 });
export const unpack = async (b: Uint8Array): Promise<SaveGame> => JSON.parse((await unzip(b)).toString('utf8')) as SaveGame;
export const inflate = (b: Uint8Array, maxOutputLength: number): Promise<Buffer> => unzip(b, { maxOutputLength });

export const ID = /^[A-Za-z0-9_-]{1,64}$/;
const int = (v: unknown, max = Number.MAX_SAFE_INTEGER): boolean => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= max;
const obj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
/** Controllo strutturale di un salvataggio ricevuto dalla rete. Restituisce il motivo del rifiuto. */
export function saveError(v: unknown, id: string): string | null {
  if (!obj(v) || !obj(v.meta) || !obj(v.state)) return 'Salvataggio non valido.';
  const m = v.meta as Partial<SaveMeta>, s = v.state;
  if (v.schema !== SCHEMA || s.schema !== SCHEMA) return 'Versione del salvataggio non supportata.';
  if (m.id !== id) return 'L’identificativo non coincide con l’indirizzo.';
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 80) return 'Nome del salvataggio non valido.';
  if (typeof m.nationId !== 'string' || !/^[A-Z0-9]{2,5}$/.test(m.nationId) || !int(m.day, 100_000) || !int(m.tick, 2 ** 31 - 1) || !int(m.savedAt) || typeof m.auto !== 'boolean') return 'Intestazione del salvataggio non valida.';
  for (const k of ['nations', 'provinces', 'armies', 'market', 'relations', 'settings']) if (!obj(s[k])) return `Stato della partita incompleto: manca «${k}».`;
  if (!int(s.tick) || s.tick !== m.tick || !(s.nations as object as Record<string, unknown>)[m.nationId]) return 'Stato della partita incoerente con l’intestazione.';
  return null;
}
