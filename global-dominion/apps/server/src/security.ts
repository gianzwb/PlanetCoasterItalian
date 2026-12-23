import { createHash, randomBytes } from 'node:crypto';

/** Il giocatore è anonimo: possiede ciò che ha creato con il suo gettone. Nel database finisce solo l'impronta. */
export const newToken = (): string => randomBytes(32).toString('hex');
export const isToken = (t: unknown): t is string => typeof t === 'string' && /^[0-9a-f]{64}$/.test(t);
export const playerOf = (token: string): string => createHash('sha256').update(token).digest('hex').slice(0, 40);

/** Secchiello di gettoni per chiave (indirizzo o connessione). */
export class RateLimiter {
  private buckets = new Map<string, { left: number; at: number }>();
  private capacity: number;
  private perSecond: number;
  constructor(capacity: number, perSecond: number) { this.capacity = capacity; this.perSecond = perSecond; }
  allow(key: string, now = Date.now(), cost = 1): boolean {
    const b = this.buckets.get(key) ?? { left: this.capacity, at: now };
    b.left = Math.min(this.capacity, b.left + ((now - b.at) / 1000) * this.perSecond);
    b.at = now;
    const ok = b.left >= cost;
    if (ok) b.left -= cost;
    this.buckets.set(key, b);
    return ok;
  }
  /** Dimentica le chiavi tornate piene. */
  sweep(now = Date.now()): void { for (const [k, b] of this.buckets) if (b.left + ((now - b.at) / 1000) * this.perSecond >= this.capacity) this.buckets.delete(k); }
}
