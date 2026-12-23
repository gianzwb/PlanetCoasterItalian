# Mappa e cartografia

Tutto ciò che riguarda la mappa: dati, tessere, formato dei file, resa nel client, limiti noti.

## 1. Pipeline dei dati

```bash
cd global-dominion
python3 -m venv .cache/venv && .cache/venv/bin/pip install -r tools/world/requirements.txt
.cache/venv/bin/python tools/world/build.py            # tutto
.cache/venv/bin/python tools/world/build.py geo tiles  # solo alcuni passi
npx vitest run tools                                   # validazione
```

I file scaricati e gli intermedi stanno in `.cache/` (esclusa da git, circa 5 GB dopo l'elaborazione). I prodotti finiscono in `apps/client/public/world/` e sono versionati: per giocare la pipeline non serve.

| Passo | Script | Prodotto |
|---|---|---|
| `download` | `common.py` | Natural Earth, raster NE2, DEM zoom 7 |
| `rasters` | `rasters.py` | quota, asperità, terreno, terra, laghi su griglia da 1/30° |
| `provinces` | `provinces.py` | province: fusione e suddivisione delle unità amministrative |
| `nav` | `nav.py` | grafo di navigazione terra, porti, mare |
| `world` | `export_world.py` | `world.json` e `test/landmask.json` |
| `geo` | `export_geo.py` | geometrie per la resa (`geo/`) |
| `tiles` | `tiles.py` | tessere dipinte WebP (`tiles/`) |
| `glyphs` | `glyphs.py` | caratteri SDF (`fonts/`) |

Prova rapida dell'aspetto: `tiles.py <zoom> <lon> <lat> <largh> <alt> prova.png`. Ridipingere solo un riquadro: `tiles.py solo <ovest> <sud> <est> <nord>`. Le scelte editoriali sono raccolte in `config.py`.

### Fonti e licenze

| Fonte | Uso | Licenza |
|---|---|---|
| Natural Earth 1:10m (vettori) e Natural Earth II (raster) | confini, coste, laghi, fiumi, strade, ferrovie, città, copertura del suolo | pubblico dominio |
| Terrain Tiles (Mapzen, su AWS Open Data) | quota e batimetria | attribuzione alle fonti: NASA SRTM, USGS (3DEP, GMTED2010), NOAA ETOPO1, EU-DEM (prodotto con dati e informazioni Copernicus finanziati dall'Unione europea) e altre elencate dal progetto |
| Barlow Condensed | testo sulla mappa | SIL OFL 1.1, testo in `fonts/OFL.txt` |

L'attribuzione è sempre raggiungibile dal pulsante «i» in basso a destra: va mantenuta. A runtime la mappa non contatta alcun servizio esterno.

### Il mondo

186 nazioni, 1286 province, 4564 nodi e 13 105 archi (2918 terrestri, 9557 marittimi, 630 di collegamento ai porti).

- **Province**: nascono dalle unità di primo livello di Natural Earth. Quelle piccole sono fuse con le vicine, quelle enormi divise per bacini di costo attorno alle città principali. I confini nati da queste divisioni sono quindi **sintetici**, non amministrativi; i nomi possono unire due regioni reali.
- **Copertura senza buchi**: le facce sono nodate e semplificate insieme (`coverage_simplify`), quindi i confini combaciano esattamente.
- **Territori**: i microstati (San Marino, Vaticano, Monaco, Liechtenstein…) sono assorbiti dal vicino; Gibilterra, l'Antartide e molte isole minori non sono giocabili. Kosovo, Palestina, Sahara Occidentale e Taiwan sono nazioni distinte; la Crimea è ucraina. Sono scelte di gioco, modificabili in `config.py`.
- **Economia**: popolazione, PIL e risorse sono stime plausibili per il gioco, non statistiche ufficiali.
- **Navigazione**: gli archi terrestri sono percorsi di minimo costo su quota e terreno, quelli marittimi sono verificati contro la maschera di terra su una griglia da circa 3,7 km. Canali (Suez, Panamá, Kiel, stretti) e ponti sono definiti a mano in `config.py`. Il Caspio è un bacino separato.

`tools/world/test/world.test.ts` controlla conteggi, identificatori, connessione del grafo, archi di mare che non attraversano la terra e viceversa, e coerenza della topologia. La verifica terra/mare usa una maschera da 0,1° e non giudica le celle costiere.

## 2. Formato delle geometrie

`topology.json` (leggera) e `topology-hi.json` (fine, caricata da zoom 5,2):

```
{ q, provinces: [ [ [anello…] ] ], arcs: [ [x0,y0,dx,dy…] ], sides: [ [sinistra,destra] ] }
```

Coordinate intere in 1/`q` di grado, a delta. Un anello è una lista di archi; un indice negativo `~i` indica l'arco percorso al contrario. `sides` riporta l'indice delle province ai due lati, `-1` per mare o terra neutrale. Un confine nazionale è un arco con proprietari diversi ai lati: dopo una conquista cambia solo lo stato dell'arco, mai la geometria.

Gli altri file sono GeoJSON: `labels` (nomi curvi), `lakes`, `rivers`, `rivers-hi`, `roads`, `rails`, `urban`, `places` (centri minori, aeroporti, porti). `cover.webp` contiene nei tre canali campi, alberi e sabbia.

## 3. Resa nel client (`apps/client/src/map/`)

| File | Ruolo |
|---|---|
| `MapView.tsx` | componente e controllore: stato di gioco → mappa, ingressi, caricamento progressivo |
| `style.ts` | sorgenti e livelli MapLibre |
| `geometry.ts` | decodifica della topologia, contorni, provincia sotto un punto |
| `close.worker.ts`, `patterns.ts` | dettaglio ravvicinato procedurale |
| `fog.ts` | nebbia di guerra |
| `images.ts` | icone disegnate a runtime |
| `mapApi.ts` | camera e scelta della nazione per il resto dell'app |
| `units/` | armate e percorsi (modulo separato) |

**Livelli di dettaglio**

| Zoom | Contenuto |
|---|---|
| fino a 3,5 | tinta politica, nomi delle nazioni, capitali maggiori |
| 3,5 – 5,5 | confini di provincia, metropoli e città, fiumi, strade principali |
| 5,5 – 7 | geometrie fini, nomi delle province, centri minori, porti, monti |
| 7 – 10 | trame del terreno, isolati urbani, strade secondarie, ferrovie, piste, moli, edifici |

**Tessere.** Gli zoom 0-5 coprono il mondo, il 6 solo 1080 tessere di terre popolate (`tiles/index.json`); altrove resta visibile il livello 5. Da zoom 7 un worker ingrandisce la tessera e la moltiplica per trame periodiche, pesate dalla copertura del suolo e dal colore del pixel: le transizioni sono graduali e nulla sconfina in mare. La tessera sorgente è letta dal thread principale, così funziona anche la build impacchettata.

**Proprietà e guerra.** Colori, bagliori interni, tratteggio dei territori occupati e fronti rossi sono `feature-state` aggiornati solo quando cambiano.

**Nebbia.** Un canvas in proiezione Mercatore (2048 px, 1024 sui telefoni) velato e forato da territorio amico e cerchi di avvistamento; al più due aggiornamenti al secondo.

**Camera.** `mapApi` ricorda l'ultima inquadratura richiesta prima che la mappa sia pronta. A inizio partita e dopo un caricamento la vista va sulla capitale.

**CSP.** Provata con `default-src 'self'; script-src 'self'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:`, in una sottocartella.

## 4. Limiti noti

- Oltre lo zoom 7 il dettaglio è procedurale: isolati, campi e boschi sono verosimili, non rilevati. Le forme degli abitati, le strade e le ferrovie secondarie sono invece dati Natural Earth generalizzati.
- A zoom 9-10 può intravedersi la giunzione fra due tessere sorgente.
- La batimetria del Caspio nel DEM è a blocchi: è stata levigata.
- Lo zoom si ferma a 10. Rotazione e inclinazione sono disattivate.
