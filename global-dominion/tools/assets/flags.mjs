// Copia le bandiere ISO 3166-1 (4x3) da flag-icons (MIT) in apps/client/public/flags, ottimizzate con SVGO.
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { optimize } from 'svgo';
const src = fileURLToPath(new URL('./node_modules/flag-icons/flags/4x3/', import.meta.url));
const out = fileURLToPath(new URL('../../apps/client/public/flags/', import.meta.url));
mkdirSync(out, { recursive: true });
let n = 0, bytes = 0;
for (const f of readdirSync(src).filter((x) => /^[a-z]{2}\.svg$/.test(x))) {
  const raw = readFileSync(src + f, 'utf8');
  let best = raw;
  // gli stemmi molto dettagliati non servono sotto i 100 px: precisione ridotta a 1 decimale
  const big = raw.length > 20000;
  const r = optimize(raw, { multipass: true, floatPrecision: big ? 1 : 2, plugins: [{ name: 'preset-default' }, 'removeDimensions'] });
  if (r.data.length < best.length) best = r.data;
  writeFileSync(out + f, best); n++; bytes += best.length;
}
writeFileSync(out + 'LICENSE.txt', readFileSync(fileURLToPath(new URL('./node_modules/flag-icons/LICENSE', import.meta.url)), 'utf8') + '\n\nSource: https://github.com/lipis/flag-icons (4x3 set), optimised with SVGO.\n');
console.log(n, 'bandiere,', Math.round(bytes / 1024), 'KB');
