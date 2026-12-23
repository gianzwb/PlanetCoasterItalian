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
  page.setDefaultTimeout(30000);
  const errors = [], navs = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(`eccezione: ${e.message}`));
  page.on('requestfailed', (r) => r.failure()?.errorText !== 'net::ERR_ABORTED' && errors.push(`richiesta fallita: ${r.url()}`));
  page.on('request', (r) => /^https?:/.test(r.url()) && !r.url().startsWith(site.url) && !r.url().endsWith('/favicon.ico') && errors.push(`richiesta esterna: ${r.url()}`));
  await page.goto(site.url);
  await page.waitForFunction(() => window.__gd?.getState().phase === 'menu', null, { timeout: 20000 });
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) { navs.push(page.url()); if (navs.length > 1) console.log('  navigazione', page.url()); } });
  page.on('request', (r) => r.isNavigationRequest() && navs.length && console.log('  richiesta di navigazione', r.url()));
  page.on('crash', () => { errors.push('pagina bloccata'); console.log('  PAGINA BLOCCATA'); });
  const t = (id) => page.getByTestId(id);
  const state = (f, arg) => page.evaluate(([src, a]) => new Function('s', 'a', `return (${src})(s, a)`)(window.__gd.getState(), a), [f.toString(), arg]);
  const until = (f, arg, timeout = 15000) => page.waitForFunction(([src, a]) => new Function('s', 'a', `return (${src})(s, a)`)(window.__gd.getState(), a), [f.toString(), arg], { timeout }).then(() => true, () => false);
  const press = (l) => (mobile ? l.tap() : l.click());
  return { name, page, errors, navs, t, state, until, press };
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
  check('mappa: clic sulla capitale apre la città', await until((s) => s.selectedCityId === 'ITA-01-c1', null, 5000), await state((s) => s.selectedCityId ?? s.selectedProvinceId ?? `armate ${s.selectedArmyIds}`));
  await page.evaluate(() => window.__gd.getState().selectCity('ITA-01-c1'));
  await page.getByRole('tab', { name: 'Costruisci' }).click();
  await page.locator('[data-testid^="build-"]:not([disabled])').first().click();
  check('costruzione avviata', await until((s) => !!s.cities['ITA-01-c1'].construction));
  await page.getByRole('tab', { name: 'Mobilita' }).click();
  await t('produce-infantry').click();
  check('produzione avviata', await until((s) => s.cities['ITA-01-c1'].production?.unit === 'infantry'));
  await t('nav-research').click();
  let tech = null;
  for (const tab of await t('panel').getByRole('tab').all()) {
    await tab.click();
    const free = page.locator('[data-testid^="research-"][aria-label$=": Disponibile"]').first();
    if (await free.count()) { tech = await free.getAttribute('data-testid'); await free.click(); break; }
  }
  if (tech) await t('research-start').click();
  check('ricerca avviata', await until((s) => s.me.research.length > 0, null, 5000), tech ?? '');
  await t('nav-market').click();
  const food = await state((s) => s.me.resources.food);
  await t('market-row-food').click(); await t('market-tab-buy').click(); await t('market-amount').fill('200'); await t('market-buy').click();
  check('acquisto in borsa', await until((s, f) => s.me.resources.food >= f + 199, food, 5000));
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
  await fog(g, 'guerra');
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


const pointer = (g, c) => g.page.evaluate((c) => { const m = window.__gdMap, q = m.project(c), r = m.getContainer().getBoundingClientRect(); return [q.x + r.left, q.y + r.top]; }, c);
const view = async (g, center, zoom) => { await g.page.evaluate(([c, z]) => { window.__gdMap.jumpTo({ center: c, zoom: z }); }, [center, zoom]); await g.page.waitForTimeout(1200); };
const tap = async (g, c) => { const [x, y] = await pointer(g, c); await g.page.mouse.click(x, y); await g.page.waitForTimeout(500); };
const km = (a, b) => { const r = Math.PI / 180, h = Math.sin((b[1] - a[1]) * r / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin((b[0] - a[0]) * r / 2) ** 2; return 12742 * Math.asin(Math.sqrt(h)); };
const pixel = async (g, c) => { const [x, y] = await pointer(g, c); const png = await g.page.screenshot({ clip: { x: x - 2, y: y - 2, width: 5, height: 5 } }); return g.page.evaluate(async (b) => { const i = new Image(); i.src = `data:image/png;base64,${b}`; await i.decode(); const k = document.createElement('canvas'); k.width = k.height = 5; const x = k.getContext('2d'); x.drawImage(i, 0, 0); const d = x.getImageData(0, 0, 5, 5).data; const s = [0, 0, 0]; for (let j = 0; j < 100; j += 4) for (let q = 0; q < 3; q++) s[q] += d[j + q] / 25; return s.map(Math.round); }, png.toString('base64')); };

/** Province, città e modalità della mappa. */
async function mappa() {
  const g = await open('mappa', { width: 1440, height: 900 }), { page, t, state, until } = g;
  check('mappa: nuova partita', await newGame(g, 'ital', 'ITA'));
  await page.waitForTimeout(2500);
  const w = await state((s) => ({ p: s.world.provinces.length, rural: s.world.provinces.filter((p) => !p.cityIds.length).length, c: s.world.cities.length, multi: s.world.provinces.filter((p) => p.cityIds.length > 1).length }));
  check('province e città sono entità distinte, con province rurali', w.rural > 200 && w.multi > 50 && w.c > 1000, JSON.stringify(w));
  await view(g, [11.5, 44.3], 5.2);
  const city = await state((s) => { const c = s.world.cities.find((x) => x.name === 'Firenze'); return { id: c.id, pos: c.pos, p: c.provinceId }; });
  let [x, y] = await pointer(g, city.pos);
  await page.mouse.move(x + 9, y + 6); await page.waitForTimeout(700);
  check('suggerimento sulla città', (await t('tooltip').textContent().catch(() => ''))?.includes('Firenze'));
  await page.mouse.click(x + 9, y + 6);
  check('città selezionabile a zoom intermedio, anche non centrandola', await until((s, id) => s.selectedCityId === id, city.id, 4000), await state((s) => `${s.selectedCityId} ${s.selectedArmyIds}`));
  await page.screenshot({ path: `${out}mappa-citta.png` });
  await page.mouse.click(x + 60, y + 14); await page.waitForTimeout(400);
  check('fuori dalla città si seleziona la provincia', await until((s) => !!s.selectedProvinceId && !s.selectedCityId, null, 4000));
  await page.screenshot({ path: `${out}mappa-provincia.png` });
  await page.evaluate(() => window.__gd.getState().clearSelection());
  await view(g, [11, 45], 4.6);
  const at = [[12.9, 43.2], [4.4, 46.4]], before = [await pixel(g, at[0]), await pixel(g, at[1])];
  await page.screenshot({ path: `${out}mappa-politica.png` });
  const own = await state((s) => JSON.stringify(Object.values(s.provinces).map((p) => p.owner)));
  await t('map-style').click();
  await page.waitForTimeout(700);
  const after = [await pixel(g, at[0]), await pixel(g, at[1])];
  await page.screenshot({ path: `${out}mappa-strategica.png` });
  const diff = (a, b) => Math.hypot(...a.map((v, i) => v - b[i]));
  check('modalità strategica: colori cambiati, dati no', await state((s) => s.mapStyle === 'strategic') && diff(before[1], after[1]) > 12 && own === await state((s) => JSON.stringify(Object.values(s.provinces).map((p) => p.owner))), JSON.stringify([before, after]));
  check('strategica: proprio verde, neutrale blu', after[0][1] > after[0][2] + 8 && after[1][2] >= after[1][0] + 4, JSON.stringify(after));
  await page.evaluate(() => window.__gd.getState().setStrategicColors({ neutral: '#a020a0' })); await page.waitForTimeout(600);
  check('colori strategici configurabili', diff(await pixel(g, at[1]), after[1]) > 12);
  await page.evaluate(() => window.__gd.getState().setStrategicColors(null));
  await t('map-style').click(); await page.waitForTimeout(700);
  check('ritorno alla modalità politica identica', diff(await pixel(g, at[1]), before[1]) < 6);
  check('mappa: console pulita', g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
}
/** Chi è riconosciuto sta entro la vista; chi è solo un contatto sta entro la vista o un radar. */
async function fog(g, when, expected = 0) {
  const seen = await g.state((s) => {
    const all = Object.values(s.armies), me = s.playerNationId;
    const radar = all.filter((a) => a.owner === me && a.radar > 0).map((a) => [...a.pos, a.radar]);
    for (const c of s.world.cities) if (s.provinces[c.provinceId].owner === me) { const b = s.cities[c.id].buildings; radar.push([...c.pos, Math.max(b.air_base ? 160 + 40 * b.air_base : 0, b.naval_base ? 80 + 20 * b.naval_base : 0)]); }
    return { f: all.filter((a) => a.owner !== me && a.intel !== 'stale').map((a) => ({ p: a.pos, full: a.intel === 'full', ago: s.tick - a.seenTick, id: `${a.owner} ${a.domain} ${a.intel}${a.airborne ? ' in volo' : ''} visto ${s.tick - a.seenTick} tick fa` })), stale: all.filter((a) => a.intel === 'stale').length, v: s.vision, radar };
  });
  const within = (list, p, slack) => list.some((c) => km([c[0], c[1]], p) <= c[2] + slack);
  // un contatto appena perso resta segnato per 30 minuti (15 tick), con l'ora dell'ultima osservazione
  const loose = seen.f.filter((a) => !(a.ago > 0 && a.ago <= 16 && !a.full) && !within(seen.v, a.p, 15) && (a.full || !within(seen.radar, a.p, 15)));
  check(`nebbia (${when}): unità altrui visibili solo entro vista e radar`, loose.length === 0 && seen.f.length >= expected, `${seen.f.length} viste, ${loose.length} senza copertura, ${seen.stale} avvistamenti non aggiornati${loose.length ? `; ${JSON.stringify(loose)}` : ''}`);
}
/** Movimento libero, rotte a tappe, nebbia di guerra. */
async function mobilita() {
  const g = await open('mobilita', { width: 1440, height: 900 }), { page, t, state, until } = g;
  check('mobilità: nuova partita', await newGame(g, 'ital', 'ITA'));
  await page.waitForTimeout(2000);
  const id = await state((s) => Object.values(s.armies).filter((a) => a.owner === 'ITA' && a.domain === 'land').sort((p, q) => Math.hypot(p.pos[0] - 12.48, p.pos[1] - 41.9) - Math.hypot(q.pos[0] - 12.48, q.pos[1] - 41.9))[0].id);
  // coordinata qualunque in campagna
  await page.evaluate((i) => window.__gd.getState().selectArmies([i]), id);
  await view(g, [12.2, 42.6], 7);
  const spot = [12.98, 42.62];
  await t('order-move').click(); await tap(g, spot);
  check('ordine verso una coordinata intermedia', await until((s, i) => !!s.armies[i].motion, id, 5000));
  const aim = await state((s, i) => s.armies[i].motion?.points.at(-1), id);
  await t('speed-8').click();
  check('arriva sul punto esatto, non su una città', await until((s, i) => !s.armies[i].motion, id, 60000), `${(km(aim ?? [0, 0], await state((s, i) => s.armies[i].pos, id))).toFixed(1)} km dalla meta; ${(km(spot, await state((s, i) => s.armies[i].pos, id))).toFixed(1)} km dal clic`);
  check('scarto dal punto toccato sotto i 6 km', km(spot, await state((s, i) => s.armies[i].pos, id)) < 6);
  await t('speed-0').click();
  // terreno: la velocità cambia lungo la marcia (strada, collina, montagna); mete irraggiungibili rifiutate con il motivo
  const ask = (pos) => page.evaluate(([i, pos]) => window.__gd.getState().query({ type: 'previewMove', armyIds: [i], target: { pos }, attack: false }), [id, pos]);
  const ice = await ask([-30, 75]);
  check('percorsi: meta irraggiungibile rifiutata con spiegazione', !ice.ok && ice.error?.length > 20, ice.error);
  await page.evaluate((i) => window.__gd.getState().command({ type: 'move', armyIds: [i], target: { pos: [13.57, 42.47] } }), id);
  await until((s, i) => !!s.armies[i].motion, id, 5000);
  const v = await state((s, i) => { const m = s.armies[i].motion; return m.speeds ?? [m.speed]; }, id);
  check('percorsi: sul Gran Sasso si rallenta rispetto alla strada', Math.min(...v) < Math.max(...v) * 0.6, `fra ${Math.round(Math.min(...v))} e ${Math.round(Math.max(...v))} km/h`);
  await page.evaluate((i) => window.__gd.getState().command({ type: 'stop', armyIds: [i] }), id);
  // rotta: tre tappe, trascinamento, riordino, salvataggio, avvio, pausa, ripresa
  await view(g, [11.7, 43.8], 6.6);
  await t('order-route').click();
  for (const c of [[12.4, 43.1], [11.0, 43.45], [11.3, 44.35]]) await tap(g, c);
  check('rotta con tre tappe e percorso calcolato', await until((s) => s.draft?.points.length === 3 && s.draft.preview?.ok, null, 6000));
  const [x, y] = await pointer(g, [11.0, 43.45]);
  await page.mouse.move(x, y); await page.mouse.down(); await page.mouse.move(x + 25, y - 10, { steps: 6 }); await page.mouse.up(); await page.waitForTimeout(500);
  check('tappa spostata trascinandola', await state((s) => s.draft.points.length === 3 && Math.abs(s.draft.points[1].pos[0] - 11.0) > 0.05));
  await page.screenshot({ path: `${out}rotta-editor.png` });
  await page.evaluate(() => window.__gd.getState().command({ type: 'saveRoute', name: 'Prova', points: window.__gd.getState().draft.points, loop: false }));
  check('rotta salvata', await until((s) => s.savedRoutes.some((r) => r.name === 'Prova'), null, 4000));
  await t('route-start').click();
  check('rotta avviata', await until((s, i) => s.armies[i].route?.status === 'active' && !!s.armies[i].motion, id, 5000));
  await page.evaluate((i) => window.__gd.getState().command({ type: 'routeControl', armyIds: [i], action: 'pause' }), id);
  check('rotta in pausa', await until((s, i) => s.armies[i].route?.status === 'paused' && !s.armies[i].motion, id, 4000));
  await page.evaluate((i) => window.__gd.getState().command({ type: 'routeControl', armyIds: [i], action: 'resume' }), id);
  await t('speed-8').click();
  check('le tappe si susseguono da sole', await until((s, i) => (s.armies[i].route?.next ?? 9) >= 2, id, 60000));
  check('rotta completata', await until((s, i) => !s.armies[i].route, id, 60000), `${(km([11.3, 44.35], await state((s, i) => s.armies[i].pos, id))).toFixed(1)} km dall’ultima tappa`);
  await t('speed-0').click();
  await fog(g, 'pace');
  check('mobilità: console pulita', g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
}
/** Ricognizione: l'avvistamento nasce dai sensori e, finita la missione, resta come ultima posizione nota. */
async function ricognizione() {
  const g = await open('ricognizione', { width: 1280, height: 720 }), { page, state, until } = g;
  check('ricognizione: nuova partita', await newGame(g, 'ital', 'ITA'));
  const near = (s) => Object.values(s.armies).filter((a) => a.owner !== 'ITA' && Math.hypot(a.pos[0] - 16.37, a.pos[1] - 48.2) < 1.2);
  check('prima del volo Vienna non è osservata', (await state(near)).length === 0);
  const id = await state((s) => Object.values(s.armies).find((a) => a.owner === 'ITA' && a.domain === 'air' && ['fighter', 'multirole'].includes(a.leadUnit)).id);
  const war = await page.evaluate(() => window.__gd.getState().command({ type: 'declareWar', target: 'AUT' }));
  const go = await page.evaluate((i) => window.__gd.getState().command({ type: 'patrol', armyIds: [i], pos: [16.0, 47.9], radiusKm: 50 }), id);
  await page.evaluate(() => { const s = window.__gd.getState(); s.selectArmies([]); s.setSpeed(4); });
  await view(g, [15, 47.2], 6);
  check('volo di ricognizione su Vienna', war.ok && go.ok, JSON.stringify([war, go]));
  check('in volo i sensori rivelano le unità austriache', await until((s) => Object.values(s.armies).some((a) => a.owner === 'AUT' && a.intel !== 'stale'), null, 60000));
  await page.evaluate(() => window.__gd.getState().setSpeed(0)); await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}ricognizione-1.png` });
  await fog(g, 'ricognizione', 1);
  await page.evaluate((i) => { const s = window.__gd.getState(); s.command({ type: 'returnToBase', armyIds: [i] }); s.setSpeed(8); }, id);
  check('usciti dal raggio restano solo come ultimo avvistamento', await until((s) => { const a = Object.values(s.armies).filter((x) => x.owner === 'AUT' && Math.hypot(x.pos[0] - 16.37, x.pos[1] - 48.2) < 1.2); return a.length > 0 && a.every((x) => x.intel === 'stale' && x.seenTick < s.tick); }, null, 60000));
  await page.evaluate(() => window.__gd.getState().setSpeed(0)); await page.waitForTimeout(600);
  await page.screenshot({ path: `${out}ricognizione-2.png` });
  check('ricognizione: console pulita', g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
}
/** Volo: preparazione, crociera plausibile, rientro e rifornimento. */
async function volo() {
  const g = await open('volo', { width: 1280, height: 720 }), { page, t, state, until } = g;
  check('volo: nuova partita', await newGame(g, 'ital', 'ITA'));
  const id = await state((s) => Object.values(s.armies).find((a) => a.owner === 'ITA' && a.domain === 'air' && ['fighter', 'multirole'].includes(a.leadUnit)).id);
  await page.evaluate((i) => window.__gd.getState().selectArmies([i]), id);
  const far = await page.evaluate((i) => window.__gd.getState().query({ type: 'previewMove', armyIds: [i], target: { provinceId: 'BRA-01' }, attack: true }), id);
  check('missione impossibile rifiutata con spiegazione', !far.ok && /km|raggio/.test(far.error), far.error);
  await view(g, [10, 42], 5.4);
  await t('order-patrol').click(); await tap(g, [7.6, 41.6]);
  if (await t('dialog-ok').count()) await t('dialog-ok').click();
  await page.evaluate(() => window.__gd.getState().setSpeed(4));
  check('preparazione a terra e poi decollo', await until((s, i) => s.armies[i].airborne, id, 30000), await state((s) => `tick ${s.tick}`));
  const log = [];
  for (let i = 0; i < 40; i++) { log.push(await state((s, i) => { const a = s.armies[i], m = a.motion; return { t: s.tick, p: a.pos, h: a.heading, v: m?.speeds?.[0] ?? m?.speed ?? 0, f: a.air.fuel, ph: a.air.phase }; }, id)); await page.waitForTimeout(250); }
  await page.screenshot({ path: `${out}volo.png` });
  const top = Math.max(...log.map((l) => l.v));
  check('velocità di volo plausibile', top > 350 && top < 1000, `massima osservata ${Math.round(top)} km/h`);
  const low = Math.min(...log.map((l) => l.f));
  check('consumo di carburante', low < log[0].f - 0.1, `${log[0].f.toFixed(2)} → ${low.toFixed(2)}`);
  await page.evaluate(() => window.__gd.getState().setSpeed(8));
  check('rientro automatico e rifornimento', await until((s, i) => s.armies[i].air.phase === 'refuelling', id, 60000), await state((s, i) => `carburante ${s.armies[i].air.fuel.toFixed(2)}`, id));
  check('poi è di nuovo pronto', await until((s, i) => s.armies[i].air.fuel > 0.9, id, 60000));
  check('volo: console pulita', g.errors.length === 0, g.errors.slice(0, 3).join(' | '));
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

const jobs = { desktop, mappa, mobilita, volo, ricognizione, telefono: () => phone('telefono', { width: 390, height: 844 }, 'JPN', 'giap'), piccolo: () => phone('piccolo', { width: 360, height: 740 }, 'BRA', 'bras'), orizzontale: () => phone('orizzontale', { width: 844, height: 390 }, 'EGY', 'egi') };
const only = process.argv.slice(2);
await Promise.all(Object.entries(jobs).filter(([k]) => !only.length || only.includes(k)).map(([k, f]) => f().catch((e) => check(`${k}: completato`, false, process.env.TRACE ? e.stack : e.message.split('\n')[0]))));
await browser.close(); site.close();
console.log(`\n${results.filter(Boolean).length}/${results.length} verifiche superate`);
process.exit(results.every(Boolean) ? 0 : 1);
