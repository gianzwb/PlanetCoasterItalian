// PROVVISORIO — di competenza dell'agente Gameplay: sostituire con il catalogo completo, stessa interfaccia.
import { UNIT_TYPE_IDS, type ResourceBundle, type UnitTypeId } from '../ids.ts';
import type { Domain, TargetClass, UnitCategory, UnitTypeDef } from '../catalogTypes.ts';

const meta: Record<UnitTypeId, [string, UnitCategory, Domain, TargetClass]> = {
  infantry: ['Fanteria motorizzata', 'infantry', 'land', 'soft'],
  mech_infantry: ['Fanteria meccanizzata', 'infantry', 'land', 'armor'],
  naval_infantry: ['Fanteria di marina', 'infantry', 'land', 'soft'],
  airborne_infantry: ['Paracadutisti', 'infantry', 'land', 'soft'],
  special_forces: ['Forze speciali', 'infantry', 'land', 'soft'],
  recon_vehicle: ['Blindato da ricognizione', 'armor', 'land', 'armor'],
  ifv: ['Veicolo da combattimento', 'armor', 'land', 'armor'],
  mbt: ['Carro da battaglia', 'armor', 'land', 'armor'],
  tank_destroyer: ['Cacciacarri', 'armor', 'land', 'armor'],
  towed_artillery: ['Artiglieria trainata', 'support', 'land', 'soft'],
  sp_artillery: ['Artiglieria semovente', 'support', 'land', 'armor'],
  mlrs: ['Lanciarazzi multiplo', 'support', 'land', 'soft'],
  spaag: ['Contraerea mobile', 'support', 'land', 'armor'],
  sam: ['Batteria SAM', 'support', 'land', 'soft'],
  mobile_radar: ['Radar mobile', 'support', 'land', 'soft'],
  attack_heli: ["Elicottero d'attacco", 'helicopter', 'air', 'heli'],
  gunship_heli: ['Elicottero cannoniera', 'helicopter', 'air', 'heli'],
  asw_heli: ['Elicottero antisom', 'helicopter', 'air', 'heli'],
  fighter: ['Caccia da superiorità aerea', 'aircraft', 'air', 'plane'],
  multirole: ['Caccia multiruolo', 'aircraft', 'air', 'plane'],
  stealth_fighter: ['Caccia stealth', 'aircraft', 'air', 'plane'],
  attack_aircraft: ['Aereo da attacco al suolo', 'aircraft', 'air', 'plane'],
  maritime_patrol: ['Pattugliatore marittimo', 'aircraft', 'air', 'plane'],
  strategic_bomber: ['Bombardiere strategico', 'aircraft', 'air', 'plane'],
  stealth_bomber: ['Bombardiere stealth', 'aircraft', 'air', 'plane'],
  awacs: ['AWACS', 'aircraft', 'air', 'plane'],
  recon_drone: ['Drone da ricognizione', 'drone', 'air', 'plane'],
  combat_drone: ['Drone da combattimento', 'drone', 'air', 'plane'],
  corvette: ['Corvetta', 'ship', 'sea', 'ship'],
  frigate: ['Fregata', 'ship', 'sea', 'ship'],
  destroyer: ['Cacciatorpediniere', 'ship', 'sea', 'ship'],
  cruiser: ['Incrociatore', 'ship', 'sea', 'ship'],
  attack_submarine: ["Sottomarino d'attacco", 'submarine', 'sea', 'sub'],
  missile_submarine: ['Sottomarino lanciamissili', 'submarine', 'sea', 'sub'],
  carrier: ['Portaerei', 'ship', 'sea', 'ship'],
  transport_ship: ['Nave da trasporto', 'ship', 'sea', 'ship'],
};

export const UNITS: Record<UnitTypeId, UnitTypeDef> = Object.fromEntries(
  UNIT_TYPE_IDS.map((id): [UnitTypeId, UnitTypeDef] => {
    const [name, category, domain, targetClass] = meta[id];
    const speed = domain === 'land' ? 60 : domain === 'sea' ? 45 : category === 'helicopter' ? 250 : 850;
    return [id, {
      id, name, category, domain, targetClass, description: name,
      cost: { money: 1500, materials: 800, manpower: 500 }, upkeep: { money: 40, food: 20 }, buildHours: 12,
      requires: domain === 'land' ? { army_base: 1 } : domain === 'air' ? { air_base: 1 } : { naval_base: 1 },
      coastalOnly: domain === 'sea', carrierSlots: id === 'carrier' ? 8 : undefined, terrainMod: {},
      levels: [1, 2, 3].map((level) => ({
        level, model: { western: name, european: name, eastern: name }, hp: 20 * level,
        attack: { soft: 3 * level, armor: 2 * level, ship: domain === 'sea' ? 4 : 0, plane: 1, heli: 1, building: 1 },
        defense: { soft: 3 * level, armor: 2 * level, ship: domain === 'sea' ? 4 : 0, plane: 1, heli: 1 },
        speed, range: 0, sight: 60, radar: 0, autonomy: 800, stealth: false, detectsStealth: false,
      })),
    }];
  }),
) as Record<UnitTypeId, UnitTypeDef>;

export const unitStats = (type: UnitTypeId, level: number) => {
  const l = UNITS[type].levels;
  return l[Math.min(l.length, Math.max(1, level)) - 1]!;
};
/** Costo di una unità al livello dato (+20% per livello). */
export function unitCost(type: UnitTypeId, level: number): ResourceBundle {
  const out: ResourceBundle = {};
  for (const [k, v] of Object.entries(UNITS[type].cost)) out[k as keyof ResourceBundle] = Math.round(v * (1 + 0.2 * (level - 1)));
  return out;
}
