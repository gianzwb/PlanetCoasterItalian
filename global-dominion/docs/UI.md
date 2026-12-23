# Interfaccia (apps/client/src/ui)

La mappa è la protagonista: una barra in alto, una in basso, **un solo pannello alla volta**. Nessuna richiesta esterna, nessuna finestra nativa del browser.

## Struttura
| Cartella | Contenuto |
|---|---|
| `GameUI.tsx` | radice: schermo di caricamento, menu, partita; scorciatoie da tastiera; tabella `PANELS` (PanelId → componente) |
| `components/` | `Icon.tsx` (icone e simboli tattici originali), `kit.tsx` (pulsanti, costi, barre, schede, cursori, conferma), `Panel.tsx` (contenitore di ogni pannello), `VirtualList.tsx` |
| `hud/` | `TopBar`, `BottomBar`, `Overlays` (ordine in corso, conferma dell'ordine, notifiche, comandi mappa), `Tooltip` (suggerimento sotto il puntatore), `MapLook` (mappa politica/strategica e legenda) |
| `menu/` | caricamento, titolo, scelta della nazione, schermata finale |
| `panels/` | un file per area di gioco. `City` e `Province` sono schede distinte e condividono `site.tsx` (edifici, cantieri, osservazione); `Army` (ordini, rotta in corso, ultimo avvistamento); `Routes` (editor e rotte salvate); `Air` (volo, carburante, aeroporto) |
| `lib/` | `format` (numeri, date, etichette italiane), `hooks`, `rules` (motivi di blocco), `orders` (testi di ordini, rotte e fasi di volo), `draft` (uscita dall'editor), `ui` (preferenze e `ask()`), `tutorial` |

## Regole
- **Il motore decide.** `lib/rules.ts` ripete le condizioni solo per spiegare in anticipo perché un'azione è bloccata; ogni requisito viene dal catalogo (`UNITS[..].requires`, `BUILDINGS`). Se una regola cambia nel motore va aggiornata anche qui. Lo stesso vale per la curva della borsa in `panels/Market.tsx`.
- **Tre disposizioni** (`useLayout`): `desktop` (pannelli ai lati; province e armate a destra, il resto a sinistra), `side` (telefono orizzontale), `sheet` (foglio dal basso con maniglia: compatto, metà, intero). In `sheet` e `side` il pannello armata sparisce mentre si sceglie una destinazione.
- **Prestazioni.** Lo store si aggiorna circa 5 volte al secondo: selettori stretti, `useShallow` per gli oggetti, `useLive(ms)` solo in chi mostra tempi, `VirtualList` per gli elenchi lunghi.
- **Camera.** Mai `mapApi.flyTo` diretto: `focusOn`/`focusBox` (`lib/camera.ts`) centrano nella parte di mappa non coperta. Chi copre la mappa lo dichiara con `data-cover="left|right|top|bottom"`.
- **Suoni.** L'interfaccia non chiama mai `audio.play()`: ci pensa `startGameAudio()`.
- **Conferme.** `await ask({ title, body, confirm })`; mai `window.confirm`.
- **Colori** (`styles/index.css`, `@theme`): ambra = azione principale, rosso = ostile o mancanza, verde = positivo, azzurro = alleati e informazioni.

## Città e province
Città: icona e etichetta ambra, tre schede (Panoramica, Costruisci, Mobilita). Provincia: icona e etichetta azzurra, due schede (nessuna produzione). Una provincia senza città è «Provincia rurale». La produzione appartiene alla città: `isIdle(CityView)` decide «Ferma» nell'elenco e nel contatore della barra. Fuori vista non si mostra mai un dato come attuale: «Nessuna osservazione» se `seenTick` è -1, altrimenti «Ultima osservazione: N ore fa».

## Ordini e rotte
- `orderActions()` in `panels/Army.tsx` dice quali ordini valgono per la selezione: lo usano i pulsanti e le scorciatoie.
- **Fascia** (`OrderBanner`) per sposta, attacca, pattuglia, raggruppa. **Editor** (`RouteEditor`) per la modalità `route`: prende il posto del pannello finché esiste `store.draft`, poi il pannello precedente torna. Su telefono è un foglio basso e la mappa resta toccabile.
- Le tappe si riordinano trascinando la maniglia, con le frecce su maniglia attiva o con i pulsanti su e giù. Si modificano solo tramite `game/interaction.ts`.
- Chi chiude o cambia pannello con una bozza aperta passa da `leaveDraft()`, che chiede conferma da due tappe non salvate in su.
- **Conferma unica** (`WarConfirm`): appare con `preview.confirm`, per una guerra, per un avviso (es. margine di carburante) o per entrambi.
- Un'armata con `intel: 'stale'` ha una scheda propria, tratteggiata, senza ordini.

## Suggerimento sulla mappa
`Tooltip` legge `store.hover`. Compare dopo 180 ms (città, armate) o 480 ms (province); passando da un bersaglio all'altro cambia contenuto senza sparire. Segue il puntatore con `transform`, fuori da React, e non riceve eventi.

## Scorciatoie
Spazio pausa, 0 = 0,5×, 1–4 velocità, V mappa politica/strategica, C capitale; con un'armata scelta: M sposta, A attacca, D difendi, P pattuglia, R rotta, G raggruppa, T ritira, B rientra, S ferma. Esc chiude ciò che è in primo piano. L'elenco per il giocatore è `KEYS` in `panels/System.tsx`.

## Notifiche (`lib/notes.ts`, `lib/notify.ts`)
Nello stesso luogo resta solo l'evento più importante; lo stesso evento in luoghi diversi diventa una voce sola («3 province conquistate»). Un allarme non viene mai nascosto da una buona notizia. Massimo 3 su desktop, 2 su telefono sotto la barra superiore, 1 in fondo se il foglio è a tutta altezza. L'elenco completo resta in Altro › Eventi. Un evento con `data.cityId` apre la scheda della città.

## `data-testid` per le prove
`menu-<continue|new|load|settings|help>`, `nation-search`, `nation-row-<ISO3>`, `nation-start`, `speed-<0|0.5|1|2|4|8>` (0 = pausa/riprendi), `speed-menu` (barra compatta sotto 1240 px: aprirlo prima di scegliere la velocità), `nav-<pannello>` (barra in basso e voci di «Altro»), `panel`, `panel-close`, `toast`, `order-<move|attack|defend|patrol|route|merge|split|retreat|back|stop>`, `order-banner`, `order-cancel`, `order-warning`, `group-here`, `fuel-preview`, `build-<edificio>` e `produce-<unità>` (presenti solo se l'azione è possibile o mancano solo risorse), `research-<tecnologia>` seleziona e `research-start` avvia, `market-row-<risorsa>`, `market-tab-<buy|sell>` sceglie il verso, `market-amount`, `market-<buy|sell>` conferma, `save-new`, `save-load-<id>`, `war-confirm`, `war-cancel`, `exit-menu`, `dialog-ok`, `dialog-cancel`.

Città: `city-<id>`, `city-province`, `cities-<all|idle|busy|port|air>`. Rotte: `waypoint-<i>`, `route-<loop|save|load|fit|cancel|start|start-paused|name|save-ok|totals>`, `route-use-<id>`, `route-apply-<id>`; rotta in corso `route-card`, `route-progress`, `route-<pause|resume|skip|edit|cancel-run>`. Volo: `flight`, `air-abort`, `airfield`, `transfer-<id>`. Altro: `order-text`, `stale-note`, `tooltip`, `map-style`, `map-legend`, `look-<political|strategic>`, `color-<classe>`, `color-reset`.

## Aggiungere un pannello
1. Aggiungere l'id a `PanelId` nello store. 2. Scrivere il componente con `<Panel label title onClose>`. 3. Registrarlo in `PANELS`. 4. Aggiungere la voce in `MORE` (`panels/World.tsx`) o in `BottomBar`.

## Grafica (tools/assets)
Unità modellate e rese da codice originale (three.js): `node render.mjs cards|sprites [id,…]` scrive `public/units`. `flags.mjs` e `fonts.mjs` copiano bandiere e font con le rispettive licenze (in `public/flags/LICENSE.txt` e `public/fonts/*-OFL.txt`). La cartella ha un `package.json` proprio: `npm install --workspaces=false`.
