import type { LngLat } from './ids.ts';
const R = 6371;
const rad = Math.PI / 180;
export function haversineKm(a: LngLat, b: LngLat): number {
  const dLat = (b[1] - a[1]) * rad;
  const dLng = (b[0] - a[0]) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * rad) * Math.cos(b[1] * rad) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(s)));
}
export function lineKm(points: readonly LngLat[]): number {
  let km = 0;
  for (let i = 1; i < points.length; i++) km += haversineKm(points[i - 1]!, points[i]!);
  return km;
}
/** Direzione iniziale in gradi, 0 = nord, oraria. */
export function bearing(a: LngLat, b: LngLat): number {
  const dLng = (b[0] - a[0]) * rad;
  const y = Math.sin(dLng) * Math.cos(b[1] * rad);
  const x = Math.cos(a[1] * rad) * Math.sin(b[1] * rad) - Math.sin(a[1] * rad) * Math.cos(b[1] * rad) * Math.cos(dLng);
  return ((Math.atan2(y, x) / rad) + 360) % 360;
}
export const wrapLng = (lng: number): number => ((((lng + 180) % 360) + 360) % 360) - 180;
/** Interpolazione su un segmento, attraversando l'antimeridiano per la via breve. */
export function lerpLngLat(a: LngLat, b: LngLat, t: number): LngLat {
  let d = b[0] - a[0];
  if (d > 180) d -= 360;
  else if (d < -180) d += 360;
  return [wrapLng(a[0] + d * t), a[1] + (b[1] - a[1]) * t];
}
/** Punto e direzione dopo `km` lungo una spezzata. `index` = segmento raggiunto. */
export function alongLine(points: readonly LngLat[], km: number): { pos: LngLat; heading: number; index: number } {
  let left = km;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const seg = haversineKm(a, b);
    if (left <= seg || i === points.length - 1) {
      return { pos: seg === 0 ? b : lerpLngLat(a, b, Math.min(1, left / seg)), heading: bearing(a, b), index: i - 1 };
    }
    left -= seg;
  }
  return { pos: points[0] ?? [0, 0], heading: 0, index: 0 };
}
/** Punti intermedi di un arco di cerchio massimo. */
export function greatCircle(a: LngLat, b: LngLat, stepKm = 150): LngLat[] {
  const d = haversineKm(a, b);
  const n = Math.max(1, Math.ceil(d / stepKm));
  const ang = d / R;
  if (ang < 1e-9) return [a, b];
  const [l1, p1, l2, p2] = [a[0] * rad, a[1] * rad, b[0] * rad, b[1] * rad];
  const out: LngLat[] = [a];
  for (let i = 1; i < n; i++) {
    const f = i / n;
    const A = Math.sin((1 - f) * ang) / Math.sin(ang), B = Math.sin(f * ang) / Math.sin(ang);
    const x = A * Math.cos(p1) * Math.cos(l1) + B * Math.cos(p2) * Math.cos(l2);
    const y = A * Math.cos(p1) * Math.sin(l1) + B * Math.cos(p2) * Math.sin(l2);
    const z = A * Math.sin(p1) + B * Math.sin(p2);
    out.push([Math.atan2(y, x) / rad, Math.atan2(z, Math.hypot(x, y)) / rad]);
  }
  out.push(b);
  return out;
}
/** Come alongLine, ma con una velocità (km/h) per ogni segmento: posizione dopo `hours` ore. */
export function alongTimed(points: readonly LngLat[], speeds: readonly number[], hours: number): { pos: LngLat; heading: number; index: number } {
  let left = hours;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!, v = Math.max(0.1, speeds[i - 1] ?? speeds[speeds.length - 1] ?? 1), h = haversineKm(a, b) / v;
    if (left <= h || i === points.length - 1) return { pos: h === 0 ? b : lerpLngLat(a, b, Math.min(1, left / h)), heading: bearing(a, b), index: i - 1 };
    left -= h;
  }
  return { pos: points[0] ?? [0, 0], heading: 0, index: 0 };
}
