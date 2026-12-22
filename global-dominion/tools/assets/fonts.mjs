// Copia i font OFL (woff2, latin + latin-ext) in apps/client/public/fonts.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const nm = fileURLToPath(new URL('./node_modules/@fontsource/', import.meta.url));
const out = fileURLToPath(new URL('../../apps/client/public/fonts/', import.meta.url));
mkdirSync(out, { recursive: true });
for (const [fam, weights] of [['barlow', [400, 500, 600]], ['barlow-condensed', [500, 600, 700]]]) {
  for (const w of weights) for (const s of ['latin', 'latin-ext']) copyFileSync(`${nm}${fam}/files/${fam}-${s}-${w}-normal.woff2`, `${out}${fam}-${s}-${w}.woff2`);
  copyFileSync(`${nm}${fam}/LICENSE`, `${out}${fam}-OFL.txt`);
}
