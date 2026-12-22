import type { NationId, NationStatic, TreatyType } from '@gd/shared';

/** Quadro di partenza: blocchi, rivalità e indole. Semplificazione di gioco, non un giudizio politico. */
export interface Bloc { name: string; members: NationId[]; opinion: number; treaties: TreatyType[] }
const w = (s: string): NationId[] => s.split(' ');
export const BLOCS: Bloc[] = [
  { name: 'Patto atlantico', opinion: 25, treaties: ['nonAggression'], members: w('USA CAN GBR FRA DEU ITA ESP PRT NLD BEL LUX DNK NOR ISL POL CZE SVK HUN ROU BGR GRC TUR HRV SVN ALB MNE MKD EST LVA LTU FIN SWE') },
  { name: 'Unione europea', opinion: 25, treaties: ['nonAggression', 'tradeAgreement'], members: w('FRA DEU ITA ESP PRT NLD BEL LUX DNK IRL AUT POL CZE SVK HUN ROU BGR GRC HRV SVN EST LVA LTU FIN SWE MLT CYP') },
  { name: 'Lingua inglese', opinion: 35, treaties: ['nonAggression', 'intelSharing'], members: w('USA CAN GBR AUS NZL') },
  { name: 'Pacifico', opinion: 30, treaties: ['nonAggression'], members: w('USA JPN KOR AUS PHL') },
  { name: 'Sicurezza collettiva eurasiatica', opinion: 35, treaties: ['nonAggression', 'rightOfWay'], members: w('RUS BLR KAZ KGZ TJK') },
  { name: 'Asse eurasiatico', opinion: 30, treaties: [], members: w('RUS CHN IRN PRK BLR') },
  { name: 'Cooperazione del Golfo', opinion: 30, treaties: ['nonAggression', 'tradeAgreement'], members: w('SAU ARE QAT KWT BHR OMN') },
  { name: 'Lega araba', opinion: 12, treaties: [], members: w('SAU ARE QAT KWT BHR OMN EGY JOR IRQ LBN SYR YEM LBY TUN DZA MAR SDN MRT SOM DJI COM') },
  { name: 'Sud-est asiatico', opinion: 25, treaties: ['nonAggression'], members: w('IDN MYS SGP THA VNM PHL BRN KHM LAO MMR') },
  { name: 'Mercato del Sud', opinion: 28, treaties: ['nonAggression', 'tradeAgreement'], members: w('BRA ARG URY PRY BOL') },
  { name: 'Comunità andina', opinion: 18, treaties: [], members: w('COL ECU PER BOL CHL') },
  { name: 'Caraibi', opinion: 25, treaties: ['nonAggression'], members: w('JAM TTO BHS BRB GUY SUR BLZ HTI DMA GRD ATG KNA LCA VCT') },
  { name: 'Centro America', opinion: 15, treaties: [], members: w('GTM HND SLV CRI PAN DOM NIC') },
  { name: 'Africa occidentale', opinion: 20, treaties: [], members: w('NGA GHA CIV SEN BEN TGO LBR SLE GMB GIN GNB CPV') },
  { name: 'Alleanza del Sahel', opinion: 40, treaties: ['nonAggression', 'rightOfWay'], members: w('MLI BFA NER') },
  { name: 'Africa orientale', opinion: 20, treaties: [], members: w('KEN TZA UGA RWA BDI SSD') },
  { name: 'Africa australe', opinion: 25, treaties: ['nonAggression'], members: w('ZAF BWA NAM LSO SWZ MOZ ZMB ZWE MWI AGO') },
  { name: 'Isole del Pacifico', opinion: 30, treaties: ['nonAggression'], members: w('AUS NZL FJI PNG SLB VUT WSM TON KIR TUV NRU PLW FSM MHL') },
  { name: 'Stati turcofoni', opinion: 28, treaties: ['nonAggression'], members: w('TUR AZE KAZ KGZ UZB TKM') },
  { name: 'America latina bolivariana', opinion: 30, treaties: [], members: w('CUB VEN NIC BOL') },
];
export const PAIRS: [NationId, NationId, number, TreatyType[]?][] = [
  // amicizie bilaterali
  ['USA', 'ISR', 60, ['nonAggression', 'intelSharing']], ['USA', 'TWN', 45], ['USA', 'SAU', 25], ['CHN', 'PAK', 50, ['nonAggression', 'tradeAgreement']],
  ['RUS', 'SRB', 40], ['RUS', 'SYR', 25], ['RUS', 'IND', 25], ['FRA', 'GRC', 15], ['FRA', 'DEU', 15], ['ITA', 'ALB', 20], ['ITA', 'SMR', 60, ['nonAggression', 'rightOfWay']],
  ['ITA', 'VAT', 60, ['nonAggression', 'rightOfWay']], ['ITA', 'CHE', 20], ['FRA', 'MCO', 60, ['nonAggression', 'rightOfWay']], ['ESP', 'AND', 60, ['nonAggression', 'rightOfWay']], ['FRA', 'AND', 60, ['nonAggression', 'rightOfWay']],
  ['CHE', 'LIE', 60, ['nonAggression', 'rightOfWay']], ['CHE', 'AUT', 25], ['IND', 'BTN', 45, ['nonAggression']], ['IND', 'NPL', 20], ['UKR', 'POL', 35], ['UKR', 'GBR', 40], ['UKR', 'USA', 30], ['UKR', 'DEU', 30], ['UKR', 'FRA', 30], ['UKR', 'ITA', 25],
  ['GBR', 'IRL', 20], ['GBR', 'JPN', 25], ['JPN', 'TWN', 30], ['ESP', 'MAR', -5], ['FIN', 'EST', 25], ['SWE', 'FIN', 25, ['rightOfWay']], ['NOR', 'SWE', 25], ['EGY', 'SAU', 25], ['ISR', 'EGY', 5, ['nonAggression']], ['ISR', 'JOR', 5, ['nonAggression']],
  // tensioni e rivalità
  ['RUS', 'UKR', -90], ['BLR', 'UKR', -60], ['RUS', 'USA', -55], ['RUS', 'GBR', -55], ['RUS', 'POL', -60], ['RUS', 'EST', -50], ['RUS', 'LVA', -50], ['RUS', 'LTU', -50], ['RUS', 'FIN', -45], ['RUS', 'DEU', -45], ['RUS', 'FRA', -45], ['RUS', 'GEO', -55],
  ['RUS', 'MDA', -45], ['RUS', 'ROU', -40], ['RUS', 'SWE', -40], ['RUS', 'NOR', -35], ['RUS', 'JPN', -30], ['RUS', 'ITA', -25], ['BLR', 'POL', -40], ['BLR', 'LTU', -40], ['CHN', 'TWN', -75], ['CHN', 'USA', -45], ['CHN', 'IND', -40], ['CHN', 'JPN', -40], ['CHN', 'PHL', -40], ['CHN', 'VNM', -20], ['CHN', 'AUS', -20],
  ['PRK', 'KOR', -90], ['PRK', 'USA', -80], ['PRK', 'JPN', -75], ['IND', 'PAK', -80], ['AFG', 'PAK', -40], ['ISR', 'IRN', -90], ['ISR', 'SYR', -60], ['ISR', 'LBN', -60], ['ISR', 'YEM', -60], ['ISR', 'IRQ', -40], ['USA', 'IRN', -75], ['SAU', 'IRN', -45], ['SAU', 'YEM', -45], ['ARE', 'IRN', -40], ['IRN', 'AZE', -25],
  ['ARM', 'AZE', -75], ['ARM', 'TUR', -50], ['GRC', 'TUR', -45], ['CYP', 'TUR', -60], ['SRB', 'KOS', -65], ['SRB', 'HRV', -25], ['SRB', 'ALB', -30], ['SRB', 'BIH', -20], ['TUR', 'SYR', -30], ['MAR', 'DZA', -55], ['MAR', 'ESH', -70], ['EGY', 'ETH', -45], ['ETH', 'ERI', -60], ['ETH', 'SOM', -40], ['SDN', 'SSD', -40], ['SDN', 'TCD', -35], ['RWA', 'COD', -65], ['UGA', 'COD', -20],
  ['VEN', 'GUY', -60], ['VEN', 'COL', -30], ['USA', 'VEN', -60], ['USA', 'CUB', -55], ['USA', 'NIC', -35], ['BOL', 'CHL', -25], ['ARG', 'GBR', -30], ['NIC', 'CRI', -20], ['HTI', 'DOM', -25], ['THA', 'KHM', -45], ['KGZ', 'TJK', -25], ['UZB', 'TJK', -5], ['LBY', 'EGY', -10], ['MLI', 'DZA', -25], ['NER', 'BEN', -25], ['NGA', 'NER', -15], ['MOZ', 'MWI', -5], ['TZA', 'MWI', -10], ['KWT', 'IRQ', -30], ['IRQ', 'TUR', -20],
];
const PERSONALITY: Record<string, NationId[]> = {
  aggressive: w('RUS PRK IRN VEN ERI AZE RWA MMR'),
  defensive: w('JPN KOR CHE FIN POL UKR TWN ISR EST LVA LTU GEO ARM AUT SWE CUB NZL IRL ISL BTN'),
  trader: w('DEU NLD SGP ARE QAT LUX BEL HKG PAN MLT CYP KWT BHR DNK NOR CAN ITA CHL URY MCO MUS'),
  balanced: w('USA CHN IND FRA GBR BRA'),
};
export function personalityOf(n: NationStatic, roll: number): 'aggressive' | 'balanced' | 'defensive' | 'trader' {
  for (const k in PERSONALITY) if (PERSONALITY[k]!.includes(n.id)) return k as 'balanced';
  if (n.tier >= 5) return roll < 0.5 ? 'defensive' : 'trader';
  return roll < 0.2 ? 'aggressive' : roll < 0.6 ? 'balanced' : roll < 0.82 ? 'defensive' : 'trader';
}
/** Programmi militari già avviati all'inizio (primo livello), oltre a quelli di fascia. */
export const PROGRAMS: Record<string, NationId[]> = {
  carrier: w('USA CHN GBR FRA IND ITA ESP JPN'),
  cruiser: w('USA CHN RUS JPN KOR ITA FRA GBR'),
  strategic_bomber: w('USA RUS CHN'),
  stealth_bomber: w('USA'),
  stealth_fighter: w('USA CHN RUS'),
  missile_submarine: w('USA RUS CHN GBR FRA IND'),
  attack_submarine: w('USA RUS CHN GBR FRA IND ITA DEU JPN KOR AUS TUR BRA IDN VNM PRK ESP GRC NLD NOR SWE ISR PAK EGY CHL PER ZAF'),
  awacs: w('USA RUS CHN GBR FRA IND JPN ITA TUR SAU ISR AUS'),
  combat_drone: w('USA CHN TUR ISR IRN'),
  mlrs: w('USA RUS CHN IND PAK PRK UKR KOR POL IRN TUR'),
};
