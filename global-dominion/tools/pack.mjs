// Trasforma apps/client/dist-packed-src  in dist-packed: poche centinaia di file invece di migliaia.
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
const src = new URL('../apps/client/dist-packed-src', import.meta.url).pathname, out = new URL('../apps/client/dist-packed', import.meta.url).pathname;
if (!existsSync(join(src, 'index.html'))) throw new Error('Eseguire prima la build');
rmSync(out, { recursive: true, force: true }); mkdirSync(join(out, 't'), { recursive: true });
cpSync(src, out, { recursive: true, filter: (f) => !/\/(tiles\/\d+|flags|world\/fonts)(\/|$)/.test(f.slice(src.length)) && !f.endsWith('.txt') });
for (const f of readdirSync(join(out, 'world/geo'))) if (f.endsWith('.geojson')) renameSync(join(out, 'world/geo', f), join(out, 'world/geo', f.replace('.geojson', '.json')));
const groups = new Map();
const tiles = join(src, 'world/tiles');
for (const z of readdirSync(tiles).filter((d) => /^\d+$/.test(d))) for (const x of readdirSync(join(tiles, z))) for (const f of readdirSync(join(tiles, z, x))) {
  const y = f.replace('.webp', ''), k = `${z}-${x >> 2}-${y >> 2}`;
  if (!groups.has(k)) groups.set(k, {});
  groups.get(k)[`${x}/${y}`] = readFileSync(join(tiles, z, x, f)).toString('base64');
}
for (const [k, v] of groups) writeFileSync(join(out, 't', `${k}.json`), JSON.stringify(v));
const glyphs = {}, fonts = join(src, 'world/fonts');
for (const f of readdirSync(fonts, { recursive: true })) if (f.endsWith('.pbf')) glyphs[f.replace('.pbf', '')] = readFileSync(join(fonts, f)).toString('base64');
writeFileSync(join(out, 'glyphs.json'), JSON.stringify(glyphs));
const world = JSON.parse(readFileSync(join(src, 'world/world.json'), 'utf8'));
writeFileSync(join(out, 'flags.json'), JSON.stringify(Object.fromEntries(world.nations.map((n) => [n.iso2, readFileSync(join(src, 'flags', `${n.iso2}.svg`), 'utf8')]))));
rmSync(src, { recursive: true });
let n = 0, bytes = 0;
for (const f of readdirSync(out, { recursive: true, withFileTypes: true })) if (f.isFile()) { n++; bytes += readFileSync(join(f.parentPath, f.name)).length; }
console.log(`dist-packed: ${n} file, ${(bytes / 1048576).toFixed(1)} MiB`);
