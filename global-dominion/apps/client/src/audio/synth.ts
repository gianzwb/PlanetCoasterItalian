import type { SoundId } from './ids.ts';

/**
 * Tutti gli effetti sono sintetizzati al volo: nessun file audio. Ogni ricetta programma nodi WebAudio a partire da
 * `t`, verso `out`, e restituisce la durata in secondi. Funziona anche con OfflineAudioContext (prove).
 */
export type Recipe = (k: Kit, t: number) => number;
const buffers = new WeakMap<BaseAudioContext, { white: AudioBuffer; brown: AudioBuffer; curve: Float32Array<ArrayBuffer> }>();
export function noiseBuffers(ac: BaseAudioContext) {
  let b = buffers.get(ac);
  if (!b) {
    const len = ac.sampleRate * 4, white = ac.createBuffer(1, len, ac.sampleRate), brown = ac.createBuffer(1, len, ac.sampleRate), w = white.getChannelData(0), r = brown.getChannelData(0);
    let last = 0;
    for (let i = 0; i < len; i++) { w[i] = Math.random() * 2 - 1; last = (last + 0.02 * w[i]!) / 1.02; r[i] = last * 3.2; }
    for (let i = 0, n = Math.floor(ac.sampleRate * 0.25); i < n; i++) { const k = i / n; r[len - n + i] = r[len - n + i]! * (1 - k) + r[0]! * k; } // giunzione senza scatto
    const curve = new Float32Array(1024);
    for (let i = 0; i < 1024; i++) curve[i] = Math.tanh((i / 511.5 - 1) * 2.6);
    buffers.set(ac, (b = { white, brown, curve }));
  }
  return b;
}
interface ToneO { f: number; to?: number; d: number; g?: number; type?: OscillatorType; a?: number; at?: number; out?: AudioNode; glide?: number }
interface NoiseO { d: number; g?: number; filter?: BiquadFilterType; f?: number; to?: number; q?: number; a?: number; at?: number; brown?: boolean; out?: AudioNode }

/** Mattoni sonori con inviluppi già sicuri (nessun valore zero negli esponenziali, nessuno scatto). */
export class Kit {
  readonly ac: BaseAudioContext;
  readonly out: AudioNode;
  readonly send: AudioNode;
  constructor(ac: BaseAudioContext, out: AudioNode, send: AudioNode) { this.ac = ac; this.out = out; this.send = send; }
  /** Variazione casuale attorno a 1: due ascolti non sono mai identici. */
  vary(x = 0.06): number { return 1 + (Math.random() * 2 - 1) * x; }
  private envelope(t: number, d: number, g: number, a: number, out: AudioNode): GainNode {
    const e = this.ac.createGain(), end = t + Math.max(a + 0.01, d);
    e.gain.setValueAtTime(0.0001, t);
    e.gain.exponentialRampToValueAtTime(Math.max(0.0002, g), t + Math.max(0.001, a));
    e.gain.exponentialRampToValueAtTime(0.0001, end);
    e.gain.setValueAtTime(0, end + 0.005);
    e.connect(out);
    return e;
  }
  tone(t0: number, o: ToneO): void {
    const t = t0 + (o.at ?? 0), osc = this.ac.createOscillator();
    osc.type = o.type ?? 'sine';
    osc.frequency.setValueAtTime(o.f, t);
    if (o.to) osc.frequency.exponentialRampToValueAtTime(Math.max(1, o.to), t + (o.glide ?? o.d));
    osc.connect(this.envelope(t, o.d, o.g ?? 0.3, o.a ?? 0.004, o.out ?? this.out));
    osc.start(t); osc.stop(t + o.d + 0.05);
  }
  noise(t0: number, o: NoiseO): void {
    const t = t0 + (o.at ?? 0), b = noiseBuffers(this.ac), src = this.ac.createBufferSource(), f = this.ac.createBiquadFilter();
    src.buffer = o.brown ? b.brown : b.white; src.loop = true;
    f.type = o.filter ?? 'lowpass'; f.Q.value = o.q ?? 0.7;
    f.frequency.setValueAtTime(o.f ?? 1000, t);
    if (o.to) f.frequency.exponentialRampToValueAtTime(Math.max(10, o.to), t + o.d);
    src.connect(f).connect(this.envelope(t, o.d, o.g ?? 0.3, o.a ?? 0.002, o.out ?? this.out));
    src.start(t, Math.random() * 3); src.stop(t + o.d + 0.05);
  }
  /** Nota FM breve: campane, monete, metallo. */
  bell(t0: number, f: number, d: number, g = 0.2, ratio = 2.76, index = 3, at = 0, out: AudioNode = this.out): void {
    const t = t0 + at, car = this.ac.createOscillator(), mod = this.ac.createOscillator(), mg = this.ac.createGain();
    car.frequency.value = f; mod.frequency.value = f * ratio;
    mg.gain.setValueAtTime(f * index, t); mg.gain.exponentialRampToValueAtTime(Math.max(0.01, f * 0.02), t + d * 0.6);
    mod.connect(mg).connect(car.frequency);
    car.connect(this.envelope(t, d, g, 0.002, out));
    for (const o of [car, mod]) { o.start(t); o.stop(t + d + 0.05); }
  }
  /** Ottoni sintetici: denti di sega scordati attraverso un filtro che si apre con l'attacco. */
  brass(t0: number, f: number, d: number, g = 0.16, at = 0, bright = 5): void {
    const t = t0 + at, lp = this.ac.createBiquadFilter(), e = this.ac.createGain();
    lp.type = 'lowpass'; lp.Q.value = 1.2;
    lp.frequency.setValueAtTime(f * 1.2, t); lp.frequency.linearRampToValueAtTime(Math.min(9000, f * bright), t + Math.min(0.12, d * 0.3)); lp.frequency.exponentialRampToValueAtTime(f * 1.5, t + d);
    e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + 0.045); e.gain.setValueAtTime(g, t + Math.max(0.05, d * 0.65)); e.gain.linearRampToValueAtTime(0, t + d);
    lp.connect(e); e.connect(this.out); e.connect(this.send);
    for (const c of [-7, 0, 6]) {
      const o = this.ac.createOscillator(), v = this.ac.createGain();
      o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = c; v.gain.value = 0.36;
      o.connect(v).connect(lp); o.start(t); o.stop(t + d + 0.05);
    }
  }
  /** Timpano: colpo con discesa d'intonazione. */
  timp(t0: number, f: number, g = 0.5, at = 0, d = 0.9): void {
    this.tone(t0, { f: f * 1.5, to: f, glide: 0.07, d, g, at });
    this.noise(t0, { d: 0.05, g: g * 0.35, f: 900, at });
  }
  /**
   * Conferma via radio: squelch, brusio e «sillabe» senza parole, ottenute da una sorgente glottale attraverso due
   * formanti, nella banda di un ricetrasmettitore e con la distorsione dell'altoparlante.
   */
  radio(t0: number, pitch: number, syllables: number, hiss = 0.05, g = 0.5): number {
    const ac = this.ac, hp = ac.createBiquadFilter(), lp = ac.createBiquadFilter(), sh = ac.createWaveShaper(), post = ac.createGain();
    hp.type = 'highpass'; hp.frequency.value = 420; lp.type = 'lowpass'; lp.frequency.value = 2900; sh.curve = noiseBuffers(ac).curve; post.gain.value = g * 0.55;
    hp.connect(lp).connect(sh).connect(post).connect(this.out);
    this.noise(t0, { d: 0.05, g: 0.5, filter: 'bandpass', f: 1900, q: 0.8, out: hp });
    const vowels: [number, number][] = [[730, 1150], [530, 1840], [400, 1990], [570, 840], [440, 1020]], start = t0 + 0.055;
    let t = start;
    for (let i = 0; i < syllables; i++) {
      const d = 0.085 + Math.random() * 0.06, [f1, f2] = vowels[Math.floor(Math.random() * vowels.length)]!, last = i === syllables - 1, p = pitch * this.vary(0.08) * (last ? 0.88 : 1.04);
      const src = ac.createOscillator();
      src.type = 'sawtooth'; src.frequency.setValueAtTime(p * 1.05, t); src.frequency.linearRampToValueAtTime(p * (last ? 0.82 : 0.97), t + d);
      for (const [f, q, v] of [[f1, 7, 1], [f2, 10, 0.75]] as const) {
        const bp = ac.createBiquadFilter();
        bp.type = 'bandpass'; bp.Q.value = q; bp.frequency.value = f * this.vary(0.05);
        src.connect(bp).connect(this.envelope(t, d + 0.02, 1.5 * v, 0.012, hp));
      }
      if (Math.random() < 0.6) this.noise(t, { d: 0.035, g: 0.4, filter: 'bandpass', f: 2600, q: 1.5, out: hp }); // consonante
      src.start(t); src.stop(t + d + 0.08);
      t += d + 0.022;
    }
    this.noise(start, { d: t - start + 0.03, g: hiss * 3, filter: 'bandpass', f: 1700, q: 0.4, a: 0.01, out: hp });
    this.noise(t + 0.015, { d: 0.075, g: 0.55, filter: 'bandpass', f: 1500, q: 0.7, out: hp });
    return t + 0.1 - t0;
  }
  boom(t0: number, size = 1, at = 0): void {
    this.tone(t0, { f: 105 * this.vary(), to: 30, d: 0.75 * size, g: 0.75, at });
    this.noise(t0, { d: 0.95 * size, g: 0.85, f: 2400, to: 90, at, brown: true, a: 0.003 });
    this.noise(t0, { d: 0.12, g: 0.4, f: 3800, to: 500, at });
    this.noise(t0, { d: 1.7 * size, g: 0.25, f: 420, to: 70, at: at + 0.06, out: this.send, brown: true });
  }
}
const N = (semi: number, base = 220): number => base * 2 ** (semi / 12);

export const RECIPES: Record<SoundId, Recipe> = {
  // postbruciatore che sale e si allontana
  takeoff: (k, t) => {
    k.noise(t, { d: 2.2, g: 0.55, brown: true, f: 260, to: 1500, a: 0.7 }); k.noise(t, { d: 1.9, g: 0.12, filter: 'bandpass', f: 900, to: 3400, q: 1.6, a: 0.6 });
    k.noise(t, { d: 2, g: 0.25, brown: true, f: 700, to: 160, a: 0.2, at: 0.9, out: k.send }); return 2.9;
  },
  // motori al minimo, poi il tocco delle ruote
  landing: (k, t) => {
    k.noise(t, { d: 1.3, g: 0.1, filter: 'bandpass', f: 2600, to: 900, q: 2, a: 0.3 }); k.noise(t, { d: 1.6, g: 0.35, brown: true, f: 900, to: 180, a: 0.3 });
    for (const at of [0.85, 1.02]) k.noise(t, { d: 0.1, g: 0.2 * k.vary(0.2), filter: 'bandpass', f: 1500, to: 800, q: 4, at }); return 1.7;
  },
  click: (k, t) => { k.tone(t, { f: 1750 * k.vary(0.03), to: 1100, d: 0.035, g: 0.2, type: 'triangle' }); k.noise(t, { d: 0.014, g: 0.16, filter: 'highpass', f: 3200 }); return 0.05; },
  open: (k, t) => { k.noise(t, { d: 0.16, g: 0.16, filter: 'bandpass', f: 700, to: 3000, q: 1.2, a: 0.05 }); k.tone(t, { f: 440, to: 660, d: 0.13, g: 0.13, type: 'triangle', a: 0.02 }); return 0.2; },
  close: (k, t) => { k.noise(t, { d: 0.14, g: 0.15, filter: 'bandpass', f: 2600, to: 600, q: 1.2, a: 0.02 }); k.tone(t, { f: 600, to: 390, d: 0.12, g: 0.12, type: 'triangle', a: 0.01 }); return 0.18; },
  error: (k, t) => { for (const at of [0, 0.13]) { k.tone(t, { f: 185, d: 0.1, g: 0.14, type: 'square', at }); k.tone(t, { f: 139, d: 0.1, g: 0.2, type: 'triangle', at }); } return 0.28; },
  select_infantry: (k, t) => k.radio(t, 128, 3, 0.05),
  select_armor: (k, t) => { const d = k.radio(t, 98, 3, 0.07); k.noise(t, { d: 0.6, g: 0.4, brown: true, f: 170, q: 3, a: 0.09 }); k.tone(t, { f: 44, to: 62, d: 0.55, g: 0.24, type: 'sawtooth', a: 0.08 }); return Math.max(d, 0.65); },
  select_air: (k, t) => { const d = k.radio(t, 146, 4, 0.11); k.noise(t, { d: 0.7, g: 0.13, filter: 'bandpass', f: 2300, to: 3600, q: 2, a: 0.14 }); return Math.max(d, 0.75); },
  select_navy: (k, t) => { k.tone(t, { f: 1270, to: 1235, d: 0.75, g: 0.2, a: 0.006 }); k.tone(t, { f: 1270, d: 0.9, g: 0.12, at: 0.22, out: k.send }); return Math.max(0.95, 0.16 + k.radio(t + 0.16, 106, 2, 0.05)); },
  select_province: (k, t) => { k.tone(t, { f: 190, to: 120, d: 0.09, g: 0.24 }); k.bell(t, 880, 0.24, 0.07, 1.5, 0.6, 0.015); return 0.28; },
  order_move: (k, t) => { k.noise(t, { d: 0.03, g: 0.2, filter: 'bandpass', f: 1800 }); k.tone(t, { f: 740, d: 0.075, g: 0.2, at: 0.03, type: 'triangle' }); k.tone(t, { f: 988, d: 0.12, g: 0.2, at: 0.12, type: 'triangle' }); return 0.28; },
  order_attack: (k, t) => { const d = k.radio(t, 112, 2, 0.08, 0.42); for (const [i, s] of [-12, -12, -9].entries()) k.brass(t, N(s), i === 2 ? 0.34 : 0.13, 0.17, d + i * 0.15, 7); k.timp(t, 62, 0.4, d + 0.3, 0.5); return d + 0.9; },
  battle: (k, t) => {
    let at = 0;
    for (let b = 0; b < 3; b++) { // raffiche di cadenza e timbro diversi
      const n = 4 + Math.floor(Math.random() * 4), rate = 0.075 + Math.random() * 0.03, f = 1200 + Math.random() * 1300;
      for (let i = 0; i < n; i++) { k.noise(t, { d: 0.06, g: 0.5 * k.vary(0.25), f, to: 300, at }); k.tone(t, { f: 150, to: 60, d: 0.05, g: 0.25, at }); at += rate; }
      at += 0.12 + Math.random() * 0.16;
    }
    k.boom(t, 0.45, at * 0.5);
    return at + 0.5;
  },
  artillery: (k, t) => { k.boom(t, 0.8); k.noise(t, { d: 0.75, g: 0.07, filter: 'bandpass', f: 2600, to: 900, q: 6, at: 0.35, a: 0.2 }); k.noise(t, { d: 0.8, g: 0.35, brown: true, f: 300, to: 60, at: 1.05, a: 0.02, out: k.send }); return 2; },
  airstrike: (k, t) => { k.noise(t, { d: 1.5, g: 0.55, filter: 'bandpass', f: 900, to: 3300, q: 1, a: 0.8 }); k.noise(t, { d: 1.3, g: 0.5, brown: true, f: 500, to: 160, at: 0.55, a: 0.3 }); k.tone(t, { f: 420, to: 190, d: 1.1, g: 0.05, type: 'sawtooth', at: 0.4, a: 0.4 }); k.boom(t, 1, 1.25); k.boom(t, 0.7, 1.5); return 3.2; },
  explosion: (k, t) => { k.boom(t, 1.25); for (let i = 0; i < 9; i++) k.noise(t, { d: 0.03, g: 0.16 * Math.random(), filter: 'bandpass', f: 900 + Math.random() * 2500, q: 2, at: 0.25 + Math.random() * 0.9 }); return 2.3; },
  captured: (k, t) => { for (const [i, s] of [0, 4, 7].entries()) k.brass(t, N(s), 0.17, 0.13, i * 0.13); for (const s of [0, 7, 12]) k.brass(t, N(s), 0.75, 0.1, 0.4); k.timp(t, 82, 0.4); k.timp(t, 110, 0.45, 0.4); return 1.5; },
  lost: (k, t) => { for (const [i, s] of [3, 0, -4].entries()) k.brass(t, N(s, 196), i === 2 ? 0.9 : 0.3, 0.15, i * 0.27, 3.5); k.timp(t, 55, 0.5, 0.54, 1.2); return 1.8; },
  notify: (k, t) => { k.bell(t, 660, 0.4, 0.17, 4, 0.7); k.bell(t, 990, 0.55, 0.15, 4, 0.6, 0.12); k.bell(t, 990, 0.6, 0.05, 4, 0.6, 0.12, k.send); return 0.75; },
  warning: (k, t) => { for (let i = 0; i < 2; i++) { k.tone(t, { f: 622, d: 0.17, g: 0.13, type: 'square', at: i * 0.36, a: 0.012 }); k.tone(t, { f: 466, d: 0.17, g: 0.15, type: 'square', at: 0.18 + i * 0.36, a: 0.012 }); } return 0.8; },
  research: (k, t) => { for (const [i, s] of [0, 7, 11, 14, 19].entries()) { k.bell(t, N(s, 523.25), 0.5, 0.11, 3, 0.8, i * 0.075); k.bell(t, N(s, 523.25), 0.9, 0.05, 3, 0.5, i * 0.075, k.send); } k.tone(t, { f: 262, d: 0.9, g: 0.08, type: 'triangle', a: 0.2 }); return 1.3; },
  production: (k, t) => { for (let i = 0; i < 4; i++) k.noise(t, { d: 0.022, g: 0.26, filter: 'bandpass', f: 2700, q: 3, at: i * 0.055 }); k.bell(t, 210, 0.5, 0.26, 3.4, 5, 0.25); k.noise(t, { d: 0.18, g: 0.35, brown: true, f: 500, at: 0.25 }); k.tone(t, { f: 392, d: 0.25, g: 0.1, type: 'triangle', at: 0.42 }); k.tone(t, { f: 523, d: 0.35, g: 0.1, type: 'triangle', at: 0.52 }); return 0.95; },
  construction: (k, t) => { for (const at of [0, 0.21]) { k.bell(t, 1150 * k.vary(0.03), 0.16, 0.16, 2.2, 3, at); k.noise(t, { d: 0.05, g: 0.3, f: 1500, at }); } k.noise(t, { d: 0.3, g: 0.6, brown: true, f: 260, at: 0.44 }); k.tone(t, { f: 95, to: 55, d: 0.28, g: 0.4, at: 0.44 }); return 0.85; },
  cash: (k, t) => { for (const [i, f] of [2350, 2790, 3140, 2510].entries()) k.bell(t, f * k.vary(0.02), 0.2, 0.085, 1.42, 1.3, i * 0.055 + Math.random() * 0.015); k.noise(t, { d: 0.06, g: 0.14, filter: 'highpass', f: 4000 }); k.bell(t, 1568, 0.5, 0.1, 2, 0.6, 0.24); return 0.8; },
  war: (k, t) => { for (let i = 0; i < 11; i++) k.timp(t, 55, 0.12 + i * 0.034, i * 0.075, 0.35); for (const s of [-24, -17, -12, -11]) k.brass(t, N(s), 1.9, 0.13, 0.85, 8); k.timp(t, 44, 0.75, 0.85, 1.8); k.boom(t, 1.1, 0.85); k.brass(t, N(-9), 0.9, 0.12, 1.75, 6); return 3.4; },
  peace: (k, t) => { for (const [i, s] of [0, 4, 7, 11, 14].entries()) { k.tone(t, { f: N(s, 261.6), d: 2.5 - i * 0.12, g: 0.085, type: 'triangle', at: i * 0.12, a: 0.25 }); k.bell(t, N(s + 12, 261.6), 1.2, 0.045, 3, 0.5, 0.1 + i * 0.15, k.send); } return 2.9; },
  newspaper: (k, t) => { for (const [at, d] of [[0, 0.13], [0.15, 0.09], [0.27, 0.16]] as const) k.noise(t, { d, g: 0.24, filter: 'highpass', f: 1900, to: 4200, at, a: 0.02 }); k.noise(t, { d: 0.12, g: 0.4, f: 420, at: 0.44 }); k.bell(t, 2093, 0.45, 0.07, 2, 0.8, 0.5); return 1; },
  victory: (k, t) => {
    for (const [s, at, d] of [[0, 0, 0.2], [0, 0.22, 0.12], [0, 0.36, 0.12], [5, 0.5, 0.42], [4, 0.95, 0.2], [7, 1.17, 0.2], [12, 1.4, 1.9]] as const) { k.brass(t, N(s, 261.6), d, 0.14, at, 6); k.brass(t, N(s - 12, 261.6), d, 0.1, at, 5); }
    for (const s of [4, 7, 16]) k.brass(t, N(s, 261.6), 1.9, 0.075, 1.4, 5);
    for (const at of [0, 0.5, 0.95, 1.17, 1.4, 1.85, 2.3]) k.timp(t, at < 1.4 ? 65 : 87, 0.45, at);
    k.noise(t, { d: 1.6, g: 0.12, filter: 'highpass', f: 5000, at: 1.4 });
    return 3.7;
  },
  defeat: (k, t) => { for (const [i, s] of [0, -2, -4, -5].entries()) { k.brass(t, N(s, 174.6), i === 3 ? 1.9 : 0.62, 0.14, i * 0.62, 3); k.brass(t, N(s - 12, 174.6), i === 3 ? 1.9 : 0.62, 0.11, i * 0.62, 3); } for (const at of [0, 0.62, 1.24, 1.86]) k.timp(t, 49, 0.55, at, 1.3); return 4.1; },
};
/** Riverbero sintetico: rumore stereo che decade. */
export function makeReverb(ac: BaseAudioContext, seconds = 2.6): ConvolverNode {
  const len = Math.floor(ac.sampleRate * seconds), b = ac.createBuffer(2, len, ac.sampleRate);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < len; i++) { const x = i / len; lp += (Math.random() * 2 - 1 - lp) * (0.55 - 0.4 * x); d[i] = lp * (1 - x) ** 2.4; }
  }
  const v = ac.createConvolver();
  v.buffer = b;
  return v;
}
