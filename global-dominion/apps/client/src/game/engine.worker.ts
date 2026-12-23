import { loadWorld, type ClientMessage, type HostMessage } from '@gd/shared';
import { GameSession } from '@gd/engine';

const post = (m: HostMessage) => (self as unknown as { postMessage(m: unknown): void }).postMessage(m);
let session: GameSession | null = null;
const pending: ClientMessage[] = [];

self.onmessage = async (e: MessageEvent<ClientMessage | { t: 'init'; worldUrl: string }>) => {
  const m = e.data;
  if (m.t !== 'init') { if (session) session.handle(m); else pending.push(m); return; }
  try {
    const world = await loadWorld(async (name) => {
      const res = await fetch(new URL(name, m.worldUrl));
      if (!res.ok) throw new Error(`Mappa non disponibile (${res.status})`);
      return res.json();
    });
    session = new GameSession({ world, send: post, now: () => Date.now() });
    post({ t: 'ready' });
    for (const p of pending.splice(0)) session.handle(p);
    setInterval(() => session!.pump(), 50);
  } catch (err) {
    post({ t: 'error', message: err instanceof Error ? err.message : String(err) });
  }
};
