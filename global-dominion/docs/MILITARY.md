# Motore militare

Codice in `packages/engine/src/military/`, IA in `packages/engine/src/ai/military/`, unità in `packages/shared/src/catalog/units.ts`.
Tutto è deterministico: casualità solo da `ctx.rng()`, stato in JSON puro. Griglie, relazioni e potenze sono cache ricostruibili, mai salvate.

Unità di tempo: 1 tick = 2 minuti di gioco, 30 tick = 1 ora, 720 tick = 1 giorno.

## Struttura

| File | Contenuto |
|---|---|
| `statics.ts` | dati geografici derivati: vettori dei nodi, adiacenze, geometria degli archi, vista delle province |
| `grid.ts`, `grid-sync.ts` | griglia spaziale di 1° delle armate |
| `armies.ts` | relazioni memorizzate, statistiche, creazione e divisione delle armate, eventi, forza nazionale |
| `pathfinding.ts` | percorsi: griglia da vicino, grafo da lontano, sbarchi in spiaggia |
| `routes.ts` | rotte a tappe, pattuglie di terra e di mare, unione a distanza, rotte salvate |
| `movement.ts` | avanzamento, orario d'arrivo, imbarco, cattura |
| `combat.ts` | battaglie, fuoco a distanza, previsioni |
| `air.ts`, `fuel.ts` | basi, sortite, pattuglie, intercettazione, antiaerea; traiettorie e carburante |
| `vision.ts` | sensori, unità furtive, ultimi avvistamenti, `militaryView` |
| `orders.ts`, `commands.ts` | traduzione dei comandi in piani, comandi e interrogazioni |
| `setup.ts` | forze iniziali |

`previewMove` e il comando `move` usano la stessa funzione (`planOrder`): percorso e orario mostrati sono quelli eseguiti.

## Movimento

Un'armata può raggiungere e occupare qualsiasi punto raggiungibile, non solo i centri. `Army.node` è `null` fuori dai nodi; `provinceId` è sempre la provincia reale.

- **Destinazioni**: `{pos}` coordinata esatta, `{cityId}` posizione della città, `{provinceId}` centro amministrativo.
- **Correzioni per le truppe**: un punto in un lago si sposta sulla riva entro 30 km, uno in mare entro 12 km dalla costa va a riva; oltre, il mare vale come imbarco. Per le navi un punto a terra si sposta in mare entro 60 km. Altrimenti errore con motivo.
- **Percorso**: fino a 450 km sulla griglia `navgrid.json` (terreno, strade, fiumi, coste); oltre, sul grafo, con i due estremi rifiniti sulla griglia. Senza griglia si usa solo il grafo. I fiumi si passano solo dove la griglia ha un ponte o una strada.
- **Velocità** = unità più lenta × terreno × strada (0,7 / 1 / 1,25) × infrastrutture (+10% per livello, fino a 3). I cingolati soffrono di più montagna, giungla, palude e foresta. `MovementLeg.speeds` riporta la velocità di ogni segmento: l'orario previsto è quello effettivo.
- In territorio nemico ×0,55 (non vale per i paracadutisti).
- Imbarco 3 h, sbarco 2 h, sbarco su costa nemica 4 h. Dimezzati per la fanteria di marina e, fuori dalle coste nemiche, con una nave da sbarco nel porto; ogni livello di base navale toglie il 12% nei porti non ostili.
- Dove non esistono porti raggiungibili si imbarca e si sbarca in spiaggia: 5 h per operazione, metà per la fanteria di marina.
- Le truppe imbarcate navigano a 42 km/h.
- Si entra solo in territorio proprio, alleato, con diritto di passaggio o nemico. Se serve una guerra, l'anteprima restituisce `willDeclareWarOn`.
- Contatto con il nemico: 6 km a terra, 12 km in mare, ovunque ci si trovi.

## Rotte

`Army.route` è una lista ordinata di tappe (massimo 30) per terra, mare e aria.

- `setRoute` parte subito e rifiuta la rotta se la prima tappa non è raggiungibile. `append: true` su un movimento accoda una tappa. `loop` ripete il giro.
- `editRoute` vale anche in marcia: se la tappa in corso non cambia, il movimento non si interrompe. Una lista vuota annulla la rotta.
- `routeControl`: pausa, ripresa, salto, annullamento. `stop` mette in pausa; ogni altro ordine manuale annulla la rotta.
- Una battaglia sospende la rotta, che riprende da sola.
- Se il passaggio si chiude si ricalcola il percorso. Se non esiste, la rotta diventa `blocked` con il motivo, parte un solo evento e si ritenta ogni ora.
- A fine percorso `route` torna `null` e viene emesso l'evento "rotta completata".
- Rotte salvate: 20 per nazione, nome fino a 40 caratteri.

## Ordini

| Ordine | Effetto |
|---|---|
| `defend` | si trincera: danni ricevuti divisi fino a 1,3 in 12 h; muoversi azzera il bonus. Con destinazione, prima ci va |
| `retreat` | si sgancia verso la posizione amica più vicina senza nemici rilevati entro 45 km (150 km in mare) |
| `merge` a distanza | le armate raggiungono e seguono la prima (`order.kind = 'join'`), poi confluiscono |
| `split` | la nuova armata resta nello stesso punto |
| `patrol` | terra 10–150 km di raggio, mare 10–400 km; attacca secondo la condotta |

## Combattimento

- Battaglie a contatto: un round all'ora. Ogni unità infligge danni diversi per classe di bersaglio; i danni si dividono secondo la composizione nemica.
- I reparti di supporto subiscono il 35% dell'esposizione normale; l'artiglieria a contatto rende la metà.
- Oltre 10 unità per schieramento, ciascuna unità in più conta il 45%.
- Chi difende: bunker (danni / (1 + 0,25 × livello); entro 15 km dal centro o dalla città, altrove vale il 40%), terreno del punto in cui si combatte, trincee, +15% con `hold` da fermo.
- Morale nazionale: da ×0,7 a ×1,1. Si applica anche `modifiers.combat`.
- Chi combatte appena sbarcato rende il 60%, tranne la fanteria di marina.
- Un reparto perde unità quando la salute media scende sotto il 60%.
- Artiglieria e navi colpiscono a distanza senza contatto; servono visibilità o un ordine d'attacco sulla provincia.
- Cura giornaliera: 3% sul campo, 10% in territorio amico, più ospedali (+10% per livello) e basi (+5%).

### Condotte

| Valore | Effetto |
|---|---|
| `fire_at_will` | spara ai nemici visibili |
| `return_fire` | spara solo se colpita |
| `hold` | non spara; +15% in difesa |
| `aggressive` | attacca da sola i nemici vicini, se le forze lo consentono |

## Aviazione

- **Ciclo**: `ready → preparing → takeoff → cruise → (station) → approach → landing → refuelling → ready`. Fasi e carburante stanno in `army.air`.
- **Traiettorie** (`fuel.ts`): virate a raggio costante, salita, crociera e discesa con velocità per segmento (`leg.speeds`). `points` e `speeds` di una tratta non si modificano mai: si sostituisce la tratta.
- **Carburante**: comanda il velivolo con meno autonomia. In attesa si consuma il 75% della crociera, 40% gli elicotteri. L'anteprima dà disponibile, necessario e residuo; una missione senza rientro possibile viene rifiutata con il motivo.
- **Rientro automatico** quando resta solo il carburante per tornare. Base perduta: dirottamento sulla più vicina raggiungibile; se non esiste, il reparto cade.
- **A terra**: il rifornimento consuma petrolio nazionale (senza scorte procede al 20%). La velocità dipende da livello della base (+25% per ogni livello oltre il primo), aeroporto civile (60%), portaerei (90%), danni e affollamento.
- **Posti**: aeroporto 8 velivoli, base aerea +8 e altri 8 per livello. Oltre, il rifornimento rallenta e i trasferimenti sono rifiutati.
- **Pattuglia**: circuito sulla zona, ricognizione, attacchi e intercettazioni dei bersagli rilevati. Per il giocatore riparte da sola dopo il pieno.
- **Allarme**: fino a due reparti di caccia pronti a terra decollano entro 280 km contro un raid, ma solo se i sensori della nazione lo hanno rilevato.

## Nebbia di guerra

Possedere una provincia non rivela nulla: contano solo i sensori propri e di chi condivide informazioni (alleati, `intelSharing`). Le regole sono le stesse in pace e in guerra.

- **Livelli**: invisibile, contatto (posizione, senza composizione), completo, `stale` (ultimo avvistamento).
- **Vista**: riconosce la composizione. Radar: solo contatti, con portate distinte per aerei in volo, navi e, per radar mobili, AWACS e droni, truppe a terra.
- **Occultamento** delle truppe, per il terreno in cui si trovano: colline e palude 0,8, foresta e montagna 0,55, abitato 0,5, giungla 0,4; trincerate ×0,85. Dall'alto la copertura conta la metà.
- **Furtivi** (sottomarini, forze speciali, velivoli stealth): solo sensori specifici.
- **Postazioni fisse**: osservazione locale 30 km attorno alle città (solo contatti a terra); base militare e bunker vedono da vicino; base aerea radar 160 + 40 km per livello contro velivoli; base navale 80 + 20 km contro velivoli e 70 + 20 km contro navi. Un edificio oltre l'80% di danni è cieco, esclusi i bunker.
- **Ultimi avvistamenti** (solo nazioni umane, `state.intel`): aggiornati ogni 20 minuti. Un contatto perso resta visibile per 30 minuti, poi diventa `stale` e fermo. Scade dopo 24 h (2 h per i velivoli), o prima se il luogo torna sotto osservazione ed è vuoto.
- Delle armate altrui rilevate si vede il percorso solo per 1,5 h di marcia.
- I cerchi di `ViewUpdate.vision` sono i sensori reali (massimo 600).

## Province

- La cattura avviene arrivando a 4 km dal centro amministrativo, anche in transito, e passa sempre da `captureProvince`.
- Scelta di progetto: anche un'armata ferma altrove nella provincia la conquista dopo 12 h, se non c'è un bunker né alcuna armata di terra nemica. Artiglieria e contraerea da sole non occupano.
- `spawnUnit` accetta una città: il reparto compare lì.

I danni agli edifici calano di 0,08 al giorno dove non si combatte. Solo questo modulo li ripara.

## Forze iniziali

Dimensionate su entrate, petrolio e cibo della nazione: prima presidi e formazioni moderne, poi fanteria territoriale col bilancio residuo.
Il numero dipende dal bilancio e da un tetto per rango della nazione, non dal numero di province. Con i dati attuali sono circa 1.250 armate nel mondo.

## IA

Ragiona ogni 60 tick in guerra e ogni 300 in pace, a turni sfalsati. Agisce solo con comandi, come un giocatore, ma legge direttamente le forze di terra nemiche: **per le valutazioni al suolo non è limitata dalla nebbia di guerra**.

1. Ritirata dalle battaglie perse (la capitale resiste).
2. Rientro delle truppe rimaste all'estero senza motivo.
3. Offensive dove il rapporto di forze basta (da 1,15 a 1,6 secondo la personalità), senza sguarnire le province minacciate.
4. Sosta di un giorno nelle province appena conquistate.
5. Riserve al fronte, artiglieria, sbarchi, marina, aviazione.
6. Trincee al fronte: un'armata al centro, le altre sull'ultimo punto in casa propria della strada verso il nemico.

Le piccole armate ferme nella stessa provincia si riuniscono marciando.

Non dichiara guerre. In `state.ai[n]` scrive `wantUnits` (fino a 6 tipi) e `warTargets` (fino a 3, punteggio 0–1), letti dall'IA economica e diplomatica.

## Estensioni dello stato

- `Army.at {edge, km}`: armata ferma a metà arco. `hitTick`, `hitBy`: ultimo colpo subito.
- `MovementLeg.k0/k1`: chilometri di inizio e fine sull'arco. Sulle tratte del grafo (`edge` valorizzato) `points` contiene solo i due estremi; quelle libere (`edge: null`) hanno tutti i punti. La geometria completa è in `ArmyView.motion.points`.
- `restTick`: da quando l'armata è ferma; serve a trincee e occupazione.

Gli eventi tattici sono emessi solo per le nazioni umane coinvolte.

## Verifica

```
npx vitest run packages/engine/test/military
npx tsx packages/engine/test/military/soak.mts [giorni] [seme]
```

La simulazione lunga usa `world.json` se presente, altrimenti un pianeta sintetico. `RANDWARS=n` apre n guerre, `WARS=ITA-FRA` una guerra precisa.

## Limiti noti

- Le ricerche su griglia si fermano a 450 km: oltre, il tracciato segue la rete stradale del grafo.
- A sud di 57° S la griglia non esiste e i punti in mare non sono raggiungibili. Il Caspio non è collegato agli altri mari.
- Le isole più piccole di una cella (circa 4,6 km all'equatore) non esistono per il movimento.
- Dove i dati non hanno ponti vicini il giro può essere lunghissimo: nel Canada settentrionale una meta a circa 90 km richiede 1.467 km.
- Gli ordini oltre 1.500 km costano in media più degli altri: mediana 7,5 ms, massimo misurato 41 ms.
