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
1 coste senza sbordi · 2 confini provinciali precisi · 3 province distinte dalle città · 4 città selezionabili a zoom intermedio · 5 province senza città · 6 modalità politica · 7 modalità strategica · 8 truppe su coordinate intermedie · 9 rotte a più tappe · 10 seguite da sole · 11 percorsi secondo il terreno · 12 velocità aeree plausibili · 13 rientro e rifornimento · 14 nemici visibili solo se rilevati · 15 animazioni.
