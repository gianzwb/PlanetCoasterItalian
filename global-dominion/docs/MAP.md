# Mappa e cartografia

Tutto ciò che riguarda la mappa: dati, tessere, formato dei file, resa nel client, limiti noti.

## 1. Pipeline dei dati

```bash
cd global-dominion
python3 -m venv .cache/venv && .cache/venv/bin/pip install -r tools/world/requirements.txt
.cache/venv/bin/python tools/world/build.py            # tutto
.cache/venv/bin/python tools/world/build.py geo validate  # solo alcuni passi
npx vitest run tools                                   # validazione
```

I file scaricati e gli intermedi stanno in `.cache/` (esclusa da git, circa 5 GB dopo l'elaborazione). I prodotti finiscono in `apps/client/public/world/` e sono versionati: per giocare la pipeline non serve.

| Passo | Script | Prodotto |
|---|---|---|
| `download` | `common.py` | Natural Earth, raster NE2, DEM zoom 7 |
| `rasters` | `rasters.py` | quota, asperità, terreno, terra, laghi su griglia da 1/30° |
| `provinces` | `provinces.py`, `splits.py` | province: fusione e suddivisione delle unità amministrative, ritaglio sulla costa disegnata |
| `nav` | `nav.py`, `grid.py`, `cities.py` | città, griglia di navigazione, grafo di terra, porti e mare |
| `world` | `export_world.py` | `world.json`, `navgrid.json` e `test/landmask.json` |
| `geo` | `export_geo.py` | geometrie per la resa (`geo/`) |
| `validate` | `validate.py` | misura le geometrie spedite contro la costa: `test/geometry.json` |
| `tiles` | `tiles.py` | tessere dipinte WebP (`tiles/`) |
| `glyphs` | `glyphs.py` | caratteri SDF (`fonts/`) |

Prova rapida dell'aspetto: `tiles.py <zoom> <lon> <lat> <largh> <alt> prova.png`. Ridipingere solo un riquadro: `tiles.py solo <ovest> <sud> <est> <nord>`. Le scelte editoriali sono in `config.py` (numero di province per nazione, ponti, canali, fiumi maggiori, nomi) e in `splits.py` (semi con nome delle regioni in cui si dividono le unità grandi; raggruppamenti delle province italiane).

I passi vanno rieseguiti in ordine: dopo `provinces` servono `nav world geo validate` (circa 6 minuti; il passo `nav` occupa più di 4 GB). Le tessere non dipendono dalle province.

### Fonti e licenze

| Fonte | Uso | Licenza |
|---|---|---|
| Natural Earth 1:10m (vettori) e Natural Earth II (raster) | confini, coste, laghi, fiumi, strade, ferrovie, città, copertura del suolo | pubblico dominio |
| Terrain Tiles (Mapzen, su AWS Open Data) | quota e batimetria | attribuzione alle fonti: NASA SRTM, USGS (3DEP, GMTED2010), NOAA ETOPO1, EU-DEM (prodotto con dati e informazioni Copernicus finanziati dall'Unione europea) e altre elencate dal progetto |
| Barlow Condensed | testo sulla mappa | SIL OFL 1.1, testo in `fonts/OFL.txt` |

L'attribuzione è sempre raggiungibile dal pulsante «i» in basso a destra: va mantenuta. A runtime la mappa non contatta alcun servizio esterno.

### Il mondo

186 nazioni, 2625 province (1143 rurali), 2235 città, 6346 nodi e 18 728 archi (6361 terrestri, 11 302 marittimi, 1065 di collegamento ai porti). Le più divise: Stati Uniti 108, Russia 106, Cina 102, India 84, Brasile 58, Canada 53, Italia e Indonesia 50.

- **Province**: nascono dalle unità di primo livello di Natural Earth. Quelle piccole sono fuse con le vicine della stessa regione, quelle enormi divise attorno a semi con il nome di regioni reali, lungo rilievi e fiumi. I confini nati da queste divisioni sono quindi **sintetici**, non amministrativi, e sono ammorbiditi per non mostrare la griglia di calcolo; i nomi possono unire due regioni reali.
- **Province rurali**: quelle senza città (`cityIds` vuoto), con il nome della regione. Il centro è un punto interno.
- **Città**: entità a sé (`world.cities`), dai centri abitati di Natural Earth: posizione, popolazione, capitale, area urbana. Livelli 1-3; `isMain` è il centro amministrativo. Una provincia può averne più d'una.
- **Copertura senza buchi**: le facce sono nodate insieme alla costa disegnata dalle tessere (`ne_10m_land` e `ne_10m_minor_islands`) e semplificate insieme (`coverage_simplify`): i confini combaciano e nessuna provincia deborda in mare oltre la tolleranza di semplificazione.
- **Territori**: i microstati (San Marino, Vaticano, Monaco, Liechtenstein…) sono assorbiti dal vicino; Gibilterra, l'Antartide e molte isole minori non sono giocabili. Kosovo, Palestina, Sahara Occidentale e Taiwan sono nazioni distinte; la Crimea è ucraina. Sono scelte di gioco, modificabili in `config.py`.
- **Economia**: popolazione, PIL e risorse sono stime plausibili per il gioco, non statistiche ufficiali.
- **Navigazione**: gli archi terrestri sono percorsi di minimo costo su quota e terreno, quelli marittimi sono verificati contro la maschera di terra su una griglia da circa 3,7 km. Canali (Suez, Panamá, Kiel, stretti) e ponti sono definiti a mano in `config.py`. Il Caspio è un bacino separato.
- **Griglia** (`navgrid.json`, 24 celle per grado): terreno, strade, acqua e barriere fra celle vicine; formato in `packages/shared/src/navgrid.ts`. Ogni centro, porto e città cade su una cella di terra della sua provincia. `heal` ricuce ciò che la risoluzione separa (istmi, isole con ponte).
- **Fiumi**: fermano le truppe quelli di rango Natural Earth fino a 5, più quelli elencati in `MAJOR_RIVERS` (Po, Rodano, Don, Tamigi…). I varchi stanno dove passa una strada, vicino alle città e comunque a distanza regolare: circa 60 km, 110 nelle regioni impervie o fredde. Nessuna regione resta isolata dai soli fiumi (controllo per allagamento).

`tools/world/test/world.test.ts` controlla conteggi, identificatori, connessione del grafo, archi di mare che non attraversano la terra e viceversa, e coerenza della topologia. La verifica terra/mare usa una maschera da 0,1° e non giudica le celle costiere. `navgrid.test.ts` controlla la griglia; `geometry.test.ts` verifica archi condivisi, anelli chiusi e le soglie sulle misure di `validate`, legate ai file spediti da un'impronta SHA-1: se si rigenerano le geometrie senza rilanciare `validate`, il test fallisce.

Misure attuali (`test/geometry.json`), su 134,4 milioni di km² di terra:

| | `topology.json` (tolleranza 0,022°) | `topology-hi.json` (0,0035°) |
|---|---|---|
| province in mare, entro la tolleranza | 84 026 km² (0,06%) | 4 762 km² (0,004%) |
| province in mare oltre 1,6 volte la tolleranza | 0 | 0 |
| fessure, sovrapposizioni, poligoni non validi | 0 | 0 |

## 2. Formato delle geometrie

`topology.json` (leggera) e `topology-hi.json` (fine, caricata da zoom 5,2):

```
{ q, provinces: [ [ [anello…] ] ], arcs: [ [x0,y0,dx,dy…] ], sides: [ [sinistra,destra] ],
  rivers: [ arco,primo,ultimo, … ], free: [ anello… ] }
```

Coordinate intere in 1/`q` di grado, a delta. Un anello è una lista di archi; un indice negativo `~i` indica l'arco percorso al contrario. `sides` riporta l'indice delle province ai due lati, `-1` per mare o terra neutrale. Un confine nazionale è un arco con proprietari diversi ai lati: dopo una conquista cambia solo lo stato dell'arco, mai la geometria. `rivers` elenca i tratti di confine che corrono su un fiume maggiore, `free` le terre senza provincia (servono alla modalità strategica).

`lakes`, `rivers` (quelli che fermano le truppe), `rivers-hi`, `roads`, `rails`, `urban` e `places` (centri minori, aeroporti, porti, varchi sui fiumi) sono in un GeoJSON compatto, `{ q, k: [chiavi], f: [[tipo, id+1, [valori], coordinate a delta]] }`, aperto da `unpack` in `geometry.ts`. In `urban` l'`id` è l'indice della città in `world.cities`. `labels.geojson` (nomi curvi) resta GeoJSON normale. `cover.webp` contiene nei tre canali campi, alberi e sabbia.

## 3. Resa nel client (`apps/client/src/map/`)

| File | Ruolo |
|---|---|
| `MapView.tsx` | componente e controllore: stato di gioco → mappa, ingressi, caricamento progressivo |
| `style.ts` | sorgenti e livelli MapLibre; `BASE_LOOK` elenca ciò che cambia fra le due modalità |
| `geometry.ts` | decodifica della topologia e dei GeoJSON compatti, contorni, provincia sotto un punto |
| `cityLayer.ts` | città: zoom di comparsa, ricerca della più vicina al puntatore |
| `strategic.ts` | modalità strategica: rapporto di ogni nazione col giocatore e colori |
| `close.worker.ts`, `patterns.ts` | dettaglio ravvicinato procedurale |
| `fog.ts` | nebbia di guerra |
| `images.ts` | icone disegnate a runtime |
| `mapApi.ts` | camera e scelta della nazione per il resto dell'app |
| `units/` | armate e percorsi (modulo separato) |

**Livelli di dettaglio**

| Zoom | Contenuto |
|---|---|
| fino a 3,5 | tinta politica, nomi delle nazioni, capitali maggiori |
| 3,5 – 5,5 | confini di provincia, metropoli e città, fiumi maggiori, strade principali |
| 5,5 – 7 | geometrie fini, nomi delle province, aree urbane, ponti e guadi, centri minori, porti, monti |
| 7 – 10 | trame del terreno, isolati urbani, strade secondarie, ferrovie, piste, moli, edifici |

**Tessere.** Gli zoom 0-5 coprono il mondo, il 6 solo 1080 tessere di terre popolate (`tiles/index.json`); altrove resta visibile il livello 5. Da zoom 7 un worker ingrandisce la tessera e la moltiplica per trame periodiche, pesate dalla copertura del suolo e dal colore del pixel: le transizioni sono graduali e nulla sconfina in mare. La tessera sorgente è letta dal thread principale, così funziona anche la build impacchettata.

**Proprietà e guerra.** Colori, bagliori interni, tratteggio dei territori occupati e fronti rossi sono `feature-state` aggiornati solo quando cambiano.

**Gerarchia dei confini.** Nazionale: linea scura spessa con alone del colore di ciascun lato. Provincia: linea scura su alone chiaro, sopra le strade. Area urbana: riempimento tenue, contorno evidente solo per la città scelta o sotto il puntatore. L'alone usa una copia ammorbidita degli archi: scostando una linea seghettata nascono punte. Fra zoom 5 e 8 un confine che corre su un fiume maggiore lascia il posto al fiume; se è nazionale, il fiume è l'anima chiara della linea.

**Città.** Una sorgente con `id` = indice in `world.cities`. Il tocco sceglie la città più vicina sullo schermo fra quelle visibili a quello zoom, entro 14-17 px col mouse e 22-25 col dito; solo se non ce n'è si passa alla provincia.

**Modalità strategica.** Stessi strati, altra tavolozza: ogni provincia prende il colore del rapporto col giocatore, scurito dove non è mai stata osservata. La tinta è più coprente, nebbia e contrasto del fondo calano. Nessuna sorgente viene ricaricata. Sono alleati i membri della coalizione e chi ha col giocatore un trattato di transito o di condivisione dell'intelligence.

**Nebbia.** Un canvas in proiezione Mercatore (2048 px, 1024 sui telefoni) velato e forato da territorio amico e cerchi di avvistamento; al più due aggiornamenti al secondo.

**Camera.** `mapApi` ricorda l'ultima inquadratura richiesta prima che la mappa sia pronta. A inizio partita e dopo un caricamento la vista va sulla capitale.

**CSP.** Provata con `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:`, in una sottocartella.

## 4. Limiti noti

- Oltre lo zoom 7 il dettaglio è procedurale: isolati, campi e boschi sono verosimili, non rilevati. Le forme degli abitati, le strade e le ferrovie secondarie sono invece dati Natural Earth generalizzati.
- I nomi delle province create per divisione indicano la regione, ma il confine è verosimile, non ufficiale; dove Natural Earth ha unità squadrate (Stati Uniti, Canada, Sahara) restano linee dritte.
- Le deviazioni attorno a grandi laghi e golfi sono reali: fra province confinanti la peggiore del Canada è Yellowknife–Dehcho, attorno al Grande Lago degli Schiavi.
- Non hanno collegamento terrestre alcune coppie che sulla carta confinano solo attraverso il mare (Stretto di Gibilterra, Terra del Fuoco, arcipelago artico canadese).
- Le isole più piccole della tolleranza di semplificazione compaiono nelle tessere ma non hanno un contorno finché si resta lontani.
- A zoom 9-10 può intravedersi la giunzione fra due tessere sorgente.
- La batimetria del Caspio nel DEM è a blocchi: è stata levigata.
- Lo zoom si ferma a 10. Rotazione e inclinazione sono disattivate.
