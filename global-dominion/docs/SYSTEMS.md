# Economia, diplomazia, server, salvataggi e audio

Codice: `packages/engine/src/systems`, `packages/engine/src/ai/economy`, `packages/shared/src/catalog/{buildings,techs}.ts`, `apps/server`, `apps/client/src/{audio,game/saves.ts}`.

## Economia (`economy.ts`)
- **Potenziale di una provincia**: derivato dal mondo, mai salvato. Il denaro nazionale è `6,2 × √PIL` diviso per popolazione; le risorse dipendono da `cityTier`, risorsa principale e fascia della nazione.
- **Normalizzazione**: `SUPPLY` fissa quanta merce esiste nel mondo in rapporto al denaro. La mappa decide *chi* produce; il totale resta equilibrato con qualunque `world.json`.
- **Resa** = potenziale × morale × occupazione (45% iniziale, +1% al giorno fino a +25%) × infrastrutture × danni × difficoltà × ricerca.
- **Bilancio** aggiornato ogni ora (`income`/`expenses` sono al giorno). Uscite: mantenimento di unità ed edifici, scambi. Accordi commerciali: fino a +16% di entrate, prima della ricerca.
- **Carenze** (`shortages`): denaro, cibo e petrolio esauriti rallentano i cantieri e riducono il combattimento (`modifiers.combat`).

## Costruzione, produzione, ricerca
Un cantiere per provincia; coda di 5 unità per città. L'annullamento rimborsa il 90% della parte non svolta. La fanteria richiede l'ufficio reclutamento, i mezzi la base dell'esercito. Le tecnologie di unità nascono dai livelli in `units.ts`; quelle economiche (33) sono in `techs.ts` e agiscono tramite `MODIFIER_KEYS`.

## Borsa (`market.ts`)
`prezzo = base × shock × (scorta di equilibrio / scorta)^0,7`. L'ordine costa l'integrale della curva, quindi spezzarlo non conviene; commissione 4%. La scorta di equilibrio vale 1,3 giorni di produzione mondiale e il mercato vi ritorna del 22% al giorno. Eventi e guerre tra potenze applicano shock temporanei.

## Diplomazia (`diplomacy.ts`, `dialogue.ts`)
Relazioni −100…100, quattro trattati, coalizioni fino a 5 membri, proposte (scadono in 2 giorni), scambi giornalieri, messaggi con risposta. Attaccare trascina in guerra la coalizione del difensore e danneggia la reputazione; rompere un patto costa di più. `evaluateProposal` restituisce sempre il motivo della risposta.

### Come finiscono le guerre
`memory.wars` fotografa ogni guerra all'inizio: chi l'ha aperta, province, unità e **obiettivo** di ciascuno (una quota delle province nemiche secondo indole e forze; la resa totale solo per nazioni aggressive con relazioni sotto −60). Il giudizio sulla pace somma stanchezza (durata, perdite, morale, più fronti, carenze), rapporto di forze, territorio perso e obiettivo raggiunto; se il fronte è fermo da più di due giorni cresce la spinta alla pace bianca.
- Tra IA l'offerta parte quando entrambe firmerebbero (controllo ogni 3 ore, dopo almeno un giorno di guerra). Restano i confini del momento, con un patto di non aggressione e una tregua di 14 giorni.
- Al giocatore le offerte arrivano dopo almeno due giorni di guerra, non più di una ogni 2,5 giorni per nemico (4 dopo due rifiuti).
- **Protezione iniziale**: l'IA non dichiara guerra al giocatore prima del giorno 8 (facile), 5 (normale) o 4 (difficile), salvo relazioni pari o inferiori a −70 o se è stato lui ad aprire una guerra (`underGrace`).

## Società, eventi, giornale
Morale ogni 6 ore; sotto 32 una provincia può insorgere (e tornare al proprietario storico se senza guarnigione). La conquista dà bottino; perdere la capitale costa morale e la sposta. `events.ts` contiene 26 eventi con effetti reali; `news.ts` scrive ogni giorno un'edizione dai fatti accaduti (`DayLog`).

## IA economica e diplomatica (`ai/economy`)
- Ogni nazione decide ogni 4 ore, la diplomazia una volta al giorno; i turni sono scaglionati. Usa gli stessi comandi del giocatore.
- Quote di bilancio: ricerca 22%, edifici 33%, il resto alle forze armate (`finance.ts`).
- È l'unica a dichiarare guerra per le nazioni IA. Legge `state.ai[n].warTargets` e `wantUnits` dall'IA militare, con ripieghi se mancano.

## Memoria nei salvataggi
I dati privati stanno in `state.ai['#systems']`: chi scorre `state.ai` deve partire da `state.nations`. Gli indici in `WeakMap` non si salvano e si ricostruiscono identici.

## Bilanciamento
```
npx tsx packages/engine/test/systems/balance.mts [giorni] [seme] [world.json] [nazione]
ACTIVE=1 …   # la nazione umana è giocata da uno script che spende tutto
DAILY=1 …    # rapporto ogni giorno
```
Obiettivi: almeno il 40% delle guerre chiuso da un trattato; 5-8 nazioni eliminate al giorno 15 e non più di 20 al 45; prezzi entro ±10% al giorno salvo eventi; denaro scarso per chi gioca attivamente.

Misure sul mondo reale (186 nazioni, 1286 province; semi 1-3, 45 giorni): guerre chiuse con un trattato 65%, 52% e 62% (prima 17%, 14% e 0%), durata media 4,5-4,9 giorni, 5-6 in corso in un giorno medio; eliminate 3, 5 e 5 al giorno 15, 13, 20 e 18 al 45; variazione giornaliera dei prezzi con mediana 2% e 95° percentile 7-9%, punte del 16-24% legate agli eventi. Una nazione umana passiva è attaccata di rado: 1 volta in 14 partite di 45 giorni.

Prestazioni (45 giorni, tre simulazioni in parallelo su 4 core): circa 1,8-2,1 ms/tick in totale, di cui 0,33 l'IA economica e diplomatica e 1,1-1,4 il motore militare con la sua IA.

## Server (`apps/server`)
Facoltativo: il gioco funziona anche da file statici. `node:http` + `ws`; PostgreSQL con `DATABASE_URL`, altrimenti SQLite. Le migrazioni partono all'avvio.

| Metodo e percorso | Funzione |
|---|---|
| `GET /api/health` | stato e archivio |
| `POST /api/players` | crea un'identità anonima: `{ token, player }` |
| `GET /api/saves` · `GET/PUT/DELETE /api/saves/:id` | salvataggi (corpo JSON, anche gzip) |
| `GET/POST /api/sessions` · `GET/DELETE /api/sessions/:id` | partite persistenti |
| `POST /api/sessions/:id/ticket` | biglietto monouso (30 s) per `/ws?ticket=…` |

L'intestazione `x-gd-player` porta il token; il database ne conserva solo l'hash. Sul WebSocket viaggia lo stesso protocollo del Web Worker (`shared/protocol.ts`). Le partite vengono salvate periodicamente e alla chiusura, e riprendono dopo un riavvio.

Variabili: `PORT` (8787), `HOST`, `DATABASE_URL`, `SQLITE_PATH`, `WORLD_PATH`, `STATIC_DIR`, `CORS_ORIGINS`, `TRUST_PROXY`.
Compose: `POSTGRES_PASSWORD=… docker compose -f apps/server/docker-compose.yml up --build`.

**Multiplayer**: sessioni e protocollo sono pronti per più giocatori, ma mancano inviti, lobby e un'interfaccia client per le partite sul server. Oggi il client gioca in locale.

## Salvataggi del client (`game/saves.ts`)
IndexedDB compresso, tre caselle automatiche a rotazione (una al giorno di gioco) più una quando la scheda viene nascosta. Se il browser nega l'archivio, i salvataggi restano in memoria con un avviso. `setServerSync(true | url)` o `VITE_SERVER_URL` attivano la copia sul server.

## Audio (`audio/`)
Tutto è sintetizzato con WebAudio: `synth.ts` (28 suoni), `music.ts` (musica generativa calma o tesa se il giocatore è in guerra; mare e vento), `graph.ts` (canali → limitatore → saturazione), `index.ts` (API, voci, eventi).
`startGameAudio()` collega da solo clic, pannelli, selezioni, ordini ed eventi: **l'interfaccia non deve chiamare `audio.play()`**. La mappa chiama `audio.setSeaRatio(0…1)`; le impostazioni usano `getVolume/setVolume/muted/setMuted`.
