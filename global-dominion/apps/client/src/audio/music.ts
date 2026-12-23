import { noiseBuffers } from './synth.ts';

/**
 * Colonna sonora generativa: accordi lenti, qualche nota di pianoforte sintetico e percussioni gravi.
 * In guerra il passo accelera, entra un ostinato di archi e l'armonia si scurisce. Ogni battuta è programmata
 * per intero in anticipo; la melodia non si ripete mai uguale.
 */
export type Mood = 'calm' | 'tense';
const hz = (semi: number): number => 110 * 2 ** (semi / 12); // semitoni da La2
/** Accordi: progressioni di quattro coppie di battute. */
const CHORDS: Record<Mood, number[][][]> = {
  calm: [
    [[0, 7, 12, 15], [-4, 8, 12, 15], [-7, 5, 12, 17], [-5, 7, 11, 14]],
    [[0, 7, 14, 15], [3, 10, 14, 19], [-2, 10, 14, 17], [-4, 8, 15, 19]],
    [[-7, 5, 8, 12], [0, 7, 12, 15], [-4, 3, 8, 12], [-2, 5, 10, 14]],
  ],
  tense: [[[0, 7, 12, 15], [1, 8, 13, 17], [0, 7, 12, 15], [-2, 6, 10, 13]], [[-5, 2, 7, 10], [-4, 3, 8, 12], [-5, 2, 8, 11], [0, 7, 12, 13]]],
};
const SCALE: Record<Mood, number[]> = { calm: [0, 3, 5, 7, 10, 12, 15, 17, 19], tense: [0, 1, 3, 7, 8, 12, 13, 15] };
export const barSeconds = (m: Mood): number => (m === 'calm' ? 4.8 : 3.2);

export function scheduleBar(ac: BaseAudioContext, out: AudioNode, send: AudioNode, t: number, bar: number, mood: Mood, rnd: () => number = Math.random): void {
  const set = CHORDS[mood], chord = set[Math.floor(bar / 8) % set.length]![Math.floor(bar / 2) % 4]!, len = barSeconds(mood), beat = len / 4, s = SCALE[mood];
  const note = (octave: number) => hz(octave + s[Math.floor(rnd() * s.length)]!);
  if (bar % 2 === 0) {
    chord.forEach((n, i) => pad(ac, out, send, t, hz(n), len * 2 + 1.6, (i === 0 ? 0.075 : 0.042) * (mood === 'tense' ? 0.8 : 1), mood === 'tense' ? 650 : 950, (i - 1.5) * 0.35));
    sub(ac, out, t, hz(chord[0]! - 12), len * 2, 0.1);
  }
  if (mood === 'calm') {
    for (let i = 0; i < 4; i++) if (rnd() < (i === 0 ? 0.45 : 0.24)) key(ac, out, send, t + i * beat + rnd() * 0.03, note(24), 0.05 + rnd() * 0.03);
    if (bar % 4 === 0) drum(ac, out, send, t, 52, 0.22);
    if (bar % 4 === 2 && rnd() < 0.6) { drum(ac, out, send, t + beat * 2.5, 58, 0.12); drum(ac, out, send, t + beat * 3, 52, 0.16); }
    return;
  }
  for (let i = 0; i < 8; i++) string(ac, out, t + (i * len) / 8, hz(chord[i % 4 === 3 ? 1 : 0]! + (i === 6 ? 1 : 0)), len / 8, i % 4 === 0 ? 0.085 : 0.05);
  for (const [at, g] of [[0, 0.34], [1.5, 0.17], [2, 0.26], [3.5, 0.2]] as const) if (at === 0 || rnd() < 0.8) drum(ac, out, send, t + at * beat, at === 2 ? 54 : 46, g);
  if (bar % 4 === 3) for (let i = 0; i < 6; i++) drum(ac, out, send, t + beat * 3 + (i * beat) / 6, 62, 0.06 + i * 0.025); // rullata
  if (rnd() < 0.35) key(ac, out, send, t + beat * Math.floor(rnd() * 4), note(12), 0.05);
}
function pad(ac: BaseAudioContext, out: AudioNode, send: AudioNode, t: number, f: number, d: number, g: number, cut: number, pan: number): void {
  const lp = ac.createBiquadFilter(), e = ac.createGain(), p = ac.createStereoPanner();
  lp.type = 'lowpass'; lp.Q.value = 0.8; p.pan.value = Math.max(-0.8, Math.min(0.8, pan));
  lp.frequency.setValueAtTime(cut * 0.4, t); lp.frequency.linearRampToValueAtTime(cut, t + d * 0.45); lp.frequency.linearRampToValueAtTime(cut * 0.45, t + d);
  e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + 1.8); e.gain.setValueAtTime(g, t + d - 1.9); e.gain.linearRampToValueAtTime(0, t + d);
  lp.connect(e).connect(p); p.connect(out); p.connect(send);
  for (const [type, c] of [['sawtooth', -8], ['sawtooth', 7], ['triangle', 0]] as const) { const o = ac.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = c; o.connect(lp); o.start(t); o.stop(t + d + 0.05); }
}
function sub(ac: BaseAudioContext, out: AudioNode, t: number, f: number, d: number, g: number): void {
  const o = ac.createOscillator(), e = ac.createGain();
  o.frequency.value = f;
  e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + 1); e.gain.setValueAtTime(g, t + d - 1); e.gain.linearRampToValueAtTime(0, t + d);
  o.connect(e).connect(out); o.start(t); o.stop(t + d + 0.05);
}
function key(ac: BaseAudioContext, out: AudioNode, send: AudioNode, t: number, f: number, g: number): void {
  for (const [m, v, d] of [[1, 1, 2.6], [2, 0.35, 1.5], [3.01, 0.12, 0.8]] as const) {
    const o = ac.createOscillator(), e = ac.createGain();
    o.frequency.value = f * m;
    e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(g * v, t + 0.012); e.gain.exponentialRampToValueAtTime(0.0001, t + d);
    o.connect(e); e.connect(out); e.connect(send); o.start(t); o.stop(t + d + 0.05);
  }
}
function string(ac: BaseAudioContext, out: AudioNode, t: number, f: number, d: number, g: number): void {
  const lp = ac.createBiquadFilter(), e = ac.createGain();
  lp.type = 'lowpass'; lp.frequency.setValueAtTime(1500, t); lp.frequency.exponentialRampToValueAtTime(320, t + d);
  e.gain.setValueAtTime(0, t); e.gain.linearRampToValueAtTime(g, t + 0.018); e.gain.linearRampToValueAtTime(0, t + d * 0.92);
  lp.connect(e).connect(out);
  for (const c of [-6, 6]) { const o = ac.createOscillator(); o.type = 'sawtooth'; o.frequency.value = f; o.detune.value = c; o.connect(lp); o.start(t); o.stop(t + d + 0.03); }
}
function drum(ac: BaseAudioContext, out: AudioNode, send: AudioNode, t: number, f: number, g: number): void {
  const o = ac.createOscillator(), e = ac.createGain(), n = ac.createBufferSource(), nf = ac.createBiquadFilter(), ne = ac.createGain();
  o.frequency.setValueAtTime(f * 2.1, t); o.frequency.exponentialRampToValueAtTime(f, t + 0.09);
  e.gain.setValueAtTime(0.0001, t); e.gain.exponentialRampToValueAtTime(g, t + 0.004); e.gain.exponentialRampToValueAtTime(0.0001, t + 1.1);
  o.connect(e); e.connect(out); e.connect(send); o.start(t); o.stop(t + 1.2);
  n.buffer = noiseBuffers(ac).white; nf.type = 'lowpass'; nf.frequency.value = 700;
  ne.gain.setValueAtTime(g * 0.5, t); ne.gain.exponentialRampToValueAtTime(0.0001, t + 0.09);
  n.connect(nf).connect(ne).connect(out); n.start(t, Math.random()); n.stop(t + 0.12);
}

/* ───────────── Ambiente: mare e vento ───────────── */
/** Onde a tre bande con respiri di periodo diverso, più un vento leggero sulla terraferma. Restituisce il regolatore 0-1. */
export function createAmbience(ac: BaseAudioContext, out: AudioNode): (sea: number) => void {
  const b = noiseBuffers(ac), seaGain = ac.createGain(), windGain = ac.createGain(), t = ac.currentTime;
  seaGain.gain.value = 0; windGain.gain.value = 0.05;
  seaGain.connect(out); windGain.connect(out);
  const layer = (o: { buffer: AudioBuffer; type: BiquadFilterType; f: number; q: number; level: number; depth: number; lfo: number; sweep: number; dest: AudioNode; pan: number }) => {
    const s = ac.createBufferSource(), fl = ac.createBiquadFilter(), g = ac.createGain(), p = ac.createStereoPanner(), l = ac.createOscillator(), lg = ac.createGain(), lf = ac.createGain();
    s.buffer = o.buffer; s.loop = true; fl.type = o.type; fl.frequency.value = o.f; fl.Q.value = o.q; g.gain.value = o.level; p.pan.value = o.pan;
    l.frequency.value = o.lfo; lg.gain.value = o.depth; lf.gain.value = o.sweep;
    l.connect(lg).connect(g.gain); l.connect(lf).connect(fl.frequency);
    s.connect(fl).connect(g).connect(p).connect(o.dest);
    s.start(t, Math.random() * 3); l.start(t);
  };
  layer({ buffer: b.brown, type: 'lowpass', f: 420, q: 0.6, level: 0.55, depth: 0.28, lfo: 0.093, sweep: 160, dest: seaGain, pan: -0.25 });
  layer({ buffer: b.white, type: 'bandpass', f: 1500, q: 0.5, level: 0.05, depth: 0.042, lfo: 0.121, sweep: 600, dest: seaGain, pan: 0.3 });
  layer({ buffer: b.white, type: 'highpass', f: 3800, q: 0.5, level: 0.014, depth: 0.013, lfo: 0.157, sweep: 700, dest: seaGain, pan: -0.1 });
  layer({ buffer: b.white, type: 'bandpass', f: 420, q: 1.4, level: 0.5, depth: 0.35, lfo: 0.061, sweep: 170, dest: windGain, pan: 0.2 });
  return (sea) => {
    const x = Math.max(0, Math.min(1, sea)), now = ac.currentTime;
    seaGain.gain.setTargetAtTime(x ** 1.3 * 0.6, now, 0.8);
    windGain.gain.setTargetAtTime(0.05 * (1 - x * 0.7), now, 0.8);
  };
}
