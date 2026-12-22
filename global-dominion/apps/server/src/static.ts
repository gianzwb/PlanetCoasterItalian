import { readFile, stat } from 'node:fs/promises';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { extname, join, normalize, resolve, sep } from 'node:path';
import { gzip } from 'node:zlib';
import { promisify } from 'node:util';

const zip = promisify(gzip);
const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.geojson': 'application/geo+json', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.woff2': 'font/woff2', '.woff': 'font/woff', '.pbf': 'application/x-protobuf', '.ico': 'image/x-icon', '.map': 'application/json', '.txt': 'text/plain; charset=utf-8',
};
const TEXT = new Set(['.html', '.js', '.css', '.json', '.geojson', '.svg', '.map', '.txt']);
interface Entry { body: Buffer; gz: Buffer | null; mtime: number }

/** Serve la build del client. I file già letti restano in memoria: sono pochi e immutabili. */
export class StaticFiles {
  private cache = new Map<string, Entry>();
  private root: string;
  constructor(root: string) { this.root = resolve(root); }
  async handle(req: IncomingMessage, res: ServerResponse, pathname: string): Promise<boolean> {
    let rel: string;
    try { rel = decodeURIComponent(pathname); } catch { return false; }
    if (rel.includes('\0')) return false;
    let file = normalize(join(this.root, rel.endsWith('/') ? `${rel}index.html` : rel));
    if (file !== this.root && !file.startsWith(this.root + sep)) return false;
    let info = await stat(file).catch(() => null);
    if (!info?.isFile()) {
      if (extname(file)) return false; // file mancante; i percorsi senza estensione aprono l'app
      file = join(this.root, 'index.html');
      info = await stat(file).catch(() => null);
      if (!info?.isFile()) return false;
    }
    const ext = extname(file).toLowerCase(), etag = `W/"${info.size.toString(36)}-${Math.floor(info.mtimeMs).toString(36)}"`;
    res.setHeader('Content-Type', MIME[ext] ?? 'application/octet-stream');
    res.setHeader('ETag', etag);
    res.setHeader('Vary', 'Accept-Encoding');
    res.setHeader('Cache-Control', file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache');
    if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return true; }
    let e = this.cache.get(file);
    if (!e || e.mtime !== info.mtimeMs) {
      const body = await readFile(file);
      e = { body, gz: TEXT.has(ext) && body.length > 1024 ? await zip(body, { level: 6 }) : null, mtime: info.mtimeMs };
      this.cache.set(file, e);
    }
    const gz = e.gz && /\bgzip\b/.test(String(req.headers['accept-encoding'] ?? '')) ? e.gz : null;
    if (gz) res.setHeader('Content-Encoding', 'gzip');
    res.setHeader('Content-Length', (gz ?? e.body).length);
    res.writeHead(200);
    res.end(req.method === 'HEAD' ? undefined : gz ?? e.body);
    return true;
  }
}
