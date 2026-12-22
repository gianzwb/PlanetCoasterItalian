import type { ClientMessage, HostMessage } from '@gd/shared';

/** Trasporto verso il motore. Stesso protocollo per worker locale e server remoto. */
export interface GameHost {
  send(m: ClientMessage): void;
  onMessage(cb: (m: HostMessage) => void): void;
  close(): void;
}
export function createLocalHost(worldUrl: string): GameHost {
  const worker = new Worker(new URL('./engine.worker.ts', import.meta.url), { type: 'module', name: 'gd-engine' });
  let cb: (m: HostMessage) => void = () => {};
  worker.onmessage = (e: MessageEvent<HostMessage>) => cb(e.data);
  worker.onerror = (e) => cb({ t: 'error', message: e.message || 'Errore nel motore di gioco' });
  worker.postMessage({ t: 'init', worldUrl });
  return { send: (m) => worker.postMessage(m), onMessage: (f) => { cb = f; }, close: () => worker.terminate() };
}
/** Sessione persistente sul server (base per il multiplayer futuro). */
export function createRemoteHost(url: string): GameHost {
  const ws = new WebSocket(url);
  const queue: ClientMessage[] = [];
  let cb: (m: HostMessage) => void = () => {};
  ws.onopen = () => { for (const m of queue.splice(0)) ws.send(JSON.stringify(m)); };
  ws.onmessage = (e) => cb(JSON.parse(String(e.data)) as HostMessage);
  ws.onclose = () => cb({ t: 'error', message: 'Connessione al server interrotta.' });
  return {
    send: (m) => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); else queue.push(m); },
    onMessage: (f) => { cb = f; }, close: () => ws.close(),
  };
}
