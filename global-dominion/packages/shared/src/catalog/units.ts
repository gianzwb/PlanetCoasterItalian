// Catalogo delle unità. 1 unità ≈ un battaglione / squadriglia / nave. Valori di attacco e difesa: danno per ora di combattimento.
import { UNIT_TYPE_IDS, type ResourceBundle, type Terrain, type UnitTypeId } from '../ids.ts';
import type { Domain, TargetClass, UnitCategory, UnitLevelStats, UnitTypeDef } from '../catalogTypes.ts';

type Dmg = Partial<Record<TargetClass, number>>;
type Models = [western: string, european: string, eastern: string];
interface Spec {
  name: string; cat: UnitCategory; dom: Domain; cls: TargetClass; desc: string;
  cost: ResourceBundle; upkeep: ResourceBundle; h: number; req: UnitTypeDef['requires'];
  models: Models[]; hp: number; atk: Dmg; def: Dmg;
  /** Volo: `speed` è la crociera; max km/h, range = percorrenza / raggio operativo, petrolio per ora, minuti di rifornimento e preparazione, raggio di virata km. */
  fly?: { max: number; range: number; oil: number; refuel: number; prep: number; turn: number };
  speed: number; range?: number; sight: number; radar?: number; autonomy: number;
  /** Livello da cui l'unità è furtiva / rileva le unità furtive. */
  stealthFrom?: number; detectFrom?: number;
  terr?: Partial<Record<Terrain, number>>;
  carrierCapable?: boolean; slots?: number;
  /** Crescita per livello di velocità, raggi e autonomia (predefinita +6%). */
  reach?: number;
}

const INF = { urban: 1.4, forest: 1.25, mountains: 1.3, jungle: 1.25, hills: 1.1, swamp: 1.05, plains: 0.9, desert: 0.8, tundra: 0.95 };
const LIGHT = { plains: 1.1, desert: 1.1, hills: 1, urban: 0.95, forest: 0.85, mountains: 0.75, jungle: 0.7, swamp: 0.7, tundra: 1 };
const HEAVY = { plains: 1.2, desert: 1.2, hills: 0.9, tundra: 1.05, urban: 0.6, forest: 0.7, mountains: 0.5, jungle: 0.5, swamp: 0.5 };
const AMBUSH = { forest: 1.15, hills: 1.2, urban: 1, plains: 1, desert: 1, mountains: 0.9, jungle: 0.85, swamp: 0.8, tundra: 1 };
const GUNS = { plains: 1.05, desert: 1.05, hills: 1.1, urban: 0.9, forest: 0.85, mountains: 0.85, jungle: 0.75, swamp: 0.8, tundra: 1 };

const S: Record<UnitTypeId, Spec> = {
  /* ───── Fanteria ───── */
  infantry: {
    name: 'Fanteria motorizzata', cat: 'infantry', dom: 'land', cls: 'soft',
    desc: 'Spina dorsale di ogni esercito: economica, rapida da addestrare, tenace in difesa. Eccelle in città, boschi e montagne; in campo aperto soffre i corazzati e l’artiglieria.',
    cost: { money: 1150, food: 400, materials: 600, manpower: 630 }, upkeep: { money: 32, food: 30 }, h: 8, req: { recruiting_office: 1 },
    models: [['M1151 HMMWV', 'Iveco LMV Lince', 'GAZ Tigr'], ['M1117 Guardian', 'VBMR Griffon', 'BPM-97'], ['M1278 JLTV', 'Dingo 2', 'Typhoon-K'], ['M1126 Stryker', 'Patria AMV XP', 'BTR-22']],
    hp: 20, atk: { soft: 3, armor: 1.3, heli: 0.4, plane: 0.1, building: 0.4 }, def: { soft: 4.2, armor: 2.2, heli: 0.8, plane: 0.2 },
    speed: 55, sight: 60, autonomy: 600, terr: INF,
  },
  mech_infantry: {
    name: 'Fanteria meccanizzata', cat: 'infantry', dom: 'land', cls: 'armor',
    desc: 'Fucilieri su cingolati blindati con missili controcarro. Accompagna i carri e tiene il terreno conquistato meglio della fanteria motorizzata.',
    cost: { money: 1700, food: 400, materials: 1050, oil: 150, manpower: 560 }, upkeep: { money: 48, food: 28, oil: 12 }, h: 12, req: { recruiting_office: 1, army_base: 1 },
    models: [['M113A3', 'Fuchs 1A8', 'MT-LB'], ['M1126 Stryker ICV', 'VBM Freccia', 'BTR-80'], ['M1283 AMPV', 'GTK Boxer', 'BTR-82A']],
    hp: 27, atk: { soft: 3.4, armor: 2.4, heli: 0.6, plane: 0.1, building: 0.5 }, def: { soft: 4.3, armor: 3.4, heli: 1, plane: 0.3 },
    speed: 58, sight: 60, autonomy: 500, terr: { ...INF, plains: 1.05, desert: 1, urban: 1.2, mountains: 0.95, jungle: 0.9 },
  },
  naval_infantry: {
    name: 'Fanteria di marina', cat: 'infantry', dom: 'land', cls: 'soft',
    desc: 'Specialista degli sbarchi: imbarca e sbarca in metà tempo e non subisce la penalità d’assalto anfibio contro i porti nemici.',
    cost: { money: 1800, food: 450, materials: 1000, oil: 150, manpower: 600 }, upkeep: { money: 50, food: 30, oil: 10 }, h: 13, req: { recruiting_office: 2 },
    models: [['AAV-7A1', 'LVTP-7', 'BTR-80 di marina'], ['LAV-25A2', 'BvS 10 Viking', 'BMP-3F'], ['ACV-P', 'Iveco VBA', 'BT-3F']],
    hp: 24, atk: { soft: 3.8, armor: 2.2, heli: 0.6, plane: 0.1, ship: 0.4, building: 0.6 }, def: { soft: 3.9, armor: 2.4, heli: 0.8, plane: 0.2, ship: 0.4 },
    speed: 55, sight: 65, autonomy: 480, terr: { ...INF, swamp: 1.25, plains: 1 },
  },
  airborne_infantry: {
    name: 'Paracadutisti', cat: 'infantry', dom: 'land', cls: 'soft',
    desc: 'Truppe leggere d’élite: velocissime, non rallentano in territorio nemico. Ideali per occupare province sguarnite alle spalle del fronte.',
    cost: { money: 1900, food: 400, materials: 800, oil: 250, manpower: 490 }, upkeep: { money: 52, food: 26, oil: 14 }, h: 13, req: { recruiting_office: 2, air_base: 1 },
    models: [['M998 HMMWV aviotrasportato', 'Wiesel 1', 'BMD-2'], ['M1301 ISV', 'Wiesel 2', 'BMD-3'], ['Flyer 72 GMV', 'Supacat Jackal', 'BMD-4M']],
    hp: 18, atk: { soft: 3.8, armor: 2.1, heli: 0.7, plane: 0.1, building: 0.6 }, def: { soft: 3.6, armor: 2.2, heli: 0.9, plane: 0.2 },
    speed: 85, sight: 70, autonomy: 650, terr: INF,
  },
  special_forces: {
    name: 'Forze speciali', cat: 'infantry', dom: 'land', cls: 'soft',
    desc: 'Piccoli reparti invisibili ai normali ricognitori. Individuano altre unità furtive, sabotano e colpiscono le retrovie; pochi uomini, da non logorare in battaglia campale.',
    cost: { money: 2700, food: 300, materials: 800, electronics: 250, manpower: 240 }, upkeep: { money: 80, food: 14, oil: 8 }, h: 18, req: { recruiting_office: 3 },
    models: [['Green Berets', '9º Col Moschin', 'Spetsnaz GRU'], ['Navy SEAL', 'KSK', '45ª Brigata Spetsnaz'], ['Delta Force', 'SAS', 'SSO']],
    hp: 15, atk: { soft: 5.6, armor: 2.8, heli: 1, plane: 0.2, building: 2 }, def: { soft: 4.6, armor: 2.6, heli: 1.1, plane: 0.2 },
    speed: 70, sight: 100, autonomy: 700, stealthFrom: 1, detectFrom: 1, terr: { ...INF, plains: 1, desert: 1 },
  },
  /* ───── Corazzati ───── */
  recon_vehicle: {
    name: 'Blindato da ricognizione', cat: 'armor', dom: 'land', cls: 'armor',
    desc: 'Occhi e orecchie dell’armata: veloce, vede lontano e scopre le infiltrazioni. Utile per inseguire e occupare, non per sfondare.',
    cost: { money: 1550, materials: 950, oil: 200, electronics: 80, manpower: 240 }, upkeep: { money: 42, food: 12, oil: 16 }, h: 10, req: { army_base: 1 },
    models: [['LAV-25', 'SpPz 2 Luchs', 'BRDM-2'], ['M1127 Stryker RV', 'Fennek', 'BRM-1K'], ['M3A3 Bradley CFV', 'EBRC Jaguar', 'BRM-3K Rys']],
    hp: 21, atk: { soft: 3.4, armor: 1.9, heli: 0.7, plane: 0.1, building: 0.3 }, def: { soft: 2.8, armor: 1.8, heli: 0.8, plane: 0.2 },
    speed: 85, sight: 110, autonomy: 800, detectFrom: 1, terr: LIGHT,
  },
  ifv: {
    name: 'Veicolo da combattimento', cat: 'armor', dom: 'land', cls: 'armor',
    desc: 'Cannone automatico e missili: micidiale contro la fanteria, affianca i carri e regge bene nei centri abitati. Teme i cacciacarri.',
    cost: { money: 2100, materials: 1250, oil: 250, electronics: 100, manpower: 320 }, upkeep: { money: 58, food: 16, oil: 22 }, h: 14, req: { army_base: 1 },
    models: [['M2A2 Bradley', 'Marder 1A3', 'BMP-2'], ['M2A3 Bradley', 'VCC-80 Dardo', 'BMP-2M'], ['M2A4 Bradley', 'CV90 Mk IV', 'BMP-3'], ['XM30', 'KF41 Lynx', 'T-15 Armata']],
    hp: 31, atk: { soft: 5.6, armor: 3, heli: 1.4, plane: 0.3, building: 0.8 }, def: { soft: 4.4, armor: 3, heli: 1.5, plane: 0.4 },
    speed: 65, sight: 65, autonomy: 500, terr: { ...LIGHT, urban: 1.05, forest: 0.95 },
  },
  mbt: {
    name: 'Carro da battaglia', cat: 'armor', dom: 'land', cls: 'armor',
    desc: 'Il pugno dello sfondamento: corazza e potenza di fuoco senza pari in pianura e deserto. In città, boschi e montagne perde gran parte della sua forza; bersaglio preferito di elicotteri e cacciacarri.',
    cost: { money: 2900, materials: 1650, oil: 450, electronics: 180, manpower: 350 }, upkeep: { money: 85, food: 16, oil: 40 }, h: 18, req: { army_base: 2 },
    models: [['M1A1 Abrams', 'Leopard 2A4', 'T-72B3'], ['M1A2 SEPv2 Abrams', 'Leopard 2A6', 'T-90A'], ['M1A2 SEPv3 Abrams', 'Leopard 2A7V', 'T-90M'], ['AbramsX', 'KF51 Panther', 'T-14 Armata']],
    hp: 46, atk: { soft: 5, armor: 7.2, heli: 0.7, plane: 0.1, building: 1.2 }, def: { soft: 4.2, armor: 5.8, heli: 0.7, plane: 0.1 },
    speed: 55, sight: 60, autonomy: 450, terr: HEAVY,
  },
  tank_destroyer: {
    name: 'Cacciacarri', cat: 'armor', dom: 'land', cls: 'armor',
    desc: 'Missili e cannoni ad alta velocità per fermare i carri a un prezzo contenuto. Temibile in agguato, quasi indifeso contro la fanteria.',
    cost: { money: 1900, materials: 1150, oil: 220, electronics: 160, manpower: 240 }, upkeep: { money: 50, food: 12, oil: 20 }, h: 13, req: { army_base: 1 },
    models: [['M901 ITV', 'Jaguar 1', '9P148 Konkurs'], ['M1128 Stryker MGS', 'B1 Centauro', '9P157-2 Khrizantema-S'], ['M1134 Stryker ATGM', 'Centauro II', '2S25M Sprut-SDM1']],
    hp: 26, atk: { soft: 1.7, armor: 7.6, heli: 0.6, plane: 0.1, building: 0.6 }, def: { soft: 1.9, armor: 10.5, heli: 0.7, plane: 0.1 },
    speed: 68, sight: 65, autonomy: 600, terr: AMBUSH,
  },
  /* ───── Supporto ───── */
  towed_artillery: {
    name: 'Artiglieria trainata', cat: 'support', dom: 'land', cls: 'soft',
    desc: 'Obici a buon mercato che colpiscono da lontano senza subire risposta. Lenta e fragile: va sempre protetta.',
    cost: { money: 1350, materials: 1000, manpower: 350 }, upkeep: { money: 34, food: 16, oil: 8 }, h: 10, req: { army_base: 1 },
    models: [['M198', 'FH70', 'D-30'], ['M777A1', 'TRF1', '2A36 Giatsint-B'], ['M777A2', 'SIAC 155/52', '2A65M Msta-B']],
    hp: 13, atk: { soft: 3.6, armor: 1.9, ship: 0.8, building: 2 }, def: { soft: 1, armor: 0.6, heli: 0.2 },
    speed: 42, range: 65, sight: 65, autonomy: 400, terr: GUNS, reach: 0.1,
  },
  sp_artillery: {
    name: 'Artiglieria semovente', cat: 'support', dom: 'land', cls: 'armor',
    desc: 'Obici cingolati che seguono i corazzati e martellano le difese a distanza. Fuoco efficace contro fanteria e mezzi, scarsa difesa ravvicinata.',
    cost: { money: 2450, materials: 1350, oil: 300, electronics: 200, manpower: 280 }, upkeep: { money: 68, food: 12, oil: 26 }, h: 16, req: { army_base: 2 },
    models: [['M109A5', 'M109A3G', '2S3 Akatsiya'], ['M109A6 Paladin', 'CAESAR', '2S19 Msta-S'], ['M109A7 Paladin', 'PzH 2000', '2S19M2 Msta-SM2'], ['XM1299 ERCA', 'RCH 155', '2S35 Koalitsiya-SV']],
    hp: 20, atk: { soft: 4.7, armor: 3.2, ship: 1.2, building: 2.5 }, def: { soft: 1.4, armor: 1, heli: 0.3 },
    speed: 55, range: 80, sight: 80, autonomy: 450, terr: GUNS, reach: 0.1,
  },
  mlrs: {
    name: 'Lanciarazzi multiplo', cat: 'support', dom: 'land', cls: 'soft',
    desc: 'Salve devastanti su fanteria e città a lunga gittata. Costoso e vulnerabile ai raid aerei e alle forze speciali.',
    cost: { money: 3200, materials: 1500, oil: 350, electronics: 400, rareEarths: 80, manpower: 240 }, upkeep: { money: 92, food: 10, oil: 24 }, h: 20, req: { army_base: 3 },
    models: [['M270', 'MARS', 'BM-21 Grad'], ['M270A1', 'MARS II', 'BM-27 Uragan'], ['M142 HIMARS', 'EuroPULS', 'BM-30 Smerch']],
    hp: 16, atk: { soft: 7.4, armor: 3, ship: 1.5, building: 4 }, def: { soft: 1.2, armor: 0.8, heli: 0.3 },
    speed: 58, range: 120, sight: 90, autonomy: 480, terr: GUNS, reach: 0.15,
  },
  spaag: {
    name: 'Contraerea mobile', cat: 'support', dom: 'land', cls: 'armor',
    desc: 'Cannoni e missili a corto raggio che scortano le colonne. Letale contro gli elicotteri, buona contro aerei a bassa quota.',
    cost: { money: 1900, materials: 1100, oil: 220, electronics: 250, manpower: 240 }, upkeep: { money: 50, food: 12, oil: 18 }, h: 12, req: { army_base: 1 },
    models: [['M163 VADS', 'SIDAM 25', 'ZSU-23-4 Shilka'], ['M6 Linebacker', 'Flakpanzer Gepard', '2K22 Tunguska'], ['M-SHORAD', 'Skyranger 30', 'Pantsir-S1']],
    hp: 21, atk: { soft: 1.8, armor: 0.7, heli: 8, plane: 4.5, building: 0.2 }, def: { soft: 1.8, armor: 0.8, heli: 9, plane: 5 },
    speed: 60, range: 45, sight: 65, radar: 90, autonomy: 450, terr: LIGHT,
  },
  sam: {
    name: 'Batteria SAM', cat: 'support', dom: 'land', cls: 'soft',
    desc: 'Missili a lungo raggio che chiudono lo spazio aereo su un’intera regione. Indifesa a terra: schierala in seconda linea. Dal livello 2 aggancia anche i velivoli furtivi.',
    cost: { money: 3300, materials: 1200, oil: 150, electronics: 700, rareEarths: 120, manpower: 240 }, upkeep: { money: 95, food: 10, oil: 14 }, h: 20, req: { army_base: 2 },
    models: [['MIM-23 HAWK', 'Spada 2000', '9K37 Buk'], ['MIM-104 Patriot PAC-2', 'SAMP/T', 'S-300PMU'], ['Patriot PAC-3 MSE', 'SAMP/T NG', 'S-400 Triumf']],
    hp: 15, atk: { soft: 0.4, armor: 0.2, heli: 6, plane: 13 }, def: { soft: 0.8, armor: 0.4, heli: 6, plane: 13 },
    speed: 48, range: 140, sight: 55, radar: 220, autonomy: 400, detectFrom: 2, terr: {}, reach: 0.2,
  },
  mobile_radar: {
    name: 'Radar mobile', cat: 'support', dom: 'land', cls: 'soft',
    desc: 'Estende la sorveglianza a centinaia di chilometri e scopre aerei e mezzi furtivi. Non combatte.',
    cost: { money: 1700, materials: 750, electronics: 500, rareEarths: 60, manpower: 140 }, upkeep: { money: 45, food: 6, oil: 8 }, h: 12, req: { army_base: 1 },
    models: [['AN/TPS-75', 'RAC 3D', 'P-18 Terek'], ['AN/TPS-80 G/ATOR', 'TRML-3D', 'Nebo-SVU'], ['AN/TPY-4', 'TRML-4D', 'Nebo-M']],
    hp: 11, atk: { soft: 0.3 }, def: { soft: 0.6, armor: 0.2, heli: 0.1 },
    speed: 52, sight: 60, radar: 340, autonomy: 450, detectFrom: 1, terr: {}, reach: 0.18,
  },
  /* ───── Elicotteri ───── */
  attack_heli: {
    name: 'Elicottero d’attacco', cat: 'helicopter', dom: 'air', cls: 'heli',
    desc: 'Cacciatore di corazzati: vola a bassa quota e distrugge i carri prima che possano reagire. Evita la contraerea mobile e i caccia.',
    cost: { money: 3000, materials: 1150, oil: 450, electronics: 350, manpower: 140 }, upkeep: { money: 88, food: 6, oil: 45 }, h: 17, req: { air_base: 1 },
    models: [['AH-1W SuperCobra', 'A129 Mangusta', 'Mi-24V'], ['AH-64D Apache Longbow', 'EC665 Tigre', 'Mi-28N'], ['AH-64E Guardian', 'AW249 Fenice', 'Ka-52M']],
    hp: 19, atk: { soft: 3.2, armor: 8.6, heli: 3, plane: 0.4, ship: 2, building: 1.5 }, def: { soft: 1.2, armor: 1.8, heli: 3, plane: 0.8 },
    speed: 230, fly: { max: 295, range: 2.6, oil: 4, refuel: 45, prep: 20, turn: 3 }, sight: 80, autonomy: 420, carrierCapable: true,
  },
  gunship_heli: {
    name: 'Elicottero cannoniera', cat: 'helicopter', dom: 'air', cls: 'heli',
    desc: 'Razzi e mitragliatrici a supporto delle truppe: spazza via fanteria e artiglieria. Poco efficace contro i corazzati.',
    cost: { money: 2450, materials: 1000, oil: 400, electronics: 220, manpower: 150 }, upkeep: { money: 70, food: 6, oil: 40 }, h: 14, req: { air_base: 1 },
    models: [['UH-1Y Venom', 'SA 342 Gazelle', 'Mi-8AMTSh'], ['MH-60L DAP', 'H145M', 'Mi-171Sh'], ['MH-60M DAP', 'AW149', 'Mi-35M']],
    hp: 18, atk: { soft: 8, armor: 2.8, heli: 2.2, plane: 0.3, ship: 1.2, building: 1.8 }, def: { soft: 1.4, armor: 1, heli: 2.4, plane: 0.7 },
    speed: 240, fly: { max: 310, range: 2.6, oil: 4, refuel: 45, prep: 20, turn: 3 }, sight: 80, autonomy: 430, carrierCapable: true,
  },
  asw_heli: {
    name: 'Elicottero antisom', cat: 'helicopter', dom: 'air', cls: 'heli',
    desc: 'Sonar a immersione e siluri leggeri: il nemico naturale dei sottomarini. Opera da basi costiere e portaerei.',
    cost: { money: 2600, materials: 1000, oil: 380, electronics: 380, manpower: 130 }, upkeep: { money: 74, food: 6, oil: 38 }, h: 15, req: { air_base: 1 },
    models: [['SH-2G Seasprite', 'Lynx HAS.3', 'Ka-25'], ['SH-60B Seahawk', 'AW101 Merlin', 'Ka-27PL'], ['MH-60R Seahawk', 'NH90 NFH', 'Ka-27M']],
    hp: 17, atk: { soft: 0.8, armor: 0.6, heli: 0.6, ship: 3.2, sub: 12 }, def: { soft: 0.6, armor: 0.4, heli: 0.8, plane: 0.3, sub: 4 },
    speed: 230, fly: { max: 290, range: 2.8, oil: 4, refuel: 45, prep: 20, turn: 3 }, sight: 110, radar: 130, autonomy: 480, detectFrom: 1, carrierCapable: true,
  },
  /* ───── Aerei ───── */
  fighter: {
    name: 'Caccia da superiorità aerea', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Domina i cieli: in pattuglia intercetta ogni velivolo nemico nel suo raggio. Quasi inutile contro bersagli a terra.',
    cost: { money: 3800, materials: 1250, oil: 600, electronics: 600, rareEarths: 60, manpower: 100 }, upkeep: { money: 120, food: 5, oil: 60 }, h: 20, req: { air_base: 2 },
    models: [['F-15A Eagle', 'Tornado ADV', 'MiG-29A'], ['F-15C Eagle', 'Typhoon Tranche 1', 'Su-27SM'], ['F-15C Golden Eagle', 'Typhoon Tranche 3A', 'Su-35S'], ['F-15EX Eagle II', 'Typhoon Tranche 5', 'MiG-31BM']],
    hp: 23, atk: { soft: 0.9, armor: 0.6, heli: 9, plane: 10, ship: 0.8, building: 0.8 }, def: { soft: 0.6, armor: 0.4, heli: 7, plane: 9 },
    speed: 820, fly: { max: 2100, range: 2.5, oil: 12, refuel: 60, prep: 30, turn: 14 }, sight: 110, radar: 220, autonomy: 1100,
  },
  multirole: {
    name: 'Caccia multiruolo', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Fa tutto, e bene: difesa aerea, attacco al suolo e antinave. Il velivolo più versatile dell’arsenale, imbarcabile sulle portaerei.',
    cost: { money: 3600, materials: 1200, oil: 550, electronics: 500, rareEarths: 40, manpower: 100 }, upkeep: { money: 110, food: 5, oil: 55 }, h: 19, req: { air_base: 1 },
    models: [['F-16C Fighting Falcon', 'Mirage 2000-5', 'MiG-29M'], ['F/A-18E Super Hornet', 'JAS 39C Gripen', 'Su-30MK'], ['F-16V Viper', 'Rafale F3R', 'Su-30SM'], ['F/A-18E Block III', 'JAS 39E Gripen', 'MiG-35']],
    hp: 21, atk: { soft: 4.2, armor: 4.6, heli: 6, plane: 6, ship: 4.4, building: 3.5 }, def: { soft: 0.8, armor: 0.8, heli: 5, plane: 5.8, ship: 1 },
    speed: 800, fly: { max: 1900, range: 2.6, oil: 12, refuel: 60, prep: 35, turn: 14 }, sight: 100, radar: 180, autonomy: 950, carrierCapable: true,
  },
  stealth_fighter: {
    name: 'Caccia stealth', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Invisibile ai radar comuni, colpisce per primo in aria e a terra. Solo AWACS, radar avanzati e SAM moderni possono scoprirlo.',
    cost: { money: 6200, materials: 1700, oil: 700, electronics: 1500, rareEarths: 350, manpower: 100 }, upkeep: { money: 210, food: 5, oil: 65 }, h: 32, req: { air_base: 3 },
    models: [['F-35A Lightning II', 'F-35A Lightning II', 'J-20A'], ['F-22A Raptor', 'F-35B Lightning II', 'Su-57'], ['F-47 NGAD', 'GCAP Tempest', 'Su-57M']],
    hp: 25, atk: { soft: 4.4, armor: 5.6, heli: 9, plane: 11, ship: 4.6, building: 5 }, def: { soft: 0.8, armor: 0.8, heli: 8, plane: 9.5, ship: 1 },
    speed: 850, fly: { max: 1950, range: 2.5, oil: 14, refuel: 75, prep: 40, turn: 14 }, sight: 120, radar: 260, autonomy: 1100, stealthFrom: 1, detectFrom: 2, carrierCapable: true,
  },
  attack_aircraft: {
    name: 'Aereo da attacco al suolo', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Corazzato e carico di armamento, annienta colonne di carri e fanteria. Ha bisogno di copertura dai caccia.',
    cost: { money: 3400, materials: 1350, oil: 550, electronics: 300, manpower: 100 }, upkeep: { money: 100, food: 5, oil: 55 }, h: 18, req: { air_base: 2 },
    models: [['A-10A Thunderbolt II', 'AMX', 'Su-25'], ['AV-8B Harrier II Plus', 'Tornado IDS', 'Su-25SM'], ['A-10C Thunderbolt II', 'Tornado GR4', 'Su-34']],
    hp: 27, atk: { soft: 7.2, armor: 9, heli: 1.5, plane: 0.6, ship: 3, building: 3.5 }, def: { soft: 1.2, armor: 1.4, heli: 1.4, plane: 1.4 },
    speed: 560, fly: { max: 710, range: 2.6, oil: 10, refuel: 60, prep: 30, turn: 9 }, sight: 90, autonomy: 800,
  },
  maritime_patrol: {
    name: 'Pattugliatore marittimo', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Sorveglia oceani interi, scova i sottomarini e colpisce le navi con missili antinave. Disarmato contro i caccia.',
    cost: { money: 3700, materials: 1200, oil: 650, electronics: 650, manpower: 130 }, upkeep: { money: 112, food: 6, oil: 60 }, h: 20, req: { air_base: 2 },
    models: [['P-3C Orion', 'Atlantic 1', 'Il-38'], ['P-3C AIP', 'P-72A', 'Tu-142MK'], ['P-8A Poseidon', 'Atlantique 2 Std 6', 'Il-38N']],
    hp: 26, atk: { soft: 1, armor: 0.8, ship: 7.5, sub: 11, building: 1 }, def: { soft: 0.4, armor: 0.3, heli: 0.4, plane: 0.6, ship: 1.5, sub: 4 },
    speed: 640, fly: { max: 820, range: 3.1, oil: 14, refuel: 90, prep: 45, turn: 14 }, sight: 180, radar: 280, autonomy: 2400, detectFrom: 1,
  },
  strategic_bomber: {
    name: 'Bombardiere strategico', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Attraversa i continenti per radere al suolo industrie, basi e guarnigioni. Facile preda di SAM e caccia se non scortato.',
    cost: { money: 6600, materials: 2250, oil: 1400, electronics: 800, rareEarths: 120, manpower: 180 }, upkeep: { money: 240, food: 8, oil: 130 }, h: 36, req: { air_base: 3 },
    models: [['B-52H Stratofortress', 'Vulcan B.2', 'Tu-95MS'], ['B-1B Lancer', 'Mirage IVP', 'Tu-22M3'], ['B-52J Stratofortress', 'A400M Taurus', 'Tu-160M']],
    hp: 36, atk: { soft: 10, armor: 6.5, ship: 4, building: 15 }, def: { soft: 0.4, armor: 0.4, heli: 0.6, plane: 1.8 },
    speed: 780, fly: { max: 980, range: 2.6, oil: 30, refuel: 150, prep: 75, turn: 24 }, sight: 90, radar: 150, autonomy: 4500,
  },
  stealth_bomber: {
    name: 'Bombardiere stealth', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'L’arma del primo colpo: penetra difese intatte e distrugge i bersagli più protetti prima che scatti l’allarme.',
    cost: { money: 9550, materials: 2650, oil: 1300, electronics: 2600, rareEarths: 700, manpower: 140 }, upkeep: { money: 380, food: 8, oil: 120 }, h: 48, req: { air_base: 4 },
    models: [['F-117A Nighthawk', 'nEUROn', 'S-70 Okhotnik'], ['B-2A Spirit', 'Taranis', 'H-20'], ['B-21 Raider', 'FCAS NGF', 'PAK DA']],
    hp: 32, atk: { soft: 10, armor: 9, ship: 5, building: 18 }, def: { soft: 0.4, armor: 0.4, heli: 0.5, plane: 1.4 },
    speed: 780, fly: { max: 950, range: 2.6, oil: 32, refuel: 180, prep: 90, turn: 24 }, sight: 100, radar: 150, autonomy: 4200, stealthFrom: 1,
  },
  awacs: {
    name: 'AWACS', cat: 'aircraft', dom: 'air', cls: 'plane',
    desc: 'Centrale radar volante: rivela tutto ciò che si muove nel raggio di centinaia di chilometri, compresi i velivoli furtivi. Va protetto a ogni costo.',
    cost: { money: 4950, materials: 1200, oil: 700, electronics: 1500, rareEarths: 250, manpower: 140 }, upkeep: { money: 160, food: 6, oil: 70 }, h: 26, req: { air_base: 2 },
    models: [['E-2C Hawkeye', 'S 100B Argus', 'A-50'], ['E-3G Sentry', 'E-550A CAEW', 'A-50U'], ['E-7A Wedgetail', 'GlobalEye', 'A-100 Premier']],
    hp: 22, atk: {}, def: { plane: 0.4, heli: 0.4 },
    speed: 650, fly: { max: 820, range: 3.4, oil: 16, refuel: 90, prep: 45, turn: 16 }, sight: 150, radar: 480, autonomy: 2000, detectFrom: 1, carrierCapable: true, reach: 0.12,
  },
  recon_drone: {
    name: 'Drone da ricognizione', cat: 'drone', dom: 'air', cls: 'plane',
    desc: 'Sorveglianza economica e instancabile: svela la composizione delle armate nemiche e individua le forze speciali.',
    cost: { money: 1350, materials: 550, oil: 80, electronics: 350, manpower: 30 }, upkeep: { money: 32, oil: 10 }, h: 9, req: { air_base: 1 },
    models: [['RQ-7B Shadow', 'SDTI Sperwer', 'Orlan-10'], ['RQ-1 Predator', 'EADS Harfang', 'Forpost-R'], ['RQ-4B Global Hawk', 'Euro Hawk', 'Altius-RU']],
    hp: 9, atk: {}, def: {},
    speed: 280, fly: { max: 460, range: 5, oil: 2, refuel: 45, prep: 25, turn: 5 }, sight: 210, radar: 60, autonomy: 1100, detectFrom: 1, carrierCapable: true, reach: 0.25,
  },
  combat_drone: {
    name: 'Drone da combattimento', cat: 'drone', dom: 'air', cls: 'plane',
    desc: 'Osserva e colpisce senza rischiare piloti: ottimo rapporto costo/efficacia contro mezzi isolati, inerme davanti ai caccia.',
    cost: { money: 2150, materials: 800, oil: 150, electronics: 500, rareEarths: 30, manpower: 40 }, upkeep: { money: 55, oil: 18 }, h: 13, req: { air_base: 1 },
    models: [['MQ-1B Predator', 'Bayraktar TB2', 'Orion'], ['MQ-9A Reaper', 'Bayraktar Akıncı', 'Wing Loong II'], ['MQ-20 Avenger', 'Eurodrone', 'GJ-11']],
    hp: 13, atk: { soft: 3.4, armor: 4.6, ship: 1.4, building: 1.5 }, def: { soft: 0.2, armor: 0.2 },
    speed: 290, fly: { max: 480, range: 4.5, oil: 2.5, refuel: 45, prep: 30, turn: 5 }, sight: 150, radar: 60, autonomy: 1000, carrierCapable: true, reach: 0.18,
  },
  /* ───── Marina ───── */
  corvette: {
    name: 'Corvetta', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'Piccola unità costiera veloce ed economica: difende i porti, scorta i trasporti e dà la caccia ai sottomarini sotto costa.',
    cost: { money: 3000, materials: 1500, oil: 400, electronics: 250, manpower: 140 }, upkeep: { money: 80, food: 8, oil: 40 }, h: 20, req: { naval_base: 1 },
    models: [['Classe Cyclone', 'Classe Minerva', 'Classe Tarantul'], ['LCS Freedom', 'K130 Braunschweig', 'Classe Steregushchiy'], ['LCS Independence', 'Gowind 2500', 'Classe Karakurt']],
    hp: 36, atk: { soft: 1.6, armor: 1, heli: 2.4, plane: 1.8, ship: 4.4, sub: 3.6, building: 1 }, def: { soft: 1, armor: 0.8, heli: 2.4, plane: 1.8, ship: 4, sub: 3 },
    speed: 75, range: 60, sight: 80, radar: 130, autonomy: 5000, detectFrom: 1,
  },
  frigate: {
    name: 'Fregata', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'La scorta ideale: sonar eccellente contro i sommergibili e missili antiaerei per proteggere la flotta.',
    cost: { money: 4450, materials: 2250, oil: 650, electronics: 600, manpower: 240 }, upkeep: { money: 135, food: 14, oil: 65 }, h: 28, req: { naval_base: 1 },
    models: [['Classe Oliver Hazard Perry', 'Classe Maestrale', 'Classe Krivak'], ['Classe Anzac', 'F123 Brandenburg', 'Classe Neustrashimy'], ['Classe Constellation', 'FREMM', 'Classe Admiral Gorshkov']],
    hp: 56, atk: { soft: 2, armor: 1.5, heli: 5.5, plane: 5.5, ship: 6, sub: 9.5, building: 1.6 }, def: { soft: 1.4, armor: 1, heli: 5.5, plane: 5.5, ship: 5.6, sub: 8 },
    speed: 68, range: 90, sight: 95, radar: 200, autonomy: 8000, detectFrom: 1,
  },
  destroyer: {
    name: 'Cacciatorpediniere', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'Unità d’altura polivalente: missili da crociera contro la costa, difesa aerea d’area e robusta potenza antinave.',
    cost: { money: 6350, materials: 3250, oil: 1000, electronics: 1100, rareEarths: 100, manpower: 320 }, upkeep: { money: 215, food: 18, oil: 100 }, h: 38, req: { naval_base: 2 },
    models: [['Arleigh Burke Flight I', 'Classe Durand de la Penne', 'Classe Sovremennyj'], ['Arleigh Burke Flight IIA', 'Classe Orizzonte', 'Classe Udaloy II'], ['Arleigh Burke Flight III', 'Type 45 Daring', 'Type 052D'], ['Classe Zumwalt', 'DDX', 'Type 055']],
    hp: 82, atk: { soft: 4.4, armor: 3.4, heli: 6.5, plane: 8, ship: 9.5, sub: 6.5, building: 4.5 }, def: { soft: 2, armor: 1.6, heli: 6.5, plane: 8, ship: 8.8, sub: 5.5 },
    speed: 68, range: 150, sight: 100, radar: 280, autonomy: 9000, detectFrom: 1,
  },
  cruiser: {
    name: 'Incrociatore', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'Arsenale galleggiante con la massima gittata di superficie: bombarda la costa e abbatte interi stormi. Debole contro i sottomarini.',
    cost: { money: 8400, materials: 4350, oil: 1500, electronics: 1700, rareEarths: 200, manpower: 420 }, upkeep: { money: 310, food: 24, oil: 140 }, h: 50, req: { naval_base: 3 },
    models: [['Classe California', 'Vittorio Veneto', 'Classe Kara'], ['Classe Ticonderoga', 'Colbert', 'Classe Slava'], ['Ticonderoga ammodernata', 'F127', 'Classe Kirov']],
    hp: 112, atk: { soft: 7, armor: 5.5, heli: 8, plane: 11, ship: 12, sub: 1.8, building: 7.5 }, def: { soft: 2.8, armor: 2.2, heli: 8, plane: 11, ship: 11, sub: 1.5 },
    speed: 62, range: 220, sight: 100, radar: 340, autonomy: 10000,
  },
  attack_submarine: {
    name: 'Sottomarino d’attacco', cat: 'submarine', dom: 'sea', cls: 'sub',
    desc: 'Predatore silenzioso: affonda navi e convogli senza essere visto. Solo unità antisommergibile possono scovarlo.',
    cost: { money: 5650, materials: 2650, oil: 500, electronics: 1000, rareEarths: 120, manpower: 140 }, upkeep: { money: 180, food: 10, oil: 45 }, h: 34, req: { naval_base: 2 },
    models: [['Classe Los Angeles', 'Classe Sauro', 'Classe Kilo'], ['Classe Seawolf', 'Type 212A', 'Classe Akula'], ['Classe Virginia', 'Classe Suffren', 'Classe Yasen-M']],
    hp: 44, atk: { ship: 14, sub: 9 }, def: { ship: 6, sub: 8, heli: 0.2, plane: 0.1 },
    speed: 55, range: 55, sight: 60, autonomy: 12000, stealthFrom: 1, detectFrom: 1,
  },
  missile_submarine: {
    name: 'Sottomarino lanciamissili', cat: 'submarine', dom: 'sea', cls: 'sub',
    desc: 'Missili da crociera lanciati dagli abissi contro basi e armate a centinaia di chilometri. Letale e invisibile, ma vulnerabile alla caccia antisom.',
    cost: { money: 8850, materials: 3800, oil: 700, electronics: 2200, rareEarths: 450, manpower: 180 }, upkeep: { money: 330, food: 12, oil: 60 }, h: 52, req: { naval_base: 4 },
    models: [['Ohio SSGN', 'Le Redoutable', 'Delta III'], ['Ohio Block II', 'Classe Vanguard', 'Delta IV'], ['Classe Columbia', 'Le Triomphant', 'Borei-A']],
    hp: 50, atk: { soft: 9, armor: 7, ship: 5, sub: 2, building: 14 }, def: { ship: 3, sub: 4, heli: 0.2, plane: 0.1 },
    speed: 50, range: 450, sight: 55, autonomy: 15000, stealthFrom: 1,
  },
  carrier: {
    name: 'Portaerei', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'Base aerea mobile: porta caccia, elicotteri e droni in ogni oceano. Da sola è vulnerabile: assegnale sempre una scorta.',
    cost: { money: 14200, materials: 7150, oil: 3000, electronics: 3200, rareEarths: 500, manpower: 1750 }, upkeep: { money: 620, food: 80, oil: 280 }, h: 84, req: { naval_base: 4 },
    models: [['Classe Kitty Hawk', 'Giuseppe Garibaldi', 'Admiral Kuznetsov'], ['Classe Nimitz', 'Cavour', 'Shandong'], ['Classe Gerald R. Ford', 'Classe Queen Elizabeth', 'Fujian']],
    hp: 175, atk: { heli: 4, plane: 4.5, ship: 1.5 }, def: { heli: 4.5, plane: 5, ship: 2.5, sub: 0.6 },
    speed: 60, range: 30, sight: 100, radar: 360, autonomy: 15000, slots: 10,
  },
  transport_ship: {
    name: 'Nave da sbarco', cat: 'ship', dom: 'sea', cls: 'ship',
    desc: 'Dimezza i tempi d’imbarco nel porto in cui si trova e protegge le truppe imbarcate che scorta. Quasi disarmata.',
    cost: { money: 3150, materials: 1700, oil: 500, electronics: 150, manpower: 180 }, upkeep: { money: 78, food: 10, oil: 45 }, h: 22, req: { naval_base: 1 },
    models: [['Classe Austin', 'Classe San Giorgio', 'Classe Ropucha'], ['Classe San Antonio', 'Classe Galicia', 'Classe Ivan Gren'], ['Classe San Antonio Flight II', 'Trieste', 'Type 071']],
    hp: 48, atk: { heli: 1, plane: 0.8, ship: 0.6 }, def: { heli: 1.2, plane: 1, ship: 1 },
    speed: 58, sight: 75, radar: 120, autonomy: 10000,
  },
};

/** Resistenza generale: regola la durata degli scontri senza alterare i rapporti fra unità. */
const TOUGHNESS: Record<Domain, number> = { land: 1.8, sea: 1.6, air: 1.1 };
const r1 = (n: number) => Math.round(n * 10) / 10;
const grow = (d: Dmg, f: number): Dmg => Object.fromEntries(Object.entries(d).map(([k, v]) => [k, r1(v * f)])) as Dmg;
const near5 = (n: number) => Math.round(n / 5) * 5;

function build(id: UnitTypeId): UnitTypeDef {
  const s = S[id];
  const reach = s.reach ?? 0.06;
  const levels: UnitLevelStats[] = s.models.map(([western, european, eastern], i) => {
    const speed = Math.round(s.speed * (1 + (s.fly ? 0.015 : 0.04) * i)), autonomy = Math.round((s.autonomy * (1 + reach * i)) / 10) * 10;
    return {
    level: i + 1, model: { western, european, eastern },
    hp: Math.round(s.hp * TOUGHNESS[s.dom] * (1 + 0.18 * i)), attack: grow(s.atk, 1 + 0.2 * i), defense: grow(s.def, 1 + 0.2 * i),
    speed, range: near5((s.range ?? 0) * (1 + reach * i)), sight: near5(s.sight * (1 + reach * i)),
    radar: near5((s.radar ?? 0) * (1 + reach * i)), autonomy,
    ...(s.fly ? { air: { cruise: speed, max: Math.round(s.fly.max * (1 + 0.03 * i)), rangeKm: Math.round((autonomy * s.fly.range) / 50) * 50, oilPerHour: s.fly.oil, refuelMinutes: s.fly.refuel, prepMinutes: s.fly.prep, turnRadiusKm: s.fly.turn } } : {}),
    stealth: s.stealthFrom !== undefined && i + 1 >= s.stealthFrom, detectsStealth: s.detectFrom !== undefined && i + 1 >= s.detectFrom,
    };
  });
  return {
    id, name: s.name, category: s.cat, domain: s.dom, targetClass: s.cls, description: s.desc, cost: s.cost, upkeep: s.upkeep, buildHours: s.h,
    requires: s.req, coastalOnly: s.dom === 'sea', carrierCapable: s.carrierCapable ?? false, ...(s.slots ? { carrierSlots: s.slots } : {}),
    terrainMod: s.terr ?? {}, levels,
  };
}

export const UNITS: Record<UnitTypeId, UnitTypeDef> = Object.fromEntries(UNIT_TYPE_IDS.map((id) => [id, build(id)])) as Record<UnitTypeId, UnitTypeDef>;

export const unitStats = (type: UnitTypeId, level: number): UnitLevelStats => {
  const l = UNITS[type].levels;
  return l[Math.min(l.length, Math.max(1, level)) - 1]!;
};
/** Costo di una unità al livello dato (+20% per livello). */
export function unitCost(type: UnitTypeId, level: number): ResourceBundle {
  const out: ResourceBundle = {};
  for (const [k, v] of Object.entries(UNITS[type].cost)) out[k as keyof ResourceBundle] = Math.round(v * (1 + 0.2 * (level - 1)));
  return out;
}
