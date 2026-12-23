# Raffinamento della mappa e mobilità militare avanzata

Secondo ciclo di sviluppo. Si **estende** il gioco esistente: niente riscritture, niente sistemi doppi, stessa grafica e stessa disposizione dell'interfaccia. Una funzione vale solo se provata nel gioco avviato.

## Modello
- **Provincia** (`ProvinceStatic`/`ProvinceState`): territorio conquistabile, anche rurale (`cityIds` vuoto). Ospita gli edifici con `site: 'province'` (industria, infrastrutture, bunker). `center`/`landNode` = centro amministrativo, da occupare per conquistarla.
- **Città** (`CityStatic`/`CityState`): zero o più per provincia. Produce unità, ospita gli edifici `site: 'city'`. Segue il proprietario della provincia. `isMain` = coincide col centro amministrativo.
- `buildingLevel(ctx, provinciaId, edificio)` dà il livello migliore fra territorio e città.
- **Griglia di navigazione** (`shared/navgrid.ts`, file `world/navgrid.json`): terreno, strade, fiumi invalicabili con varchi ai ponti, provincia di ogni cella. È la base del movimento libero. Il grafo `nav` resta per le lunghe distanze e per il mare.
- **Rotte**: `Army.route` (`ArmyRoute`) eseguita dal motore; `GameState.savedRoutes`. Comandi `setRoute`, `editRoute`, `routeControl`, `saveRoute`, `deleteRoute`; anteprima `previewRoute`.
- **Volo**: `UnitLevelStats.air` (crociera, massima, percorrenza, consumo, rifornimento, preparazione, virata) e `Army.air` (fase, carburante). `MovementLeg.speeds` = velocità per segmento.
- **Nebbia di guerra**: possedere un territorio non rivela le truppe altrui. `ArmyView.intel`: `full`, `contact`, `stale` (ultimo avvistamento, non aggiornato). `NationIntel` conserva avvistamenti e province osservate solo per le nazioni umane.
- **Client**: `mapStyle` (`political`/`strategic`) e `strategicColors` configurabili nello store; `selectedCityId`, `hover`, `draft` (bozza di rotta). Le azioni dell'editor di rotte sono in `game/interaction.ts`.
- Versione dei salvataggi: `SCHEMA = 2`.

## Verifica finale (15 punti)
`npm run build && npm run e2e` gioca nel browser gli scenari qui indicati (due alla volta: ogni finestra con rendering software costa oltre un gigabyte).

| # | Punto | Prova |
|---|---|---|
| 1 | Coste senza sbordi | test di `tools/world`, ispezione ravvicinata (vedi `docs/MAP.md`) |
| 2 | Confini provinciali precisi | test di `tools/world` sulla topologia condivisa |
| 3 | Province distinte dalle città | e2e `mappa`: 2.625 province, 2.235 città, pannelli distinti |
| 4 | Città selezionabili a zoom intermedio | e2e `mappa`: clic a 11 px dal centro, zoom 5,2 |
| 5 | Province senza città | 1.143 rurali (43%) |
| 6 | Modalità politica | e2e `mappa`: identica dopo il ritorno |
| 7 | Modalità strategica | e2e `mappa`: colori cambiati e configurabili, proprietari invariati |
| 8 | Truppe su coordinate intermedie | e2e `mobilita`: arrivo sul punto ordinato |
| 9 | Rotte a più tappe | e2e `mobilita`: creazione, trascinamento, salvataggio |
| 10 | Rotte seguite da sole | e2e `mobilita`: tre tappe, pausa e ripresa |
| 11 | Percorsi secondo il terreno | e2e `mobilita`: 16–64 km/h verso il Gran Sasso; fiumi solo ai ponti (test del motore) |
| 12 | Velocità aeree plausibili | e2e `volo`: massima osservata 812 km/h per un caccia multiruolo |
| 13 | Rientro e rifornimento | e2e `volo` |
| 14 | Nemici visibili solo se rilevati | e2e `ricognizione`: Vienna vuota, avvistata in volo, poi «ultimo avvistamento» |
| 15 | Animazioni | fotogrammi di decollo, virata, avvicinamento e atterraggio, guardati uno a uno |
