import { tickToDay, type SaveGame, type SaveMeta } from '@gd/shared';
import { useGame } from './store.ts';

/**
 * Salvataggi: IndexedDB nel browser, più una copia facoltativa sul server.
 * Se il browser nega l'archivio (navigazione privata, spazio esaurito, iframe) si ripiega sulla memoria e il
 * giocatore viene avvisato: la partita non si interrompe mai per colpa di un salvataggio.
 */
const DB_NAME = 'global-dominion', DB_VERSION = 1, AUTO_SLOTS = 3, EXIT_SLOT = 'auto-uscita';
/** Versione dello stato leggibile da questo client: deve coincidere con SCHEMA del motore (lo verifica un test). */
export const SAVE_SCHEMA = 2;
export const OLD_SAVE = 'Questa partita è stata salvata con una versione precedente del gioco e non può essere aperta. Puoi eliminarla dall’elenco.';
/** Voce dell'elenco. `compatible: false` = versione precedente: visibile ed eliminabile, non apribile. */
export type SavedGame = SaveMeta & { compatible: boolean };
type StoredMeta = SaveMeta & { schema?: number }; // assente nei salvataggi più vecchi
type Packed = { id: string; gz: boolean; body: ArrayBuffer | string };

/* ───────────── Archivio locale ───────────── */
let opening: Promise<IDBDatabase | null> | null = null;
let persistent = true;
const memoryStore = new Map<string, SaveGame>();
const done = <T,>(r: IDBRequest<T>): Promise<T> => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error ?? new Error('IndexedDB')); });
const finished = (t: IDBTransaction): Promise<void> => new Promise((ok, no) => { t.oncomplete = () => ok(); t.onerror = t.onabort = () => no(t.error ?? new Error('IndexedDB')); });

function database(): Promise<IDBDatabase | null> {
  return (opening ??= new Promise<IDBDatabase | null>((resolve) => {
    const giveUp = () => { persistent = false; resolve(null); };
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION), timer = setTimeout(giveUp, 4000); // alcuni browser non rispondono affatto
      req.onupgradeneeded = () => { req.result.createObjectStore('meta', { keyPath: 'id' }); req.result.createObjectStore('data', { keyPath: 'id' }); };
      req.onsuccess = () => {
        clearTimeout(timer);
        const db = req.result;
        db.onversionchange = () => { db.close(); opening = null; };
        db.onclose = () => { opening = null; };
        resolve(db);
      };
      req.onerror = (e) => { e.preventDefault(); clearTimeout(timer); giveUp(); };
      req.onblocked = giveUp;
    } catch { giveUp(); }
  }));
}
let warned = false;
function warnVolatile(): void {
  if (warned) return;
  warned = true;
  useGame.getState().toast({ severity: 'warning', title: 'Salvataggi temporanei', body: 'Il browser non consente di archiviare dati: i salvataggi andranno persi alla chiusura della pagina.' });
}
/** false se il browser nega l'archivio e i salvataggi vivono solo in memoria. */
export const savesArePersistent = async (): Promise<boolean> => { await database(); return persistent; };

async function pack(s: SaveGame): Promise<Packed> {
  const text = JSON.stringify(s);
  if (text.length < 32_768 || typeof CompressionStream === 'undefined') return { id: s.meta.id, gz: false, body: text };
  const body = await new Response(new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'))).arrayBuffer();
  return { id: s.meta.id, gz: true, body };
}
async function unpack(p: Packed): Promise<SaveGame> {
  const text = p.gz ? await new Response(new Blob([p.body]).stream().pipeThrough(new DecompressionStream('gzip'))).text() : (p.body as string);
  return JSON.parse(text) as SaveGame;
}
async function localList(): Promise<StoredMeta[]> {
  const db = await database();
  if (!db) return [...memoryStore.values()].map((s) => ({ ...s.meta, schema: s.schema }));
  return done(db.transaction('meta').objectStore('meta').getAll() as IDBRequest<StoredMeta[]>);
}
async function localWrite(s: SaveGame, packed: Packed): Promise<void> {
  const db = await database();
  if (!db) { memoryStore.set(s.meta.id, s); warnVolatile(); return; }
  try {
    const t = db.transaction(['meta', 'data'], 'readwrite');
    t.objectStore('meta').put({ ...s.meta, schema: s.schema } satisfies StoredMeta); t.objectStore('data').put(packed);
    await finished(t); // intestazione e dati insieme, oppure nessuno dei due
  } catch (e) {
    if (e instanceof DOMException && e.name === 'QuotaExceededError') throw new Error('Spazio esaurito nel browser: elimina qualche salvataggio e riprova.');
    throw new Error('Salvataggio non riuscito: l’archivio del browser non risponde.');
  }
}

/* ───────────── Copia sul server (solo se attivata) ───────────── */
const SERVER_KEY = 'gd:server', TOKEN_KEY = 'gd:player';
const storage = { get(k: string): string | null { try { return localStorage.getItem(k); } catch { return null; } }, set(k: string, v: string | null): void { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* archivio negato */ } } };
/** Indirizzo del server: variabile di build VITE_SERVER_URL o impostazione locale ("1" = stessa origine). */
export function serverUrl(): string | null {
  const v = storage.get(SERVER_KEY) ?? (import.meta.env.VITE_SERVER_URL as string | undefined) ?? '';
  return !v || v === '0' ? null : v === '1' ? location.origin : v.replace(/\/+$/, '');
}
let health: Promise<boolean> | null = null;
/** Attiva o disattiva la copia sul server. `true` = stessa origine. */
export function setServerSync(v: string | boolean): void { storage.set(SERVER_KEY, v === true ? '1' : v === false ? '0' : v); health = null; }
/** Il server è attivato e risponde? Nessuna richiesta parte se la funzione è disattivata. */
export function serverAvailable(): Promise<boolean> {
  const base = serverUrl();
  if (!base) return Promise.resolve(false);
  return (health ??= (async () => {
    try {
      const r = await fetch(`${base}/api/health`, { signal: AbortSignal.timeout(4000) });
      if (!r.ok || !(await r.json()).ok) return false;
      if (!storage.get(TOKEN_KEY)) storage.set(TOKEN_KEY, (await (await fetch(`${base}/api/players`, { method: 'POST' })).json()).token);
      return !!storage.get(TOKEN_KEY);
    } catch { return false; }
  })());
}
async function remote(method: string, path: string, body?: Packed): Promise<Response | null> {
  if (!(await serverAvailable())) return null;
  try {
    const r = await fetch(`${serverUrl()}/api/saves${path}`, {
      method, headers: { 'x-gd-player': storage.get(TOKEN_KEY)!, ...(body ? { 'Content-Type': 'application/json' } : {}), ...(body?.gz ? { 'Content-Encoding': 'gzip' } : {}) }, body: body?.body, signal: AbortSignal.timeout(20_000),
    });
    return r.ok ? r : null;
  } catch { health = null; return null; }
}

/* ───────────── API pubblica ───────────── */
/** Tutti i salvataggi: prima quelli apribili, dal più recente. Quelli presenti in entrambi gli archivi compaiono una volta. */
export async function listSaves(): Promise<SavedGame[]> {
  const out = new Map<string, StoredMeta>();
  const [local, server] = await Promise.all([localList().catch(() => [] as StoredMeta[]), remote('GET', '').then((r) => (r ? (r.json() as Promise<StoredMeta[]>) : [])).catch(() => [])]);
  for (const m of [...local, ...server]) if (!out.has(m.id) || out.get(m.id)!.savedAt < m.savedAt) out.set(m.id, m);
  return [...out.values()].map(({ schema, ...m }) => ({ ...m, compatible: schema === SAVE_SCHEMA })).sort((a, b) => Number(b.compatible) - Number(a.compatible) || b.savedAt - a.savedAt);
}
/** Legge un salvataggio; se appartiene a una versione precedente spiega perché non si apre. */
export async function readSave(id: string): Promise<SaveGame | null> {
  const s = await fetchSave(id);
  if (s && (s.schema !== SAVE_SCHEMA || s.state?.schema !== SAVE_SCHEMA)) throw new Error(OLD_SAVE);
  return s;
}
async function fetchSave(id: string): Promise<SaveGame | null> {
  const db = await database();
  let own: SaveGame | null = memoryStore.get(id) ?? null;
  if (db) {
    const p = await done(db.transaction('data').objectStore('data').get(id) as IDBRequest<Packed | undefined>).catch(() => undefined);
    if (p) { try { own = await unpack(p); } catch { throw new Error('Il salvataggio è danneggiato e non può essere aperto.'); } }
  }
  const list = await remote('GET', ''), newer = list && ((await list.json()) as SaveMeta[]).find((m) => m.id === id && m.savedAt > (own?.meta.savedAt ?? -1));
  if (newer) { const r = await remote('GET', `/${encodeURIComponent(id)}`); if (r) return (await r.json()) as SaveGame; }
  return own;
}
export async function writeSave(s: SaveGame): Promise<void> {
  const packed = await pack(s);
  await localWrite(s, packed);
  void remote('PUT', `/${encodeURIComponent(s.meta.id)}`, packed); // la copia remota non fa attendere il gioco
}
export async function deleteSave(id: string): Promise<void> {
  memoryStore.delete(id);
  const db = await database();
  if (db) { const t = db.transaction(['meta', 'data'], 'readwrite'); t.objectStore('meta').delete(id); t.objectStore('data').delete(id); await finished(t); }
  await remote('DELETE', `/${encodeURIComponent(id)}`);
}

/* ───────────── Salvataggio automatico ───────────── */
/** Prossima casella automatica: una libera, altrimenti la più vecchia. */
async function autoSlot(): Promise<string> {
  const used = new Map((await localList()).map((m) => [m.id, m.schema === SAVE_SCHEMA ? m.savedAt : 0])); // le vecchie versioni cedono il posto per prime
  const slots = Array.from({ length: AUTO_SLOTS }, (_, i) => `auto-${i + 1}`);
  return slots.find((id) => !used.has(id)) ?? slots.sort((a, b) => used.get(a)! - used.get(b)!)[0]!;
}
/** Avvia il salvataggio automatico (a ogni nuovo giorno di gioco e quando la scheda viene nascosta). */
export function startAutosave(): () => void {
  let day = 0, savedTick = -1, busy = false, complained = false, stopped = false;
  const save = async (slot?: string): Promise<void> => {
    const g = useGame.getState();
    if (stopped || busy || g.phase !== 'playing' || g.outcome || g.tick === savedTick) return;
    busy = true;
    try {
      const s = await g.requestSave(slot ? 'All’uscita' : `Automatico, giorno ${tickToDay(g.tick)}`, true);
      if (!s) return;
      await writeSave({ ...s, meta: { ...s.meta, id: slot ?? (await autoSlot()), auto: true } });
      savedTick = s.meta.tick;
    } catch (e) {
      if (!complained) { complained = true; useGame.getState().toast({ severity: 'warning', title: 'Salvataggio automatico non riuscito', body: e instanceof Error ? e.message : undefined }); }
    } finally { busy = false; }
  };
  const off = useGame.subscribe((s, prev) => {
    if (s.phase !== 'playing') { day = 0; return; }
    if (s.tick === prev.tick) return;
    if (s.tick < prev.tick) { day = 0; savedTick = -1; return; } // nuova partita o caricamento
    const d = tickToDay(s.tick);
    if (day && d > day) void save();
    day = d; // il primo valore dopo un avvio o un caricamento fa solo da riferimento
  });
  const hidden = () => { if (document.visibilityState === 'hidden') void save(EXIT_SLOT); };
  document.addEventListener('visibilitychange', hidden);
  return () => { stopped = true; off(); document.removeEventListener('visibilitychange', hidden); };
}
