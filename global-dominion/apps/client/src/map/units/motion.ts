import { haversineKm, type LngLat } from '@gd/shared';

interface Track { lng: number; lat: number; heading: number; at: number; viewAt: number; off: LngLat; offAt: number; trail: LngLat[]; trailAt: number; moving: boolean }
const DECAY = 260; // ms per riassorbire lo scarto fra previsione e nuovo aggiornamento
const wrap180 = (d: number): number => ((((d + 180) % 360) + 360) % 360) - 180;

/**
 * Rende continuo il moto disegnato: tra un aggiornamento del motore e l'altro la posizione è prevista;
 * quando arriva quella vera lo scarto si riassorbe in un attimo e la prua ruota gradualmente, senza scatti.
 */
export class MotionSmoother {
  private readonly tracks = new Map<string, Track>();
  apply(id: string, pos: LngLat, heading: number, now: number, viewAt: number, moving: boolean): { pos: LngLat; heading: number; trail: LngLat[] } {
    let t = this.tracks.get(id);
    if (!t) {
      t = { lng: pos[0], lat: pos[1], heading, at: now, viewAt, off: [0, 0], offAt: now, trail: [], trailAt: 0, moving };
      this.tracks.set(id, t);
      return { pos, heading, trail: t.trail };
    }
    if (t.viewAt !== viewAt || t.moving !== moving) {
      // scarto piccolo: si raccorda; grande (caricamento, trasferimento): si salta
      const dx = wrap180(t.lng - pos[0]), dy = t.lat - pos[1];
      t.off = haversineKm([t.lng, t.lat], pos) < 90 ? [dx, dy] : [0, 0];
      t.offAt = now; t.viewAt = viewAt; t.moving = moving;
    }
    const k = Math.max(0, 1 - (now - t.offAt) / DECAY), e = k * k;
    t.lng = wrap180(pos[0] + t.off[0] * e); t.lat = pos[1] + t.off[1] * e;
    const dt = Math.min(200, now - t.at);
    t.heading = (t.heading + wrap180(heading - t.heading) * (1 - Math.exp(-dt / 170)) + 360) % 360;
    t.at = now;
    if (!moving) t.trail.length = 0;
    else if (now - t.trailAt > 90) {
      const last = t.trail[t.trail.length - 1];
      if (!last || last[0] !== t.lng || last[1] !== t.lat) { t.trail.push([t.lng, t.lat]); if (t.trail.length > 14) t.trail.shift(); }
      t.trailAt = now;
    }
    return { pos: [t.lng, t.lat], heading: t.heading, trail: t.trail };
  }
  /** Qualche raccordo è ancora in corso? (serve a ridisegnare anche in pausa) */
  settling(now: number): boolean { for (const t of this.tracks.values()) if (now - t.offAt < DECAY && (t.off[0] || t.off[1])) return true; return false; }
  prune(alive: Record<string, unknown>, now: number): void { if (this.tracks.size > 50) for (const [id, t] of this.tracks) if (!alive[id] || now - t.at > 20_000) this.tracks.delete(id); }
}
