// Copia i font OFL (woff2, latin + latin-ext) in apps/client/public/fonts.
import { copyFileSync, mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
const nm = fileURLToPath(new URL('./node_modules/@fontsource/', import.meta.url));
const out = fileURLToPath(new URL('../../apps/client/public/fonts/', import.meta.url));
mkdirSync(out, { recursive: true });
const italics = [['old-standard-tt', 400, 'italic'], ['old-standard-tt', 400, 'normal'], ['old-standard-tt', 700, 'normal']]; // solo per il giornale
for (const [fam, w, st] of italics) copyFileSync(`${nm}${fam}/files/${fam}-latin-${w}-${st}.woff2`, `${out}${fam}-${w}-${st}.woff2`);
copyFileSync(`${nm}old-standard-tt/LICENSE`, `${out}old-standard-tt-OFL.txt`);
for (const [fam, weights] of [['barlow', [400, 500, 600]], ['barlow-condensed', [500, 600, 700]]]) {
  for (const w of weights) for (const s of ['latin', 'latin-ext']) copyFileSync(`${nm}${fam}/files/${fam}-${s}-${w}-normal.woff2`, `${out}${fam}-${s}-${w}.woff2`);
  copyFileSync(`${nm}${fam}/LICENSE`, `${out}${fam}-OFL.txt`);
}
