import { UNIT_TYPE_IDS, unitTechId, type ResourceBundle, type TechId, type UnitTypeId } from '../ids.ts';
import type { TechBranch, TechDef, UnitCategory } from '../catalogTypes.ts';
import { UNITS } from './units.ts';

/* ───────────── Unità: una ricerca per ogni livello presente in UNITS ───────────── */
const branchOf: Record<UnitCategory, TechBranch> = {
  infantry: 'infantry', armor: 'armor', support: 'support', helicopter: 'air', aircraft: 'air', drone: 'air', ship: 'navy', submarine: 'navy',
};
/**
 * Per tipo: complessità 1-5 (costo e durata), giorno minimo del primo livello e prerequisiti del primo livello.
 * I prerequisiti che puntano a livelli assenti nel catalogo vengono portati al livello massimo disponibile.
 */
const line: Record<UnitTypeId, [complexity: number, day: number, requires: [UnitTypeId, number][]]> = {
  infantry: [1, 1, []],
  recon_vehicle: [1, 1, []],
  mech_infantry: [1.4, 2, [['infantry', 1], ['recon_vehicle', 1]]],
  naval_infantry: [1.4, 3, [['infantry', 1], ['transport_ship', 1]]],
  airborne_infantry: [1.6, 4, [['infantry', 2]]],
  special_forces: [2.2, 8, [['airborne_infantry', 1]]],
  ifv: [1.6, 3, [['recon_vehicle', 1]]],
  mbt: [2, 1, []],
  tank_destroyer: [1.6, 4, [['recon_vehicle', 1], ['mbt', 1]]],
  towed_artillery: [1, 1, []],
  sp_artillery: [1.8, 4, [['towed_artillery', 1]]],
  mlrs: [2.4, 9, [['sp_artillery', 1]]],
  spaag: [1.3, 1, []],
  sam: [2.4, 5, [['spaag', 1], ['mobile_radar', 1]]],
  mobile_radar: [1.4, 2, [['spaag', 1]]],
  attack_heli: [2, 1, []],
  gunship_heli: [2.2, 7, [['attack_heli', 1]]],
  asw_heli: [2, 5, [['attack_heli', 1]]],
  multirole: [2.4, 1, []],
  fighter: [2.6, 3, [['multirole', 1]]],
  attack_aircraft: [2.4, 5, [['multirole', 1]]],
  maritime_patrol: [2.2, 5, [['multirole', 1]]],
  recon_drone: [1.6, 4, [['mobile_radar', 1]]],
  combat_drone: [2.6, 10, [['recon_drone', 1]]],
  awacs: [3, 9, [['mobile_radar', 1], ['fighter', 1]]],
  strategic_bomber: [3.4, 11, [['attack_aircraft', 1]]],
  stealth_fighter: [4.4, 17, [['fighter', 2]]],
  stealth_bomber: [5, 22, [['strategic_bomber', 1], ['stealth_fighter', 1]]],
  transport_ship: [1, 1, []],
  corvette: [1.3, 1, []],
  frigate: [1.8, 2, [['corvette', 1]]],
  destroyer: [2.6, 5, [['frigate', 1]]],
  cruiser: [3.4, 11, [['destroyer', 1]]],
  attack_submarine: [2.8, 7, [['frigate', 1]]],
  missile_submarine: [4.2, 15, [['attack_submarine', 2]]],
  carrier: [4.6, 16, [['cruiser', 1], ['multirole', 2]]],
};
/** Giorni aggiunti al giorno minimo per i livelli 1..6. */
const LEVEL_DAY = [0, 4, 11, 19, 28, 38];
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI'];
const r50 = (x: number) => Math.round(x / 50) * 50;

const maxLevel = (type: UnitTypeId) => UNITS[type].levels.length;
const unitTechs: TechDef[] = UNIT_TYPE_IDS.flatMap((type) => {
  const u = UNITS[type];
  const [w, day, reqs] = line[type];
  return u.levels.map((stats, i): TechDef => {
    const level = i + 1;
    const cost: ResourceBundle = { money: r50(1100 + 900 * w * (1 + 0.65 * i)), electronics: r50(120 + 180 * w * (1 + 0.6 * i)) };
    if (i > 0 || w >= 2.4) cost.rareEarths = r50(70 * w * (1 + 0.8 * i));
    const models = [...new Set(Object.values(stats.model))].join(', ');
    return {
      id: unitTechId(type, level), name: `${u.name} ${ROMAN[i] ?? level}`, branch: branchOf[u.category], unit: { type, level },
      description: models && models !== u.name ? `${u.description} Modelli: ${models}.` : u.description,
      cost, hours: Math.round(9 + 5 * w + (5 + 1.5 * w) * i), minDay: day + (LEVEL_DAY[i] ?? 38 + 10 * (i - 5)),
      requires: level > 1 ? [unitTechId(type, level - 1)] : reqs.map(([t, l]) => unitTechId(t, Math.min(l, maxLevel(t)))),
    };
  });
});

/* ───────────── Economia ───────────── */
/** Chiavi degli effetti, sommate in `nation.modifiers`. Valori frazionari salvo dove indicato. */
export const MODIFIER_KEYS = [
  'money', 'food', 'oil', 'materials', 'electronics', 'rareEarths', 'manpower', // produzione della risorsa
  'buildSpeed', 'productionSpeed', 'researchSpeed', 'upkeep', 'storage', 'tradeFee', 'tradeBonus', 'occupiedOutput', 'uprising',
  'morale', // punti
  'researchSlots', // unità intere
  'combat', // efficienza in combattimento: negativo con carenze (letto dal motore militare)
] as const;
export type ModifierKey = (typeof MODIFIER_KEYS)[number];

type Eco = [key: string, level: number, name: string, description: string, effects: Partial<Record<ModifierKey, number>>, day: number, weight: number, requires?: string[]];
const eco: Eco[] = [
  ['tax', 1, 'Fisco digitale', 'Fatturazione elettronica e controlli incrociati: meno evasione, più entrate.', { money: 0.07 }, 1, 1],
  ['tax', 2, 'Amministrazione integrata', 'Banche dati unificate tra dogane, tributi e catasto.', { money: 0.08 }, 8, 1.8],
  ['tax', 3, 'Economia di guerra', 'Obbligazioni patriottiche e priorità statali agli investimenti.', { money: 0.1 }, 18, 2.8, ['assembly:1']],
  ['agriculture', 1, 'Agricoltura di precisione', 'Droni, irrigazione controllata e sementi resistenti.', { food: 0.14 }, 1, 0.9],
  ['agriculture', 2, 'Serre verticali', 'Raccolti continui anche in climi difficili.', { food: 0.16 }, 9, 1.6],
  ['oil', 1, 'Perforazione orizzontale', 'Nuova vita ai giacimenti maturi.', { oil: 0.14 }, 2, 1.1],
  ['oil', 2, 'Piattaforme in acque profonde', 'Estrazione oltre i duemila metri di fondale.', { oil: 0.16 }, 10, 1.9],
  ['metallurgy', 1, 'Acciaierie elettriche', 'Forni ad arco e recupero dei rottami.', { materials: 0.14 }, 1, 1],
  ['metallurgy', 2, 'Leghe avanzate', 'Titanio e compositi prodotti su larga scala.', { materials: 0.16 }, 9, 1.8],
  ['semiconductors', 1, 'Fonderie di semiconduttori', 'Chip di uso militare prodotti in patria.', { electronics: 0.15 }, 3, 1.4],
  ['semiconductors', 2, 'Litografia estrema', 'Processori di ultima generazione per sensori e guida.', { electronics: 0.18 }, 12, 2.4],
  ['rare_earths', 1, 'Raffinazione delle terre rare', 'Separazione chimica a basso scarto.', { rareEarths: 0.15 }, 3, 1.3],
  ['rare_earths', 2, 'Recupero dei metalli critici', 'Riciclo di magneti e batterie dismesse.', { rareEarths: 0.18 }, 12, 2.1],
  ['logistics', 1, 'Logistica predittiva', 'Magazzini e convogli gestiti da un unico sistema: mantenimento più leggero.', { upkeep: -0.07 }, 3, 1.3],
  ['logistics', 2, 'Catena di rifornimento integrata', 'Rifornimenti tracciati dalla fabbrica al reparto.', { upkeep: -0.08 }, 13, 2.2],
  ['construction', 1, 'Genio civile militare', 'Moduli prefabbricati e squadre specializzate.', { buildSpeed: 0.15 }, 2, 1],
  ['construction', 2, 'Cantieri automatizzati', 'Macchine a guida autonoma, turni continui.', { buildSpeed: 0.2 }, 10, 1.8],
  ['assembly', 1, 'Linee di montaggio flessibili', 'Gli stabilimenti passano dal civile al militare in pochi giorni.', { productionSpeed: 0.12 }, 4, 1.5],
  ['assembly', 2, 'Produzione robotizzata', 'Robot industriali per scafi e fusoliere.', { productionSpeed: 0.15 }, 14, 2.5],
  ['research', 1, 'Rete dei laboratori', 'Università e industria lavorano sugli stessi programmi.', { researchSpeed: 0.1 }, 2, 1.3],
  ['research', 2, 'Supercalcolo', 'Simulazioni al posto dei prototipi.', { researchSpeed: 0.12 }, 8, 2.1],
  ['research', 3, 'Direzione progetti avanzati', 'Una terza squadra di ricerca lavora in parallelo.', { researchSlots: 1 }, 14, 3],
  ['storage', 1, 'Riserve strategiche', 'Depositi sotterranei per ogni tipo di risorsa.', { storage: 0.3 }, 2, 0.8],
  ['storage', 2, 'Hub logistici nazionali', 'Grandi interporti collegati alla rete ferroviaria.', { storage: 0.4 }, 9, 1.4],
  ['cohesion', 1, 'Servizi al cittadino', 'Sanità e trasporti efficienti: la popolazione regge meglio la crisi.', { morale: 4 }, 2, 1],
  ['cohesion', 2, 'Informazione pubblica', 'Comunicazione istituzionale continua e credibile.', { morale: 5 }, 10, 1.7],
  ['conscription', 1, 'Riserva selezionata', 'Richiami volontari e addestramento periodico.', { manpower: 0.18 }, 3, 1],
  ['conscription', 2, 'Servizio nazionale', 'Un anno di servizio per tutti i giovani idonei.', { manpower: 0.22, morale: -1 }, 12, 1.7],
  ['trade', 1, 'Sportello unico doganale', 'Commissioni di borsa più basse e accordi commerciali più redditizi.', { tradeFee: -0.01, tradeBonus: 0.25 }, 3, 1.1],
  ['trade', 2, 'Flotta mercantile nazionale', 'Navi e assicurazioni statali per i contratti esteri.', { tradeFee: -0.01, tradeBonus: 0.35 }, 11, 1.9],
  ['administration', 1, 'Amministrazione dei territori', 'Funzionari locali e servizi essenziali nelle province occupate.', { occupiedOutput: 0.1, uprising: -0.3 }, 6, 1.4],
  ['administration', 2, 'Ricostruzione', 'Investimenti nelle province occupate: meno rivolte, più produzione.', { occupiedOutput: 0.15, uprising: -0.3 }, 16, 2.3],
];
export const ecoTechId = (key: string, level: number): TechId => `eco:${key}:${level}`;
const ecoTechs: TechDef[] = eco.map(([key, level, name, description, effects, minDay, w, requires]) => ({
  id: ecoTechId(key, level), name, branch: 'economy', description, effects: effects as Record<string, number>, minDay,
  cost: { money: r50(1200 + 1500 * w), materials: r50(500 * w), electronics: r50(250 * w), ...(w >= 2 ? { rareEarths: r50(120 * w) } : {}) },
  hours: Math.round(10 + 10 * w), requires: [...(level > 1 ? [ecoTechId(key, level - 1)] : []), ...(requires ?? []).map((r) => `eco:${r}`)],
}));

export const TECHS: Record<TechId, TechDef> = Object.fromEntries([...unitTechs, ...ecoTechs].map((t) => [t.id, t]));
// una ricerca non può essere disponibile prima dei suoi prerequisiti
const settled = new Set<TechId>();
const settle = (id: TechId): number => {
  const t = TECHS[id]!;
  if (!settled.has(id)) { settled.add(id); t.minDay = Math.max(t.minDay, ...t.requires.map(settle)); }
  return t.minDay;
};
for (const id in TECHS) settle(id);
/** Tecnologie note a tutti all'inizio; le potenze maggiori ne ricevono altre in systems/init.ts. */
export const STARTING_TECHS: TechId[] = (['infantry', 'recon_vehicle', 'towed_artillery', 'mbt', 'spaag', 'multirole', 'attack_heli', 'corvette', 'transport_ship'] as const).map((t) => unitTechId(t, 1));
