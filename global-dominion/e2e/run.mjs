// Prova end-to-end sulla build statica: si gioca davvero, con clic su interfaccia e mappa.
// Uso: npm run build && npm run e2e        (Playwright è richiesto nell'ambiente: npm i -g playwright)
import { mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { serve } from './server.mjs';

const require = createRequire(import.meta.url);
let pw;
try { pw = require('playwright'); } catch { pw = createRequire(execSync('npm root -g').toString().trim() + '/')('playwright'); }
const out = new URL('./out/', import.meta.url).pathname;
mkdirSync(out, { recursive: true });
const site = await serve(new URL(`../apps/client/${process.env.DIST ?? 'dist'}`, import.meta.url).pathname);
const browser = await pw.chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const results = [];
const check = (name, ok, extra = '') => { results.push(ok); console.log(`${ok ? '✓' : '✗'} ${name}${extra ? ` — ${extra}` : ''}`); };

async function open(name, viewport, mobile = false) {
  const ctx = await browser.newContext({ viewport, hasTouch: mobile, isMobile: mobile, locale: 'it-IT' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`eccezione: ${e.message}`));
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && errors.push(`richiesta fallita: ${r.url()}`));
  page.on('request', (r) => /^https?:/.test(r.url()) && !r.url().startsWith(site.url) && !r.url().endsWith('/favicon.ico') && errors.push(`richiesta esterna: ${r.url()}`));
  await page.goto(site.url);
  await page.waitForFunction(() => window.__gd?.getState().phase === 'menu', null, { timeout: 20000 });
  const t = (id) => page.getByTestId(id);
  const state = (f, arg) => page.evaluate(([src, a]) => new Function('s', 'a', `return (${src})(s, a)`)(window.__gd.getState(), a), [f.toString(), arg]);
  const until = (f, arg, timeout = 15000) => page.waitForFunction(([src, a]) => new Function('s', 'a', `return (${src})(s, a)`)(window.__gd.getState(), a), [f.toString(), arg], { timeout }).then(() => true, () => false);
  const press = (l) => (mobile ? l.tap() : l.click());
  return { name, page, errors, t, state, until, press };
}
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);

async function newGame(g, search, iso) {
  await g.press(g.t('menu-new'));
  await g.t('nation-search').fill(search);
  await g.press(g.t(`nation-row-${iso}`));
  await g.press(g.t('nation-start'));
  return g.until((s, i) => s.phase === 'playing' && s.playerNationId === i, iso);
}

async function desktop() {
  const g = await open('desktop', { width: 1440, height: 900 });
  const { page, t, state, until } = g;
  check('desktop: nuova partita dal menu', await newGame(g, 'ital', 'ITA'));
  await page.waitForTimeout(4000);
  // la capitale è al centro della mappa: un clic sulla città la seleziona
  const box = await t('map').boundingBox();
  const cx = box.x + box.width / 2, cy = box.y + box.height / 2;
  await page.mouse.click(cx, cy);
  check('mappa: clic sulla capitale apre la provincia', await until((s) => s.selectedProvinceId === 'ITA-01' || s.selectedArmyIds.length > 0, null, 5000), await state((s) => s.selectedProvinceId ?? `armate ${s.selectedArmyIds}`));
  await page.evaluate(() => window.__gd.getState().selectProvince('ITA-01'));
  await page.getByRole('tab', { name: 'Costruisci' }).click();
  await page.locator('[data-testid^="build-"]:not([disabled])').first().click();
  check('costruzione avviata', await until((s) => !!s.provinces['ITA-01'].construction));
  await page.getByRole('tab', { name: 'Mobilita' }).click();
  await t('produce-infantry').click();
  check('produzione avviata', await until((s) => s.provinces['ITA-01'].production?.unit === 'infantry'));
  await t('nav-research').click();
  const tech = await page.evaluate(() => { const e = [...document.querySelectorAll('[data-testid^="research-"]:not([data-testid="research-start"])')].find((x) => /disponibile/i.test(x.getAttribute('aria-label') ?? x.title ?? '')); return e?.getAttribute('data-testid') ?? null; });
  await t(tech ?? 'research-unit:special_forces:1').click();
  if (await t('research-start').count()) await t('research-start').click();
  check('ricerca avviata', await until((s) => s.me.research.length > 0, null, 5000), tech ?? '');
  await t('nav-market').click();
  const food = await state((s) => s.me.resources.food);
  if (await t('market-row-food').count()) await t('market-row-food').click();
  await t('market-buy').first().click();
  if (await t('dialog-ok').count()) await t('dialog-ok').click();
  check('acquisto in borsa', await until((s, a) => Object.keys(s.me.resources).some((k) => k !== 'money' && s.me.resources[k] > a.f + 1) || s.me.resources.food > a.f, { f: food }, 5000));
  await page.screenshot({ path: `${out}desktop-borsa.png` });

  // ordine di attacco dalla mappa, con conferma della dichiarazione di guerra
  const army = await state((s) => {
    const mine = Object.values(s.armies).filter((x) => x.owner === 'ITA' && x.domain === 'land' && x.provinceId);
    const n = s.provinceById;
    return mine.sort((p, q) => q.size - p.size).find((x) => n[x.provinceId].center[1] > 44)?.id ?? mine[0].id;
  });
  await page.evaluate((id) => window.__gd.getState().selectArmies([id]), army);
  await t('order-attack').click();
  const target = await state((s) => { const p = s.world.provinces.find((x) => x.nationId === 'AUT' && x.adjacent.some((q) => q.startsWith('ITA'))); return { id: p.id, c: p.center }; });
  const pt = await locate(g, target.c);
  await page.mouse.move(pt.x, pt.y); await page.waitForTimeout(500);
  await page.mouse.click(pt.x, pt.y);
  await t('war-confirm').waitFor({ timeout: 5000 });
  await page.screenshot({ path: `${out}desktop-guerra.png` });
  await t('war-confirm').click();
  check('guerra dichiarata e attacco partito', await until((s, id) => s.relations['AUT|ITA']?.war && !!s.armies[id]?.motion, army));
  const before = await state((s, id) => s.armies[id].pos, army);
  await t('speed-8').click();
  check('il tempo scorre', await until((s) => s.tick > 60));
  check('l’armata si muove', await until((s, a) => !s.armies[a.id] || Math.hypot(s.armies[a.id].pos[0] - a.p[0], s.armies[a.id].pos[1] - a.p[1]) > 0.05, { id: army, p: before }));
  check('combattimento o conquista', await until((s) => s.battles.length > 0 || s.events.some((e) => ['battleStarted', 'provinceCaptured', 'battleEnded'].includes(e.type)), null, 60000), await state((s) => s.events.slice(-3).map((e) => e.title).join(' · ')));
  check('produzione completata', await until((s) => s.events.some((e) => e.type === 'unitProduced'), null, 60000));
  await page.screenshot({ path: `${out}desktop-battaglia.png` });
  await t('speed-0').click();
  await until((s) => s.speed === 0);

  // salvataggio, ricarica della pagina, ripresa
  await t('nav-more').click(); await t('nav-saves').click();
  await t('save-new').click();
  if (await t('dialog-ok').count()) await t('dialog-ok').click();
  await page.locator('[data-testid^="save-load-s"]').first().waitFor({ timeout: 8000 });
  const snap = await state((s) => ({ tick: s.tick, n: Object.values(s.armies).filter((a) => a.owner === 'ITA').length, m: Math.round(s.me.resources.money) }));
  await page.reload();
  await page.waitForFunction(() => window.__gd?.getState().phase === 'menu');
  await t('menu-load').click();
  await page.locator('[data-testid^="save-load-s"]').first().click();
  if (await t('dialog-ok').count()) await t('dialog-ok').click();
  await until((s) => s.phase === 'playing');
  const back = await state((s) => ({ tick: s.tick, n: Object.values(s.armies).filter((a) => a.owner === 'ITA').length, m: Math.round(s.me.resources.money) }));
  check('salva, ricarica la pagina e riprende identica', JSON.stringify(snap) === JSON.stringify(back), JSON.stringify(back));
  for (const p of ['diplomacy', 'cities', 'research', 'market']) { await t(`nav-${p}`).click(); await page.waitForTimeout(250); if (await overflow(page)) check(`desktop: pannello ${p} senza debordi`, false); }
  await t('nav-more').click(); await t('exit-menu').click();
  if (await t('dialog-ok').count()) await t('dialog-ok').click();
  check('esci al menu', await until((s) => s.phase === 'menu', null, 5000));
  check('desktop: console pulita', g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
}
/** Porta un punto geografico in vista e ne restituisce le coordinate a schermo. */
async function locate(g, lngLat) {
  const r = await g.page.evaluate(async (c) => { const f = window.__gdMap; if (!f) return null; f.jumpTo({ center: c, zoom: 6.2 }); await new Promise((k) => setTimeout(k, 1500)); const p = f.project(c); const b = f.getContainer().getBoundingClientRect(); return { x: p.x + b.left, y: p.y + b.top }; }, lngLat);
  if (!r) throw new Error('window.__gdMap assente');
  return r;
}

async function phone(name, viewport, iso, search) {
  const g = await open(name, viewport, true);
  check(`${name}: nuova partita`, await newGame(g, search, iso));
  await g.page.waitForTimeout(2500);
  let bad = [];
  if (await overflow(g.page)) bad.push('hud');
  for (const p of ['diplomacy', 'market', 'cities', 'research', 'more']) {
    await g.press(g.t(`nav-${p}`)); await g.page.waitForTimeout(400);
    if (await overflow(g.page)) bad.push(p);
    if (p !== 'more') await g.page.screenshot({ path: `${out}${name}-${p}.png` });
    if (await g.t('panel-close').count()) await g.press(g.t('panel-close').first());
  }
  check(`${name}: nessun debordo orizzontale`, bad.length === 0, bad.join());
  const small = await g.page.evaluate(() => [...document.querySelectorAll('nav button, [data-testid^="nav-"], [data-testid^="speed-"]')].filter((b) => { const r = b.getBoundingClientRect(); return r.width && (r.height < 40 || r.width < 40); }).map((b) => b.getAttribute('data-testid') ?? b.textContent));
  check(`${name}: bersagli tattili adeguati`, small.length === 0, small.join());
  check(`${name}: console pulita`, g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
}

const jobs = { desktop, telefono: () => phone('telefono', { width: 390, height: 844 }, 'JPN', 'giap'), piccolo: () => phone('piccolo', { width: 360, height: 740 }, 'BRA', 'bras'), orizzontale: () => phone('orizzontale', { width: 844, height: 390 }, 'EGY', 'egi') };
const only = process.argv.slice(2);
await Promise.all(Object.entries(jobs).filter(([k]) => !only.length || only.includes(k)).map(([k, f]) => f().catch((e) => check(`${k}: completato`, false, e.message.split('\n')[0]))));
await browser.close(); site.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} verifiche superate`);
process.exit(results.every(Boolean) ? 0 : 1);
