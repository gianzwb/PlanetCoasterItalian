import { TECHS, TRADABLE_IDS, UNITS, tickToDay, type NationId, type NewsArticle, type ProvinceId, type UnitTypeId } from '@gd/shared';
import type { Ctx, EngineSystem } from '../core/context.ts';
import { emptyDay, isHuman, memory, notify, num, ownedProvinces, pick, resourceName } from './memory.ts';
import { Names, capital } from './text.ts';

const MAX_ARTICLES = 8, MAX_ISSUES = 20;
type Draft = NewsArticle & { weight: number };

/** Compone il giornale dai fatti registrati in giornata: nessun articolo senza un fatto alle spalle. */
export function writeIssue(ctx: Ctx): void {
  const s = ctx.state, m = memory(s), d = m.day, N = new Names(ctx), out: Draft[] = [];
  const tier = (n: NationId) => ctx.world.nations.get(n)?.tier ?? 5;
  const rank = (...ns: NationId[]) => ns.reduce((a, n) => a + (6 - tier(n)) + (isHuman(s, n) ? 5 : 0), 0);
  const put = (weight: number, category: NewsArticle['category'], title: string, body: string, nations: NationId[], provinceId?: ProvinceId) => { out.push({ weight, category, title: capital(title), body, nations, ...(provinceId ? { provinceId } : {}) }); };

  for (const w of d.wars) {
    const [A, B] = [w.a, w.b];
    put(30 + rank(A, B) + w.allies.length * 3, 'war', pick(ctx, [`${N.the(A)} in guerra ${N.con(B)}`, `Guerra tra ${N.the(A)} e ${N.the(B)}`, `${N.the(A)} ${N.verb(A, 'attacca', 'attaccano')} ${N.the(B)}`]),
      `${w.betrayal ? `Gli accordi firmati non sono bastati: ${N.the(A)} li ${N.verb(A, 'straccia', 'stracciano')} e ${N.verb(A, 'apre', 'aprono')} le ostilità.` : `L’annuncio è arrivato in giornata dal governo ${N.di(A)}.`}${w.allies.length ? ` Per obbligo di alleanza scendono in campo anche ${N.list(w.allies)}.` : ` ${N.The(B)} ${N.verb(B, 'affronta', 'affrontano')} per ora l’attacco senza alleati.`}`, [A, B, ...w.allies]);
  }
  for (const p of d.peaces) put(26 + rank(p.a, p.b), 'diplomacy', `Pace tra ${N.the(p.a)} e ${N.the(p.b)}`, 'Le armi tacciono. I confini restano quelli raggiunti sul campo e un patto di non aggressione vincola le due parti.', [p.a, p.b]);

  const fronts = new Map<string, { to: NationId; from: NationId; ps: ProvinceId[] }>();
  for (const c of d.captures) { const k = `${c.to}|${c.from}`, f = fronts.get(k) ?? { to: c.to, from: c.from, ps: [] }; f.ps.push(c.province); fronts.set(k, f); }
  for (const f of fronts.values()) {
    const ps = [...new Set(f.ps)].map((id) => ctx.world.province(id)).sort((a, b) => b.victoryPoints - a.victoryPoints), first = ps[0]!, cap = ps.find((p) => p.isCapital && p.nationId === f.from), strategic = ps.find((p) => p.strategic);
    const home = ps.every((p) => p.nationId === f.to), names = ps.slice(0, 3).map((p) => p.cityName), list = names.length > 1 ? `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}` : names[0]!;
    const left = ownedProvinces(s, f.from).length;
    put(18 + rank(f.to, f.from) + ps.length * 2 + (cap ? 14 : 0) + (strategic ? 5 : 0), 'war',
      cap ? `Cade ${cap.cityName}` : home ? `${N.the(f.to)} ${N.verb(f.to, 'riconquista', 'riconquistano')} ${first.cityName}` : ps.length > 1 ? `${N.the(f.to)} ${N.verb(f.to, 'avanza', 'avanzano')}: prese ${ps.length} province` : `${first.cityName} passa ${N.a(f.to)}`,
      `${ps.length > 1 ? `In un solo giorno le forze ${N.di(f.to)} hanno preso ${list}${ps.length > 3 ? ` e altre ${ps.length - 3} località` : ''}.` : `Le truppe ${N.di(f.to)} controllano ${first.cityName}${first.name !== first.cityName ? ` (${first.name})` : ''}, finora in mano ${N.a(f.from)}.`}${cap ? ' Il governo ha lasciato la capitale.' : ''}${strategic ? ` Cambia padrone anche un punto chiave: ${strategic.strategic}.` : ''}${left ? ` ${N.A(f.from)} ${left === 1 ? 'resta una sola provincia' : `restano ${left} province`}.` : ''}`, [f.to, f.from], first.id);
  }
  for (const x of d.defeats) put(28 + rank(x.nation) + (x.by ? rank(x.by) : 0), 'war', `${N.the(x.nation)} ${N.verb(x.nation, 'capitola', 'capitolano')}`, x.by ? `Non resta più alcuna provincia sotto il controllo del governo. L’occupazione è completata ${N.da(x.by)}.` : 'Il governo ha cessato di esistere.', x.by ? [x.nation, x.by] : [x.nation]);
  for (const u of d.uprisings) {
    const p = ctx.world.province(u.province);
    put(12 + rank(u.owner) + (u.freed ? 6 : 0), 'world', u.freed ? `${p.cityName} si solleva e caccia gli occupanti` : `Scontri a ${p.cityName}`, u.freed ? `${p.isCity ? 'La città, rimasta' : 'La zona, rimasta'} senza guarnigione, è tornata ${N.a(p.nationId)}.` : `La popolazione protesta contro il governo ${N.di(u.owner)}. Danni agli impianti, traffico bloccato.`, [u.owner], u.province);
  }

  // bollettino delle perdite: differenza dei contatori militari rispetto a ieri
  const losses = Object.keys(s.nations).map((n) => [n, s.nations[n]!.stats.unitsLost - (m.lossBase[n] ?? 0)] as const).filter(([, v]) => v > 0).sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1));
  if (losses.length) {
    const total = losses.reduce((a, [, v]) => a + v, 0);
    put(13 + Math.min(14, total / 3) + (losses.some(([n]) => isHuman(s, n)) ? 4 : 0), 'war', total === 1 ? 'Bollettino di guerra: un’unità perduta' : `Bollettino di guerra: ${num(total)} unità perdute`, `${losses.slice(0, 4).map(([n, v]) => `${N.bare(n)} ${num(v)}`).join(', ')}${losses.length > 4 ? `; altre ${losses.length - 4} nazioni contano perdite minori` : ''}.`, losses.slice(0, 4).map(([n]) => n));
  }

  const treaties = d.treaties.filter((t) => isHuman(s, t.a) || isHuman(s, t.b) || tier(t.a) + tier(t.b) <= 5).slice(0, 2), label: Record<string, string> = { nonAggression: 'patto di non aggressione', rightOfWay: 'diritto di passaggio', intelSharing: 'intesa tra i servizi segreti', tradeAgreement: 'accordo commerciale' };
  for (const t of treaties) put(8 + rank(t.a, t.b), 'diplomacy', `${label[t.type]} tra ${N.the(t.a)} e ${N.the(t.b)}`, t.type === 'tradeAgreement' ? 'Dazi ridotti e procedure comuni: entrambe le economie prevedono entrate più alte.' : 'La firma è avvenuta in giornata, l’intesa è già in vigore.', [t.a, t.b]);
  const leagues = new Map<string, { founded: boolean; joined: NationId[]; left: NationId[] }>();
  for (const c of d.coalitions) { const l = leagues.get(c.name) ?? { founded: false, joined: [], left: [] }; if (c.founded) l.founded = true; (c.joined ? l.joined : l.left).push(c.nation); leagues.set(c.name, l); }
  for (const [name, l] of leagues) if (l.founded || l.joined.length || l.left.length) {
    const ns = [...l.joined, ...l.left];
    put(12 + rank(...ns.slice(0, 2)), 'diplomacy', l.founded ? `Nasce «${name}»` : l.joined.length ? `«${name}» si allarga` : `Defezione in «${name}»`,
      `${l.joined.length ? `${l.founded ? 'Tra i fondatori' : 'Nuovi membri'}: ${N.list(l.joined)}.` : ''}${l.left.length ? `${l.joined.length ? ' ' : ''}Escono: ${N.list(l.left)}.` : ''}${l.founded ? ' I membri si impegnano alla difesa comune.' : ''}`, ns);
  }

  // riarmo: chi ha prodotto di più, con in evidenza i mezzi maggiori
  const byNation: Record<NationId, { n: number; top: UnitTypeId; value: number }> = {};
  for (const k of Object.keys(d.produced)) {
    const [n, t] = k.split('|') as [NationId, UnitTypeId], q = d.produced[k]!, value = UNITS[t].cost.money ?? 0, e = (byNation[n] ??= { n: 0, top: t, value });
    e.n += q; if (value > e.value) { e.top = t; e.value = value; }
  }
  const makers = Object.keys(byNation).sort((a, b) => byNation[b]!.n * 1000 + byNation[b]!.value - byNation[a]!.n * 1000 - byNation[a]!.value || (a < b ? -1 : 1)), lead = makers[0];
  if (lead && byNation[lead]!.n >= 2) {
    const e = byNation[lead]!, total = makers.reduce((a, n) => a + byNation[n]!.n, 0);
    put(7 + Math.min(6, e.n) + rank(lead) / 2, 'economy', `Riarmo: ${N.the(lead)} in testa con ${e.n} nuove unità`, `Il mezzo più impegnativo uscito dalle fabbriche è: ${UNITS[e.top].name.toLowerCase()}. Nel mondo sono entrate in servizio ${num(total)} unità${makers[1] ? `; seconda in classifica: ${N.bare(makers[1])}, con ${byNation[makers[1]]!.n}` : ''}.`, makers.slice(0, 2));
  }
  const science = d.research.filter((r) => (TECHS[r.tech]?.minDay ?? 0) >= 4).sort((a, b) => (TECHS[b.tech]!.minDay + rank(b.nation)) - (TECHS[a.tech]!.minDay + rank(a.nation)))[0];
  if (science) { const t = TECHS[science.tech]!; put(5 + rank(science.nation) + t.minDay / 4, 'science', `${N.the(science.nation)} ${N.verb(science.nation, 'completa', 'completano')} «${t.name}»`, t.description, [science.nation]); }

  // listini: solo se il movimento è reale
  const moves = TRADABLE_IDS.map((r) => [r, s.market.prices[r] / Math.max(0.001, m.dayOpen[r]) - 1] as const).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1])), [top, change] = moves[0]!;
  const pctOf = (x: number) => `${x > 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(1).replace('.', ',')}%`, quotes = moves.map(([r, c]) => `${resourceName(r)} ${s.market.prices[r].toFixed(2).replace('.', ',')} (${pctOf(c)})`).join(', ');
  if (Math.abs(change) >= 0.06 || out.length < 2) put(6 + Math.min(16, Math.abs(change) * 60), 'economy', Math.abs(change) < 0.02 ? 'Mercati calmi' : `${resourceName(top)}: ${pctOf(change)} in un giorno`, `Chiusura della borsa mondiale: ${quotes}.`, []);

  for (const w of d.world.slice().sort((a, b) => b.weight - a.weight).slice(0, 3)) put(5 + w.weight, w.category, w.nation ? `${N.bare(w.nation)}: ${w.title.charAt(0).toLowerCase()}${w.title.slice(1)}` : w.title, w.body, w.nation ? [w.nation] : [], w.province);

  out.sort((a, b) => b.weight - a.weight);
  const articles: NewsArticle[] = out.slice(0, MAX_ARTICLES).map(({ weight: _w, ...a }) => a);
  // il giornale esce a fine giornata: porta il numero del giorno appena concluso
  const day = tickToDay(s.tick - 1);
  s.news.push({ day, headline: articles[0]!.title, articles });
  if (s.news.length > MAX_ISSUES) s.news.splice(0, s.news.length - MAX_ISSUES);
  notify(ctx, s.humanNations, { type: 'newspaper', severity: 'info', title: articles[0]!.title, body: `Giorno ${day}: il giornale è in edicola.`, data: { day } });
  m.day = emptyDay();
  for (const r of TRADABLE_IDS) m.dayOpen[r] = s.market.prices[r];
  for (const n in s.nations) m.lossBase[n] = s.nations[n]!.stats.unitsLost;
}
export const newsSystem: EngineSystem = { id: 'news', daily: writeIssue };
