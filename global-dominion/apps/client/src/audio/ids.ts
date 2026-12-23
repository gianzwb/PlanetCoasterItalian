export const SOUND_IDS = [
  'click', 'open', 'close', 'error', 'select_infantry', 'select_armor', 'select_air', 'select_navy', 'select_province', 'order_move', 'order_attack',
  'battle', 'artillery', 'airstrike', 'explosion', 'captured', 'lost', 'notify', 'warning', 'research', 'production', 'construction', 'cash', 'war', 'peace', 'newspaper', 'victory', 'defeat', 'takeoff', 'landing',
] as const;
export type SoundId = (typeof SOUND_IDS)[number];
export const AUDIO_CHANNELS = ['master', 'music', 'ambience', 'effects', 'interface'] as const;
export type AudioChannel = (typeof AUDIO_CHANNELS)[number];
