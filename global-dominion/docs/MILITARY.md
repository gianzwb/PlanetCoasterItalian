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
| `pathfinding.ts` | A* sul grafo terra/porto/mare |
| `movement.ts` | avanzamento, orario d'arrivo, imbarco, cattura |
| `combat.ts` | battaglie, fuoco a distanza, previsioni |
| `air.ts` | basi, sortite, pattuglie, intercettazione, antiaerea |
| `vision.ts` | sensori, unità furtive, `militaryView` |
| `orders.ts`, `commands.ts` | traduzione dei comandi in piani, comandi e interrogazioni |
| `setup.ts` | forze iniziali |

`previewMove` e il comando `move` usano la stessa funzione (`planOrder`): percorso e orario mostrati sono quelli eseguiti.

## Movimento

- Velocità = unità più lenta × terreno × strada (0,7 / 1 / 1,25) × infrastrutture (+10% per livello, fino a 3).
- In territorio nemico ×0,55 (non vale per i paracadutisti).
- Imbarco 3 h, sbarco 2 h, sbarco su costa nemica 4 h. Dimezzati per la fanteria di marina e, fuori dalle coste nemiche, con una nave da sbarco nel porto; ogni livello di base navale toglie il 12% nei porti non ostili.
- Le truppe imbarcate navigano a 42 km/h.
- Si entra solo in territorio proprio, alleato, con diritto di passaggio o nemico. Se serve una guerra, l'anteprima restituisce `willDeclareWarOn`.
- Contatto con il nemico: 6 km a terra, 12 km in mare.

## Combattimento

- Battaglie a contatto: un round all'ora. Ogni unità infligge danni diversi per classe di bersaglio; i danni si dividono secondo la composizione nemica.
- I reparti di supporto subiscono il 35% dell'esposizione normale; l'artiglieria a contatto rende la metà.
- Oltre 10 unità per schieramento, ciascuna unità in più conta il 45%.
- Chi difende: bunker (danni / (1 + 0,25 × livello)), terreno, +15% con `hold` da fermo.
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

- Serve una base aerea, un aeroporto o una portaerei. Raggio operativo per le missioni, doppio per i trasferimenti.
- Attacco: volo, passaggio sotto l'antiaerea, colpo pari a 1,5 h di fuoco, rientro, 1 h di riarmo.
- Pattuglia: ricognizione, colpi ai nemici in zona, intercettazione dei raid.
- I caccia a terra possono decollare su allarme entro 280 km.
- Base conquistata: chi può raggiungere un'altra base ci vola, gli altri vanno perduti.

## Nebbia di guerra

Tre livelli: invisibile, contatto, composizione completa. Vedono le province proprie e di chi condivide informazioni, la vista delle armate e i radar.
Sottomarini, forze speciali e velivoli stealth richiedono sensori specifici.

## Province

La cattura passa sempre da `captureProvince` e avviene anche in transito.
I danni agli edifici calano di 0,08 al giorno dove non si combatte. Solo questo modulo li ripara.

## Forze iniziali

Dimensionate su entrate, petrolio e cibo della nazione: prima presidi e formazioni moderne, poi fanteria territoriale col bilancio residuo.
Con i dati attuali sono circa 1.300 armate nel mondo; il numero cambia con le entrate calcolate dal sistema economico.

## IA

Ragiona ogni 60 tick in guerra e ogni 300 in pace, a turni sfalsati. Agisce solo con comandi, come un giocatore, ma legge direttamente le forze di terra nemiche: **per le valutazioni al suolo non è limitata dalla nebbia di guerra**.

1. Ritirata dalle battaglie perse (la capitale resiste).
2. Rientro delle truppe rimaste all'estero senza motivo.
3. Offensive dove il rapporto di forze basta (da 1,15 a 1,6 secondo la personalità), senza sguarnire le province minacciate.
4. Sosta di un giorno nelle province appena conquistate.
5. Riserve al fronte, artiglieria, sbarchi, marina, aviazione.

Non dichiara guerre. In `state.ai[n]` scrive `wantUnits` (fino a 6 tipi) e `warTargets` (fino a 3, punteggio 0–1), letti dall'IA economica e diplomatica.

## Estensioni dello stato

- `Army.at {edge, km}`: armata ferma a metà arco. `hitTick`, `hitBy`: ultimo colpo subito.
- `MovementLeg.k0/k1`: chilometri di inizio e fine sull'arco. Per terra e mare `points` contiene solo i due estremi; la geometria completa è in `ArmyView.motion.points`.

Gli eventi tattici sono emessi solo per le nazioni umane coinvolte.

## Verifica

```
npx vitest run packages/engine/test/military
npx tsx packages/engine/test/military/soak.mts [giorni] [seme]
```

La simulazione lunga usa `world.json` se presente, altrimenti un pianeta sintetico. `RANDWARS=n` apre n guerre, `WARS=ITA-FRA` una guerra precisa.
