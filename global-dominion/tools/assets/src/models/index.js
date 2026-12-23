import * as armor from './armor.js';
import { infantry, mech_infantry, naval_infantry, airborne_infantry, special_forces } from './infantry.js';
import * as support from './support.js';
import * as heli from './heli.js';
import * as aircraft from './aircraft.js';
import { corvette, frigate, destroyer, cruiser, attack_submarine, missile_submarine, carrier, transport_ship } from './navy.js';
export const MODELS = { infantry, mech_infantry, naval_infantry, airborne_infantry, special_forces, ...armor, ...support, ...heli, ...aircraft, corvette, frigate, destroyer, cruiser, attack_submarine, missile_submarine, carrier, transport_ship };
