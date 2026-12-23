import type { SaveMeta } from '@gd/shared';

export interface SessionPlayer { player: string; nationId: string }
/** Intestazione di un salvataggio con la versione dello stato che contiene. */
export interface StoredSave extends SaveMeta { schema: number }
export interface SessionInfo { schema: number; id: string; name: string; owner: string; day: number; tick: number; createdAt: number; updatedAt: number; players: SessionPlayer[] }

/** Persistenza di salvataggi e sessioni. I dati di gioco arrivano già compressi: qui sono opachi. */
export interface Store {
  readonly kind: 'sqlite' | 'postgres';
  /** Applica le migrazioni mancanti. */
  init(): Promise<void>;
  ping(): Promise<void>;
  close(): Promise<void>;

  listSaves(owner: string): Promise<StoredSave[]>;
  readSave(owner: string, id: string): Promise<Uint8Array | null>;
  /** Inserisce o sostituisce. `limit` = numero massimo di salvataggi del giocatore; false se superato. */
  writeSave(owner: string, meta: StoredSave, data: Uint8Array, limit: number): Promise<boolean>;
  deleteSave(owner: string, id: string): Promise<boolean>;

  createSession(s: SessionInfo, data: Uint8Array): Promise<void>;
  updateSession(id: string, tick: number, day: number, updatedAt: number, data: Uint8Array): Promise<void>;
  getSession(id: string): Promise<SessionInfo | null>;
  readSession(id: string): Promise<Uint8Array | null>;
  /** Sessioni in cui il giocatore ha una nazione. */
  listSessions(player: string): Promise<SessionInfo[]>;
  deleteSession(id: string): Promise<boolean>;
}
