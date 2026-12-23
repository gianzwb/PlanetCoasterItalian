import { makeReverb } from './synth.ts';

/** Catena finale: volumi per canale → limitatore → saturazione dolce, così la somma non distorce mai. */
export function buildGraph(ac: BaseAudioContext, destination: AudioNode = ac.destination) {
  const gain = (v = 1) => { const g = ac.createGain(); g.gain.value = v; return g; };
  const master = gain(), limiter = ac.createDynamicsCompressor(), trim = gain(0.72), clip = ac.createWaveShaper();
  limiter.threshold.value = -9; limiter.knee.value = 6; limiter.ratio.value = 16; limiter.attack.value = 0.003; limiter.release.value = 0.18;
  const curve = new Float32Array(2049);
  for (let i = 0; i < 2049; i++) { const x = i / 1024 - 1, a = Math.abs(x); curve[i] = Math.sign(x) * (a < 0.7 ? a : 0.7 + 0.27 * Math.tanh((a - 0.7) / 0.27)); }
  clip.curve = curve;
  master.connect(limiter).connect(trim).connect(clip).connect(destination);
  const channel = { master, music: gain(), ambience: gain(), effects: gain(), interface: gain() };
  for (const c of ['music', 'ambience', 'effects', 'interface'] as const) channel[c].connect(master);
  const send = (to: AudioNode, wet: number) => { const s = gain(wet), r = makeReverb(ac); s.connect(r).connect(to); return s; };
  return { channel, sends: { music: send(channel.music, 0.55), effects: send(channel.effects, 0.4), interface: send(channel.interface, 0.4) } };
}
export type Graph = ReturnType<typeof buildGraph>;
