import type { CanvasSource, Map as MlMap } from 'maplibre-gl';
import type { Geometry } from './geometry.ts';

/** Nebbia di guerra: velo su canvas in proiezione Mercatore, forato da territorio amico e cerchi di avvistamento. */
const TOP = 84, BOTTOM = -62;
const my = (lat: number) => .5 - Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)) / (2 * Math.PI);
const Y0 = my(TOP), Y1 = my(BOTTOM);
const VEIL = 'rgba(10,16,26,0.36)';

export class Fog {
  readonly canvas = document.createElement('canvas');
  private mask = document.createElement('canvas');
  private paths: (Path2D | undefined)[] = [];
  private spot: HTMLCanvasElement;
  private w: number; private h: number;
  private timer = 0; private last = 0; private key = '';
  private next: (() => void) | null = null;

  constructor(private map: MlMap, private geom: Geometry, small: boolean) {
    this.w = small ? 1024 : 2048; this.h = Math.round(this.w * (Y1 - Y0));
    for (const c of [this.canvas, this.mask]) { c.width = this.w; c.height = this.h; }
    this.spot = document.createElement('canvas'); this.spot.width = this.spot.height = 128;
    const g = this.spot.getContext('2d')!, r = g.createRadialGradient(64, 64, 0, 64, 64, 64);
    r.addColorStop(0, 'rgba(0,0,0,1)'); r.addColorStop(.8, 'rgba(0,0,0,.96)'); r.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = r; g.fillRect(0, 0, 128, 128);
    const c = this.canvas.getContext('2d')!; c.fillStyle = VEIL; c.fillRect(0, 0, this.w, this.h);
  }
  source() {
    return { type: 'canvas' as const, canvas: this.canvas, animate: false, coordinates: [[-180, TOP], [180, TOP], [180, BOTTOM], [-180, BOTTOM]] as [[number, number], [number, number], [number, number], [number, number]] };
  }
  private path(i: number): Path2D {
    let p = this.paths[i];
    if (!p) {
      p = new Path2D(); const k = this.w / 360, s = this.h / (Y1 - Y0);
      for (const poly of this.geom.polygons[i]!) for (const r of poly) {
        r.forEach(([x, y], n) => { const X = (x + 180) * k, Y = (my(y) - Y0) * s; if (n) p!.lineTo(X, Y); else p!.moveTo(X, Y); }); p.closePath();
      }
      this.paths[i] = p;
    }
    return p;
  }
  /** Ridisegna al più due volte al secondo, e solo se qualcosa è cambiato. */
  update(friendly: number[], vision: readonly (readonly [number, number, number])[]): void {
    const key = `${friendly.length}:${friendly[0]}:${friendly.at(-1)}|${vision.map((v) => `${v[0].toFixed(1)},${v[1].toFixed(1)},${Math.round(v[2] / 10)}`).join(';')}`;
    if (key === this.key) return;
    this.key = key;
    this.next = () => { this.next = null; this.last = performance.now(); this.draw(friendly, vision); };
    const wait = this.last + 450 - performance.now();
    if (wait <= 0) this.next(); else if (!this.timer) this.timer = window.setTimeout(() => { this.timer = 0; this.next?.(); }, wait);
  }
  private draw(friendly: number[], vision: readonly (readonly [number, number, number])[]): void {
    const m = this.mask.getContext('2d')!, { w, h } = this;
    m.clearRect(0, 0, w, h); m.fillStyle = '#000'; m.strokeStyle = 'rgba(0,0,0,.45)'; m.lineWidth = 3; m.lineJoin = 'round';
    for (const i of friendly) { const p = this.path(i); m.stroke(p); m.fill(p); }
    const s = h / (Y1 - Y0);
    for (const [lng, lat, km] of vision) {
      const r = (km / (111.32 * Math.max(.1, Math.cos((lat * Math.PI) / 180)))) * (w / 360) * 1.1;
      const x = ((((lng + 180) % 360) + 360) % 360) * (w / 360), y = (my(lat) - Y0) * s;
      for (const dx of x < r ? [0, w] : x > w - r ? [0, -w] : [0]) m.drawImage(this.spot, x + dx - r, y - r, r * 2, r * 2);
    }
    const g = this.canvas.getContext('2d')!;
    g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, w, h); g.fillStyle = VEIL; g.fillRect(0, 0, w, h);
    g.globalCompositeOperation = 'destination-out'; g.drawImage(this.mask, 0, 0); g.globalCompositeOperation = 'source-over';
    this.push();
  }
  /** Ricarica la texture una volta sola. */
  private push(): void {
    const s = this.map.getSource('fog') as CanvasSource | undefined;
    if (!s?.play) return;
    s.play(); this.map.once('render', () => s.pause()); this.map.triggerRepaint();
  }
  show(on: boolean): void { this.map.setLayoutProperty('fog', 'visibility', on ? 'visible' : 'none'); if (on) this.push(); }
  destroy(): void { clearTimeout(this.timer); }
}
