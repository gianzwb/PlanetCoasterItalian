import type { NationId } from '@gd/shared';
import type { Ctx } from '../core/context.ts';

/* Nomi delle nazioni in italiano corretto: articolo, preposizioni articolate e accordo del verbo. */
const NO_ARTICLE = /^(San |Santa |Saint |Sant['’]|São |Trinidad|Antigua|Cuba|Israele|Haiti|Malta|Cipro|Monaco|Andorra|Singapore|Taiwan|Panama|Panamá|Gibuti|Capo Verde|Samoa|Tonga|Tuvalu|Vanuatu|Nauru|Kiribati|Palau|Timor|Hong Kong|Macao|El Salvador|Barbados|Dominica$|Grenada|Mauritius|Aruba|Curaçao|Porto Rico|Guam)/;
const MASC_A = /^(Canada|Kenya|Nicaragua|Botswana|Ruanda|Uganda|Venezuela|Guatemala|Sri Lanka|Ghana|Sudafrica|Burkina|Guyana|Myanmar|Bangladesh|Zambia|Lesotho)/;
const FEM = /^(Costa d['’]Avorio|Costa Rica|Corea|Repubblica|Città|Terra|Nuova|Papua|Guinea|Polinesia|Bosnia|Macedonia|Sierra|Groenlandia|Arabia|Cina|Danimarca)/;
const PLUR_M = /^(Stati |Paesi |Emirati |Territori )/;
const PLUR_F = /^(Filippine|Maldive|Seychelles|Bahamas|Figi|Isole |Comore|Mauritius|Antille)/;
const VOWEL = /^[aeiouàèéìòùAEIOUÀÈÉÌÒÙ]/;
const LO = /^(S[^aeiouh]|Z|Gn|Ps|X|Y)/;

type Prep = '' | 'di' | 'a' | 'da' | 'in' | 'su';
const TABLE: Record<Prep, Record<string, string>> = {
  '': { il: 'il ', lo: 'lo ', "l'": "l'", la: 'la ', i: 'i ', gli: 'gli ', le: 'le ', '-': '' },
  di: { il: 'del ', lo: 'dello ', "l'": "dell'", la: 'della ', i: 'dei ', gli: 'degli ', le: 'delle ', '-': 'di ' },
  a: { il: 'al ', lo: 'allo ', "l'": "all'", la: 'alla ', i: 'ai ', gli: 'agli ', le: 'alle ', '-': 'a ' },
  da: { il: 'dal ', lo: 'dallo ', "l'": "dall'", la: 'dalla ', i: 'dai ', gli: 'dagli ', le: 'dalle ', '-': 'da ' },
  in: { il: 'nel ', lo: 'nello ', "l'": "nell'", la: 'nella ', i: 'nei ', gli: 'negli ', le: 'nelle ', '-': 'a ' },
  su: { il: 'sul ', lo: 'sullo ', "l'": "sull'", la: 'sulla ', i: 'sui ', gli: 'sugli ', le: 'sulle ', '-': 'su ' },
};
export function article(name: string): string {
  if (PLUR_M.test(name)) return name.startsWith('Stati') || VOWEL.test(name) ? 'gli' : 'i';
  if (PLUR_F.test(name)) return 'le';
  if (NO_ARTICLE.test(name)) return '-';
  if (VOWEL.test(name)) return "l'";
  if (FEM.test(name)) return 'la';
  if (MASC_A.test(name) || !/a$/.test(name.split(' ')[0]!)) return LO.test(name) ? 'lo' : 'il';
  return 'la';
}
export const isPlural = (name: string): boolean => ['i', 'gli', 'le'].includes(article(name));
/** "la Francia", "degli Stati Uniti", "a Cuba"… */
export const withArticle = (name: string, prep: Prep = ''): string => TABLE[prep][article(name)]! + name;
export const capital = (s: string): string => s.charAt(0).toUpperCase() + s.slice(1);

/** Testi con nazione: `N.di('FRA')` → "della Francia". */
export class Names {
  private ctx: Ctx;
  constructor(ctx: Ctx) { this.ctx = ctx; }
  bare(n: NationId): string { return this.ctx.world.nations.get(n)?.name ?? n; }
  the(n: NationId): string { return withArticle(this.bare(n)); }
  The(n: NationId): string { return capital(this.the(n)); }
  A(n: NationId): string { return capital(this.a(n)); }
  di(n: NationId): string { return withArticle(this.bare(n), 'di'); }
  a(n: NationId): string { return withArticle(this.bare(n), 'a'); }
  da(n: NationId): string { return withArticle(this.bare(n), 'da'); }
  in(n: NationId): string { return withArticle(this.bare(n), 'in'); }
  su(n: NationId): string { return withArticle(this.bare(n), 'su'); }
  con(n: NationId): string { return `con ${this.the(n)}`; }
  verb(n: NationId, singular: string, plural: string): string { return isPlural(this.bare(n)) ? plural : singular; }
  list(ns: readonly NationId[], prep: Prep = ''): string {
    const a = ns.map((n) => withArticle(this.bare(n), prep));
    return a.length < 2 ? (a[0] ?? '') : `${a.slice(0, -1).join(', ')} e ${a[a.length - 1]}`;
  }
  place(p: string): string { return this.ctx.world.provinces.get(p)?.cityName ?? p; }
}
