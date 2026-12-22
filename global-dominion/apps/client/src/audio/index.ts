// Di competenza dell'agente Backend/Audio. Stesse firme.
export const SOUND_IDS = [
  'click', 'open', 'close', 'error', 'select_infantry', 'select_armor', 'select_air', 'select_navy', 'select_province', 'order_move', 'order_attack',
  'battle', 'artillery', 'airstrike', 'explosion', 'captured', 'lost', 'notify', 'warning', 'research', 'production', 'construction', 'cash', 'war', 'peace', 'newspaper', 'victory', 'defeat',
] as const;
export type SoundId = (typeof SOUND_IDS)[number];
export const AUDIO_CHANNELS = ['master', 'music', 'ambience', 'effects', 'interface'] as const;
export type AudioChannel = (typeof AUDIO_CHANNELS)[number];
export const audio = {
  /** Da chiamare al primo gesto dell'utente (politiche autoplay). */
  unlock(): void {},
  play(_id: SoundId): void {},
  getVolume(_c: AudioChannel): number { return 0.7; },
  setVolume(_c: AudioChannel, _v: number): void {},
  muted: false,
  setMuted(_m: boolean): void {},
  /** 0 = terraferma, 1 = mare aperto: regola l'ambiente marittimo in base alla vista della mappa. */
  setSeaRatio(_r: number): void {},
};
/** Collega eventi di gioco e audio. Restituisce la funzione di pulizia. */
export function startGameAudio(): () => void { return () => {}; }
