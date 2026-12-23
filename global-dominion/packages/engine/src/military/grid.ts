import type { LngLat } from '@gd/shared';

const KM_PER_DEG = 111.2;
/** Griglia spaziale di 1°×1° a liste concatenate: ricostruita in poche decine di microsecondi. */
export class PointGrid<T extends { pos: LngLat }> {
  items: readonly T[] = [];
  private head = new Int32Array(360 * 180).fill(-1);
  private next = new Int32Array(1024);
  private used: number[] = [];

  build(items: readonly T[]): void {
    for (const c of this.used) this.head[c] = -1;
    this.used.length = 0;
    this.items = items;
    if (this.next.length < items.length) this.next = new Int32Array(items.length * 2);
    for (let i = items.length - 1; i >= 0; i--) { // all'indietro: le liste risultano in ordine crescente
      const p = items[i]!.pos, c = this.cell(p[0], p[1]), h = this.head[c]!;
      if (h === -1) this.used.push(c);
      this.next[i] = h; this.head[c] = i;
    }
  }
  private cell(lng: number, lat: number): number {
    const x = ((Math.floor(lng) + 180) % 360 + 360) % 360, y = Math.min(179, Math.max(0, Math.floor(lat) + 90));
    return y * 360 + x;
  }
  /** Visita gli elementi nelle celle che toccano il cerchio (superinsieme: il chiamante verifica la distanza esatta). */
  each(lng: number, lat: number, km: number, visit: (a: T, i: number) => void): void {
    const dLat = km / KM_PER_DEG, y0 = Math.max(0, Math.floor(lat - dLat) + 90), y1 = Math.min(179, Math.floor(lat + dLat) + 90);
    const top = Math.min(89, Math.abs(lat) + dLat), dLng = Math.min(180, dLat / Math.max(0.02, Math.cos((top * Math.PI) / 180)));
    const x0 = Math.floor(lng - dLng), x1 = Math.min(x0 + 359, Math.floor(lng + dLng));
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      for (let i = this.head[y * 360 + ((x + 180) % 360 + 360) % 360]!; i !== -1; i = this.next[i]!) visit(this.items[i]!, i);
    }
  }
}
