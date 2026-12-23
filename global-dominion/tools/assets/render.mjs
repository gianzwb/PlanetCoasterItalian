// Uso: node render.mjs <cards|sprites|preview> [id,id,…] [--n=campioni]
// cards   → apps/client/public/units/cards/<id>.webp        sprites → units/sprites.webp + sprites.json
// I singoli sprite resi restano in .cache/ così si può rifare solo un'unità.
import { createRequire } from 'node:module';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
const { chromium } = createRequire(import.meta.url)('playwright');
const here = fileURLToPath(new URL('.', import.meta.url)), pub = here + '../../apps/client/public/units/', cache = here + '.cache/';
for (const d of [pub + 'cards', cache]) mkdirSync(d, { recursive: true });
const args = process.argv.slice(2), mode = args[0], pick = args.find((a, i) => i > 0 && !a.startsWith('--'))?.split(','), nArg = Number(args.find((a) => a.startsWith('--n='))?.slice(4)) || null;
const js = (await build({ entryPoints: [here + 'src/page.js'], bundle: true, write: false, format: 'iife', logLevel: 'error' })).outputFiles[0].text;
const browser = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const open = async () => {
  const page = await browser.newPage(); page.on('pageerror', (e) => console.error('ERR', e.message)); page.on('console', (m) => { if (m.type() === 'error') console.error('console:', m.text().slice(0, 900)); });
  await page.setContent('<!doctype html><body></body>'); await page.addScriptTag({ content: js }); await page.waitForFunction('window.ready', null, { timeout: 60000 }); return page;
};
const first = await open(), all = await first.evaluate('ids'), ids = pick ?? all;
const pages = [first]; while (pages.length < Math.min(3, ids.length)) pages.push(await open());
const queue = [...ids];
await Promise.all(pages.map(async (page) => {
  for (let id; (id = queue.shift());) {
    const t = Date.now();
    if (mode === 'cards') writeFileSync(`${pub}cards/${id}.webp`, Buffer.from(await page.evaluate(([i, n]) => window.cardB64(i, n), [id, nArg ?? 160]), 'base64'));
    else if (mode === 'preview') writeFileSync(`${cache}${id}_big.webp`, Buffer.from(await page.evaluate(([i, n]) => window.cardB64(i, n, 0.92, 2), [id, nArg ?? 48]), 'base64'));
    else (await page.evaluate(([i, n]) => window.spritePng(i, n), [id, nArg ?? 64])).forEach((p, h) => writeFileSync(`${cache}${id}_${h}.png`, Buffer.from(p, 'base64')));
    console.log(id, await page.evaluate((i) => window.tris(i), id), 'tri', Date.now() - t, 'ms');
  }
}));
if (mode === 'sprites') {
  const cols = 24, units = {}, list = [];
  all.forEach((id, i) => {
    const x = (i % 3) * 8, y = Math.floor(i / 3); units[id] = [x, y];
    for (let h = 0; h < 8; h++) if (existsSync(`${cache}${id}_${h}.png`)) list.push({ x: x + h, y, png: readFileSync(`${cache}${id}_${h}.png`).toString('base64') });
  });
  writeFileSync(pub + 'sprites.webp', Buffer.from(await first.evaluate(([l, c, r]) => window.atlasB64(l, c, r, 0.9), [list, cols, Math.ceil(all.length / 3)]), 'base64'));
  writeFileSync(pub + 'sprites.json', JSON.stringify({ cell: 128, cols, units }));
}
await browser.close();
