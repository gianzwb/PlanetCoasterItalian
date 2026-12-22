import {
  RESOURCE_IDS, TRADABLE_IDS, relationKey, type NationId, type Proposal, type ResourceBundle, type TradableId, type TreatyType,
} from '@gd/shared';
import type { Ctx } from '../core/context.ts';
import { areAllied, coalitionOf, getRelation, isAtWar } from '../core/helpers.ts';
import { TREATY_NAME, joinError, reputation, strengthRatio } from './diplomacy.ts';
import { foesOf, bundleText, clamp, memory, pick, resourceName } from './memory.ts';
import { Names } from './text.ts';

/* ───────────── Testo delle proposte ───────────── */
export function proposalText(ctx: Ctx, p: Proposal): string {
  const N = new Names(ctx);
  switch (p.kind) {
    case 'peace': return pick(ctx, ['Questa guerra non giova a nessuno. Proponiamo un cessate il fuoco immediato, con i confini attuali.', 'È tempo di fermare le armi. Vi offriamo la pace alle posizioni attuali.', 'I nostri popoli hanno pagato abbastanza. Firmiamo la pace.']);
    case 'coalition': {
      const c = ctx.state.coalitions[p.coalitionId ?? ''];
      return c?.members.includes(p.from)
        ? pick(ctx, [`Vi invitiamo a entrare nella coalizione «${c.name}»: chi attacca uno, attacca tutti.`, `«${c.name}» ha bisogno di partner affidabili. Unitevi a noi.`])
        : `Chiediamo di entrare nella coalizione «${c?.name ?? ''}».`;
    }
    case 'trade': return `Proponiamo uno scambio per ${p.trade!.days} giorni: ogni giorno ${bundleText(p.trade!.give) || 'nulla'} da parte nostra, ${bundleText(p.trade!.get) || 'nulla'} da parte vostra.`;
    default: {
      const t: Record<TreatyType, string[]> = {
        nonAggression: ['Un patto di non aggressione darebbe sicurezza a entrambi i confini.', 'Mettiamo per iscritto che le nostre armi non si incroceranno.'],
        rightOfWay: ['Chiediamo il reciproco diritto di passaggio per le nostre forze.', 'Apriamo strade e porti alle rispettive truppe in transito.'],
        intelSharing: ['Mettiamo in comune radar e ricognizione: vedremo più lontano insieme.', 'Proponiamo di condividere le informazioni militari.'],
        tradeAgreement: ['Un accordo commerciale farebbe crescere le entrate di tutti e due.', 'Abbassiamo i dazi: le nostre imprese ne hanno bisogno.'],
      };
      return `${pick(ctx, t[p.treaty!])}`.replace('{n}', N.bare(p.to));
    }
  }
}

/* ───────────── Valutazione dell'IA ───────────── */
/** Quanto vale un paniere per chi lo riceve o lo cede, in denaro: prezzi di borsa corretti dal bisogno. */
export function bundleValue(ctx: Ctx, n: NationId, b: ResourceBundle): number {
  const nat = ctx.state.nations[n]!, price = ctx.state.market.prices;
  let v = 0;
  for (const k of RESOURCE_IDS) {
    const q = b[k] ?? 0;
    if (!q) continue;
    const unit = k === 'money' ? 1 : k === 'manpower' ? 0.8 : price[k as TradableId];
    const net = nat.income[k] - nat.expenses[k], cover = net >= 0 ? 99 : nat.resources[k] / -net; // giorni di autonomia
    const need = k === 'money' ? 1 : cover < 4 ? 1.4 : nat.resources[k] < nat.capacity[k] * 0.15 ? 1.2 : nat.resources[k] > nat.capacity[k] * 0.7 ? 0.8 : 1;
    v += q * unit * need;
  }
  return v;
}
export interface Verdict { accept: boolean; score: number; text: string }
type Reason = [weight: number, text: string];
const strongest = (rs: Reason[], positive: boolean): string => {
  const own = rs.filter(([w]) => (positive ? w > 0 : w < 0)).sort((a, b) => Math.abs(b[0]) - Math.abs(a[0]));
  return own[0]?.[1] ?? '';
};
/** Giudizio di `p.to` sulla proposta, con la motivazione principale. Nessun numero casuale: la risposta è spiegabile. */
export function evaluateProposal(ctx: Ctx, p: Proposal): Verdict {
  const s = ctx.state, me = p.to, you = p.from, nat = s.nations[me]!, N = new Names(ctx), op = getRelation(s, me, you).opinion;
  const power = strengthRatio(ctx, you, me), rep = reputation(ctx, you), rs: Reason[] = [];
  const add = (w: number, t: string) => { if (w) rs.push([w, t]); };
  const foes = foesOf(s, me), common = foesOf(s, you).filter((x) => foes.includes(x));
  const done = (threshold: number, yes: string, no: string): Verdict => {
    const score = rs.reduce((a, [w]) => a + w, 0), accept = score >= threshold, why = strongest(rs, accept);
    return { accept, score, text: `${accept ? yes : no}${why ? ` ${why}` : ''}` };
  };
  if (p.kind === 'peace') {
    // stanchezza (durata, perdite, morale) contro ambizione (obiettivo non raggiunto, avanzata in corso, forze)
    const key = relationKey(me, you), m = memory(s), w = m.warScore[key] ?? {}, rec = m.wars[key], since = getRelation(s, me, you).sinceTick, who = nat.personality;
    const elapsed = (s.tick - since) / 720, still = (s.tick - (rec?.moved ?? since)) / 720, gained = w[me] ?? 0, lost = w[you] ?? 0, net = gained - lost, mine = rec?.side[me];
    const losses = mine ? clamp((nat.stats.unitsLost - mine.lost) / Math.max(4, mine.units), 0, 1) : 0, land = clamp(lost / Math.max(1, mine?.provinces ?? 6), 0, 1), done1 = net >= (mine?.goal ?? 3);
    add(-24, 'La guerra è appena cominciata e i nostri obiettivi restano aperti.');
    add(Math.min(40, elapsed * 3), 'La guerra dura da troppo tempo.');
    add(losses * 40, 'Abbiamo perso troppi uomini e mezzi.');
    add(clamp((60 - nat.morale) * 0.8, 0, 25), 'La popolazione chiede la fine dei combattimenti.');
    add(clamp((power - 1) * 22, -26, 35), power > 1 ? 'Riconosciamo la vostra superiorità militare.' : 'La nostra posizione sul campo è più forte della vostra.');
    if (net < 0) add(12 + land * 40, 'Abbiamo già perso troppo territorio.');
    else if (net > 0) add(done1 ? 45 : still < 2.5 ? -18 : 0, done1 ? 'Abbiamo ottenuto ciò per cui combattevamo.' : 'Stiamo avanzando: non è il momento di fermarsi.');
    add(elapsed >= 3 ? clamp((still - 2) * 7, 0, 30) : 0, 'Il fronte è fermo da giorni e nessuno sta vincendo.');
    add((foes.length - 1) * 12, 'Non possiamo combattere su troppi fronti.');
    add(nat.shortages.length * 8, 'Le nostre scorte sono allo stremo.');
    add({ aggressive: -10, balanced: 0, defensive: 10, trader: 10 }[who], who === 'aggressive' ? 'Non ci accontentiamo di così poco.' : 'Preferiamo la stabilità alle conquiste.');
    return done(10, 'Accettiamo la pace.', 'Respingiamo la vostra offerta di pace.');
  }
  const mates = [...(coalitionOf(s, me)?.members ?? [])].filter((x) => x !== me);
  const clash = Object.keys(s.nations).find((x) => isAtWar(s, x, you) && (mates.includes(x) || getRelation(s, x, me).opinion > 55));
  if (clash && p.kind !== 'trade') return { accept: false, score: -99, text: `Siete in guerra ${N.con(clash)}, un Paese a noi vicino: non possiamo firmare.` };
  add(op, op > 0 ? 'I rapporti tra i nostri Paesi sono buoni.' : 'Tra i nostri Paesi c’è troppa diffidenza.');
  add(rep * 0.7, 'La vostra parola vale poco dopo le ultime aggressioni.');
  add(Math.min(30, common.length * 15), common[0] ? `Abbiamo un nemico comune: ${N.the(common[0])}.` : '');
  if (p.kind === 'treaty') {
    const per = nat.personality;
    if (p.treaty === 'nonAggression') {
      add(power > 1.4 ? Math.min(25, (power - 1) * 12) : 0, 'Un vicino della vostra forza è meglio averlo in pace.');
      add(per === 'aggressive' ? -18 : per === 'defensive' ? 16 : 8, per === 'aggressive' ? 'Non intendiamo legarci le mani.' : 'La sicurezza dei confini è la nostra priorità.');
      return done(5, 'Firmiamo il patto di non aggressione.', 'Niente patto di non aggressione, per ora.');
    }
    if (p.treaty === 'rightOfWay') {
      add(power > 2 ? -10 : 0, 'Le vostre truppe sul nostro territorio sarebbero un rischio.');
      return done(28, 'Le vostre forze possono attraversare il nostro territorio.', 'Non apriamo il territorio alle vostre truppe.');
    }
    if (p.treaty === 'intelSharing') {
      add(per === 'defensive' ? 6 : 0, 'Vedere lontano è la nostra miglior difesa.');
      return done(45, 'Da oggi condividiamo le informazioni militari.', 'Le nostre informazioni restano riservate.');
    }
    add(per === 'trader' ? 22 : 10, 'Il commercio conviene a tutti e due.');
    return done(5, 'Accettiamo l’accordo commerciale.', 'Non è il momento di un accordo commerciale.');
  }
  if (p.kind === 'coalition') {
    const c = s.coalitions[p.coalitionId ?? ''], err = joinError(ctx, c, c?.members.includes(you) ? me : you);
    if (err) return { accept: false, score: -99, text: err };
    if (c!.members.includes(you)) {
      const worst = Math.min(...c!.members.map((x) => getRelation(s, me, x).opinion));
      add(worst < 0 ? worst : 0, 'Con alcuni membri della coalizione i rapporti sono pessimi.');
    }
    const wars = foesOf(s, you).filter((x) => !foes.includes(x));
    add(-14 * wars.length, wars[0] ? `Non vogliamo essere trascinati nella vostra guerra ${N.con(wars[0])}.` : '');
    add(power > 1.5 ? 10 : 0, 'La vostra protezione ci è utile.');
    add(foes.length && !common.length ? 8 : 0, 'Da soli siamo troppo esposti.');
    return done(48, 'La coalizione ha il nostro sostegno.', 'Per ora non entriamo in una coalizione insieme.');
  }
  const t = p.trade!, get = bundleValue(ctx, me, t.give), pay = bundleValue(ctx, me, t.get);
  if (op < -45) return { accept: false, score: -99, text: 'Con voi non facciamo affari.' };
  for (const k of RESOURCE_IDS) {
    const q = t.get[k] ?? 0, net = nat.income[k] - nat.expenses[k];
    if (q && nat.resources[k] + Math.min(0, net - q) * Math.min(t.days, 4) < 0) return { accept: false, score: -99, text: `Non possiamo garantire ${q} ${resourceName(k)} al giorno.` };
  }
  const ratio = pay <= 0 ? 9 : get / pay, wanted = 1.04 - clamp(op, -40, 80) * 0.0025;
  return ratio >= wanted
    ? { accept: true, score: ratio, text: 'Affare fatto: la prima consegna parte entro domani.' }
    : { accept: false, score: ratio, text: ratio < wanted * 0.6 ? 'La vostra offerta è molto lontana da ciò che chiedete.' : 'Ci siamo quasi, ma serve qualcosa in più da parte vostra.' };
}

/* ───────────── Risposte ai messaggi del giocatore ───────────── */
type Topic = 'peace' | 'alliance' | 'trade' | 'threat' | 'insult' | 'help' | 'thanks' | 'greeting' | 'passage' | 'pact' | 'other';
const TOPICS: [Topic, RegExp][] = [
  ['insult', /\b(idiot|stupid|incapac|vigliacc|codard|buffon|ridicol|feccia|patetic)/i],
  ['peace', /\b(pace|tregua|cessate|armistizio|fine della guerra|resa|arrend)/i],
  ['threat', /\b(ultimatum|minacc|invader|attaccher|distrugger|pagheret|conseguenze|ritirat|schiaccer|guerra)/i],
  ['pact', /\b(non aggressione|patto|confin)/i],
  ['passage', /\b(passaggio|transit|attraversa)/i],
  ['alliance', /\b(allean|alleat|coalizion|insieme contro|unir)/i],
  ['trade', /\b(commerc|scambi|vend|compra|petrolio|cibo|material|elettronic|terre rare|risorse|denaro|affar)/i],
  ['help', /\b(aiut|sostegno|supporto|rinforz|soccors)/i],
  ['thanks', /\b(grazie|riconoscent|ringrazi)/i],
  ['greeting', /\b(ciao|salve|buongiorno|buonasera|saluti|salut)/i],
];
export const topicOf = (text: string): Topic => TOPICS.find(([, re]) => re.test(text))?.[0] ?? 'other';

/** Prepara la risposta di una nazione IA: dipende da argomento, guerra in corso, opinione, forze e indole. */
export function queueReply(ctx: Ctx, human: NationId, ai: NationId, text: string): void {
  const s = ctx.state, m = memory(s);
  if (m.replies.some((r) => r.from === ai && r.to === human)) return; // una risposta alla volta
  m.replies.push({ from: ai, to: human, text: replyText(ctx, human, ai, topicOf(text)), tick: s.tick + 15 + Math.floor(ctx.rng() * 45) });
}
export function replyText(ctx: Ctx, human: NationId, ai: NationId, topic: Topic): string {
  const s = ctx.state, N = new Names(ctx), op = getRelation(s, human, ai).opinion, war = isAtWar(s, human, ai), ally = areAllied(s, human, ai);
  const power = strengthRatio(ctx, human, ai), foes = foesOf(s, ai), me = N.the(ai), you = N.bare(human), one = (...a: string[]) => pick(ctx, a);
  const mood = op >= 35 ? 'warm' : op <= -25 ? 'cold' : 'neutral';
  const spare = TRADABLE_IDS.filter((r) => s.nations[ai]!.resources[r] > s.nations[ai]!.capacity[r] * 0.55), want = TRADABLE_IDS.filter((r) => s.nations[ai]!.resources[r] < s.nations[ai]!.capacity[r] * 0.12);
  if (topic === 'insult') { // le offese pesano
    const r = s.relations[relationKey(human, ai)]; if (r) r.opinion = Math.max(-100, r.opinion - 4);
    return one('Prendiamo nota del tono. Non ne guadagnerete nulla.', 'Un governo serio non scrive così. La conversazione finisce qui.', 'Le parole passano, le conseguenze restano.');
  }
  if (war) {
    if (topic === 'peace') {
      const v = evaluateProposal(ctx, { id: '', from: human, to: ai, kind: 'peace', message: '', tick: s.tick, expiresTick: s.tick });
      return v.accept ? one('Se presentate un’offerta di pace formale, la firmeremo.', 'Siamo pronti a trattare: inviate la proposta attraverso i canali ufficiali.') : `Una pace adesso? ${v.text}`;
    }
    if (topic === 'threat') return power > 1.6 ? one('Le vostre minacce non cambieranno la nostra decisione di resistere.', 'Difenderemo ogni città, casa per casa.') : one('Venite pure: vi stiamo aspettando.', 'Contate le vostre perdite prima di minacciarci.');
    return one('Finché le armi parlano, non c’è altro da discutere.', `${N.The(ai)} ${N.verb(ai, 'tratta', 'trattano')} solo di pace con chi ${N.verb(ai, 'la', 'li')} combatte.`, 'Prima fermate le vostre truppe, poi parleremo.');
  }
  switch (topic) {
    case 'peace': return foes.length ? one(`La pace? Ditelo ${N.a(foes[0]!)}.`, `Con voi non siamo in guerra. Con ${N.the(foes[0]!)}, purtroppo, sì.`) : one('Tra noi la pace c’è già. Teniamocela stretta.', 'Condividiamo l’auspicio: nessuno di noi ha interesse in un conflitto.');
    case 'threat': {
      const r = s.relations[relationKey(human, ai)]; if (r) r.opinion = Math.max(-100, r.opinion - 3);
      return power > 2.2 ? one('Non cerchiamo lo scontro. Diteci che cosa volete davvero.', 'Abbiamo capito il messaggio. C’è ancora spazio per la diplomazia.') : one('Siamo in grado di difenderci. Pensateci bene.', `${N.The(ai)} non ${N.verb(ai, 'accetta', 'accettano')} ultimatum.`, 'Ogni vostro movimento ai confini sarà osservato.');
    }
    case 'pact': return mood === 'cold' ? one('Un patto si firma con chi ispira fiducia. Non è il vostro caso, oggi.', 'Prima vorremmo vedere gesti concreti.') : one('Una proposta formale di patto troverebbe ascolto.', 'Mettete il patto per iscritto e lo esamineremo con favore.');
    case 'passage': return mood === 'warm' ? one('Per voi le nostre strade possono aprirsi: inviate la richiesta.', 'Il transito si può concordare tra amici.') : one('Truppe straniere sul nostro suolo? Non ci sono le condizioni.', 'Il passaggio militare richiede una fiducia che va ancora costruita.');
    case 'alliance':
      if (ally) return one('Siamo già al vostro fianco. Diteci dove serve.', 'La coalizione regge: pensiamo a vincere.');
      if (coalitionOf(s, ai)) return one(`Abbiamo già i nostri alleati in «${coalitionOf(s, ai)!.name}».`, 'La nostra coalizione ci basta, per ora.');
      return mood === 'warm' ? one('Un’alleanza è possibile. Fondate una coalizione e invitateci.', `${N.The(ai)} e ${N.the(human)} insieme? L’idea ci piace.`) : mood === 'cold' ? one('Un’alleanza con voi è fuori discussione.', 'Chiedetelo a qualcuno con la memoria più corta.') : one('Prima costruiamo fiducia: un patto o un accordo commerciale sarebbero un buon inizio.', 'È presto per parlare di alleanze.');
    case 'trade': {
      if (mood === 'cold') return one('I nostri mercati per voi restano chiusi.', 'Con questi rapporti, nessuna azienda firmerebbe.');
      const a = spare[0] ? `Abbiamo ${resourceName(spare[0])} da cedere` : 'Non abbiamo grandi eccedenze', b = want[0] ? `${spare[0] ? ' e' : ', ma'} cerchiamo ${resourceName(want[0])}` : '';
      return `${a}${b}. ${one('Fateci una proposta di scambio.', 'Mandate i numeri e valuteremo.')}`;
    }
    case 'help': return ally || mood === 'warm' ? one('Faremo il possibile. Se vi mancano risorse, proponeteci uno scambio.', 'Non vi lasceremo soli.') : one('Abbiamo già i nostri problemi.', 'La solidarietà si costruisce nel tempo.');
    case 'thanks': return mood === 'cold' ? one('Non fateci l’abitudine.', 'Prendiamo atto.') : one('È stato un piacere.', 'Contate su di noi.', 'Tra buoni vicini non serve ringraziare.');
    case 'greeting': return mood === 'warm' ? one(`Un saluto cordiale da parte nostra, ${you}.`, 'Sempre un piacere sentirvi. Che cosa possiamo fare per voi?') : mood === 'cold' ? one('Siate brevi.', 'Vi ascoltiamo, ma non a lungo.') : one('Buongiorno. Di che cosa volete parlare?', 'Vi ascoltiamo.');
    default: return mood === 'warm' ? one('Riceviamo e apprezziamo. Restiamo in contatto.', 'Ne parleremo in consiglio dei ministri con spirito favorevole.') : mood === 'cold' ? one('Abbiamo letto. Non abbiamo nulla da aggiungere.', `Per ora ${me} non ${N.verb(ai, 'intende', 'intendono')} rispondere nel merito.`) : one('Messaggio ricevuto. Se avete una proposta concreta, inviatela.', 'Ne prendiamo nota. Preferiamo i fatti alle parole.');
  }
}
