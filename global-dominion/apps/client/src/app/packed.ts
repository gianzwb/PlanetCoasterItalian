/**
 * Variante impacchettata (npm run build:packed) per hosting che limitano il numero di file:
 * tessere raggruppate 4×4 e bandiere in un solo file. Le richieste alle tessere vengono servite dai pacchetti.
 */
type Chunk = Record<string, string>; // "x/y" → base64
const base = document.baseURI;
const chunks = new Map<string, Promise<Chunk | null>>();
const nativeFetch = window.fetch.bind(window);
const MAX_CHUNKS = 24;

function chunk(z: number, x: number, y: number): Promise<Chunk | null> {
  const key = `${z}-${x >> 2}-${y >> 2}`;
  let c = chunks.get(key);
  if (c) chunks.delete(key); // riordina: usato di recente
  else c = nativeFetch(new URL(`t/${key}.json`, base)).then((r) => (r.ok ? (r.json() as Promise<Chunk>) : null)).catch(() => { chunks.delete(key); return null; });
  chunks.set(key, c);
  if (chunks.size > MAX_CHUNKS) chunks.delete(chunks.keys().next().value!);
  return c;
}
let glyphs: Promise<Chunk> | null = null;
function decode(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64), bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
export async function installPackedAssets(): Promise<void> {
  window.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const glyph = /\/world\/fonts\/([^/]+)\/([\d-]+)\.pbf$/.exec(url);
    if (glyph) {
      glyphs ??= nativeFetch(new URL('glyphs.json', base)).then((r) => r.json() as Promise<Chunk>);
      const b = (await glyphs)[`${decodeURIComponent(glyph[1]!)}/${glyph[2]}`];
      return b ? new Response(decode(b), { headers: { 'content-type': 'application/x-protobuf' } }) : new Response(null, { status: 404 });
    }
    const m = /\/tiles\/(\d+)\/(\d+)\/(\d+)\.webp$/.exec(url);
    if (!m) return nativeFetch(input, init);
    const [z, x, y] = [Number(m[1]), Number(m[2]), Number(m[3])];
    const b64 = (await chunk(z, x, y))?.[`${x}/${y}`];
    if (init?.signal?.aborted) throw new DOMException('Annullata', 'AbortError');
    if (!b64) return new Response(null, { status: 404 });
    return new Response(decode(b64), { headers: { 'content-type': 'image/webp' } });
  };
  const res = await nativeFetch(new URL('flags.json', base));
  if (res.ok) for (const [iso, svg] of Object.entries((await res.json()) as Record<string, string>)) flagData.set(iso, URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' })));
}
const flagData = new Map<string, string>();
/** Indirizzo della bandiera: file normale oppure dal pacchetto. */
export const flagUrl = (iso2: string): string => flagData.get(iso2) ?? new URL(`flags/${iso2}.svg`, base).href;
