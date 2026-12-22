import type { LngLat } from '@gd/shared';

type Kind = 'explosion' | 'shell' | 'capture' | 'spawn';
interface Effect { kind: Kind; pos: LngLat; start: number; ms: number; seed: number }
const list: Effect[] = [];
const DURATION: Record<Kind, number> = { explosion: 1400, shell: 1000, capture: 1800, spawn: 1200 };

export function addEffect(kind: Kind, pos: LngLat, delay = 0): void {
  if (list.length > 60) list.shift();
  list.push({ kind, pos, start: performance.now() + delay, ms: DURATION[kind], seed: list.length * 7.13 + pos[0] });
}
export const hasEffects = (): boolean => list.length > 0;
const rnd = (s: number) => { const v = Math.sin(s * 127.1) * 43758.5453; return v - Math.floor(v); };

export function drawEffects(g: CanvasRenderingContext2D, now: number, scale: number, project: (p: LngLat) => { x: number; y: number }): void {
  for (let i = list.length - 1; i >= 0; i--) {
    const e = list[i]!, t = (now - e.start) / e.ms;
    if (t >= 1) { list.splice(i, 1); continue; }
    if (t < 0) continue;
    const { x, y } = project(e.pos);
    if (e.kind === 'capture' || e.kind === 'spawn') {
      g.strokeStyle = e.kind === 'capture' ? `rgba(240,196,92,${1 - t})` : `rgba(150,220,160,${1 - t})`;
      g.lineWidth = 3 * (1 - t) + 0.5;
      g.beginPath(); g.ellipse(x, y, (12 + 46 * t) * scale, (12 + 46 * t) * scale * 0.6, 0, 0, Math.PI * 2); g.stroke();
      continue;
    }
    const n = e.kind === 'explosion' ? 9 : 4, spread = (e.kind === 'explosion' ? 26 : 14) * scale;
    for (let k = 0; k < n; k++) {
      const a = rnd(e.seed + k) * Math.PI * 2, d = rnd(e.seed + k * 3.7) * spread, delay = rnd(e.seed + k * 1.9) * 0.35;
      const u = (t - delay) / (1 - delay);
      if (u <= 0) continue;
      const px = x + Math.cos(a) * d, py = y + Math.sin(a) * d * 0.6 - u * 10 * scale, r = (3 + 10 * Math.sqrt(u)) * scale;
      const grad = g.createRadialGradient(px, py, 0, px, py, r);
      if (u < 0.35) { grad.addColorStop(0, `rgba(255,244,200,${1 - u})`); grad.addColorStop(0.5, `rgba(255,160,50,${0.85 - u})`); grad.addColorStop(1, 'rgba(200,60,20,0)'); }
      else { grad.addColorStop(0, `rgba(60,56,52,${0.55 * (1 - u)})`); grad.addColorStop(1, 'rgba(40,38,36,0)'); }
      g.fillStyle = grad;
      g.beginPath(); g.arc(px, py, r, 0, Math.PI * 2); g.fill();
    }
  }
}
