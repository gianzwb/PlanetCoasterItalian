import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.geojson': 'application/json', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.pbf': 'application/x-protobuf' };
/** Server statico minimo, con la build in una sottocartella per verificare i percorsi relativi. */
export function serve(root, base = '/gioco/') {
  return new Promise((resolve) => {
    const s = createServer(async (req, res) => {
      const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
      if (path === '/favicon.ico') return res.writeHead(204).end();
      if (!path.startsWith(base)) return res.writeHead(404).end();
      const rel = normalize(path.slice(base.length) || 'index.html');
      if (rel.startsWith('..')) return res.writeHead(403).end();
      try { const b = await readFile(join(root, rel)); res.writeHead(200, { 'content-type': types[extname(rel)] ?? 'application/octet-stream' }).end(b); } catch { res.writeHead(404).end(); }
    }).listen(0, '127.0.0.1', () => resolve({ url: `http://127.0.0.1:${s.address().port}${base}`, close: () => s.close() }));
  });
}
