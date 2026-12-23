import type { LngLat } from '@gd/shared';
import { mapApi } from '../../map/mapApi.ts';

/*
 * La camera centra sull'intero schermo, ma pannelli e barre ne coprono una parte.
 * Gli elementi con data-cover="left|right|top|bottom" dichiarano quanto coprono: qui si centra nella parte libera.
 */
type Side = 'left' | 'right' | 'top' | 'bottom';
function free(): { w: number; h: number; dx: number; dy: number } {
  const W = innerWidth, H = innerHeight, c: Record<Side, number> = { left: 0, right: 0, top: 0, bottom: 0 };
  // offsetWidth/Height non risentono delle animazioni d'ingresso
  document.querySelectorAll<HTMLElement>('[data-cover]').forEach((e) => { const s = e.dataset.cover as Side; c[s] += s === 'left' || s === 'right' ? e.offsetWidth : e.offsetHeight; });
  if (W - c.left - c.right < 260) c.right = Math.max(0, W - c.left - 260);
  if (W - c.left - c.right < 140) c.left = c.right = 0;
  if (H - c.top - c.bottom < 90) c.top = c.bottom = 0;
  return { w: W - c.left - c.right, h: H - c.top - c.bottom, dx: (c.left - c.right) / 2, dy: (c.top - c.bottom) / 2 };
}
const R = Math.PI / 180, merc = (lat: number) => 0.5 - Math.log(Math.tan(Math.PI / 4 + (Math.max(-84, Math.min(84, lat)) * R) / 2)) / (2 * Math.PI), unmerc = (y: number) => (2 * Math.atan(Math.exp((0.5 - y) * 2 * Math.PI)) - Math.PI / 2) / R;
/** Aspetta che i pannelli appena aperti siano nel documento. */
const settled = (f: () => void) => { setTimeout(f, 60); };
const fly = (x: number, y: number, zoom: number, f: ReturnType<typeof free>) => { const px = 512 * 2 ** zoom; mapApi.flyTo([(x - f.dx / px) * 360 - 180, unmerc(Math.max(0.02, Math.min(0.98, y - f.dy / px)))], zoom); };

export function focusOn(pos: LngLat, zoom = 6): void { settled(() => fly((pos[0] + 180) / 360, merc(pos[1]), zoom, free())); }
export function focusBox([w, s, e, n]: [number, number, number, number]): void {
  settled(() => {
    const f = free(), top = merc(n), bot = merc(s), fw = Math.max(0.002, (e - w) / 360), fh = Math.max(0.002, bot - top);
    const zoom = Math.max(1.2, Math.min(6, Math.log2(Math.min((f.w * 0.86) / fw, (f.h * 0.86) / fh) / 512)));
    fly((w + e + 360) / 720, (top + bot) / 2, zoom, f);
  });
}
