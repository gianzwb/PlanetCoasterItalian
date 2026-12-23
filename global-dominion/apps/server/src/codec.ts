import { gunzip, gzip } from 'node:zlib';
import { promisify } from 'node:util';
import {
  BUILDING_IDS, RESOURCE_IDS, TRADABLE_IDS, UNIT_TYPE_IDS, type CommandOf, type CommandType, type Query, type QueryType, type SaveGame, type SaveMeta,
} from '@gd/shared';
import { SCHEMA } from '@gd/engine';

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
  if (v.schema !== SCHEMA || s.schema !== SCHEMA) return Number(v.schema) > SCHEMA ? 'Salvataggio creato da una versione più recente del gioco.' : OLD_SAVE;
  if (m.id !== id) return 'L’identificativo non coincide con l’indirizzo.';
  if (typeof m.name !== 'string' || !m.name.trim() || m.name.length > 80) return 'Nome del salvataggio non valido.';
  if (typeof m.nationId !== 'string' || !/^[A-Z0-9]{2,5}$/.test(m.nationId) || !int(m.day, 100_000) || !int(m.tick, 2 ** 31 - 1) || !int(m.savedAt) || typeof m.auto !== 'boolean') return 'Intestazione del salvataggio non valida.';
  for (const k of ['nations', 'provinces', 'cities', 'armies', 'savedRoutes', 'intel', 'market', 'relations', 'settings']) if (!obj(s[k])) return `Stato della partita incompleto: manca «${k}».`;
  if (!int(s.tick) || s.tick !== m.tick || !(s.nations as object as Record<string, unknown>)[m.nationId]) return 'Stato della partita incoerente con l’intestazione.';
  return null;
}

/* ───────────── Comandi e interrogazioni dalla rete ───────────── */
export const OLD_SAVE = 'Questa partita appartiene a una versione precedente del gioco e non può essere aperta.';
/**
 * Il motore verifica regole e proprietà, ma si fida della FORMA dei comandi: qui passa solo ciò che rispetta il contratto
 * di protocol.ts. Ogni campo ha un controllo; quelli facoltativi possono mancare, quelli ignoti fanno rifiutare il comando.
 */
type Check = (v: unknown) => boolean;
export const LIMITS = { armies: 500, points: 100, stacks: 64, text: 1000, name: 80 };
const num = (min: number, max: number): Check => (v) => typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max;
const whole = (min: number, max: number): Check => (v) => Number.isInteger(v) && num(min, max)(v);
const text = (max: number): Check => (v) => typeof v === 'string' && v.length <= max;
const bool: Check = (v) => typeof v === 'boolean';
const oneOf = (...list: readonly unknown[]): Check => (v) => list.includes(v);
const list = (f: Check, max: number, min = 1): Check => (v) => Array.isArray(v) && v.length >= min && v.length <= max && v.every(f);
/** Identificativo: mai il nome di una proprietà ereditata da Object, che gli archivi del motore troverebbero. */
const ref: Check = (v) => typeof v === 'string' && /^[A-Za-z0-9:_-]{1,64}$/.test(v) && !(v in Object.prototype);
const opt = (f: Check): Check => (v) => v === undefined || f(v);
const shape = (fields: Record<string, Check>): Check => (v) => obj(v) && Object.keys(v).every((k) => Object.hasOwn(fields, k)) && Object.entries(fields).every(([k, f]) => f(Object.hasOwn(v, k) ? v[k] : undefined));
const any = (...fs: Check[]): Check => (v) => fs.some((f) => f(v));

const pos: Check = (v) => Array.isArray(v) && v.length === 2 && num(-180, 180)(v[0]) && num(-90, 90)(v[1]);
const armies = list(ref, LIMITS.armies), target = any(shape({ provinceId: ref }), shape({ cityId: ref }), shape({ pos }), shape({ armyId: ref }));
const points = list(shape({ pos, cityId: opt(ref), label: opt(text(LIMITS.name)) }), LIMITS.points), name = text(LIMITS.name);
const site = any(shape({ provinceId: ref }), shape({ cityId: ref })), slot = whole(0, LIMITS.points), amount = num(0, 1e9);
const goods = shape(Object.fromEntries(RESOURCE_IDS.map((r) => [r, opt(amount)]))), treaty = oneOf('nonAggression', 'rightOfWay', 'intelSharing', 'tradeAgreement');

const COMMANDS: { [T in CommandType]: Record<Exclude<keyof CommandOf<T>, 'type'>, Check> } = {
  move: { armyIds: armies, target, append: opt(bool) },
  attack: { armyIds: armies, target },
  patrol: { armyIds: armies, pos, radiusKm: opt(num(0, 20_000)) },
  defend: { armyIds: armies, target: opt(target) },
  retreat: { armyIds: armies },
  setRoute: { armyIds: armies, points, loop: opt(bool), name: opt(name), paused: opt(bool) },
  editRoute: { armyId: ref, points, next: slot, loop: opt(bool) },
  routeControl: { armyIds: armies, action: oneOf('pause', 'resume', 'skip', 'cancel') },
  saveRoute: { name, points, loop: bool, routeId: opt(ref) },
  deleteRoute: { routeId: ref },
  stop: { armyIds: armies },
  returnToBase: { armyIds: armies },
  merge: { armyIds: armies },
  split: { armyId: ref, take: list(shape({ stackId: ref, count: whole(1, 10_000) }), LIMITS.stacks) },
  renameArmy: { armyId: ref, name },
  stance: { armyIds: armies, stance: oneOf('hold', 'return_fire', 'fire_at_will', 'aggressive') },
  disband: { armyId: ref },
  produce: { cityId: ref, unit: oneOf(...UNIT_TYPE_IDS) },
  cancelProduction: { cityId: ref, index: slot },
  build: { site, building: oneOf(...BUILDING_IDS) },
  cancelBuild: { site },
  upgradeUnits: { armyId: ref },
  research: { techId: ref },
  cancelResearch: { techId: ref },
  marketBuy: { resource: oneOf(...TRADABLE_IDS), amount },
  marketSell: { resource: oneOf(...TRADABLE_IDS), amount },
  declareWar: { target: ref },
  propose: { to: ref, kind: oneOf('treaty', 'peace', 'coalition', 'trade'), treaty: opt(treaty), trade: opt(shape({ give: goods, get: goods, days: num(0, 10_000) })), message: opt(text(LIMITS.text)) },
  respond: { proposalId: ref, accept: bool },
  cancelTreaty: { target: ref, treaty },
  createCoalition: { name },
  leaveCoalition: {},
  kickFromCoalition: { target: ref },
  sendMessage: { to: ref, text: text(LIMITS.text) },
  markMessagesRead: { from: ref },
};
const QUERIES: { [T in QueryType]: Record<Exclude<keyof Extract<Query, { type: T }>, 'type'>, Check> } = {
  previewMove: { armyIds: armies, target, attack: opt(bool) },
  previewRoute: { armyIds: armies, points, loop: opt(bool) },
  previewBattle: { armyIds: armies, targetId: ref },
};
function formError(table: Record<string, Record<string, Check>>, v: unknown, what: string): string | null {
  const type = obj(v) ? v.type : undefined;
  if (typeof type !== 'string' || !Object.hasOwn(table, type)) return `${what} sconosciuto.`;
  const f = table[type]!, x = v as Record<string, unknown>;
  for (const k of Object.keys(x)) if (k !== 'type' && !Object.hasOwn(f, k)) return `${what} non valido: campo inatteso.`;
  for (const k in f) if (!f[k]!(Object.hasOwn(x, k) ? x[k] : undefined)) return `${what} non valido: controlla «${k}».`;
  return null;
}
/** Motivo per cui un comando ricevuto dalla rete è malformato, o null. */
export const commandError = (v: unknown): string | null => formError(COMMANDS, v, 'Comando');
export const queryError = (v: unknown): string | null => formError(QUERIES, v, 'Quesito');
