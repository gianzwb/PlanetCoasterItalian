import { UNITS, relationKey, type GameEvent, type GameEventType, type UnitTypeId } from '@gd/shared';
import { onGameEvents, useGame } from '../game/store.ts';
import { buildGraph, type Graph } from './graph.ts';
import { AUDIO_CHANNELS, SOUND_IDS, type AudioChannel, type SoundId } from './ids.ts';
import { barSeconds, createAmbience, scheduleBar, type Mood } from './music.ts';
import { Kit, RECIPES, noiseBuffers } from './synth.ts';

export { AUDIO_CHANNELS, SOUND_IDS, type AudioChannel, type SoundId };

/** Canale, volume relativo, intervallo minimo tra due ripetizioni (ms) e precedenza quando le voci sono troppe. */
export const MIX: Record<SoundId, readonly [channel: 'effects' | 'interface', gain: number, gap: number, priority: number]> = {
  click: ['interface', 2.2, 40, 1], open: ['interface', 2.2, 90, 1], close: ['interface', 2.4, 90, 1], error: ['interface', 0.9, 250, 2],
  notify: ['interface', 0.9, 700, 2], cash: ['interface', 1.4, 200, 2], newspaper: ['interface', 0.9, 3000, 2],
  select_infantry: ['interface', 0.75, 250, 1], select_armor: ['interface', 0.75, 250, 1], select_air: ['interface', 0.75, 250, 1], select_navy: ['interface', 0.75, 250, 1],
  select_province: ['interface', 2, 90, 1], order_move: ['interface', 0.9, 150, 2], order_attack: ['interface', 0.8, 400, 2],
  takeoff: ['effects', 0.5, 5000, 1], landing: ['effects', 0.45, 5000, 1],
  battle: ['effects', 0.6, 2500, 1], artillery: ['effects', 0.6, 1500, 1], airstrike: ['effects', 0.6, 3000, 2], explosion: ['effects', 0.6, 900, 2],
  captured: ['effects', 0.85, 2500, 3], lost: ['effects', 0.85, 2500, 3], warning: ['effects', 1.1, 2500, 3],
  research: ['effects', 0.9, 1500, 2], production: ['effects', 0.8, 1500, 1], construction: ['effects', 0.8, 1500, 1],
  war: ['effects', 0.8, 6000, 4], peace: ['effects', 1, 4000, 4], victory: ['effects', 0.9, 8000, 5], defeat: ['effects', 0.9, 8000, 5],
};
const MAX_VOICES = 12;
const KEY = 'gd:audio';
const DEFAULTS: Record<AudioChannel, number> = { master: 0.8, music: 0.45, ambience: 0.5, effects: 0.8, interface: 0.7 };
interface Settings { volumes: Record<AudioChannel, number>; muted: boolean }
function loadSettings(): Settings {
  const s: Settings = { volumes: { ...DEFAULTS }, muted: false };
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Partial<Settings>;
    for (const c of AUDIO_CHANNELS) { const x = v.volumes?.[c]; if (typeof x === 'number' && x >= 0 && x <= 1) s.volumes[c] = x; }
    s.muted = v.muted === true;
  } catch { /* archivio negato o contenuto rovinato: valori predefiniti */ }
  return s;
}
const settings = loadSettings();
const persist = (): void => { try { localStorage.setItem(KEY, JSON.stringify(settings)); } catch { /* le regolazioni valgono per questa visita */ } };

let ac: AudioContext | null = null, graph: Graph | null = null, setSea: ((x: number) => void) | null = null, sea = 0;
let mood: Mood = 'calm', bar = 0, nextBar = 0, timer: ReturnType<typeof setInterval> | null = null, musicOn = false;
const lastPlayed = new Map<SoundId, number>();
let voices: { until: number; priority: number; gain: GainNode }[] = [], lastInterface = -1e9;

function applyVolumes(ramp = 0.06): void {
  if (!ac || !graph) return;
  // esponente: il cursore a metà si percepisce come metà volume
  for (const c of AUDIO_CHANNELS) graph.channel[c].gain.setTargetAtTime(c === 'master' && settings.muted ? 0 : settings.volumes[c] ** 1.6, ac.currentTime, ramp);
}
/** Programma la musica con anticipo: regge i rallentamenti del thread principale. */
function pumpMusic(): void {
  if (!ac || !graph || ac.state !== 'running' || !musicOn || settings.muted || settings.volumes.music === 0) return;
  if (nextBar < ac.currentTime) nextBar = ac.currentTime + 0.15;
  while (nextBar < ac.currentTime + 1.2) { scheduleBar(ac, graph.channel.music, graph.sends.music, nextBar, bar++, mood); nextBar += barSeconds(mood); }
}
export const audio = {
  /** Da chiamare al primo gesto dell'utente (politiche autoplay). */
  unlock(): void {
    try {
      if (!ac) {
        const Ctor = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Ctor) return;
        ac = new Ctor({ latencyHint: 'interactive' });
        graph = buildGraph(ac);
        noiseBuffers(ac);
        for (const c of AUDIO_CHANNELS) graph.channel[c].gain.value = 0;
        applyVolumes(0.4);
        setSea = createAmbience(ac, graph.channel.ambience);
        setSea(sea);
        timer = setInterval(pumpMusic, 300);
      }
      if (ac.state !== 'running' && document.visibilityState !== 'hidden') void ac.resume().catch(() => {});
    } catch { ac = null; graph = null; } // senza audio il gioco prosegue
  },
  play(id: SoundId): void {
    if (!ac || !graph || ac.state !== 'running' || settings.muted) return;
    const [channel, level, gap, priority] = MIX[id], now = performance.now();
    if (settings.volumes[channel] === 0 || settings.volumes.master === 0 || now - (lastPlayed.get(id) ?? -1e9) < gap) return;
    const t = ac.currentTime + 0.005;
    voices = voices.filter((v) => v.until > t);
    if (voices.length >= MAX_VOICES) { // cede il posto la voce meno importante
      const weakest = voices.reduce((a, b) => (b.priority < a.priority ? b : a));
      if (weakest.priority >= priority) return;
      weakest.gain.gain.setTargetAtTime(0, t, 0.02);
      weakest.until = 0;
    }
    lastPlayed.set(id, now);
    if (channel === 'interface') lastInterface = now;
    const dry = ac.createGain(), wet = ac.createGain();
    dry.gain.value = wet.gain.value = level;
    dry.connect(graph.channel[channel]); wet.connect(graph.sends[channel]);
    const d = RECIPES[id](new Kit(ac, dry, wet), t);
    voices.push({ until: t + d, priority, gain: dry });
    setTimeout(() => { dry.disconnect(); wet.disconnect(); }, (d + 0.6) * 1000);
  },
  getVolume: (c: AudioChannel): number => settings.volumes[c],
  setVolume(c: AudioChannel, v: number): void { settings.volumes[c] = Math.max(0, Math.min(1, Number.isFinite(v) ? v : 0)); persist(); applyVolumes(); },
  get muted(): boolean { return settings.muted; },
  setMuted(m: boolean): void { settings.muted = m; persist(); applyVolumes(); },
  /** 0 = terraferma, 1 = mare aperto: regola l'ambiente marittimo in base alla vista della mappa. */
  setSeaRatio(r: number): void {
    const x = Number.isFinite(r) ? Math.max(0, Math.min(1, r)) : 0;
    if (x === sea || (Math.abs(x - sea) < 0.02 && x > 0 && x < 1)) return;
    sea = x;
    setSea?.(x);
  },
  /** Diagnosi: stato del motore audio e numero di voci attive. */
  get debug(): { state: string; voices: number; mood: Mood; bars: number } { return { state: ac?.state ?? 'inactive', voices: ac ? voices.filter((v) => v.until > ac!.currentTime).length : 0, mood, bars: bar }; },
};

/* ───────────── Collegamento con il gioco ───────────── */
const EVENT_SOUND: Partial<Record<GameEventType, SoundId>> = {
  treatySigned: 'notify', treatyBroken: 'warning', proposalReceived: 'notify', messageReceived: 'notify', provinceCaptured: 'captured', provinceLost: 'lost', uprising: 'warning',
  battleStarted: 'battle', armyDestroyed: 'explosion', airStrike: 'airstrike', artilleryFired: 'artillery', enemySpotted: 'warning',
  unitProduced: 'production', buildingCompleted: 'construction', researchCompleted: 'research', shortage: 'warning', newspaper: 'newspaper',
};
/** Il giocatore è parte in causa in un evento pubblico, anche come alleato trascinato in guerra. */
function concerns(e: GameEvent, me: string | null): boolean {
  if (!me) return false;
  if (e.audience.includes(me) || Object.values(e.data ?? {}).includes(me)) return true;
  const { relations } = useGame.getState();
  return [e.data?.attacker, e.data?.a, e.data?.b].some((x) => typeof x === 'string' && relations[relationKey(me, x)]?.sinceTick === e.tick);
}
/** Suono di un evento; `null` = silenzio. Le notizie dal resto del mondo restano discrete. */
export function soundOf(e: GameEvent, me: string | null): SoundId | null {
  switch (e.type) {
    case 'gameOver': return useGame.getState().outcome?.kind === 'victory' ? 'victory' : 'defeat';
    case 'randomEvent': return e.severity === 'danger' ? 'warning' : 'notify';
    case 'warDeclared': return concerns(e, me) ? 'war' : 'notify';
    case 'peaceSigned': return concerns(e, me) ? 'peace' : null;
    case 'coalitionFormed': case 'coalitionJoined': case 'coalitionLeft': case 'nationDefeated': return concerns(e, me) ? 'notify' : null;
    case 'marketTrade': return 'cash';
    default: return EVENT_SOUND[e.type] ?? null;
  }
}
function voiceOf(u: UnitTypeId | null): SoundId {
  switch (u ? UNITS[u].category : 'infantry') {
    case 'infantry': return 'select_infantry';
    case 'armor': case 'support': return 'select_armor';
    case 'ship': case 'submarine': return 'select_navy';
    default: return 'select_air';
  }
}

/** Collega eventi di gioco e audio. Restituisce la funzione di pulizia. */
export function startGameAudio(): () => void {
  const unlock = () => audio.unlock(), gestures = ['pointerdown', 'keydown', 'touchend'] as const;
  for (const g of gestures) window.addEventListener(g, unlock, { capture: true, passive: true });
  const visible = () => {
    if (document.visibilityState === 'hidden') void ac?.suspend().catch(() => {});
    else void ac?.resume().catch(() => {});
  };
  document.addEventListener('visibilitychange', visible);
  // clic generico dei controlli, taciuto se lo stesso gesto ha già prodotto un suono d'interfaccia
  const click = (e: MouseEvent) => {
    if (!(e.target as Element | null)?.closest?.('button, [role="button"], [role="tab"], a, label, select, summary')) return;
    setTimeout(() => { if (performance.now() - lastInterface > 70) audio.play('click'); }, 25);
  };
  document.addEventListener('click', click, true);

  const offEvents = onGameEvents((events) => {
    const me = useGame.getState().playerNationId, found = new Set<SoundId>();
    for (const e of events) { const s = soundOf(e, me); if (s) found.add(s); }
    // arrivano a gruppi: suonano solo i due più importanti, sfalsati
    [...found].sort((a, b) => MIX[b][3] - MIX[a][3]).slice(0, 2).forEach((s, i) => { if (i) setTimeout(() => audio.play(s), 420); else audio.play(s); });
  });
  /** Decolli e atterraggi dei velivoli del giocatore; tace oltre 2x, dove si accavallerebbero. */
  const flights = (now: ReturnType<typeof useGame.getState>, was: ReturnType<typeof useGame.getState>): void => {
    if (now.phase !== 'playing' || was.phase !== 'playing' || now.speed > 2 || now.tick <= was.tick || now.tick - was.tick > 30) return;
    for (const id in now.armies) {
      const a = now.armies[id]!.air?.phase, b = was.armies[id]?.air?.phase;
      if (!a || !b || a === b) continue;
      if (a === 'takeoff') return audio.play('takeoff');
      if (a === 'landing') return audio.play('landing');
    }
  };
  const atWar = (s: ReturnType<typeof useGame.getState>): boolean => {
    if (s.phase !== 'playing' || !s.playerNationId) return false;
    for (const k in s.relations) if (s.relations[k]!.war && k.split('|').includes(s.playerNationId)) return true;
    return false;
  };
  const offStore = useGame.subscribe((s, p) => {
    musicOn = s.phase !== 'loading';
    if (s.armies !== p.armies) flights(s, p);
    if (s.relations !== p.relations || s.phase !== p.phase || s.playerNationId !== p.playerNationId) {
      const next: Mood = atWar(s) ? 'tense' : 'calm';
      if (next !== mood) { mood = next; bar = 0; }
    }
    if (s.selectedArmyIds !== p.selectedArmyIds && s.selectedArmyIds.length && s.selectedArmyIds.some((id) => !p.selectedArmyIds.includes(id))) {
      audio.play(voiceOf(s.armies[s.selectedArmyIds[s.selectedArmyIds.length - 1]!]?.leadUnit ?? null));
    } else if (s.selectedProvinceId && s.selectedProvinceId !== p.selectedProvinceId) audio.play('select_province');
    else if (s.panel !== p.panel) audio.play(s.panel ? 'open' : 'close');
  });
  // ogni ordine riceve un riscontro sonoro, da qualunque punto dell'interfaccia parta
  const command = useGame.getState().command;
  useGame.setState({
    command: async (c) => {
      const r = await command(c);
      if (!r.ok) audio.play('error');
      else if (c.type === 'move' || c.type === 'patrol' || c.type === 'returnToBase') audio.play('order_move');
      else if (c.type === 'attack') audio.play('order_attack');
      return r;
    },
  });
  musicOn = useGame.getState().phase !== 'loading';
  return () => {
    for (const g of gestures) window.removeEventListener(g, unlock, { capture: true });
    document.removeEventListener('visibilitychange', visible);
    document.removeEventListener('click', click, true);
    offEvents(); offStore();
    useGame.setState({ command });
    if (timer) clearInterval(timer);
    timer = null;
    void ac?.close().catch(() => {});
    ac = null; graph = null; setSea = null; voices = []; nextBar = 0;
  };
}
